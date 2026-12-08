# Naskah rekaman demo (sekali take)

Isi video: demo aplikasi dan walkthrough AWS Console. Voice-over direkam terpisah, jadi saat merekam
cukup klik dengan tenang. Jeda, salah ketik kecil, dan menunggu alarm nanti dipotong saat edit.
Yang **tidak boleh** terekam hanya dua hal, dan keduanya ditandai **⏸ PAUSE OBS**.

---

## Persiapan (sebelum menekan Record)

- [ ] **Ekstensi Claude dimatikan**: buka `chrome://extensions` → matikan toggle Claude.
- [ ] Email SNS sudah di-**Confirm subscription** (cek di SNS → Topics → `items-api-alerts`: status *Confirmed*).
- [ ] Zoom Chrome 125% (`Ctrl` + `+`), jendela Chrome dimaksimalkan.
- [ ] Notepad terbuka di **luar** jendela Chrome, berisi:
  - API key pengelola
  - `https://3t5qhruxcw2zazy44gizzpz5mi0irfze.lambda-url.us-east-1.on.aws/items`
  - `https://bucket-aga-peminjaman-serverless.s3.amazonaws.com/items/b38aa9d6-024b-46c2-a608-1fd827b1faa9.json`
  - `<img src=x onerror=alert(1)>`
  - `bucket-aga-peminjaman-serverless-salah`
- [ ] Tab Chrome, urut dari kiri:
  1. Web: https://d2jop6ihrslqa5.cloudfront.net
  2. Web lagi (URL yang sama, tab kedua)
  3. Lambda → Functions → `items-api` (biarkan di tab **Code**)
  4. CloudWatch → Log groups → `/aws/lambda/items-api`
  5. CloudWatch → Alarms → `items-api-errors`
  6. Gmail UGM (inbox)
  7. CloudFront → Distributions → `E3EW4DGX6F77QU`
  8. S3 → Buckets
  9. SNS → Topics → `items-api-alerts`
- [ ] Di kedua tab web: semua alat **Tersedia**, mode pengelola **belum** masuk.
- [ ] OBS: Window Capture Chrome, mic mati. Tes rekam 5 detik, cek hasilnya, hapus.

Catatan ID alat (untuk langkah versioning): **Proyektor** = file `items/94274bf8-....json`.

---

## Bagian 1 — Aplikasi sebagai mahasiswa (tab 1 dan 2)

1. **Tab 1.** Diam 2 detik di daftar alat (3 alat, 3 tersedia).
2. Klik **Pinjam** di baris **Osiloskop**.
   Isi Nama `Mahasiswa Uji`, NIM `000123`, biarkan jatuh tempo → **Pinjam**.
3. Tunjukkan: status **Dipinjam**, NIM tampil **`***123`** (disamarkan untuk publik).
4. **Tab 2** (daftarnya belum di-refresh, Osiloskop masih "Tersedia").
   Klik **Pinjam** di Osiloskop → isi `Mahasiswa Lain`, NIM `000456` → **Pinjam**.
   Muncul pesan **"Gagal: Item sedang dipinjam"** (409, pinjam ganda ditolak).
5. Klik **Muat ulang** di tab 2 → Osiloskop sekarang Dipinjam.
6. Kembali ke **tab 1**. Biarkan Osiloskop tetap **Dipinjam** (dipakai di Bagian 2).

## Bagian 2 — Mode pengelola (tab 1)

7. Buka **Pengelola lab** → ketik kunci asal, mis. `kuncisalah123` → **Masuk**.
   Muncul **"Gagal masuk: ..."** (401, kunci salah ditolak).
8. Tempel **API key yang benar** dari Notepad (tampil sebagai titik-titik) → **Masuk**.
   Muncul "Masuk sebagai pengelola", tombol **Ubah nama** dan **Hapus** muncul.
9. Tunjukkan NIM Osiloskop sekarang **utuh** (`000123`), karena pengelola.
10. Klik **Kembalikan** di Osiloskop → konfirmasi **Kembalikan** → status Tersedia.
11. Tambah alat: nama `Arduino Uno` → **Tambah** → muncul di tabel.
12. Tambah alat: tempel `<img src=x onerror=alert(1)>` → **Tambah**.
    Nama tampil **sebagai teks biasa**, tidak ada popup (aman dari XSS).
13. **Hapus** alat `<img ...>` itu → konfirmasi **Hapus**.

## Bagian 3 — Akses langsung ditolak

14. Buka tab baru → tempel URL **Function URL** dari Notepad → Enter.
    Tampil `{"message":"Akses harus melalui CloudFront"}` (403). Tutup tab ini.
