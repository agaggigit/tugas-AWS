// Frontend statis: disajikan CloudFront dari bucket S3 privat. API ada di origin yang
// sama (/items diteruskan CloudFront ke Lambda), jadi tidak perlu CORS.
//
// Keamanan:
// - API key pengelola hanya disimpan di variabel ini (memori tab). Tidak di
//   localStorage/cookie dan tidak pernah ditulis di kode. Tutup tab = keluar.
// - Semua teks dari server dimasukkan dengan textContent (bukan innerHTML), jadi
//   nama alat seperti "<img onerror=...>" tampil sebagai teks biasa.
"use strict";

let adminKey = "";
const $ = (id) => document.getElementById(id);

function say(text, cls) {
  $("msg").textContent = text;
  $("msg").className = cls || "";
}

async function api(method, path, body, key = adminKey) {
  const headers = { "Content-Type": "application/json" };
  if (key) headers["x-api-key"] = key;
  const r = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && data.message) || "HTTP " + r.status);
  return data;
}

// Jalankan aksi, tampilkan hasil, lalu muat ulang tabel.
async function run(action, okText) {
  try {
    await action();
    say(okText, "ok");
  } catch (e) {
    say("Gagal: " + e.message, "err");
  }
  await load();
}

function cell(row, text, cls) {
  const td = row.insertCell();
  td.textContent = text ?? "-";
  if (cls) td.className = cls;
  return td;
}

function button(td, label, onClick, cls) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener("click", onClick);
  td.appendChild(b);
}

function badge(td, status) {
  const s = document.createElement("span");
  s.className = "badge " + status;
  s.textContent = status === "AVAILABLE" ? "Tersedia" : "Dipinjam";
  td.appendChild(s);
}

async function load() {
  let items;
  try {
    items = await api("GET", "items");
  } catch (e) {
    say("Gagal memuat data: " + e.message, "err");
    return;
  }
  items.sort((a, b) => a.itemName.localeCompare(b.itemName));
  const tbody = $("rows");
  tbody.replaceChildren();
  for (const it of items) {
    const row = tbody.insertRow();
    cell(row, it.itemName);
    badge(row.insertCell(), it.status);
    cell(row, it.borrowerName ? it.borrowerName + " (" + it.borrowerNim + ")" : null);
    cell(row, it.dueDate);
    const td = row.insertCell();
    if (it.status === "AVAILABLE") {
      button(td, "Pinjam", () => openBorrow(it));
    } else {
      button(td, "Kembalikan", () => ask(
        "Kembalikan " + it.itemName + "?", "Kembalikan",
        () => run(() => api("PUT", "items/" + it.itemId, { status: "AVAILABLE" }), "Alat dikembalikan"),
      ), "ghost");
    }
    if (adminKey) {
      button(td, "Ubah nama", () => openRename(it), "ghost");
      button(td, "Hapus", () => ask(
        "Hapus " + it.itemName + " dari daftar?", "Hapus",
        () => run(() => api("DELETE", "items/" + it.itemId), "Alat dihapus"),
      ), "danger");
    }
  }
  const available = items.filter((i) => i.status === "AVAILABLE").length;
  $("count").textContent = items.length + " alat, " + available + " tersedia";
  $("empty").hidden = items.length > 0;
}

// ---- Dialog -----------------------------------------------------------------
let pending = null; // aksi yang menunggu konfirmasi atau isi form dialog

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function openBorrow(item) {
  $("borrowItem").textContent = item.itemName;
  const due = new Date();
  due.setDate(due.getDate() + 7); // bawaan: 1 minggu
  $("bDue").value = isoDate(due);
  $("bDue").min = isoDate(new Date());
  pending = item;
  $("borrowDialog").showModal();
  $("bName").focus();
}

function openRename(item) {
  $("newName").value = item.itemName;
  pending = item;
  $("renameDialog").showModal();
}

function ask(text, yesLabel, onYes) {
  $("confirmText").textContent = text;
  $("confirmYes").textContent = yesLabel;
  pending = onYes;
  $("confirmDialog").showModal();
}

function closeDialog(form) {
  form.closest("dialog").close();
}

$("borrowForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const item = pending;
  closeDialog(e.target);
  run(() => api("PUT", "items/" + item.itemId, {
    status: "BORROWED",
    borrowerName: $("bName").value.trim(),
    borrowerNim: $("bNim").value.trim(),
    dueDate: $("bDue").value || null,
  }), item.itemName + " berhasil dipinjam");
});

$("renameForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const item = pending;
  closeDialog(e.target);
  run(() => api("PUT", "items/" + item.itemId, { itemName: $("newName").value }), "Nama alat diubah");
});

$("confirmForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const onYes = pending;
  closeDialog(e.target);
  onYes();
});

for (const b of document.querySelectorAll("[data-close]")) {
  b.addEventListener("click", () => b.closest("dialog").close());
}

// ---- Pengelola ----------------------------------------------------------------
$("keyForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = $("key").value;
  try {
    await api("GET", "items", undefined, key); // kunci salah -> 401
  } catch (err) {
    say("Gagal masuk: " + err.message, "err");
    return;
  }
  adminKey = key;
  $("key").value = "";
  $("keyForm").hidden = true;
  $("adminPanel").hidden = false;
  say("Masuk sebagai pengelola", "ok");
  load();
});

$("logout").addEventListener("click", () => {
  adminKey = "";
  $("keyForm").hidden = false;
  $("adminPanel").hidden = true;
  say("Keluar dari mode pengelola", "ok");
  load();
});

$("addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("name").value;
  run(async () => {
    await api("POST", "items", { itemName: name });
    $("name").value = "";
  }, name.trim() + " ditambahkan");
});

$("refresh").addEventListener("click", () => {
  say("");
  load();
});

load();
