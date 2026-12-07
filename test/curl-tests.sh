#!/usr/bin/env bash
# Pemakaian: bash test/curl-tests.sh https://xxxx.lambda-url.us-east-1.on.aws
URL="${1:?Berikan Function URL sebagai argumen}"
URL="${URL%/}"

echo "== POST /items =="
RESP=$(curl -s -X POST "$URL/items" -H "Content-Type: application/json" \
  -d '{"itemName":"Arduino Uno"}')
echo "$RESP"
ID=$(echo "$RESP" | sed -n 's/.*"itemId":"\([^"]*\)".*/\1/p')

echo "== GET /items =="
curl -s "$URL/items"; echo

echo "== PUT /items/$ID (pinjam) =="
curl -s -X PUT "$URL/items/$ID" -H "Content-Type: application/json" \
  -d '{"status":"BORROWED","borrowerName":"Aga","borrowerNim":"123456","borrowedAt":"2026-11-26T08:00:00Z","dueDate":"2026-11-29T08:00:00Z"}'; echo

echo "== PUT lagi (harus 409, sudah dipinjam) =="
curl -s -o /dev/null -w "%{http_code}\n" -X PUT "$URL/items/$ID" \
  -H "Content-Type: application/json" -d '{"status":"BORROWED"}'

echo "== DELETE (harus 204) =="
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE "$URL/items/$ID"