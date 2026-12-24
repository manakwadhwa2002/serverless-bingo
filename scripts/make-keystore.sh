#!/bin/bash
# Creates the Play upload key (keystore/upload.keystore) and keystore/keystore.properties.
# Both are gitignored. BACK THEM UP — you need the same key for every future Play update.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p keystore
if [ -f keystore/upload.keystore ]; then
  echo "keystore/upload.keystore already exists — not overwriting."
  exit 0
fi
PASS=$(openssl rand -hex 20)
keytool -genkeypair -v -storetype PKCS12 \
  -keystore keystore/upload.keystore -alias upload \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -storepass "$PASS" -keypass "$PASS" \
  -dname "CN=Serverless Bingo, O=Serverless Bingo, C=IN" >/dev/null 2>&1
cat > keystore/keystore.properties <<EOF
storeFile=upload.keystore
storePassword=$PASS
keyAlias=upload
keyPassword=$PASS
EOF
chmod 600 keystore/keystore.properties keystore/upload.keystore
echo "Created keystore/upload.keystore and keystore/keystore.properties (password stored there). Back up the keystore/ folder somewhere safe."
