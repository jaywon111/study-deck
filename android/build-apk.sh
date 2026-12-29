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
cp "$PUB/icons/"*.png app/assets/icons/
cp "$PUB/icons/icon-192.png" app/assets/icon-192.png
cp "$PUB/icons/icon-512.png" app/assets/icon-512.png
rm -rf build && mkdir -p build/classes build/dex
"$BT/aapt2" compile --dir app/res -o build/res.zip
"$BT/aapt2" link -o build/unsigned.apk -I "$AJAR" --manifest app/AndroidManifest.xml -A app/assets \
  --version-code 2 --version-name 1.1 build/res.zip
"$JAVA_HOME/bin/javac" -source 17 -target 17 -cp "$AJAR" -d build/classes \
  app/src/com/jaywon111/studydeck/MainActivity.java
"$BT/d8" --lib "$AJAR" --min-api 24 --output build/dex build/classes/com/jaywon111/studydeck/*.class
cd build && zip -q unsigned.apk dex/classes.dex && cd ..
# classes.dex must sit at apk root
python3 - <<'PY'
import zipfile,shutil
src='build/unsigned.apk'; tmp='build/unsigned2.apk'
zin=zipfile.ZipFile(src); zout=zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED)
for item in zin.infolist():
    data=zin.read(item.filename)
    name='classes.dex' if item.filename=='dex/classes.dex' else item.filename
    # keep assets stored-ish compression as-is; deflate is fine
    zout.writestr(name,data)
zout.close(); shutil.move(tmp,src)
PY
"$BT/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk
if [ ! -f study-deck.keystore ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore study-deck.keystore -alias studydeck \
    -keyalg RSA -keysize 2048 -validity 10000 -storepass studydeck -keypass studydeck \
    -dname "CN=Study Deck, O=jaywon111, C=NG" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks study-deck.keystore --ks-pass pass:studydeck --key-pass pass:studydeck \
  --out study-deck.apk build/aligned.apk
"$BT/apksigner" verify --verbose study-deck.apk | head -5
"$BT/aapt2" dump badging study-deck.apk | head -8
ls -la study-deck.apk
