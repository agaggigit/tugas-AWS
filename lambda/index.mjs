import {
  S3Client, PutObjectCommand, GetObjectCommand,
  DeleteObjectCommand, ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { randomUUID, createHash, timingSafeEqual } from "node:crypto";

// Semua nilai rahasia diisi di Environment variables Lambda, TIDAK pernah ditulis di kode.
const s3 = new S3Client({});
const BUCKET = process.env.BUCKET_NAME;
const API_KEY = process.env.API_KEY;             // kunci pengelola (tambah/ubah nama/hapus alat)
const ORIGIN_SECRET = process.env.ORIGIN_SECRET; // header rahasia yang ditambahkan CloudFront
const keyOf = (id) => `items/${id}.json`;

if (!ORIGIN_SECRET) {
  console.warn("ORIGIN_SECRET belum diset: Function URL bisa dipanggil langsung tanpa CloudFront");
}

// Bandingkan rahasia dalam waktu konstan. Kedua sisi di-hash dulu supaya
// panjangnya selalu sama (syarat timingSafeEqual).
function secretMatches(given, expected) {
  const a = createHash("sha256").update(String(given)).digest();
  const b = createHash("sha256").update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

const res = (statusCode, data) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  },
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

// Daftar alat bisa dilihat siapa saja, jadi NIM peminjam disamarkan untuk
// pengunjung biasa (hanya 3 karakter terakhir yang terlihat). Pengelola melihat utuh.
const maskNim = (nim) => (nim ? "*".repeat(Math.max(nim.length - 3, 0)) + nim.slice(-3) : nim);
const forRole = (item, role) =>
  role === "admin" ? item : { ...item, borrowerNim: maskNim(item.borrowerNim) };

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
const ID_PATTERN = /^[0-9a-f-]{36}$/;          // format UUID dari randomUUID()
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;    // YYYY-MM-DD dari <input type="date">

const isText = (v) => typeof v === "string" && v.trim().length > 0 && v.length <= MAX_TEXT;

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
  for (const f of ["borrowerName", "borrowerNim"]) {
    if (f in body && body[f] !== null && !isText(body[f])) {
      return `${f} harus teks 1-${MAX_TEXT} karakter`;
    }
  }
  if ("dueDate" in body && body.dueDate !== null &&
      !(typeof body.dueDate === "string" && DATE_PATTERN.test(body.dueDate))) {
    return "dueDate harus berformat YYYY-MM-DD";
  }
  return null;
}

// Peran pengelola: x-api-key cocok dengan env API_KEY.
//   "admin"   = kunci benar
//   "public"  = tidak mengirim kunci (pengunjung biasa)
//   "invalid" = mengirim kunci tapi salah -> selalu 401, juga di endpoint publik
//   "unset"   = API_KEY belum dikonfigurasi (fail-closed untuk aksi pengelola)
function roleOf(event) {
  const given = event.headers?.["x-api-key"]; // Function URL mengirim nama header huruf kecil
  if (given === undefined || given === "") return "public";
  if (!API_KEY) return "unset";
  return secretMatches(given, API_KEY) ? "admin" : "invalid";
}

function requireAdmin(role) {
  if (role === "admin") return null;
  if (role === "unset" || !API_KEY) {
    console.error("API_KEY belum diset di environment variables");
    return res(500, { message: "Server belum dikonfigurasi" });
  }
  return res(401, { message: "Aksi ini khusus pengelola: API key tidak valid atau tidak ada" });
}

