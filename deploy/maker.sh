#!/bin/bash
# Switches the map maker on: a code that opens its page, and access to the API key for the game's service.
# The key itself is put on the server with tools/key.mjs. Matches must not be running, since the game restarts.
set -euo pipefail
test -s /etc/tanks/anthropic-api-key || { echo 'There is no API key yet: node tools/key.mjs' >&2; exit 1; }
if ! test -s /etc/tanks/maker-code; then
  (umask 077; head -c 200 /dev/urandom | base32 | tr -d '=\n' | tr 'A-Z' 'a-z' | head -c 12 > /etc/tanks/maker-code)
fi
# The owner's code opens the same page, and can delete maps there.
if ! test -s /etc/tanks/maker-owner; then
  (umask 077; head -c 400 /dev/urandom | base32 | tr -d '=\n' | tr 'A-Z' 'a-z' | head -c 24 > /etc/tanks/maker-owner)
fi
mkdir -p /etc/systemd/system/tanks.service.d
cat > /etc/systemd/system/tanks.service.d/maker.conf <<'UNIT'
[Service]
LoadCredential=anthropic-api-key:/etc/tanks/anthropic-api-key
LoadCredential=maker-code:/etc/tanks/maker-code
LoadCredential=maker-owner:/etc/tanks/maker-owner
StateDirectory=tanks
StateDirectoryMode=0700
# A map takes up to 400 MB for a few seconds, in a program of its own.
MemoryMax=720M
UNIT
systemctl daemon-reload
systemctl restart tanks
