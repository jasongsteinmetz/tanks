#!/bin/sh
# Signs the release that the "Android app" workflow made. An update installs only when it has the
# same signature as the app on the device, so the key must never be lost, and never be in this repository.
#   KEYSTORE=/path/tanks.jks KEYSTORE_PASS=... android/sign.sh app-release-unsigned.apk tanks.apk
# Needs apksigner from the Android SDK build tools.
set -eu
: "${KEYSTORE:?Where is the key?}" "${KEYSTORE_PASS:?And its password?}"
export KEYSTORE_PASS
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out "$2" "$1"
apksigner verify --print-certs "$2"
