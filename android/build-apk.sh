#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export JAVA_HOME="$PWD/tools/jdk-17.0.21.1+2"
export PATH="$JAVA_HOME/bin:$PATH"
BT="$PWD/tools/sdk/buildtools-extract/android-14"
AJAR="$PWD/tools/sdk/platforms-extract/android-34/android.jar"
PUB="$PWD/../app/public"
# sync web assets (v2 split data only; old monoliths stay web-only)
rm -rf app/assets && mkdir -p app/assets/data app/assets/icons
cp "$PUB/index.html" "$PUB/manifest.webmanifest" app/assets/
cp -r "$PUB/data/v2" app/assets/data/
cp -r "$PUB/img" "$PUB/pdf" app/assets/
find app/assets/img -name "*.b64" -delete
cp "$PUB/icons/"*.png app/assets/icons/
cp "$PUB/icons/icon-192.png" app/assets/icon-192.png
cp "$PUB/icons/icon-512.png" app/assets/icon-512.png
rm -rf build && mkdir -p build/classes build/dex
"$BT/aapt2" compile --dir app/res -o build/res.zip
"$BT/aapt2" link -o build/unsigned.apk -I "$AJAR" --manifest app/AndroidManifest.xml -A app/assets \
  --version-code 5 --version-name 1.4 build/res.zip
"$JAVA_HOME/bin/javac" -source 17 -target 17 -cp "$AJAR" -d build/classes \
  app/src/com/jaywon111/studydeck/MainActivity.java
"$BT/d8" --lib "$AJAR" --min-api 24 --output build/dex build/classes/com/jaywon111/studydeck/*.class
# Add classes.dex at apk root WITHOUT rewriting aapt2's entries.
# Android 11+ (targetSdk 30+) refuses to install if resources.arsc is
# compressed; aapt2 stores it uncompressed+aligned, and a full zip
# rewrite with ZIP_DEFLATED broke that ("App not installed").
(cd build/dex && zip -q ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk
if [ ! -f study-deck.keystore ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore study-deck.keystore -alias studydeck \
    -keyalg RSA -keysize 2048 -validity 10000 -storepass studydeck -keypass studydeck \
    -dname "CN=Study Deck, O=jaywon111, C=NG" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks study-deck.keystore --ks-pass pass:studydeck --key-pass pass:studydeck \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out study-deck.apk build/aligned.apk
"$BT/apksigner" verify --verbose study-deck.apk
# Regression guard: resources.arsc must stay STORED (compress_type 0)
python3 - <<'PY'
import zipfile,sys
z=zipfile.ZipFile('study-deck.apk')
arsc=z.getinfo('resources.arsc'); dex=z.getinfo('classes.dex')
print(f"resources.arsc compress_type={arsc.compress_type} (0=stored)  classes.dex={dex.file_size}B")
sys.exit(0 if arsc.compress_type==0 else 1)
PY
"$BT/zipalign" -c 4 study-deck.apk && echo "zipalign OK"
"$BT/aapt2" dump badging study-deck.apk
ls -la study-deck.apk
