# Kerangka Naskah Video Demo (target ±4,5 menit, batas 3–5 menit)

Persiapan sebelum merekam:
* Deployment sudah jalan dan ada 2–3 alat. Terminal sudah berisi `URL`, `FUNCTION_URL`, dan `API_KEY` (lihat `docs/TESTING.md`).
* Tab yang dibuka berurutan: diagram (README di GitHub), halaman web (Incognito), terminal, Console Lambda, CloudFront, S3, CloudWatch, email.
* **Jangan tampilkan nilai API key, ORIGIN_SECRET, maupun alamat email.** Zoom browser 125% supaya terbaca.
* Rekam dalam sesi lab yang sama dengan pengambilan bukti.

| Waktu | Layar | Yang diucapkan (poin, bukan hafalan) |
|---|---|---|
| 0:00–0:20 | README di GitHub | Nama, NIM. Masalah: peminjaman alat bergantung jam layanan admin. Solusi: mahasiswa pinjam/kembalikan sendiri kapan saja, pengelola mengatur daftar alat |
| 0:20–1:20 | Diagram arsitektur | Alur: pengguna → CloudFront → (frontend dari S3 privat lewat OAC) dan (`/items` → Function URL → Lambda → S3 data). Log → metric filter → Alarm → SNS. **Kenapa begini:** API Gateway dan DynamoDB diblokir, jadi Function URL + S3. CloudFront memberi satu domain HTTPS, tanpa CORS, bucket tetap privat. Header rahasia memastikan Lambda hanya bisa diakses lewat CloudFront |
| 1:20–2:10 | Halaman web | Sebagai mahasiswa (tanpa kunci): lihat daftar → Pinjam → isi nama/NIM → NIM tampil `***123` → coba pinjam alat yang sama lewat terminal → `409` → Kembalikan. Lalu buka *Pengelola lab* → masukkan kunci → tambah alat → NIM utuh terlihat → hapus |
| 2:10–2:50 | Terminal + browser | Keamanan: tambah alat tanpa kunci → `401`. Function URL langsung → `403`. URL objek S3 → `AccessDenied`. Alat bernama `<img onerror>` tampil sebagai teks. **Akui keterbatasan:** tidak ada login mahasiswa, jadi orang bisa meminjam atas nama palsu. Solusi produksi: SSO kampus/Cognito |
| 2:50–3:50 | Console Lambda → terminal → CloudWatch → email | Gagal/pulih: ubah `BUCKET_NAME` jadi salah → halaman "Gagal memuat data" / `500` → `NoSuchBucket` di CloudWatch → alarm *In alarm* + email masuk → perbaiki → data kembali utuh. Poin: kerusakan di Lambda tidak menyentuh data, dan operator diberi tahu otomatis. (Jika waktu cukup: pemulihan item terhapus lewat S3 Versioning) |
| 3:50–4:25 | Console CloudFront + S3 | Walkthrough singkat: dua origin dan behavior `/items*` (CachingDisabled), dua bucket privat, objek `items/*.json` |
| 4:25–4:45 | README bagian rencana/cleanup | Penutup: tanpa batasan sandbox akan memakai Cognito, DynamoDB, WAF, dan CloudFormation. Setelah rekaman semua resource dihapus |

Pertanyaan yang mungkin ditanyakan penilai (siapkan jawabannya):
* *Kenapa bucket harus privat?* Bucket data berisi nama dan NIM. Kalau publik, siapa pun bisa membaca dan melewati semua aturan di Lambda. Bucket frontend juga privat. CloudFront membacanya lewat OAC, jadi file hanya bisa diakses lewat satu pintu.
* *Kenapa tidak pakai CORS?* CloudFront menyajikan halaman dan meneruskan `/items` dari domain yang sama, jadi browser tidak menganggapnya lintas origin.
* *Kenapa satu fungsi Lambda?* Tanpa API Gateway, memecah per route berarti satu URL per fungsi. Empat endpoint CRUD masih kecil untuk satu fungsi. Semua fungsi tetap memakai LabRole, jadi pemisahan izin tidak didapat.
* *Kenapa header rahasia, bukan OAC untuk Lambda?* OAC untuk Function URL mewajibkan klien mengirim hash SHA-256 body di setiap POST/PUT. Header rahasia lebih sederhana dan tetap menutup jalur langsung ke Function URL.
* *Kenapa pinjam tidak perlu kunci?* Sesuai use case: meminjam kapan saja tanpa admin. Aksi yang merusak daftar alat tetap butuh kunci.
* *Apa yang terjadi kalau dua orang meminjam bersamaan?* PUT memakai conditional write S3 (`IfMatch` + ETag). Penulisan kedua ditolak S3 dan API membalas `409`.
* *Kenapa data tidak hilang saat Lambda di-deploy ulang?* Lambda tidak menyimpan data. Setiap request membaca dan menulis ke S3.
* *Kenapa S3 aman dijadikan database di sini?* Sejak Desember 2020 S3 konsisten langsung setelah ditulis (*strong read-after-write consistency*), dan datanya kecil serta jarang ditulis.
