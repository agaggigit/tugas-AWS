# Pengujian dan Bukti Evaluasi

Dokumen ini adalah panduan uji untuk satu sesi lab sekaligus catatan hasilnya.
Semua screenshot disimpan di `docs/evidence/week14/` dengan nama sesuai nomor di bawah.

## Aturan screenshot (wajib)
* **Crop bilah atas AWS Console** (Account ID dan nama pengguna) sebelum menyimpan.
  Account ID juga muncul di address bar dan di ARN, jadi crop atau blur bagian itu juga.
* **Jangan pernah menampilkan nilai `API_KEY` maupun `ORIGIN_SECRET`.** Di halaman environment
  variables dan custom header origin CloudFront, blur nilainya. Di terminal, biarkan skrip meminta kunci secara tersembunyi.
* Pakai data palsu untuk peminjam (misalnya NIM `000123`), bukan data asli. Alamat email di SNS juga diblur.
* Rekam di jendela Incognito supaya pesan ekstensi browser tidak ikut muncul di Console.

## Persiapan
1. Deploy sesuai [README bagian 7](../README.md#7-langkah-deployment).
2. Simpan URL di variabel shell (Git Bash):
   ```bash
   URL=https://<id>.cloudfront.net
   FUNCTION_URL=https://<id>.lambda-url.us-east-1.on.aws
   read -r -s -p "API key: " API_KEY; echo; export API_KEY FUNCTION_URL
   mkdir -p docs/evidence/week14
   ```

---

## 1. Bukti deployment
| No | File | Yang ditampilkan |
|---|---|---|
| 01 | `01-s3-buckets.png` | Dua bucket (data dan frontend), keduanya *Block all public access* **On** |
| 02 | `02-s3-data-versioning.png` | Bucket data: Versioning **Enabled**, Default encryption SSE-S3 |
| 03 | `03-s3-frontend-policy.png` | Bucket frontend: bucket policy OAC (principal `cloudfront.amazonaws.com`, kondisi `AWS:SourceArn` distribusi) |
| 04 | `04-lambda-overview.png` | Fungsi `items-api`, runtime Node.js, role **LabRole** |
| 05 | `05-lambda-env-vars.png` | `BUCKET_NAME` terlihat, nilai `API_KEY` dan `ORIGIN_SECRET` **diblur** |
| 06 | `06-cloudfront-origins.png` | Dua origin: bucket frontend (OAC) dan Function URL (custom header, nilai diblur) |
| 07 | `07-cloudfront-behaviors.png` | `/items*` → Function URL (CachingDisabled, AllViewerExceptHostHeader), *Default* → S3 |
| 08 | `08-alarm-sns.png` | Alarm `ServerErrors` + topic SNS dengan subscription *Confirmed* |

## 2. Uji fungsional
| No | File | Langkah |
|---|---|---|
| 09 | `09-web-public.png` | Buka URL CloudFront: daftar alat tampil tanpa kunci. Klik **Pinjam**, isi nama/NIM palsu → status *Dipinjam*, NIM tampil `***123` |
| 10 | `10-web-admin.png` | Buka *Pengelola lab*, masukkan kunci, tambah alat, lihat tombol *Ubah nama*/*Hapus* dan NIM utuh |
| 11 | `curl-output.txt` + `11-curl-tests.png` | `bash test/curl-tests.sh "$URL" \| tee docs/evidence/week14/curl-output.txt`. Harus `0 gagal` (26 uji karena `FUNCTION_URL` diset) |
| 12 | `12-s3-objects.png` | Folder `items/` di bucket data berisi file `.json`, dan isi salah satu objek |

## 3. Uji keamanan
| No | File | Langkah | Hasil yang diharapkan |
|---|---|---|---|
| 13 | (di `curl-output.txt`) | Bagian "Keamanan" skrip: tambah/ubah nama/hapus tanpa kunci, kunci salah, Function URL langsung | `401` dan `403` |
| 14 | `14-s3-direct-access-denied.png` | Di bucket data, buka objek → salin *Object URL* → tempel di tab baru. Ulangi untuk `index.html` di bucket frontend | XML `AccessDenied` untuk keduanya: bucket tidak publik, hanya bisa lewat Lambda/CloudFront |
| 15 | `15-function-url-direct.png` | Buka Function URL + `/items` langsung di browser | `{"message":"Akses harus melalui CloudFront"}` |
| 16 | `16-xss-rendered-as-text.png` | Sebagai pengelola, tambah alat bernama `<img src=x onerror=alert(1)>` | Tampil sebagai teks biasa, tidak ada popup |
| 17 | `17-security-headers.png` | DevTools → *Network* → request dokumen `/` → *Response Headers* | `strict-transport-security`, `x-frame-options`, `x-content-type-options` dari CloudFront. CSP ada di `<meta>` halaman |

Validasi input (`400`/`404`/`405`) tercakup di bagian "Validasi input" pada `curl-output.txt`.

## 4. Uji persistensi data
Tujuan: membuktikan data tidak hilang saat kode Lambda diganti, karena data ada di S3, bukan di Lambda.

1. Pastikan ada minimal 2 alat. Jalankan:
   ```bash
   curl -s -H "x-api-key: $API_KEY" "$URL/items" | tee docs/evidence/week14/persist-before.json
   ```
2. Di Lambda, tambahkan satu baris komentar di kode (misalnya `// redeploy`) lalu **Deploy**.
   Tunggu beberapa detik supaya request berikutnya memakai instance baru (cold start).
3. Jalankan lagi:
   ```bash
   curl -s -H "x-api-key: $API_KEY" "$URL/items" | tee docs/evidence/week14/persist-after.json
   diff <(tr -d '\n' < docs/evidence/week14/persist-before.json) \
        <(tr -d '\n' < docs/evidence/week14/persist-after.json) && echo "DATA SAMA"
   ```
4. Screenshot `18-persistence.png`: terminal yang menampilkan `DATA SAMA`, dan
   `19-persistence-cold-start.png`: CloudWatch log stream baru dengan baris `Init Duration` (bukti instance baru).

## 5. Uji gagal/pulih A: konfigurasi rusak
Skenario: operator salah mengetik nama bucket saat mengubah konfigurasi.

| Langkah | Tindakan | Bukti |
|---|---|---|
| 1 | Catat kondisi awal: `curl -s -H "x-api-key: $API_KEY" "$URL/items" > docs/evidence/week14/failA-before.json` | |
| 2 | Ubah env var `BUCKET_NAME` menjadi `bucket-yang-tidak-ada-xyz` → *Save* | `20-failA-env-broken.png` |
| 3 | `curl -s -w "\nHTTP %{http_code}\n" "$URL/items"`, dan buka halaman web | `21-failA-http-500.png` (`HTTP 500`, pesan generik tanpa detail internal; halaman menampilkan "Gagal memuat data") |
| 4 | CloudWatch → log group `/aws/lambda/items-api` → stream terbaru | `22-failA-cloudwatch-error.png` (`NoSuchBucket`) |
| 5 | Tunggu 1–2 menit: alarm berubah ke *In alarm* dan email SNS masuk | `23-failA-alarm-email.png` (status alarm + email, alamat diblur) |
| 6 | Kembalikan `BUCKET_NAME` ke nama yang benar → *Save* | |
| 7 | `curl -s -H "x-api-key: $API_KEY" "$URL/items" > docs/evidence/week14/failA-after.json` lalu bandingkan dengan `diff` seperti di bagian 4. Alarm kembali *OK* setelah beberapa menit | `24-failA-recovered.png` (`HTTP 200` + `DATA SAMA`) |

Penjelasan: Lambda gagal, tetapi data di S3 tidak tersentuh. API tidak membocorkan
detail error ke pengguna (hanya "Internal server error"). Detailnya tercatat di CloudWatch,
dan operator diberi tahu lewat email tanpa harus memantau log. Pemulihan = memperbaiki konfigurasi, tanpa memulihkan data.

## 6. Uji gagal/pulih B: data terhapus tidak sengaja
Skenario: pengelola menghapus alat yang seharusnya tidak dihapus.

| Langkah | Tindakan | Bukti |
|---|---|---|
| 1 | Pilih satu alat, catat `itemId`-nya | |
| 2 | Hapus lewat halaman (mode pengelola) atau `curl -s -o /dev/null -w "%{http_code}\n" -X DELETE -H "x-api-key: $API_KEY" "$URL/items/<itemId>"` → `204`. Alat hilang dari daftar | `25-failB-deleted.png` |
| 3 | S3 → bucket data → folder `items/` → aktifkan **Show versions**. Terlihat *Delete marker* di atas versi lama | `26-failB-versions.png` |
| 4 | Centang **delete marker** (bukan versi datanya) → *Delete* → konfirmasi | |
| 5 | Muat ulang halaman / `GET /items`: alat kembali dengan data yang sama | `27-failB-restored.png` |

Penjelasan: dengan versioning, `DeleteObject` tidak benar-benar menghapus data. S3 hanya
menaruh *delete marker*. Menghapus marker itu membuat versi lama kembali menjadi versi terkini.

## 7. Uji konkurensi (pinjam ganda)
Dua request pinjam dikirim bersamaan untuk alat yang sama (status `AVAILABLE`), tanpa kunci (sebagai publik):
```bash
ID=<itemId alat yang AVAILABLE>
for who in 1 2; do
  curl -s -w "  HTTP %{http_code}\n" -X PUT "$URL/items/$ID" \
    -H "Content-Type: application/json" \
    -d "{\"status\":\"BORROWED\",\"borrowerName\":\"Peminjam $who\",\"borrowerNim\":\"00000$who\"}" &
done; wait
```
Hasil yang diharapkan: tepat satu `HTTP 200` dan satu `HTTP 409`. Screenshot `28-concurrency.png`.

Catatan jujur: kalau request kedua tiba setelah yang pertama selesai, `409` datang dari
cek status biasa ("Item sedang dipinjam"). Kalau keduanya benar-benar bersamaan, `409`
datang dari conditional write S3 ("Item baru saja diubah request lain"). Keduanya mencegah
pinjam ganda. Pesan yang muncul dicatat di bagian hasil di bawah.

## 8. Cleanup
| No | File | Yang ditampilkan |
|---|---|---|
| 29 | `29-cleanup-cloudfront.png` | Daftar distribusi CloudFront kosong |
| 30 | `30-cleanup-lambda.png` | Daftar fungsi Lambda tanpa `items-api` |
| 31 | `31-cleanup-s3.png` | Daftar bucket tanpa bucket proyek |

---

## Hasil (diisi setelah sesi lab)
| Uji | Hasil | Catatan |
|---|---|---|
| Fungsional (skrip curl) | Lulus | 26 lulus, 0 gagal (`curl-output.txt`, `11-curl-tests.png`). Halaman web: pinjam/kembalikan publik, NIM tampil `***123`, mode pengelola menambah alat |
| Keamanan | Lulus | Tanpa kunci / kunci salah → `401`. Function URL langsung → `403` "Akses harus melalui CloudFront". URL objek kedua bucket → `403 AccessDenied` (`s3-direct-access.txt`). Nama `<img onerror>` tampil sebagai teks, tanpa popup. Header HSTS, X-Frame-Options, X-Content-Type-Options dari CloudFront, CSP di `<meta>` (diambil dengan `curl -I`, `security-headers.txt`) |
| Persistensi | Lulus | Setelah Deploy ulang kode: `DATA SAMA`, log stream baru dengan `Init Duration: 330.97 ms` |
| Gagal/pulih A | Lulus | `BUCKET_NAME` salah → `HTTP 500` "Internal server error", halaman "Gagal memuat data", `NoSuchBucket` di CloudWatch, alarm *In alarm* dan email SNS masuk (14.12 WIB). Setelah diperbaiki: `HTTP 200` + `DATA SAMA` |
| Gagal/pulih B | Lulus | `DELETE` → `204`, alat hilang. Delete marker dihapus di S3 (Show versions), alat kembali dengan data yang sama |
| Konkurensi | Lulus | `HTTP 200` + `HTTP 409`. Pesan 409 yang muncul: "Item baru saja diubah request lain, coba lagi" (conditional write S3) |
| Cleanup | Selesai | Distribusi CloudFront + OAC, Lambda `items-api` + log group, kedua bucket (bucket data termasuk semua versi dan delete marker), alarm, topic SNS dan subscription dihapus (`29`–`31`). Distribusi dan fungsi Lambda yang tersisa di daftar milik infrastruktur lab (VS Code), bukan proyek ini |

Sesi lab 8 Des 2026 (arsitektur CloudFront). Catatan: bukti 14 dan 17 diambil dari output `curl` karena halaman XML S3 dan DevTools tidak bisa di-screenshot dengan rapi oleh alat yang dipakai; perilakunya sama dengan di browser.

Sesi lab berakhir dan semua resource terhapus sebelum video direkam. Deployment diulang di sesi berikutnya
(8 Des 2026) dengan nama resource dan konfigurasi yang sama, lalu video direkam dari deployment ulang itu.
Domain CloudFront dan Function URL berbeda dari yang terlihat di bukti 01–28 karena keduanya dibuat ulang.
Pemeriksaan setelah deploy ulang: halaman `200`, `GET /items` `200`, `POST` tanpa kunci `401`,
Function URL langsung `403`, objek S3 langsung `403`.

Gladi pertama (8 Des 2026, arsitektur lama tanpa CloudFront): skrip curl 18/18 lulus di AWS,
uji konkurensi menghasilkan `200` + `409` ("Item sedang dipinjam").

## Uji lokal sebelum deploy
Sebelum sesi lab, kode diuji di laptop dengan S3 tiruan (in-memory) dan server lokal yang meniru
CloudFront (file statis dari `frontend/`, `/items` diteruskan ke handler Lambda dengan header asal):
* 44 kasus unit, termasuk peran publik/pengelola, penyamaran NIM, header asal salah → `403`,
  fail-closed tanpa `API_KEY`, bucket salah → `500`, dan dua PUT bersamaan → `200` + `409`.
* `test/curl-tests.sh`: 25/25 lulus.
* Halaman web di browser: pinjam, kembalikan, masuk pengelola (kunci salah ditolak), tambah, ubah nama,
  hapus, nama XSS tampil sebagai teks, tanpa pelanggaran CSP di Console.

Uji lokal tidak menggantikan uji di AWS. Bukti resmi tetap dari sesi lab di atas.