export const handler = async (event) => {
  // Hanya terima request yang lewat CloudFront (CloudFront menambahkan header rahasia ini).
  if (ORIGIN_SECRET) {
    const origin = event.headers?.["x-origin-verify"];
    if (!origin || !secretMatches(origin, ORIGIN_SECRET)) {
      return res(403, { message: "Akses harus melalui CloudFront" });
    }
  }

  const method = event.requestContext.http.method;
  const parts = event.rawPath.split("/").filter(Boolean); // ["items"] atau ["items", "<id>"]
  const id = parts[1];
  if (parts[0] !== "items" || parts.length > 2) return res(404, { message: "Not found" });

  const role = roleOf(event);
  if (role === "invalid") return res(401, { message: "API key tidak valid" });

  let body;
  try {
    body = parseBody(event);
  } catch {
    return res(400, { message: "Body bukan JSON yang valid" });
  }

  // id yang formatnya bukan UUID pasti tidak ada di bucket
  if (id && !ID_PATTERN.test(id)) return res(404, { message: "Item tidak ditemukan" });

  try {
    // GET /items : daftar semua alat (publik; 1 list + 1 baca per alat)
    if (method === "GET" && !id) {
      const list = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: "items/" }));
      const ids = (list.Contents ?? []).map((o) => o.Key.slice("items/".length, -".json".length));
      const items = await Promise.all(ids.map(readItem));
      return res(200, items.filter(Boolean).map((it) => forRole(it, role)));
    }

    // POST /items : tambah alat baru (pengelola)
    if (method === "POST" && !id) {
      const denied = requireAdmin(role);
      if (denied) return denied;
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

    // PUT /items/{id}
    //   publik    : pinjam {status:"BORROWED", borrowerName, borrowerNim, dueDate?}
    //               atau kembalikan {status:"AVAILABLE"}
    //   pengelola : boleh juga mengganti itemName
    if (method === "PUT" && id) {
      const invalid = validateBody(body, { requireName: false });
      if (invalid) return res(400, { message: invalid });
      if ("itemName" in body) {
        const denied = requireAdmin(role);
        if (denied) return denied;
      } else if (!("status" in body)) {
        return res(400, { message: "Kirim status (pinjam/kembalikan) atau itemName (pengelola)" });
      }

      const entry = await readEntry(id);
      if (!entry) return res(404, { message: "Item tidak ditemukan" });
      const current = entry.item;
      const updated = { ...current };
      if ("itemName" in body) updated.itemName = body.itemName.trim();

      if (body.status === "BORROWED") {
        if (current.status === "BORROWED") return res(409, { message: "Item sedang dipinjam" });
        if (!body.borrowerName || !body.borrowerNim) {
          return res(400, { message: "borrowerName dan borrowerNim wajib diisi saat meminjam" });
        }
        Object.assign(updated, {
          status: "BORROWED",
          borrowerName: body.borrowerName.trim(),
          borrowerNim: body.borrowerNim.trim(),
          borrowedAt: new Date().toISOString(), // diisi server, bukan klien
          dueDate: body.dueDate ?? null,
        });
      } else if (body.status === "AVAILABLE") {
        if (current.status === "AVAILABLE") return res(409, { message: "Item tidak sedang dipinjam" });
        // Alat dikembalikan: hapus data peminjam lama.
        Object.assign(updated, {
          status: "AVAILABLE", borrowerName: null, borrowerNim: null, borrowedAt: null, dueDate: null,
        });
      }

      try {
        await writeItem(updated, entry.etag);
      } catch (e) {
        // Dua orang meminjam di saat bersamaan: hanya satu yang berhasil.
        if (isWriteConflict(e)) return res(409, { message: "Item baru saja diubah request lain, coba lagi" });
        throw e;
      }
      return res(200, forRole(updated, role));
    }

    // DELETE /items/{id} : hapus alat (pengelola)
    if (method === "DELETE" && id) {
      const denied = requireAdmin(role);
      if (denied) return denied;
      if (!(await readItem(id))) return res(404, { message: "Item tidak ditemukan" });
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: keyOf(id) }));
      return res(204);
    }

    return res(405, { message: "Method tidak didukung" });
  } catch (err) {
    console.error(err); // memicu metric filter -> CloudWatch Alarm -> SNS
    return res(500, { message: "Internal server error" });
  }
};
