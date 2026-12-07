# Sistem Peminjaman Alat Kampus Serverless

* Nama: Muhammad Affandi Argya Bagaskara
* NIM: 24/538984/TK/59778
* Mata kuliah: Komputasi Awan, tugas akhir (Week 14)
* Video demo: _(tautan menyusul)_

## Latar Belakang

Pencatatan peminjaman alat di kampus umumnya masih bergantung pada koordinasi dan jam layanan, sehingga tidak bisa dilakukan kapan saja. Proyek ini menyediakan API dan halaman web sederhana untuk menambah alat, mencatat peminjaman dan pengembalian, serta melihat status alat kapan saja, tanpa server yang harus dijalankan terus-menerus. Seluruhnya berjalan serverless di AWS Learner Lab memakai **AWS Lambda** (dengan Function URL) dan **Amazon S3** sebagai penyimpanan data.

## Daftar isi
1. [Arsitektur (as-built)](#1-arsitektur-as-built)
2. [Layanan AWS yang digunakan](#2-layanan-aws-yang-digunakan)
3. [Perbandingan dengan desain referensi dan trade-off](#3-perbandingan-dengan-desain-referensi-dan-trade-off)
4. [Data entity](#4-data-entity)
5. [Daftar endpoint API](#5-daftar-endpoint-api)
6. [Struktur repo dan dependensi](#6-struktur-repo-dan-dependensi)
7. [Langkah deployment](#7-langkah-deployment)
8. [Pengujian](#8-pengujian)
9. [Keamanan dan keterbatasan](#9-keamanan-dan-keterbatasan)
10. [Rencana pengembangan](#10-rencana-pengembangan)
11. [Langkah cleanup](#11-langkah-cleanup)

## 1. Arsitektur (as-built)

```mermaid
flowchart LR
    U["Pengguna<br/>(browser / curl)"]
    subgraph AWS["AWS Learner Lab, region us-east-1"]
        URL["Lambda Function URL<br/>HTTPS, auth type NONE"]
        L["Lambda: items-api<br/>Node.js, role LabRole<br/>env: BUCKET_NAME, API_KEY"]
        S3[("S3 bucket privat<br/>items/{itemId}.json<br/>Block Public Access, SSE-S3,<br/>Versioning")]
        CW["CloudWatch Logs<br/>/aws/lambda/items-api"]
    end
    U -- "GET / (halaman web)<br/>/items + header x-api-key" --> URL
    URL --> L
    L -- "GetObject / PutObject (IfMatch)<br/>ListObjectsV2 / DeleteObject" --> S3
    L -- "log & error" --> CW
```

**Alur request**
1. Pengguna membuka Function URL. `GET /` mengembalikan halaman web
   (tanpa data). Halaman dan API berada di alamat yang sama, jadi tidak perlu CORS.
2. Setiap request ke `/items` membawa header `x-api-key`. Lambda
   mencocokkannya dengan environment variable `API_KEY`. Jika tidak cocok, request dibalas `401`.
3. Lambda membaca dan menulis satu file JSON per alat di S3 (`items/{itemId}.json`).
4. Lambda menulis log eksekusi dan error ke CloudWatch Logs.

**Izin:** Lambda memakai IAM role `LabRole` untuk mengakses S3 dan CloudWatch Logs.

Lambda tidak menyimpan data apa pun (*stateless*). Semua data ada di S3,
sehingga fungsi bisa di-deploy ulang, diganti, atau rusak tanpa kehilangan data.

**Perubahan dari desain Week 12.** Diagram desain awal ada di
[`docs/evidence/architectureDark.png`](docs/evidence/architectureDark.png)
(versi terang: [`architecture.png`](docs/evidence/architecture.png)). Alur dasarnya tetap sama.
Yang ditambahkan di Week 14: pengecekan API key, halaman web di `GET /`, validasi input,
conditional write S3 untuk mencegah pinjam ganda, dan S3 Versioning untuk pemulihan data.

## 2. Layanan AWS yang digunakan

| Layanan | Peran | Alasan dipilih |
|---|---|---|
| AWS Lambda (Node.js) | Menjalankan seluruh logika API dan menyajikan halaman web | Bayar per request, tanpa server untuk dikelola, tersedia di sandbox |
| Lambda Function URL | Endpoint HTTPS publik ke Lambda | API Gateway diblokir di sandbox. Function URL memberi HTTPS tanpa layanan tambahan |
| Amazon S3 | Penyimpanan data (satu objek JSON per alat) | DynamoDB diblokir di sandbox. S3 tahan lama, murah, dan konsisten langsung setelah ditulis (*strong read-after-write*) |
| Amazon CloudWatch Logs | Log, error, durasi eksekusi | Otomatis untuk Lambda. Dipakai untuk deteksi saat uji kegagalan |
| AWS IAM (LabRole) | Izin Lambda mengakses S3 dan CloudWatch | IAM di Learner Lab read-only, jadi role yang tersedia dipakai |

Layanan yang **diblokir** di sandbox (bukti di [`docs/evidence/02-dynamodb-denied.png`](docs/evidence/02-dynamodb-denied.png)
dan [`03-apigw-denied.png`](docs/evidence/03-apigw-denied.png)): DynamoDB, API Gateway, ECR.

## 3. Perbandingan dengan desain referensi dan trade-off

Desain referensi dari brief: API Gateway + Lambda + DynamoDB. Sandbox AWS Academy Cloud Foundations memblokir API Gateway dan DynamoDB, sehingga dua layanan itu diganti dengan layanan sejenis.

| Fungsi | Desain referensi | Desain aktual | Alasan | Konsekuensi |
|---|---|---|---|---|
| Endpoint HTTP | Amazon API Gateway | Lambda Function URL | API Gateway tidak bisa diakses di sandbox AWS Academy | Tidak ada throttling, usage plan, API key bawaan, atau WAF. Routing dan cek API key dilakukan di kode |
| Compute | AWS Lambda | AWS Lambda (satu fungsi `items-api`) | Operasi CRUD sederhana cukup ditangani satu fungsi dengan percabangan berdasarkan method dan path | Satu fungsi memegang semua route, sehingga perlu dipecah jika kode membesar |
| Penyimpanan | Amazon DynamoDB | Amazon S3 (satu file JSON per item) | DynamoDB tidak bisa dipakai di sandbox. S3 tersedia dan cukup untuk satu entitas | S3 bukan database: tidak ada query, filter, atau transaksi. `GET /items` = 1 list + 1 baca per item |
| Log | CloudWatch Logs | CloudWatch Logs | Sesuai referensi | Tidak ada |
| Izin | IAM role khusus | `LabRole` bawaan sandbox | Sandbox tidak mengizinkan pembuatan role | Izin lebih luas dari yang dibutuhkan |

Keputusan tambahan di Week 14:

| Keputusan | Keuntungan | Yang dikorbankan |
|---|---|---|
| **Conditional write S3** (`IfMatch` + ETag) saat PUT | Mencegah dua orang meminjam alat yang sama di detik yang sama (dulu *last write wins*) | Request yang kalah harus mencoba lagi (`409`) |
| **Halaman web disajikan Lambda yang sama** | Satu origin, tidak perlu CORS, tidak perlu hosting terpisah | Halaman ikut terkena cold start Lambda |
| **API key statis** di environment variable | Mudah, cocok dengan Function URL dan halaman browser | Bukan autentikasi per pengguna (lihat [bagian 9](#9-keamanan-dan-keterbatasan)) |
| **S3 Versioning** | Item yang terhapus tidak sengaja bisa dipulihkan | Setiap versi lama ikut tersimpan. Cleanup harus menghapus semua versi |

## 4. Data entity

Item, disimpan di S3 sebagai `items/{itemId}.json`.

| Field | Tipe | Keterangan |
|---|---|---|
| itemId | String | ID unik (UUID), menjadi bagian nama file |
| itemName | String | Nama alat, 1–100 karakter |
| status | String | `AVAILABLE` atau `BORROWED` |
| borrowerName | String / null | Nama peminjam, `null` jika AVAILABLE |
| borrowerNim | String / null | NIM peminjam, `null` jika AVAILABLE |
| borrowedAt | String / null | Waktu pinjam, otomatis diisi saat meminjam, `null` jika AVAILABLE |
| dueDate | String / null | Batas pengembalian, `null` jika AVAILABLE |

Contoh:
```json
{
  "itemId": "4e9e8c5f-e8f1-4497-954b-4494ebb078f4",
  "itemName": "Arduino Uno",
  "status": "BORROWED",
  "borrowerName": "Mahasiswa Uji",
  "borrowerNim": "000000",
  "borrowedAt": "2026-12-08T08:00:00.000Z",
  "dueDate": "2026-12-12"
}
```

## 5. Daftar endpoint API

Base URL: `https://<id>.lambda-url.us-east-1.on.aws` (berubah setiap deployment).

| Method | Path | Header | Body (JSON) | Respons sukses |
|---|---|---|---|---|
| `GET` | `/` | - | - | `200` halaman web HTML |
| `POST` | `/items` | `x-api-key` | `{"itemName": "Arduino Uno"}` | `201` item baru (status `AVAILABLE`) |
| `GET` | `/items` | `x-api-key` | - | `200` daftar semua item |
| `PUT` | `/items/{itemId}` | `x-api-key` | Field yang diubah, lihat di bawah | `200` item setelah diubah |
| `DELETE` | `/items/{itemId}` | `x-api-key` | - | `204` tanpa isi |

Aturan `PUT`:
* Meminjam: `{"status":"BORROWED","borrowerName":"...","borrowerNim":"...","dueDate":"..."}`.
  Nama dan NIM wajib. `borrowedAt` otomatis diisi waktu sekarang jika tidak dikirim.
* Mengembalikan: `{"status":"AVAILABLE"}`. Data peminjam otomatis dikosongkan.
* Mengubah nama: `{"itemName":"..."}`.

Kode error:

| Kode | Arti |
|---|---|
| `400` | Body bukan JSON/objek, `itemName` kosong atau lebih dari 100 karakter, `status` bukan `AVAILABLE`/`BORROWED`, atau meminjam tanpa nama/NIM |
| `401` | Header `x-api-key` tidak ada atau salah |
| `404` | Path tidak dikenal atau item tidak ditemukan |
| `405` | Method tidak didukung untuk path tersebut |
| `409` | Item sedang dipinjam, atau baru saja diubah request lain bersamaan |
| `500` | Kesalahan server (misalnya bucket tidak ditemukan atau `API_KEY` belum diset). Detail di CloudWatch Logs |

Contoh dengan curl (Git Bash):
```bash
URL=https://<id>.lambda-url.us-east-1.on.aws
read -r -s -p "API key: " API_KEY; echo   # kunci tidak tampil di layar

# tambah alat
curl -X POST "$URL/items" -H "x-api-key: $API_KEY" \
  -H "Content-Type: application/json" -d '{"itemName":"Multimeter"}'

# pinjam alat
curl -X PUT "$URL/items/<itemId>" -H "x-api-key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"status":"BORROWED","borrowerName":"Mahasiswa Uji","borrowerNim":"000000"}'
```

## 6. Struktur repo dan dependensi

```
lambda/index.mjs       Kode Lambda: routing, validasi, akses S3, halaman web
lambda/package.json    Daftar dependensi dan metadata (ES module)
test/curl-tests.sh     Uji otomatis API (fungsional, keamanan, validasi)
docs/TESTING.md        Panduan dan hasil uji: persistensi, keamanan, gagal/pulih
docs/demo-script.md    Kerangka naskah video demo
docs/evidence/         Diagram desain Week 12 dan screenshot bukti (Week 14 di week14/)
```

| Dependensi | Versi | Keterangan |
|---|---|---|
| Node.js (runtime Lambda) | 20 atau lebih baru (as-built: 26.x) | Dipilih saat membuat fungsi |
| `@aws-sdk/client-s3` | v3 | **Sudah disediakan runtime Lambda**, tidak perlu `npm install` atau mengunggah `node_modules` |
| `node:crypto` | bawaan Node.js | `randomUUID`, hash, dan perbandingan kunci |
| `bash`, `curl` | - | Hanya untuk menjalankan `test/curl-tests.sh` (Git Bash di Windows) |

## 7. Langkah deployment

Semua langkah dilakukan manual lewat AWS Console di sandbox (region **us-east-1**).
Deployment otomatis dari GitHub tidak dipakai karena IAM di sandbox read-only dan kredensialnya
sementara. Semua resource terhapus saat sesi lab berakhir, jadi langkah ini diulang setiap sesi.

**A. Buat bucket S3**
1. S3 → *Create bucket*. Nama unik, misalnya `bucket-aga-peminjaman-serverless`.
2. *Block all public access*: **tetap dicentang** (bucket harus privat).
3. *Bucket Versioning*: **Enable** (dipakai untuk pemulihan data, lihat uji gagal/pulih B).
4. *Default encryption*: SSE-S3 (bawaan). Klik *Create bucket*.

**B. Buat fungsi Lambda**
1. Lambda → *Create function* → *Author from scratch*.
2. Nama `items-api`, runtime **Node.js 26.x** (atau versi terbaru yang tersedia).
3. *Change default execution role* → *Use an existing role* → **LabRole**.
4. *Create function*.

**C. Tempel kode**
1. Tab *Code*: hapus isi `index.mjs`, tempel seluruh isi [`lambda/index.mjs`](lambda/index.mjs).
2. Klik **Deploy**.

**D. Konfigurasi**
1. *Configuration → Environment variables → Edit*:
   * `BUCKET_NAME` = nama bucket dari langkah A
   * `API_KEY` = kunci acak baru, misalnya hasil `openssl rand -hex 16` di Git Bash.
     **Jangan pernah menulis kunci ini di repo, dokumen, atau screenshot.**
2. *Configuration → General configuration → Edit*: *Timeout* `15 sec`, memory `128 MB`
   (bawaan 3 detik terlalu ketat untuk cold start + beberapa akses S3).

**E. Buat Function URL**
1. *Configuration → Function URL → Create function URL*.
2. *Auth type*: **NONE**, invoke mode `BUFFERED`. CORS: tidak perlu diaktifkan (halaman dan API satu origin).
3. *Save*. Console otomatis membuat dua statement resource-based policy
   (`InvokeFunctionUrl` dan `InvokeFunction`). Cek di *Configuration → Permissions*.

**F. Verifikasi**
1. Buka Function URL di browser, ketik API key, tambah satu alat.
2. Jalankan uji otomatis:
   ```bash
   bash test/curl-tests.sh https://<id>.lambda-url.us-east-1.on.aws
   ```
   Skrip meminta API key tanpa menampilkannya, dan harus berakhir dengan `0 gagal`.

## 8. Pengujian

Panduan langkah demi langkah dan hasilnya ada di [`docs/TESTING.md`](docs/TESTING.md):

| Jenis uji | Cara | Bukti |
|---|---|---|
| Fungsional (CRUD, pinjam, kembalikan) | `test/curl-tests.sh` + halaman web | `docs/evidence/week14/` |
| Keamanan | Tanpa/salah API key → `401`; akses langsung objek S3 → `AccessDenied`; nama alat berisi HTML tampil sebagai teks; validasi input → `400` | idem |
| Persistensi data | Deploy ulang kode Lambda, lalu data tetap ada | idem |
| Gagal/pulih A: konfigurasi rusak | `BUCKET_NAME` salah → `500` + error di CloudWatch → diperbaiki → data utuh | idem |
| Gagal/pulih B: data terhapus | Hapus item → pulihkan dari S3 Versioning → item kembali | idem |
| Konkurensi | Dua request pinjam bersamaan → satu `200`, satu `409` | idem |

Bukti deployment awal (Week 12) ada di [`docs/evidence/`](docs/evidence/).

## 9. Keamanan dan keterbatasan

Yang diterapkan:
* **Bucket S3 privat**: Block Public Access aktif. Hanya Lambda (lewat LabRole) yang bisa membaca dan menulis.
* **Enkripsi**: HTTPS bawaan Function URL (data terenkripsi saat dikirim) dan SSE-S3 (saat disimpan).
* **API key** di header `x-api-key` untuk semua rute `/items`, termasuk `GET`, karena data memuat nama dan NIM peminjam.
  * Kunci hanya ada di environment variable Lambda, tidak di kode atau repo.
  * *Fail-closed*: jika `API_KEY` belum diset, semua request ditolak (`500`), bukan dibiarkan terbuka.
  * Dibandingkan dalam waktu konstan (`timingSafeEqual`) agar tidak bisa ditebak lewat selisih waktu respons.
  * Halaman web meminta pengguna mengetik kunci dan hanya menyimpannya di memori tab (tidak di `localStorage`).
* **Validasi input** pada semua field dan format `itemId`.
* **Perlindungan XSS**: halaman memasukkan teks dengan `textContent`, ditambah header
  `Content-Security-Policy` yang hanya mengizinkan script dan style milik halaman sendiri.
* **Pinjam ganda dicegah**: PUT memakai conditional write S3, jadi dua request bersamaan tidak bisa sama-sama lolos.
* **Tidak ada kredensial di repo**: `.gitignore` mengabaikan `.env` dan file kredensial.

Keterbatasan (diakui, bukan diabaikan):
* **API key bukan autentikasi sungguhan.** Satu kunci dipakai bersama. Tidak ada identitas
  per pengguna, tidak ada hak akses berbeda, dan siapa pun yang tahu kuncinya punya akses penuh.
  Kunci juga terlihat oleh siapa pun yang bisa membuka konfigurasi Lambda di Console.
  Solusi produksi: Amazon Cognito atau Function URL dengan auth `AWS_IAM`.
* **Tidak ada rate limiting.** Function URL publik bisa dipanggil berulang-ulang. Request
  dengan kunci salah tetap menjalankan Lambda (dan tetap dihitung biaya). API Gateway/WAF bisa mengatasi ini.
* **`LabRole` berizin luas.** Ini batasan sandbox. Di lingkungan nyata dipakai role dengan prinsip least privilege.
* **`GET /items` tidak berskala** untuk ribuan item (satu baca per item, tanpa paginasi).
* **Cold start.** Request pertama setelah idle lebih lambat (terukur Init Duration 388 ms di Week 12).
* **Memori hampir penuh.** Pemakaian tercatat 112 MB dari 128 MB. Naikkan memori jika data bertambah.
* **Tidak ada riwayat peminjaman.** Hanya status terakhir yang disimpan.
* Deployment manual lewat Console karena batasan sandbox, bukan infrastruktur sebagai kode.

## 10. Rencana pengembangan

- Menambah entitas Loan untuk mencatat riwayat peminjaman.
- Mengganti penyimpanan ke DynamoDB (atau RDS bila perlu SQL) agar bisa query dan memakai kondisi atomik bawaan.
- Menambah API Gateway dengan autentikasi per pengguna (Amazon Cognito) dan throttling.
- Memakai IAM role dengan izin minimum.
- Infrastruktur sebagai kode (AWS SAM/CloudFormation) agar deployment bisa diulang otomatis.

## 11. Langkah cleanup

Lakukan setelah semua bukti dan rekaman video selesai:
1. **Lambda** → `items-api` → *Actions → Delete*. Function URL ikut terhapus.
2. **S3** → bucket → *Empty*. Karena versioning aktif, *Empty* menghapus **semua versi
   dan delete marker** (ketik `permanently delete` untuk konfirmasi). Lalu *Delete* bucket.
3. **CloudWatch** → *Log groups* → `/aws/lambda/items-api` → *Delete*.
4. Screenshot daftar Lambda dan S3 yang sudah kosong sebagai bukti.
5. Klik **End Lab** di halaman Learner Lab.
