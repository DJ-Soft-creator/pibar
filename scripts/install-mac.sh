#!/usr/bin/env bash
# Build PiBar as a release app and install it to /Applications (macOS).
# Usage: npm run app:install
#
# Optional: PIBAR_SIGN=1 npm run app:install
#
# macOS keeps permissions (Input Monitoring, Microphone, Screen Recording, Local Network) per code signature. A plain
# build is signed "ad hoc" with a new signature every time, so a permission granted earlier silently stops working
# after a rebuild (the switch in System Settings stays on, but no longer applies).
#   Default: the app stays ad-hoc signed and the old permissions are reset, so macOS asks again. The keychain is not
#            touched.
#   PIBAR_SIGN=1: the app is signed with a local certificate that stays the same ("PiBar Local Signing", created once
#            in a keychain of its own, pibar-signing.keychain-db), so permissions survive rebuilds. The login keychain
#            is not used. The password of the PiBar keychain is random and stored in SIGN_DIR, readable only by you.
# This script reads, copies and sends no personal data.
set -euo pipefail
cd "$(dirname "$0")/.."

IDENT="PiBar Local Signing"
BUNDLE_ID="app.pibar.desktop"
KC="$HOME/Library/Keychains/pibar-signing.keychain-db"
SIGN_DIR="$HOME/.config/pibar-signing"

echo "› Installing / updating dependencies …"
npm install --no-audit --no-fund

echo "› Building release app (first time takes a few minutes) …"
npm run tauri build -- --bundles app

APP="$(find src-tauri/target/release/bundle/macos -maxdepth 1 -name '*.app' | head -n 1)"
if [ -z "$APP" ]; then
  echo "No .app found in src-tauri/target/release/bundle/macos" >&2
  exit 1
fi
NAME="$(basename "$APP")"

# ---------- stable signature (only with PIBAR_SIGN=1) ----------
# opens PiBar's own keychain; fails when it, its password or the certificate is missing
open_keychain() {
  [ -f "$KC" ] && [ -s "$SIGN_DIR/password" ] || return 1
  security unlock-keychain -p "$(cat "$SIGN_DIR/password")" "$KC" >/dev/null 2>&1 || return 1
  [ -s "$SIGN_DIR/cert.pem" ] && security find-certificate -c "$IDENT" "$KC" >/dev/null 2>&1
}

# creates the keychain with a new certificate; $1 = temporary folder
create_keychain() {
  local tmp="$1" pass p12pass
  pass="$(/usr/bin/openssl rand -hex 24)" || return 1
  p12pass="$(/usr/bin/openssl rand -hex 24)" || return 1
  cat >"$tmp/cert.cnf" <<CNF || return 1
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $IDENT
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF
  # /usr/bin/openssl (LibreSSL) writes a PKCS#12 file that the keychain can import
  /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$tmp/cert.cnf" \
    -keyout "$tmp/key.pem" -out "$tmp/cert.pem" >/dev/null 2>&1 || return 1
  /usr/bin/openssl pkcs12 -export -name "$IDENT" -inkey "$tmp/key.pem" -in "$tmp/cert.pem" \
    -out "$tmp/id.p12" -passout "pass:$p12pass" || return 1

  # an unusable PiBar keychain from an earlier run is replaced; it only ever holds this one certificate
  if [ -f "$KC" ]; then security delete-keychain "$KC" || return 1; fi
  mkdir -p "$SIGN_DIR" && chmod 700 "$SIGN_DIR" || return 1
  rm -f "$SIGN_DIR/password" "$SIGN_DIR/cert.pem"
  (umask 077 && printf '%s' "$pass" >"$SIGN_DIR/password") || return 1
  security create-keychain -p "$pass" "$KC" || return 1
  security set-keychain-settings "$KC" || return 1 # no automatic locking during a long build
  security unlock-keychain -p "$pass" "$KC" || return 1
  security import "$tmp/id.p12" -k "$KC" -P "$p12pass" -T /usr/bin/codesign >/dev/null || return 1
  # lets codesign use the key without asking
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$KC" >/dev/null 2>&1 || return 1
  # written last: marks the setup as complete
  cp "$tmp/cert.pem" "$SIGN_DIR/cert.pem"
}

