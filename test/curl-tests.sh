#!/usr/bin/env bash
# Uji API end-to-end: fungsional, keamanan, dan validasi input.
#
# Pemakaian:
#   bash test/curl-tests.sh https://xxxx.lambda-url.us-east-1.on.aws
# API key dibaca dari env var API_KEY. Kalau kosong, skrip memintanya
# tanpa menampilkan ketikan, jadi kunci tidak muncul di layar, screenshot,
# maupun shell history. Simpan output sebagai bukti:
#   bash test/curl-tests.sh <URL> | tee docs/evidence/week14/curl-output.txt
URL="${1:?Berikan Function URL sebagai argumen}"
URL="${URL%/}"

if [ -z "$API_KEY" ]; then
  read -r -s -p "API key: " API_KEY
  echo
fi
[ -n "$API_KEY" ] || { echo "API key kosong, uji dibatalkan" >&2; exit 2; }

PASS=0
FAIL=0
BODY_FILE=$(mktemp)
trap 'rm -f "$BODY_FILE"' EXIT

# req METHOD PATH [BODY] [KEY]  -> mencetak kode HTTP, isi respons di $BODY_FILE
req() {
  local method=$1 path=$2 data=$3 key=${4-$API_KEY}
  local args=(-s -o "$BODY_FILE" -w "%{http_code}" -X "$method" "$URL$path")
  [ -n "$key" ] && args+=(-H "x-api-key: $key")
  [ -n "$data" ] && args+=(-H "Content-Type: application/json" -d "$data")
  curl "${args[@]}"
}

# check "nama uji" KODE_DIHARAPKAN KODE_DIDAPAT
check() {
  if [ "$2" = "$3" ]; then
    PASS=$((PASS + 1)); echo "PASS  $1 (HTTP $3)"
  else
    FAIL=$((FAIL + 1)); echo "FAIL  $1 (harap $2, dapat $3)"
  fi
  echo "      $(head -c 300 "$BODY_FILE")"
}

echo "== Fungsional =="
code=$(req GET /)
grep -o "<title>[^<]*</title>" "$BODY_FILE" > "$BODY_FILE.t"; mv "$BODY_FILE.t" "$BODY_FILE"
check "GET / menyajikan halaman web tanpa kunci" 200 "$code"

code=$(req POST /items '{"itemName":"Arduino Uno"}')
check "POST /items menambah alat" 201 "$code"
ID=$(sed -n 's/.*"itemId":"\([^"]*\)".*/\1/p' "$BODY_FILE")

code=$(req GET /items)
check "GET /items menampilkan daftar alat" 200 "$code"

code=$(req PUT "/items/$ID" '{"status":"BORROWED","borrowerName":"Mahasiswa Uji","borrowerNim":"000000","dueDate":"2026-12-12"}')
check "PUT pinjam alat" 200 "$code"

code=$(req PUT "/items/$ID" '{"status":"BORROWED","borrowerName":"Orang Lain","borrowerNim":"111111"}')
check "PUT pinjam lagi ditolak (sudah dipinjam)" 409 "$code"

code=$(req PUT "/items/$ID" '{"status":"AVAILABLE"}')
check "PUT kembalikan alat (data peminjam dikosongkan)" 200 "$code"

echo "== Keamanan =="
code=$(req GET /items "" "")
check "Tanpa x-api-key ditolak" 401 "$code"

code=$(req GET /items "" "kunci-salah")
check "x-api-key salah ditolak" 401 "$code"

code=$(req DELETE "/items/$ID" "" "kunci-salah")
check "DELETE dengan kunci salah ditolak" 401 "$code"

echo "== Validasi input =="
code=$(req POST /items '{rusak')
check "Body bukan JSON" 400 "$code"

code=$(req POST /items '{}')
check "itemName kosong" 400 "$code"

LONG=$(printf 'x%.0s' $(seq 1 101))
code=$(req POST /items "{\"itemName\":\"$LONG\"}")
check "itemName lebih dari 100 karakter" 400 "$code"

code=$(req PUT "/items/$ID" '{"status":"RUSAK"}')
check "status tidak dikenal" 400 "$code"

code=$(req PUT "/items/$ID" '{"status":"BORROWED"}')
check "Pinjam tanpa nama/NIM peminjam" 400 "$code"

code=$(req PUT /items/00000000-0000-0000-0000-000000000000 '{"itemName":"x"}')
check "Item yang tidak ada" 404 "$code"

code=$(req PATCH "/items/$ID")
check "Method tidak didukung" 405 "$code"

echo "== Pembersihan =="
code=$(req DELETE "/items/$ID")
check "DELETE alat uji" 204 "$code"

code=$(req DELETE "/items/$ID")
check "DELETE lagi, alat sudah tidak ada" 404 "$code"

echo
echo "Hasil: $PASS lulus, $FAIL gagal"
[ "$FAIL" -eq 0 ]
