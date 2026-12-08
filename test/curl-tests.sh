#!/usr/bin/env bash
# Uji end-to-end lewat CloudFront: fungsional, peran (publik vs pengelola),
# keamanan, dan validasi input.
#
# Pemakaian:
#   bash test/curl-tests.sh https://xxxx.cloudfront.net
# Opsional, untuk menguji bahwa Function URL tidak bisa dipanggil langsung:
#   FUNCTION_URL=https://yyyy.lambda-url.us-east-1.on.aws bash test/curl-tests.sh <URL>
#
# API key pengelola dibaca dari env var API_KEY. Kalau kosong, skrip memintanya
# tanpa menampilkan ketikan, jadi kunci tidak muncul di layar, screenshot,
# maupun shell history. Simpan output sebagai bukti:
#   bash test/curl-tests.sh <URL> | tee docs/evidence/week14/curl-output.txt
URL="${1:?Berikan URL CloudFront sebagai argumen}"
URL="${URL%/}"

if [ -z "$API_KEY" ]; then
  read -r -s -p "API key pengelola: " API_KEY
  echo
fi
[ -n "$API_KEY" ] || { echo "API key kosong, uji dibatalkan" >&2; exit 2; }

PASS=0
FAIL=0
BODY_FILE=$(mktemp)
trap 'rm -f "$BODY_FILE"' EXIT

# req METHOD PATH [BODY] [KEY] [BASE_URL] -> mencetak kode HTTP, isi respons di $BODY_FILE
# KEY kosong = request publik (tanpa header x-api-key).
req() {
  local method=$1 path=$2 data=$3 key=$4 base=${5:-$URL}
  local args=(-s -o "$BODY_FILE" -w "%{http_code}" -X "$method" "$base$path")
  [ -n "$key" ] && args+=(-H "x-api-key: $key")
  [ -n "$data" ] && args+=(-H "Content-Type: application/json" -d "$data")
  curl "${args[@]}"
}
admin() { req "$1" "$2" "$3" "$API_KEY"; }
public() { req "$1" "$2" "$3" ""; }

# check "nama uji" KODE_DIHARAPKAN KODE_DIDAPAT
check() {
  if [ "$2" = "$3" ]; then
    PASS=$((PASS + 1)); echo "PASS  $1 (HTTP $3)"
  else
    FAIL=$((FAIL + 1)); echo "FAIL  $1 (harap $2, dapat $3)"
  fi
  echo "      $(head -c 300 "$BODY_FILE")"
}

BORROW='{"status":"BORROWED","borrowerName":"Mahasiswa Uji","borrowerNim":"000123","dueDate":"2026-12-12"}'

echo "== Fungsional =="
code=$(public GET /)
grep -o "<title>[^<]*</title>" "$BODY_FILE" > "$BODY_FILE.t"; mv "$BODY_FILE.t" "$BODY_FILE"
check "GET / menyajikan halaman web (S3 via CloudFront)" 200 "$code"

code=$(admin POST /items '{"itemName":"Arduino Uno"}')
check "Pengelola menambah alat" 201 "$code"
ID=$(sed -n 's/.*"itemId":"\([^"]*\)".*/\1/p' "$BODY_FILE")

code=$(public GET /items)
check "Publik melihat daftar alat tanpa kunci" 200 "$code"

code=$(public PUT "/items/$ID" "$BORROW")
check "Publik meminjam alat (NIM disamarkan di respons)" 200 "$code"

code=$(public PUT "/items/$ID" '{"status":"BORROWED","borrowerName":"Orang Lain","borrowerNim":"111111"}')
check "Pinjam lagi ditolak (sudah dipinjam)" 409 "$code"

code=$(admin GET /items)
check "Pengelola melihat NIM utuh" 200 "$code"

code=$(public PUT "/items/$ID" '{"status":"AVAILABLE"}')
check "Publik mengembalikan alat (data peminjam dikosongkan)" 200 "$code"

code=$(public PUT "/items/$ID" '{"status":"AVAILABLE"}')
check "Kembalikan lagi ditolak (tidak sedang dipinjam)" 409 "$code"

code=$(admin PUT "/items/$ID" '{"itemName":"Arduino Uno R3"}')
check "Pengelola mengubah nama alat" 200 "$code"

echo "== Keamanan =="
code=$(public POST /items '{"itemName":"Alat Liar"}')
check "Tambah alat tanpa kunci ditolak" 401 "$code"

code=$(req POST /items '{"itemName":"Alat Liar"}' "kunci-salah")
check "Tambah alat dengan kunci salah ditolak" 401 "$code"

code=$(public PUT "/items/$ID" '{"itemName":"Diganti Orang"}')
check "Ubah nama tanpa kunci ditolak" 401 "$code"

code=$(public DELETE "/items/$ID")
check "Hapus alat tanpa kunci ditolak" 401 "$code"

code=$(req GET /items "" "kunci-salah")
check "Kunci salah ditolak juga di endpoint publik" 401 "$code"

if [ -n "$FUNCTION_URL" ]; then
  code=$(req GET /items "" "" "${FUNCTION_URL%/}")
  check "Function URL langsung (tanpa CloudFront) ditolak" 403 "$code"
fi

echo "== Validasi input =="
code=$(admin POST /items '{rusak')
check "Body bukan JSON" 400 "$code"

code=$(admin POST /items '{}')
check "itemName kosong" 400 "$code"

LONG=$(printf 'x%.0s' $(seq 1 101))
code=$(admin POST /items "{\"itemName\":\"$LONG\"}")
check "itemName lebih dari 100 karakter" 400 "$code"

code=$(public PUT "/items/$ID" '{"status":"RUSAK"}')
check "status tidak dikenal" 400 "$code"

code=$(public PUT "/items/$ID" '{"status":"BORROWED"}')
check "Pinjam tanpa nama/NIM peminjam" 400 "$code"

code=$(public PUT "/items/$ID" '{"status":"BORROWED","borrowerName":"A","borrowerNim":"1","dueDate":"besok"}')
check "dueDate bukan format YYYY-MM-DD" 400 "$code"

code=$(public PUT "/items/$ID" '{"borrowerName":"A"}')
check "PUT tanpa status maupun itemName" 400 "$code"

code=$(public PUT /items/00000000-0000-0000-0000-000000000000 '{"status":"AVAILABLE"}')
check "Item yang tidak ada" 404 "$code"

code=$(public PATCH "/items/$ID")
check "Method tidak didukung" 405 "$code"

echo "== Pembersihan =="
code=$(admin DELETE "/items/$ID")
check "Pengelola menghapus alat uji" 204 "$code"

code=$(admin DELETE "/items/$ID")
check "Hapus lagi, alat sudah tidak ada" 404 "$code"

echo
echo "Hasil: $PASS lulus, $FAIL gagal"
[ "$FAIL" -eq 0 ]
