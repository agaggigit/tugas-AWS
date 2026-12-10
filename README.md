# Sistem Peminjaman Alat Kampus Serverless

* Nama: Muhammad Affandi Argya Bagaskara
* NIM: 24/538984/TK/59778
* Mata kuliah: Komputasi Awan, tugas akhir (Week 14)
* Video demo (5 menit): https://drive.google.com/file/d/10_L8Z3utqKAm0E7ConlAp4iWUPb2mzq5/view?usp=sharing

## Latar Belakang

Pencatatan peminjaman alat di kampus umumnya masih bergantung pada koordinasi dan jam layanan, sehingga tidak bisa dilakukan kapan saja. Proyek ini menyediakan aplikasi web dan API agar **mahasiswa bisa melihat ketersediaan, meminjam, dan mengembalikan alat kapan saja tanpa menunggu admin**, sementara **pengelola lab** mengatur daftar alat. Seluruhnya berjalan serverless di AWS Learner Lab: **Amazon CloudFront** sebagai pintu masuk, **Amazon S3** untuk frontend statis dan data, **AWS Lambda** untuk API, serta **CloudWatch + SNS** untuk monitoring.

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

![Diagram arsitektur as-built](docs/architecture-as-built.png)

Versi teks diagram yang sama (Mermaid):

```mermaid
flowchart LR
    U["Pengguna<br/>(browser / curl)"]
    subgraph AWS["AWS Learner Lab, region us-east-1"]
        CF["CloudFront<br/>HTTPS, satu domain"]
        FE[("S3 bucket frontend (privat)<br/>index.html, app.js, style.css")]
        URL["Lambda Function URL<br/>auth NONE"]
        L["Lambda: items-api<br/>Node.js, role LabRole<br/>env: BUCKET_NAME, API_KEY, ORIGIN_SECRET"]
        S3[("S3 bucket data (privat)<br/>items/{itemId}.json<br/>SSE-S3, Versioning")]
        CW["CloudWatch Logs<br/>+ metric filter ERROR"]
        AL["CloudWatch Alarm"]
        SNS["SNS topic<br/>(email)"]
    end
    U -- "HTTPS" --> CF
    CF -- "/* (OAC)" --> FE
    CF -- "/items* + header x-origin-verify" --> URL
    URL --> L
    L -- "GetObject / PutObject (IfMatch)<br/>ListObjectsV2 / DeleteObject" --> S3
    L -- "log & error" --> CW
    CW --> AL --> SNS
```

**Alur request**
1. Pengguna membuka domain CloudFront (`https://xxxx.cloudfront.net`).
2. Request selain `/items*` diambil CloudFront dari **bucket frontend** lewat
   *Origin Access Control* (OAC). Bucket tetap privat: hanya distribusi CloudFront ini yang boleh membaca.
3. Request `/items*` diteruskan ke **Lambda Function URL** tanpa cache. CloudFront menambahkan
   header rahasia `x-origin-verify`, dan Lambda menolak (`403`) request yang tidak membawanya,
   jadi Function URL tidak bisa dipakai langsung untuk melewati CloudFront.
4. Lambda menentukan peran: **publik** (tanpa kunci) boleh melihat daftar, meminjam, dan
   mengembalikan; **pengelola** (header `x-api-key` cocok dengan env `API_KEY`) boleh juga
   menambah, mengganti nama, dan menghapus alat.
5. Lambda membaca dan menulis satu file JSON per alat di **bucket data**.
6. Lambda menulis log ke CloudWatch Logs. Setiap error (`console.error`) dihitung oleh
   metric filter. Jika ada error, CloudWatch Alarm mengirim email lewat SNS.

Halaman dan API berada di domain yang sama, sehingga **tidak perlu CORS**.
Lambda tidak menyimpan data (*stateless*): fungsi bisa di-deploy ulang atau rusak tanpa kehilangan data.

