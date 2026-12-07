# Kerangka Naskah Video Demo (target ±4 menit, batas 3–5 menit)

Persiapan sebelum merekam:
* Deployment sudah jalan, sudah ada 2–3 alat, terminal sudah berisi `URL` dan `API_KEY` (lihat `docs/TESTING.md`).
* Tab yang dibuka berurutan: diagram (README di GitHub), halaman web, terminal, Console Lambda, S3, CloudWatch.
* **Jangan tampilkan nilai API key** (ketik di kolom password, blur env var). Zoom browser 125% supaya terbaca.
* Rekam dalam sesi lab yang sama dengan pengambilan bukti.

| Waktu | Layar | Yang diucapkan (poin, bukan hafalan) |
|---|---|---|
| 0:00–0:20 | README di GitHub | Nama, NIM. Masalah: pencatatan peminjaman alat lab kampus. Solusi: API + halaman web serverless di AWS |
| 0:20–1:10 | Diagram arsitektur | Alur: pengguna → Function URL → Lambda → S3, log ke CloudWatch. **Kenapa begini:** DynamoDB dan API Gateway diblokir di sandbox, jadi Function URL + S3. Lambda stateless, data di S3. Trade-off: tidak ada throttling/autentikasi bawaan (makanya ada API key sendiri), S3 tidak bisa query (GET list = baca satu per satu) |
| 1:10–2:10 | Halaman web | Ketik API key → tambah alat → isi nama/NIM → Pinjam → coba pinjam alat yang sama lewat terminal → `409` → Kembalikan (data peminjam terhapus) → Hapus |
| 2:10–2:50 | Terminal + browser | Keamanan: `curl` tanpa kunci → `401`. URL objek S3 dibuka langsung → `AccessDenied` (bucket privat). Alat bernama `<img onerror>` tampil sebagai teks (XSS dicegah). **Akui keterbatasan:** satu kunci bersama, bukan login per pengguna. Solusi produksi: Cognito |
| 2:50–3:40 | Console Lambda → terminal → CloudWatch | Gagal/pulih: ubah `BUCKET_NAME` jadi salah → `500` → tunjukkan `NoSuchBucket` di CloudWatch → perbaiki → data kembali utuh. Poin: kerusakan di Lambda tidak menyentuh data. (Jika waktu cukup: sebut pemulihan item terhapus lewat S3 Versioning, tunjukkan *Show versions* sekilas) |
| 3:40–4:20 | Console S3 + Lambda | Walkthrough singkat: objek `items/*.json` dan isinya, konfigurasi Lambda (LabRole, timeout, env var diblur), log REPORT cold vs warm start (Init Duration) |
| 4:20–4:45 | README bagian cleanup | Penutup: yang akan diubah tanpa batasan sandbox (API Gateway + Cognito, DynamoDB, infrastruktur sebagai kode). Setelah rekaman semua resource dihapus |

Pertanyaan yang mungkin ditanyakan penilai (siapkan jawabannya):
* *Kenapa tidak pakai CORS?* Halaman dan API disajikan dari URL yang sama, jadi browser tidak menganggapnya lintas origin.
* *Kenapa API key bukan autentikasi?* Kunci tidak mengenali siapa penggunanya. Semua yang tahu kunci dianggap sama.
* *Apa yang terjadi kalau dua orang meminjam bersamaan?* PUT memakai conditional write S3 (`IfMatch` + ETag). Penulisan kedua ditolak S3 dan API membalas `409`.
* *Kenapa data tidak hilang saat Lambda di-deploy ulang?* Lambda tidak menyimpan data. Setiap request membaca dan menulis ke S3.
* *Kenapa S3 aman dijadikan database di sini?* Sejak Desember 2020 S3 konsisten langsung setelah ditulis (*strong read-after-write consistency*), dan datanya kecil serta jarang ditulis.
