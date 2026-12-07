import {
  S3Client, PutObjectCommand, GetObjectCommand,
  DeleteObjectCommand, ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { randomUUID, createHash, timingSafeEqual } from "node:crypto";

const s3 = new S3Client({});
const BUCKET = process.env.BUCKET_NAME;
const API_KEY = process.env.API_KEY; // diisi di Console Lambda, TIDAK pernah ditulis di kode
const keyOf = (id) => `items/${id}.json`;

// Bandingkan kunci dalam waktu konstan. Kedua sisi di-hash dulu supaya
// panjangnya selalu sama (syarat timingSafeEqual).
function keyMatches(given) {
  const a = createHash("sha256").update(String(given)).digest();
  const b = createHash("sha256").update(API_KEY).digest();
  return timingSafeEqual(a, b);
}

const res = (statusCode, data) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: data === undefined ? "" : JSON.stringify(data),
});

// Baca item beserta ETag-nya (sidik jari versi objek di S3).
async function readEntry(id) {
  try {
    const out = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: keyOf(id) }));
    return { item: JSON.parse(await out.Body.transformToString()), etag: out.ETag };
  } catch (e) {
    if (e.name === "NoSuchKey") return null;
    throw e;
  }
}

const readItem = async (id) => (await readEntry(id))?.item ?? null;

// ifMatch: tulis hanya jika objek di S3 masih ber-ETag sama seperti saat dibaca
// (conditional write). Kalau sudah diubah request lain, S3 menolak dengan 412.
async function writeItem(item, ifMatch) {
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: keyOf(item.itemId),
    Body: JSON.stringify(item),
    ContentType: "application/json",
    ...(ifMatch && { IfMatch: ifMatch }),
  }));
}

// 412 = ETag sudah berubah; 409 = ada penulisan lain yang sedang berjalan bersamaan.
const isWriteConflict = (e) =>
  ["PreconditionFailed", "ConditionalRequestConflict"].includes(e.name) ||
  [409, 412].includes(e.$metadata?.httpStatusCode);

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString()
    : event.body;
  return JSON.parse(raw); // error -> ditangkap sebagai 400
}

const STATUSES = ["AVAILABLE", "BORROWED"];
const MAX_TEXT = 100;
const ID_PATTERN = /^[0-9a-f-]{36}$/; // format UUID dari randomUUID()

// Teks opsional: boleh null, kalau diisi harus string 1..MAX_TEXT karakter.
const isText = (v) => typeof v === "string" && v.trim().length > 0 && v.length <= MAX_TEXT;
const isOptionalText = (v) => v === null || isText(v);

// Cek tipe dan isi field yang dikirim. Mengembalikan pesan error, atau null jika valid.
function validateBody(body, { requireName }) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return "Body harus berupa objek JSON";
  }
  if (requireName && !("itemName" in body)) return "itemName wajib diisi";
  if ("itemName" in body && !isText(body.itemName)) {
    return `itemName harus teks 1-${MAX_TEXT} karakter`;
  }
  if ("status" in body && !STATUSES.includes(body.status)) {
    return `status harus salah satu dari: ${STATUSES.join(", ")}`;
  }
  for (const f of ["borrowerName", "borrowerNim", "borrowedAt", "dueDate"]) {
    if (f in body && !isOptionalText(body[f])) {
      return `${f} harus teks 1-${MAX_TEXT} karakter atau null`;
    }
  }
  return null;
}

export const handler = async (event) => {
  const method = event.requestContext.http.method;
  const parts = event.rawPath.split("/").filter(Boolean); // ["items"] atau ["items", "<id>"]
  const id = parts[1];

  if (parts[0] !== "items" || parts.length > 2) return res(404, { message: "Not found" });

  // Fail-closed: kalau API_KEY lupa diset, tolak semua request (bukan malah terbuka).
  if (!API_KEY) {
    console.error("API_KEY belum diset di environment variables");
    return res(500, { message: "Server belum dikonfigurasi" });
  }
  // Function URL mengirim nama header dalam huruf kecil.
  const givenKey = event.headers?.["x-api-key"];
  if (!givenKey || !keyMatches(givenKey)) {
    return res(401, { message: "API key tidak valid atau tidak ada" });
  }

  let body;
  try {
    body = parseBody(event);
  } catch {
    return res(400, { message: "Body bukan JSON yang valid" });
  }

  // id yang formatnya bukan UUID pasti tidak ada di bucket
  if (id && !ID_PATTERN.test(id)) return res(404, { message: "Item tidak ditemukan" });

  try {
    // POST /items : tambah alat baru
    if (method === "POST" && !id) {
      const invalid = validateBody(body, { requireName: true });
      if (invalid) return res(400, { message: invalid });
      const item = {
        itemId: randomUUID(),
        itemName: body.itemName.trim(),
        status: "AVAILABLE",
        borrowerName: null,
        borrowerNim: null,
        borrowedAt: null,
        dueDate: null,
      };
      await writeItem(item);
      return res(201, item);
    }

    // GET /items : daftar semua alat (1 list + 1 baca per alat)
    if (method === "GET" && !id) {
      const list = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: "items/" }));
      const ids = (list.Contents ?? []).map((o) => o.Key.slice("items/".length, -".json".length));
      const items = await Promise.all(ids.map(readItem));
      return res(200, items.filter(Boolean));
    }

    // PUT /items/{id} : ubah data, termasuk pinjam / kembalikan
    if (method === "PUT" && id) {
      const invalid = validateBody(body, { requireName: false });
      if (invalid) return res(400, { message: invalid });
      const entry = await readEntry(id);
      if (!entry) return res(404, { message: "Item tidak ditemukan" });
      const current = entry.item;
      if (body.status === "BORROWED" && current.status === "BORROWED") {
        return res(409, { message: "Item sedang dipinjam" });
      }
      const allowed = ["itemName", "status", "borrowerName", "borrowerNim", "borrowedAt", "dueDate"];
      const updated = { ...current };
      for (const f of allowed) if (f in body) updated[f] = body[f];
      if (typeof updated.itemName === "string") updated.itemName = updated.itemName.trim();

      if (body.status === "BORROWED") {
        // Meminjam wajib menyertakan identitas peminjam.
        if (!updated.borrowerName || !updated.borrowerNim) {
          return res(400, { message: "borrowerName dan borrowerNim wajib diisi saat meminjam" });
        }
        updated.borrowedAt ??= new Date().toISOString();
      }
      if (updated.status === "AVAILABLE") {
        // Alat dikembalikan: hapus data peminjam lama.
        Object.assign(updated, { borrowerName: null, borrowerNim: null, borrowedAt: null, dueDate: null });
      }
      try {
        await writeItem(updated, entry.etag);
      } catch (e) {
        // Dua orang meminjam di saat bersamaan: hanya satu yang berhasil.
        if (isWriteConflict(e)) return res(409, { message: "Item baru saja diubah request lain, coba lagi" });
        throw e;
      }
      return res(200, updated);
    }

    // DELETE /items/{id}
    if (method === "DELETE" && id) {
      if (!(await readItem(id))) return res(404, { message: "Item tidak ditemukan" });
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: keyOf(id) }));
      return res(204);
    }

    return res(405, { message: "Method tidak didukung" });
  } catch (err) {
    console.error(err);
    return res(500, { message: "Internal server error" });
  }
};