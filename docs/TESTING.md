# Pengujian dan Bukti Evaluasi

Dokumen ini adalah panduan uji untuk satu sesi lab sekaligus catatan hasilnya.
Semua screenshot disimpan di `docs/evidence/week14/` dengan nama sesuai nomor di bawah.

## Aturan screenshot (wajib)
* **Crop bilah atas AWS Console** (Account ID dan nama pengguna) sebelum menyimpan.
  Account ID juga muncul di address bar dan di ARN, jadi crop atau blur bagian itu juga.
* **Jangan pernah menampilkan nilai `API_KEY`.** Di halaman environment variables,
  blur nilainya. Di terminal, biarkan skrip meminta kunci secara tersembunyi.
* Pakai data palsu untuk peminjam (misalnya NIM `000000`), bukan data asli.

## Persiapan
1. Deploy sesuai [README bagian 6](../README.md#6-langkah-deployment).
2. Simpan Function URL di variabel shell (Git Bash):
   ```bash
   URL=https://<id>.lambda-url.us-east-1.on.aws
   read -r -s -p "API key: " API_KEY; echo; export API_KEY
   mkdir -p docs/evidence/week14
   ```

---

## 1. Bukti deployment
| No | File | Yang ditampilkan |
|---|---|---|
| 01 | `01-s3-bucket-private.png` | Tab *Permissions* bucket: Block all public access **On** |
| 02 | `02-s3-versioning-encryption.png` | Tab *Properties*: Versioning **Enabled**, Default encryption SSE-S3 |
| 03 | `03-lambda-overview.png` | Halaman fungsi `items-api` + Function URL |
| 04 | `04-lambda-runtime-role.png` | Runtime Node.js dan execution role **LabRole** |
| 05 | `05-lambda-env-vars.png` | `BUCKET_NAME` terlihat, nilai `API_KEY` **diblur** |
| 06 | `06-function-url-config.png` | Auth type NONE |

## 2. Uji fungsional
| No | File | Langkah |
|---|---|---|
| 07 | `07-web-ui.png` | Buka Function URL di browser, ketik API key, tambah 2–3 alat, pinjam satu |
| 08 | `curl-output.txt` + `08-curl-tests.png` | `bash test/curl-tests.sh "$URL" \| tee docs/evidence/week14/curl-output.txt`. Harus `0 gagal` |
| 09 | `09-s3-objects.png` | Folder `items/` di bucket berisi file `.json` |
| 10 | `10-s3-object-content.png` | Isi salah satu objek (*Open* / *Download*) |

## 3. Uji keamanan
| No | File | Langkah | Hasil yang diharapkan |
|---|---|---|---|
| 11 | (di `curl-output.txt`) | Bagian "Keamanan" skrip: tanpa kunci, kunci salah | `401` |
| 12 | `12-s3-direct-access-denied.png` | Di S3, buka objek → salin *Object URL* (bukan *Open*) → tempel di tab browser baru | XML `AccessDenied`: bucket tidak bisa diakses publik |
| 13 | `13-xss-rendered-as-text.png` | Di halaman web, tambah alat bernama `<img src=x onerror=alert(1)>` | Tampil sebagai teks biasa, tidak ada popup |
| 14 | (di `curl-output.txt`) | Bagian "Validasi input" skrip | `400` / `404` / `405` |
| 15 | `15-csp-header.png` | DevTools → *Network* → request `/` → *Response Headers* | Ada `content-security-policy` |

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
4. Screenshot `16-persistence.png`: terminal yang menampilkan `DATA SAMA`, dan
   `17-persistence-cold-start.png`: CloudWatch log stream baru dengan baris `Init Duration` (bukti instance baru).

## 5. Uji gagal/pulih A: konfigurasi rusak
Skenario: operator salah mengetik nama bucket saat mengubah konfigurasi.

| Langkah | Tindakan | Bukti |
|---|---|---|
| 1 | Catat kondisi awal: `curl -s -H "x-api-key: $API_KEY" "$URL/items" > docs/evidence/week14/failA-before.json` | |
| 2 | Ubah env var `BUCKET_NAME` menjadi `bucket-yang-tidak-ada-xyz` → *Save* | `18-failA-env-broken.png` |
| 3 | `curl -s -w "\nHTTP %{http_code}\n" -H "x-api-key: $API_KEY" "$URL/items"` | `19-failA-http-500.png` (`HTTP 500`, pesan generik tanpa detail internal) |
| 4 | CloudWatch → log group `/aws/lambda/items-api` → stream terbaru | `20-failA-cloudwatch-error.png` (`NoSuchBucket`) |
| 5 | Kembalikan `BUCKET_NAME` ke nama yang benar → *Save* | |
| 6 | `curl -s -H "x-api-key: $API_KEY" "$URL/items" > docs/evidence/week14/failA-after.json` lalu bandingkan dengan `diff` seperti di bagian 4 | `21-failA-recovered.png` (`HTTP 200` + `DATA SAMA`) |

Penjelasan: Lambda gagal, tetapi data di S3 tidak tersentuh. API tidak membocorkan
detail error ke pengguna (hanya "Internal server error"), sedangkan detailnya tercatat
di CloudWatch untuk operator. Pemulihan = memperbaiki konfigurasi, tanpa memulihkan data.

## 6. Uji gagal/pulih B: data terhapus tidak sengaja
Skenario: seseorang menghapus alat yang seharusnya tidak dihapus.

| Langkah | Tindakan | Bukti |
|---|---|---|
| 1 | Pilih satu alat, catat `itemId`-nya | |
| 2 | `curl -s -o /dev/null -w "%{http_code}\n" -X DELETE -H "x-api-key: $API_KEY" "$URL/items/<itemId>"` → `204`. `GET /items` tidak lagi memuat alat itu | `22-failB-deleted.png` |
| 3 | S3 → bucket → folder `items/` → aktifkan **Show versions**. Terlihat *Delete marker* di atas versi lama | `23-failB-versions.png` |
| 4 | Centang **delete marker** (bukan versi datanya) → *Delete* → konfirmasi | |
| 5 | `GET /items` lagi: alat kembali dengan data yang sama | `24-failB-restored.png` |

Penjelasan: dengan versioning, `DeleteObject` tidak benar-benar menghapus data. S3 hanya
menaruh *delete marker*. Menghapus marker itu membuat versi lama kembali menjadi versi terkini.

## 7. Uji konkurensi (pinjam ganda)
Dua request pinjam dikirim bersamaan untuk alat yang sama (status `AVAILABLE`):
```bash
ID=<itemId alat yang AVAILABLE>
for who in 1 2; do
  curl -s -w "  HTTP %{http_code}\n" -X PUT "$URL/items/$ID" \
    -H "x-api-key: $API_KEY" -H "Content-Type: application/json" \
    -d "{\"status\":\"BORROWED\",\"borrowerName\":\"Peminjam $who\",\"borrowerNim\":\"00000$who\"}" &
done; wait
```
Hasil yang diharapkan: tepat satu `HTTP 200` dan satu `HTTP 409`. Screenshot `25-concurrency.png`.

Catatan jujur: kalau request kedua tiba setelah yang pertama selesai, `409` datang dari
cek status biasa ("Item sedang dipinjam"). Kalau keduanya benar-benar bersamaan, `409`
datang dari conditional write S3 ("Item baru saja diubah request lain"). Keduanya mencegah
pinjam ganda. Pesan yang muncul dicatat di bagian hasil di bawah. Ulangi beberapa kali kalau perlu.

## 8. Cleanup
| No | File | Yang ditampilkan |
|---|---|---|
| 26 | `26-cleanup-lambda.png` | Daftar fungsi Lambda tanpa `items-api` |
| 27 | `27-cleanup-s3.png` | Daftar bucket tanpa bucket proyek |

---

## Hasil (diisi setelah sesi lab)
| Uji | Hasil | Catatan |
|---|---|---|
| Fungsional (skrip curl) | _belum_ | |
| Keamanan | _belum_ | |
| Persistensi | _belum_ | |
| Gagal/pulih A | _belum_ | |
| Gagal/pulih B | _belum_ | |
| Konkurensi | _belum_ | Pesan 409 yang muncul: |
| Cleanup | _belum_ | |

## Uji lokal sebelum deploy
Sebelum sesi lab, kode diuji di laptop dengan S3 tiruan (in-memory) dan server HTTP yang
meniru Function URL: 24 kasus unit (termasuk fail-closed tanpa `API_KEY`, bucket salah → 500,
dan dua PUT bersamaan → 200 + 409), `test/curl-tests.sh` (18/18 lulus), serta halaman web di
browser (tambah, pinjam, kembalikan, hapus, nama XSS tampil sebagai teks).
Uji lokal tidak menggantikan uji di AWS. Bukti resmi tetap dari sesi lab di atas.