**Izin:** Lambda memakai `LabRole` untuk S3 dan CloudWatch Logs. CloudFront membaca bucket
frontend lewat bucket policy OAC (bukan IAM role, jadi bisa dibuat di sandbox).

**Perubahan dari desain Week 12.** Diagram desain awal ada di
[`docs/evidence/architectureDark.png`](docs/evidence/architectureDark.png)
(versi terang: [`architecture.png`](docs/evidence/architecture.png)). Inti Lambda + S3 tetap sama.
Yang ditambahkan di Week 14:
* CloudFront sebagai pintu masuk, frontend statis di bucket S3 terpisah (OAC), dan cek header asal di Lambda.
* Dua peran: publik (pinjam/kembalikan) dan pengelola (API key), NIM disamarkan untuk publik.
* Validasi input, conditional write S3 untuk mencegah pinjam ganda, S3 Versioning untuk pemulihan data.
* CloudWatch metric filter + Alarm + SNS untuk notifikasi error.

## 2. Layanan AWS yang digunakan

| Layanan | Peran | Alasan dipilih |
|---|---|---|
| Amazon CloudFront | Pintu masuk HTTPS tunggal: menyajikan frontend (dengan cache di edge) dan meneruskan `/items*` ke Lambda | Tersedia di sandbox. Memisahkan frontend dari API tanpa CORS, dan memungkinkan bucket tetap privat |
| Amazon S3 (bucket frontend) | Menyimpan `index.html`, `app.js`, `style.css` | Hosting statis paling murah. Dibaca CloudFront lewat OAC, tidak dibuka publik |
| AWS Lambda (Node.js) | Seluruh logika API: routing, peran, validasi, akses data | Bayar per request, tanpa server untuk dikelola |
| Lambda Function URL | Endpoint HTTPS Lambda yang menjadi origin CloudFront | API Gateway diblokir di sandbox |
| Amazon S3 (bucket data) | Penyimpanan data, satu objek JSON per alat | DynamoDB diblokir di sandbox. S3 tahan lama dan konsisten langsung setelah ditulis (*strong read-after-write*) |
| Amazon CloudWatch | Logs, metric filter error, Alarm | Otomatis untuk Lambda. Dipakai untuk deteksi kegagalan |
| Amazon SNS | Mengirim email saat Alarm berbunyi | Notifikasi tanpa server tambahan |
| AWS IAM (LabRole) | Izin Lambda mengakses S3 dan CloudWatch | IAM di Learner Lab read-only, jadi role yang tersedia dipakai |

Layanan yang **diblokir** di sandbox (bukti di [`docs/evidence/02-dynamodb-denied.png`](docs/evidence/02-dynamodb-denied.png)
dan [`03-apigw-denied.png`](docs/evidence/03-apigw-denied.png)): DynamoDB, API Gateway, ECR.

## 3. Perbandingan dengan desain referensi dan trade-off

Desain referensi dari brief: API Gateway + Lambda + DynamoDB. Sandbox AWS Academy Cloud Foundations memblokir API Gateway dan DynamoDB, sehingga dua layanan itu diganti dengan layanan sejenis.

| Fungsi | Desain referensi | Desain aktual | Alasan | Konsekuensi |
|---|---|---|---|---|
| Endpoint HTTP | Amazon API Gateway | CloudFront + Lambda Function URL | API Gateway tidak bisa diakses di sandbox | Tidak ada throttling, usage plan, atau autentikasi bawaan. Routing dan cek peran dilakukan di kode |
| Frontend | (tidak ada) | S3 privat + CloudFront (OAC) | Pola resmi AWS untuk situs statis tanpa membuka bucket ke publik | Setiap ubah frontend perlu unggah ulang + *invalidation* cache |
| Compute | AWS Lambda | AWS Lambda (satu fungsi `items-api`) | Empat endpoint CRUD cukup ditangani satu fungsi. Tanpa API Gateway, memecah per route berarti satu URL per fungsi | Satu fungsi memegang semua route, perlu dipecah jika kode membesar |
| Penyimpanan | Amazon DynamoDB | Amazon S3 (satu file JSON per item) | DynamoDB tidak bisa dipakai. S3 cukup untuk satu entitas | Tidak ada query atau filter. `GET /items` = 1 list + 1 baca per item |
| Monitoring | CloudWatch Logs | CloudWatch Logs + metric filter + Alarm + SNS | Error perlu diketahui tanpa membuka log terus-menerus | Notifikasi lewat email, perlu konfirmasi langganan |
| Izin | IAM role khusus | `LabRole` bawaan sandbox | Sandbox tidak mengizinkan pembuatan role | Izin lebih luas dari yang dibutuhkan |

