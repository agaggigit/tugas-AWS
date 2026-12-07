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
  headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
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

  // GET / : halaman web (publik, tanpa data)
  if (parts.length === 0 && method === "GET") {
    return { statusCode: 200, headers: PAGE_HEADERS, body: PAGE_HTML };
  }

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
// ---------------------------------------------------------------------------
// Halaman web sederhana di GET / (satu origin dengan API, jadi tidak perlu CORS).
// Halaman ini publik tapi tidak memuat data: data baru diambil setelah
// pengguna mengetik API key. Kunci hanya disimpan di variabel JS (memori tab),
// tidak di localStorage, dan tidak pernah ditulis di kode ini.
// Semua teks dari server dimasukkan dengan textContent (bukan innerHTML)
// supaya nama alat seperti "<img onerror=...>" tampil sebagai teks biasa.
// ---------------------------------------------------------------------------
const PAGE_STYLE = `
body{font-family:system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#222}
h1{font-size:1.4rem}fieldset{margin-bottom:1rem;border:1px solid #ccc;border-radius:6px}
input{padding:.35rem;margin:.2rem}button{padding:.35rem .7rem;margin:.1rem;cursor:pointer}
table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ddd;padding:.45rem;text-align:left}
.BORROWED{color:#b45309;font-weight:600}.AVAILABLE{color:#15803d;font-weight:600}
#msg{min-height:1.4rem;font-weight:600}#msg.err{color:#b91c1c}#msg.ok{color:#15803d}
`;

const PAGE_SCRIPT = `
let apiKey = "";
const $ = (id) => document.getElementById(id);
const say = (text, cls) => { $("msg").textContent = text; $("msg").className = cls; };

async function api(method, path, body) {
  const r = await fetch(path, {
    method,
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(r.status + " - " + (data && data.message));
  return data;
}

function cell(row, text, cls) {
  const td = row.insertCell();
  td.textContent = text ?? "-";
  if (cls) td.className = cls;
  return td;
}

function button(td, label, onClick) {
  const b = document.createElement("button");
  b.textContent = label;
  b.addEventListener("click", onClick);
  td.appendChild(b);
}

async function run(action, okText) {
  try { await action(); say(okText, "ok"); await load(); return true; }
  catch (e) { say("Gagal: " + e.message, "err"); return false; }
}

async function load() {
  const items = await api("GET", "items");
  const tbody = $("rows");
  tbody.replaceChildren();
  for (const it of items) {
    const row = tbody.insertRow();
    cell(row, it.itemName);
    cell(row, it.status, it.status);
    cell(row, it.borrowerName ? it.borrowerName + " (" + it.borrowerNim + ")" : null);
    cell(row, it.dueDate);
    const td = row.insertCell();
    if (it.status === "AVAILABLE") {
      button(td, "Pinjam", () => run(() => api("PUT", "items/" + it.itemId, {
        status: "BORROWED",
        borrowerName: $("bName").value || null,
        borrowerNim: $("bNim").value || null,
        dueDate: $("bDue").value || null,
      }), "Alat dipinjam"));
    } else {
      button(td, "Kembalikan", () => run(() => api("PUT", "items/" + it.itemId, { status: "AVAILABLE" }), "Alat dikembalikan"));
    }
    button(td, "Hapus", () => run(() => api("DELETE", "items/" + it.itemId), "Alat dihapus"));
  }
  $("count").textContent = items.length + " alat";
}

$("keyForm").addEventListener("submit", (e) => {
  e.preventDefault();
  apiKey = $("key").value;
  run(async () => {}, "Kunci dipakai, data dimuat");
});

$("addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  run(() => api("POST", "items", { itemName: $("name").value }), "Alat ditambahkan")
    .then((ok) => { if (ok) $("name").value = ""; });
});
`;

const PAGE_HTML = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Peminjaman Alat Kampus</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<h1>Sistem Peminjaman Alat Kampus</h1>
<form id="keyForm"><fieldset><legend>1. API key</legend>
<input id="key" type="password" placeholder="Ketik API key" autocomplete="off" required>
<button type="submit">Pakai kunci &amp; muat data</button>
</fieldset></form>
<form id="addForm"><fieldset><legend>2. Tambah alat</legend>
<input id="name" placeholder="Nama alat, mis. Arduino Uno" maxlength="100" required>
<button type="submit">Tambah</button>
</fieldset></form>
<fieldset><legend>3. Data peminjam (dipakai saat menekan Pinjam)</legend>
<input id="bName" placeholder="Nama peminjam" maxlength="100">
<input id="bNim" placeholder="NIM" maxlength="100">
<label>Jatuh tempo <input id="bDue" type="date"></label>
</fieldset>
<p id="msg"></p>
<table>
<thead><tr><th>Nama alat</th><th>Status</th><th>Peminjam</th><th>Jatuh tempo</th><th>Aksi <span id="count"></span></th></tr></thead>
<tbody id="rows"></tbody>
</table>
<script>${PAGE_SCRIPT}</script>
</body>
</html>`;

// Content-Security-Policy: browser hanya menjalankan script & style yang hash-nya
// cocok persis, dan fetch hanya boleh ke origin sendiri. Lapisan kedua melawan XSS.
const cspHash = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": [
    "default-src 'none'",
    `script-src ${cspHash(PAGE_SCRIPT)}`,
    `style-src ${cspHash(PAGE_STYLE)}`,
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