15. Buka tab baru → tempel URL **objek S3** dari Notepad → Enter.
    Tampil XML **AccessDenied** (bucket privat). Tutup tab ini.

## Bagian 4 — Gagal dan pulih: konfigurasi rusak

16. **Tab 3 (Lambda).**
    **⏸ PAUSE OBS** → klik tab **Configuration** → **Environment variables** → **Edit** →
    ubah nilai `BUCKET_NAME` jadi `bucket-aga-peminjaman-serverless-salah` → **Save** →
    tunggu banner hijau → **pindah ke tab 1 (web)** → **▶ RESUME OBS**.
    *(Halaman Environment variables menampilkan API_KEY dan ORIGIN_SECRET, jadi tidak boleh terekam.)*
17. **Tab 1.** Klik **Muat ulang** 3–4 kali → muncul **"Gagal memuat data: ..."** (500).
18. **Tab 4 (Log group).** Klik **Search all log streams** → ketik `NoSuchBucket` di kotak filter → Enter.
    Tunjukkan baris error **NoSuchBucket** (Lambda mencari bucket yang tidak ada).
19. **Tab 5 (Alarm).** Klik tombol refresh ↻ sampai status jadi **In alarm** (1–3 menit; terus saja
    merekam, nanti dipotong).
20. **Tab 6 (Gmail).** Buka email **ALARM: "items-api-errors"** dari AWS Notifications. Scroll sedikit.
21. **Tab 3 (Lambda).**
    **⏸ PAUSE OBS** → **Configuration → Environment variables → Edit** →
    kembalikan `BUCKET_NAME` ke `bucket-aga-peminjaman-serverless` → **Save** →
    tunggu banner hijau → **pindah ke tab 1 (web)** → **▶ RESUME OBS**.
22. **Tab 1.** **Muat ulang** → daftar alat kembali utuh, data tidak hilang.

## Bagian 5 — Gagal dan pulih: data terhapus (S3 Versioning)

23. **Tab 1** (masih mode pengelola). **Hapus** alat **Proyektor** → konfirmasi → hilang dari tabel.
24. **Tab 8 (S3).** Klik bucket **`bucket-aga-peminjaman-serverless`** → folder **`items/`** →
    nyalakan toggle **Show versions**.
25. Cari baris `94274bf8-....json` dengan tipe **Delete marker** → centang baris delete marker itu saja →
    **Delete** → ketik `permanently delete` → **Delete objects** → **Close**.
26. **Tab 1.** **Muat ulang** → **Proyektor kembali** dengan data yang sama.
27. Klik **Keluar** dari mode pengelola.

## Bagian 6 — Walkthrough AWS Console

28. **Tab 7 (CloudFront).** Tunjukkan domain distribusi di *Details*.
    Klik tab **Origins**: dua origin (bucket S3 frontend dengan OAC, dan `lambda-api`).
    Klik tab **Behaviors**: `/items*` → `lambda-api` (CachingDisabled), Default → S3 (CachingOptimized).
    **Jangan** klik **Edit** pada origin `lambda-api` (ada nilai header rahasia).
29. **Tab 8 (S3).** Kembali ke daftar **Buckets**: dua bucket.
    Klik bucket data → tab **Properties**: *Bucket Versioning* **Enabled**, *Default encryption* **SSE-S3**.
    Tab **Permissions**: *Block all public access* **On**.
    Tab **Objects** → `items/`: file JSON per alat.
30. Kembali ke **Buckets** → klik **`aga-peminjaman-web`** → tab **Objects**: `index.html`, `app.js`, `style.css`.
    Tab **Permissions**: *Block all public access* **On**, scroll ke **Bucket policy**
    (hanya CloudFront distribusi ini yang boleh membaca).
31. **Tab 3 (Lambda).** Tetap di tab **Code**. Tunjukkan *Function overview* (Function URL) lalu scroll ke
    **Runtime settings**: Node.js 26.x, `index.handler`.
    **Jangan** klik tab **Configuration**.
32. **Tab 5 (Alarm).** Status sudah kembali **OK**. Klik tab **Actions**: notifikasi ke `items-api-alerts`.
33. **Tab 9 (SNS).** Topic `items-api-alerts`, subscription Email **Confirmed**.
34. Diam 2 detik → **■ Stop Recording**.

---

## Setelah rekaman

- [ ] Nyalakan lagi ekstensi Claude di `chrome://extensions`.
- [ ] Kabari Claude: rekaman dikirim ke sesi edit, lalu cleanup.

Akan di-blur saat edit (tidak perlu dihindari saat merekam): Account ID dan nama user di pojok kanan
atas Console, ARN di bucket policy, alamat email di Gmail dan SNS.