# codesign only finds the certificate in a keychain of the search list: add ours while signing, then restore the list
search_list=()
restore_search_list() {
  if [ "${#search_list[@]}" -gt 0 ]; then
    security list-keychains -d user -s "${search_list[@]}" || true
    search_list=()
  fi
  security lock-keychain "$KC" >/dev/null 2>&1 || true
}

sign_app() {
  local line hash
  hash="$(/usr/bin/openssl x509 -in "$SIGN_DIR/cert.pem" -noout -fingerprint -sha1)" || return 1
  hash="${hash##*=}"
  hash="${hash//:/}"
  while IFS= read -r line; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line#\"}"
    line="${line%\"}"
    if [ -n "$line" ] && [ "$line" != "$KC" ]; then search_list+=("$line"); fi
  done < <(security list-keychains -d user)
  # never replace a list that could not be read: the login keychain would drop out of it
  [ "${#search_list[@]}" -gt 0 ] || return 1
  security list-keychains -d user -s "${search_list[@]}" "$KC" || return 1
  codesign --force --deep --keychain "$KC" --sign "$hash" "$APP" && return 0
  echo "  Trying again with a trusted certificate – macOS may ask for your Mac password (once) …"
  security add-trusted-cert -r trustRoot -p codeSign -k "$KC" "$SIGN_DIR/cert.pem" || return 1
  codesign --force --deep --keychain "$KC" --sign "$hash" "$APP"
}

stable=0
if [ "${PIBAR_SIGN:-0}" = 1 ]; then
  ready=1
  if ! open_keychain; then
    echo "› Creating a keychain of its own with the certificate \"$IDENT\" (once) …"
    tmp="$(mktemp -d)"
    create_keychain "$tmp" || ready=0
    rm -rf "$tmp"
  fi
  if [ "$ready" = 1 ]; then
    echo "› Signing with \"$IDENT\" …"
    trap restore_search_list EXIT
    if sign_app; then stable=1; fi
    restore_search_list
    trap - EXIT
  fi
  if [ "$stable" = 0 ]; then
    echo "  Signing failed – the app stays ad-hoc signed; permissions are reset so macOS asks again."
  fi
fi

# ---------- install ----------
echo "› Quitting a running PiBar …"
osascript -e "quit app \"${NAME%.app}\"" >/dev/null 2>&1 || true
# a PiBar from the development mode holds the same keyboard shortcut
pkill -f "target/debug/pibar" >/dev/null 2>&1 && echo "  (stopped PiBar from the development mode)" || true
sleep 1

# was the installed version signed with the very same certificate? macOS ties permissions to this requirement
requirement() { codesign -d -r- "$1" 2>/dev/null | grep "designated =>" || true; }
prev_stable=0
new_req="$(requirement "$APP")"
if [ "$stable" = 1 ] && [ -n "$new_req" ] && [ "$(requirement "/Applications/$NAME")" = "$new_req" ]; then
  prev_stable=1
fi

echo "› Installing to /Applications/$NAME …"
rm -rf "/Applications/$NAME"
cp -R "$APP" /Applications/

# permissions granted to an older signature no longer apply: reset them, so macOS asks again
if [ "$stable" = 0 ] || [ "$prev_stable" = 0 ]; then
  echo "› Resetting old permissions (macOS asks again) …"
  for svc in ListenEvent Microphone ScreenCapture; do
    tccutil reset "$svc" "$BUNDLE_ID" >/dev/null 2>&1 || true
  done
fi

echo "› Starting PiBar"
open "/Applications/$NAME"
if [ "$stable" = 1 ] && [ "$prev_stable" = 1 ]; then
  echo "Done. Permissions are kept."
elif [ "$stable" = 1 ]; then
  echo "Done. macOS asks for the permissions once more; from now on they survive rebuilds."
else
  echo "Done. macOS asks again for input monitoring, microphone and screen recording."
  echo "(To keep permissions across rebuilds: PIBAR_SIGN=1 npm run app:install – see README.)"
fi
echo "If the double tap does not react: System Settings → Privacy & Security → Input Monitoring → remove PiBar (−),"
echo "add it again (+, /Applications/$NAME), restart PiBar."