Keputusan tambahan di Week 14:

| Keputusan | Keuntungan | Yang dikorbankan |
|---|---|---|
| **Pinjam/kembalikan terbuka untuk publik, kelola alat butuh API key** | Sesuai use case: mahasiswa bisa meminjam kapan saja tanpa admin. Aksi yang merusak (tambah/hapus) dilindungi | Tidak ada identitas per mahasiswa (lihat [bagian 9](#9-keamanan-dan-keterbatasan)) |
| **Header rahasia CloudFront → Lambda** (`x-origin-verify`) | Function URL tidak bisa dipanggil langsung, semua lalu lintas lewat CloudFront | Rahasia bersama yang harus sama di CloudFront dan Lambda. Alternatif OAC untuk Lambda tidak dipakai karena mewajibkan klien mengirim hash body di setiap POST/PUT |
| **Conditional write S3** (`IfMatch` + ETag) | Mencegah dua orang meminjam alat yang sama di detik yang sama (dulu *last write wins*) | Request yang kalah harus mencoba lagi (`409`) |
| **NIM disamarkan untuk publik** | Daftar alat bisa publik tanpa membocorkan NIM lengkap | Pengelola harus masuk untuk melihat NIM utuh |
| **S3 Versioning** pada bucket data | Item yang terhapus tidak sengaja bisa dipulihkan | Setiap versi lama ikut tersimpan. Cleanup harus menghapus semua versi |

## 4. Data entity

Item, disimpan di bucket data sebagai `items/{itemId}.json`.

| Field | Tipe | Keterangan |
|---|---|---|
| itemId | String | ID unik (UUID), menjadi bagian nama file |
| itemName | String | Nama alat, 1–100 karakter |
| status | String | `AVAILABLE` atau `BORROWED` |
| borrowerName | String / null | Nama peminjam, `null` jika AVAILABLE |
| borrowerNim | String / null | NIM peminjam, `null` jika AVAILABLE. Publik hanya melihat 3 karakter terakhir |
| borrowedAt | String / null | Waktu pinjam, diisi server, `null` jika AVAILABLE |
| dueDate | String / null | Batas pengembalian (`YYYY-MM-DD`), `null` jika AVAILABLE |

Contoh:
```json
{
  "itemId": "4e9e8c5f-e8f1-4497-954b-4494ebb078f4",
  "itemName": "Arduino Uno",
  "status": "BORROWED",
  "borrowerName": "Mahasiswa Uji",
  "borrowerNim": "000123",
  "borrowedAt": "2026-12-08T08:00:00.000Z",
  "dueDate": "2026-12-12"
}
```

## 5. Daftar endpoint API

Base URL: `https://<id>.cloudfront.net` (berubah setiap deployment).

| Method | Path | Siapa | Body (JSON) | Respons sukses |
|---|---|---|---|---|
| `GET` | `/items` | Publik | - | `200` daftar item (NIM disamarkan, utuh untuk pengelola) |
| `PUT` | `/items/{itemId}` | Publik | Pinjam atau kembalikan, lihat di bawah | `200` item setelah diubah |
| `POST` | `/items` | Pengelola | `{"itemName": "Arduino Uno"}` | `201` item baru (status `AVAILABLE`) |
| `PUT` | `/items/{itemId}` | Pengelola | `{"itemName": "..."}` | `200` item setelah diubah |
| `DELETE` | `/items/{itemId}` | Pengelola | - | `204` tanpa isi |

"Pengelola" = mengirim header `x-api-key` yang benar. Kunci yang salah selalu ditolak `401`,
juga di endpoint publik. Halaman web (`/`, `app.js`, `style.css`) disajikan CloudFront dari S3.

Aturan `PUT`:
* Meminjam: `{"status":"BORROWED","borrowerName":"...","borrowerNim":"...","dueDate":"YYYY-MM-DD"}`.
  Nama dan NIM wajib, `dueDate` opsional. `borrowedAt` selalu diisi server.
* Mengembalikan: `{"status":"AVAILABLE"}`. Data peminjam otomatis dikosongkan.
* Mengubah nama (pengelola): `{"itemName":"..."}`.

Kode error:

| Kode | Arti |
|---|---|
| `400` | Body bukan JSON/objek, `itemName` kosong atau lebih dari 100 karakter, `status` tidak dikenal, meminjam tanpa nama/NIM, `dueDate` bukan `YYYY-MM-DD`, atau PUT tanpa `status`/`itemName` |
| `401` | Aksi pengelola tanpa kunci, atau `x-api-key` salah |
| `403` | Function URL dipanggil langsung, tanpa lewat CloudFront |
| `404` | Path tidak dikenal atau item tidak ditemukan |
| `405` | Method tidak didukung untuk path tersebut |
| `409` | Meminjam alat yang sedang dipinjam, mengembalikan alat yang tidak dipinjam, atau diubah request lain bersamaan |
| `500` | Kesalahan server (misalnya bucket tidak ditemukan atau `API_KEY` belum diset). Detail di CloudWatch Logs |

Contoh dengan curl (Git Bash):
```bash
URL=https://<id>.cloudfront.net

# publik: lihat dan pinjam
curl "$URL/items"
curl -X PUT "$URL/items/<itemId>" -H "Content-Type: application/json" \
  -d '{"status":"BORROWED","borrowerName":"Mahasiswa Uji","borrowerNim":"000123"}'

# pengelola: tambah alat
read -r -s -p "API key: " API_KEY; echo   # kunci tidak tampil di layar
curl -X POST "$URL/items" -H "x-api-key: $API_KEY" \
  -H "Content-Type: application/json" -d '{"itemName":"Multimeter"}'
```

## 6. Struktur repo dan dependensi

```
frontend/index.html    Halaman web (CSP lewat meta tag)
frontend/app.js        Logika halaman: daftar, pinjam, kembalikan, mode pengelola
frontend/style.css     Tampilan
lambda/index.mjs       Kode Lambda: cek asal, peran, validasi, akses S3
lambda/package.json    Daftar dependensi dan metadata (ES module)
test/curl-tests.sh     Uji otomatis lewat CloudFront (fungsional, peran, keamanan, validasi)
docs/TESTING.md        Panduan dan hasil uji: persistensi, keamanan, gagal/pulih
docs/demo-script.md    Kerangka naskah video demo
docs/architecture-as-built.png  Diagram arsitektur akhir
docs/evidence/         Diagram desain Week 12 dan screenshot bukti (Week 14 di week14/)
```

| Dependensi | Versi | Keterangan |
|---|---|---|
| Node.js (runtime Lambda) | 20 atau lebih baru (as-built: 26.x) | Dipilih saat membuat fungsi |
| `@aws-sdk/client-s3` | v3 | **Sudah disediakan runtime Lambda**, tidak perlu `npm install` atau mengunggah `node_modules` |
| `node:crypto` | bawaan Node.js | `randomUUID`, hash, dan perbandingan rahasia |
| Frontend | HTML/CSS/JS biasa | Tanpa framework dan tanpa proses build |
| `bash`, `curl`, `openssl` | - | Untuk `test/curl-tests.sh` dan membuat kunci acak (Git Bash di Windows) |

## 7. Langkah deployment

Semua langkah dilakukan manual lewat AWS Console di sandbox (region **us-east-1**).
Semua resource terhapus saat sesi lab berakhir, jadi langkah ini diulang setiap sesi (±30 menit,
sebagian besar menunggu CloudFront aktif).

Siapkan dua rahasia acak di Git Bash, simpan sementara di Notepad (**jangan** di folder repo):
```bash
openssl rand -hex 16   # untuk API_KEY (kunci pengelola)
openssl rand -hex 16   # untuk ORIGIN_SECRET (header CloudFront -> Lambda)
```

**A. Bucket data**
1. S3 → *Create bucket*. Nama unik, misalnya `aga-peminjaman-data`.
2. *Block all public access*: **tetap dicentang**. *Bucket Versioning*: **Enable**. Encryption: SSE-S3 (bawaan).

**B. Fungsi Lambda**
1. Lambda → *Create function* → *Author from scratch*. Nama `items-api`, runtime **Node.js** terbaru.
2. *Change default execution role* → *Use an existing role* → **LabRole** → *Create function*.
3. Tab *Code*: ganti isi `index.mjs` dengan [`lambda/index.mjs`](lambda/index.mjs) → **Deploy**.
   (PowerShell: `Get-Content lambda\index.mjs -Raw | Set-Clipboard` untuk menyalin.)
4. *Configuration → Environment variables*: `BUCKET_NAME` (bucket data), `API_KEY`, `ORIGIN_SECRET`.
5. *Configuration → General configuration*: *Timeout* `15 sec`, memory `128 MB`.
6. *Configuration → Function URL → Create*: *Auth type* **NONE**, invoke mode `BUFFERED`, CORS tidak dicentang.
   Salin domainnya (`xxxx.lambda-url.us-east-1.on.aws`).

**C. Bucket frontend**
1. S3 → *Create bucket*, misalnya `aga-peminjaman-web`. *Block all public access* **tetap dicentang**.
   Versioning tidak perlu. **Jangan** aktifkan *Static website hosting*.
2. *Upload* tiga file dari folder [`frontend/`](frontend/): `index.html`, `app.js`, `style.css` (di root bucket).

**D. Distribusi CloudFront**
1. CloudFront → *Create distribution*. Jika diminta memilih paket, pilih *Pay as you go*.
2. Origin pertama: bucket frontend (`aga-peminjaman-web.s3.us-east-1.amazonaws.com`).
   *Origin access*: **Origin access control settings** → buat OAC baru (bawaan) → izinkan Console
   memperbarui bucket policy, atau salin policy yang diberikan ke bucket frontend
   (*Permissions → Bucket policy*).
3. *Default cache behavior*: *Viewer protocol policy* **Redirect HTTP to HTTPS**,
   *Cache policy* `CachingOptimized`, *Response headers policy* `SecurityHeadersPolicy`.
4. *Web Application Firewall*: jangan aktifkan. *Default root object*: `index.html`. → *Create distribution*.
5. Tab *Origins → Create origin*: *Origin domain* = domain Function URL (tanpa `https://` dan `/`),
   *Protocol* **HTTPS only**. *Add custom header*: nama `x-origin-verify`, nilai = `ORIGIN_SECRET`.
6. Tab *Behaviors → Create behavior*:
   * *Path pattern* `/items*`, *Origin* = origin Function URL
   * *Viewer protocol policy* **Redirect HTTP to HTTPS**
   * *Allowed HTTP methods* **GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE**
   * *Cache policy* **CachingDisabled** (data selalu terbaru)
   * *Origin request policy* **AllViewerExceptHostHeader** (meneruskan `x-api-key` dan body,
     tetapi tidak meneruskan header `Host`, yang akan membuat Function URL menolak request)
7. Tunggu *Last modified* berubah dari *Deploying* menjadi tanggal (5–10 menit).
   Jika frontend diubah kemudian: unggah ulang file, lalu *Invalidations → Create* `/*`.

**E. Monitoring dan notifikasi**
1. SNS → *Topics → Create topic* → *Standard*, nama `items-api-alerts`.
   *Create subscription* → protokol *Email* → alamat email → buka email dan klik **Confirm subscription**.
2. Panggil API sekali (buka halaman) supaya log group `/aws/lambda/items-api` terbentuk.
3. CloudWatch → *Log groups* → `/aws/lambda/items-api` → *Metric filters → Create metric filter*:
   pattern `ERROR`, namespace `ItemsApi`, metric name `ServerErrors`, metric value `1`, default value `0`.
4. Pilih metric filter itu → *Create alarm*: statistik *Sum*, periode *1 minute*,
   kondisi **>= 1**, *Treat missing data* = *not breaching*, notifikasi ke topic `items-api-alerts`.

**F. Verifikasi**
1. Buka `https://<id>.cloudfront.net`: daftar alat tampil. Buka *Pengelola lab*, masukkan `API_KEY`, tambah satu alat, lalu pinjam dan kembalikan.
2. Jalankan uji otomatis (harus berakhir dengan `0 gagal`):
   ```bash
   FUNCTION_URL=https://<id>.lambda-url.us-east-1.on.aws \
     bash test/curl-tests.sh https://<id>.cloudfront.net
   ```

## 8. Pengujian

Panduan langkah demi langkah dan hasilnya ada di [`docs/TESTING.md`](docs/TESTING.md):

| Jenis uji | Cara | Bukti |
|---|---|---|
| Fungsional (CRUD, pinjam, kembalikan) | `test/curl-tests.sh` + halaman web | `docs/evidence/week14/` |
| Keamanan | Aksi pengelola tanpa/salah kunci → `401`; Function URL langsung → `403`; URL objek S3 → `AccessDenied`; NIM disamarkan; nama alat berisi HTML tampil sebagai teks; validasi input → `400` | idem |
| Persistensi data | Deploy ulang kode Lambda, data tetap ada | idem |
| Gagal/pulih A: konfigurasi rusak | `BUCKET_NAME` salah → `500` → error di CloudWatch → **email Alarm** → diperbaiki → data utuh | idem |
| Gagal/pulih B: data terhapus | Hapus item → pulihkan dari S3 Versioning → item kembali | idem |
| Konkurensi | Dua request pinjam bersamaan → satu `200`, satu `409` | idem |

Sebelum sesi lab, kode juga diuji di laptop dengan S3 tiruan dan server lokal yang meniru
CloudFront (lihat bagian akhir `docs/TESTING.md`). Bukti deployment Week 12 ada di [`docs/evidence/`](docs/evidence/).

## 9. Keamanan dan keterbatasan

Yang diterapkan:
* **Kedua bucket privat** (Block Public Access aktif).
  * Bucket data hanya bisa diakses Lambda lewat LabRole. Bucket ini menyimpan nama dan NIM, jadi jika dibuka publik siapa pun bisa membaca semua data dan melewati seluruh aturan di Lambda.
  * Bucket frontend hanya bisa dibaca distribusi CloudFront ini (OAC + bucket policy).
* **Satu pintu masuk.** Lambda menolak request tanpa header `x-origin-verify` yang benar (`403`).
* **Dua peran.**
  * Publik hanya bisa melihat, meminjam, dan mengembalikan.
  * Tambah, ganti nama, dan hapus alat membutuhkan API key pengelola:
    * Kunci hanya ada di environment variable Lambda, tidak di kode atau repo.
    * *Fail-closed*: jika `API_KEY` belum diset, aksi pengelola ditolak (`500`), bukan dibiarkan terbuka.
    * Dibandingkan dalam waktu konstan (`timingSafeEqual`).
    * Halaman meminta pengelola mengetik kunci dan hanya menyimpannya di memori tab (tidak di `localStorage`).
* **Privasi.** NIM disamarkan (`***123`) untuk publik. `borrowedAt` diisi server, bukan klien.
* **Enkripsi.** HTTPS dari pengguna ke CloudFront dan dari CloudFront ke Lambda. SSE-S3 untuk data yang disimpan.
* **Validasi input** pada semua field dan format `itemId`.
* **Perlindungan XSS.**
  * Teks dimasukkan dengan `textContent`.
  * CSP hanya mengizinkan script, style, dan fetch dari domain sendiri.
  * `SecurityHeadersPolicy` CloudFront menambah HSTS, `X-Frame-Options`, dan `nosniff`.
* **Pinjam ganda dicegah** dengan conditional write S3.
* **Tidak ada kredensial di repo.** `.gitignore` mengabaikan `.env` dan file kredensial.

Keterbatasan (diakui, bukan diabaikan):
* **Tidak ada identitas per mahasiswa.** Siapa pun bisa meminjam atas nama palsu atau
  mengembalikan alat yang dipinjam orang lain. Ini konsekuensi dari "pinjam kapan saja tanpa admin" tanpa sistem login.
  Solusi produksi: login SSO kampus atau Amazon Cognito, lalu nama/NIM diambil dari token, bukan diketik.
* **API key pengelola bukan autentikasi sungguhan.** Satu kunci dipakai bersama tanpa identitas per pengelola,
  dan terlihat oleh siapa pun yang bisa membuka konfigurasi Lambda.
* **`ORIGIN_SECRET` adalah rahasia bersama.** Siapa pun yang mengetahuinya bisa memanggil Function URL langsung.
* **Tidak ada rate limiting.** AWS WAF dan API Gateway tidak tersedia di sandbox, sehingga request berulang tetap menjalankan Lambda.
* **`LabRole` berizin luas.** Ini batasan sandbox. Di lingkungan nyata dipakai role dengan prinsip least privilege.
* **`GET /items` tidak berskala** untuk ribuan item (satu baca per item, tanpa paginasi).
* **Cold start.** Request pertama setelah idle lebih lambat (terukur Init Duration 388 ms di Week 12 dan 331 ms di Week 14).
* **Tidak ada riwayat peminjaman.** Hanya status terakhir yang disimpan.
* Deployment manual lewat Console, belum infrastruktur sebagai kode.

## 10. Rencana pengembangan

- Login mahasiswa (SSO kampus / Amazon Cognito) agar peminjam terverifikasi dan bisa mengembalikan hanya alat miliknya.
- Menambah entitas Loan untuk mencatat riwayat peminjaman, serta pengingat jatuh tempo lewat SNS.
- Mengganti penyimpanan ke DynamoDB agar bisa query dan memakai kondisi atomik bawaan.
- API Gateway atau AWS WAF untuk throttling, dan IAM role dengan izin minimum.
- Infrastruktur sebagai kode (CloudFormation tersedia di sandbox) agar deployment tiap sesi otomatis.

## 11. Langkah cleanup

Lakukan setelah semua bukti dan rekaman video selesai:
1. **CloudFront** → distribusi → *Disable*, tunggu selesai (beberapa menit), lalu *Delete*.
   Hapus juga OAC-nya di *Origin access*.
2. **Lambda** → `items-api` → *Actions → Delete*. Function URL ikut terhapus.
3. **S3** → kedua bucket → *Empty* lalu *Delete*. Untuk bucket data (versioning aktif), *Empty*
   menghapus **semua versi dan delete marker** (ketik `permanently delete`).
4. **CloudWatch** → *Alarms* → hapus alarm. *Log groups* → `/aws/lambda/items-api` → *Delete* (metric filter ikut terhapus).
5. **SNS** → hapus subscription dan topic `items-api-alerts`.
6. Screenshot daftar CloudFront, Lambda, dan S3 yang sudah kosong sebagai bukti.
7. Klik **End Lab** di halaman Learner Lab.
