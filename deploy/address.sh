#!/usr/bin/env bash
# Changes the addresses at which the game answers. Safe to run again, and nothing else changes.
# tools/deploy.mjs runs it: npm run deploy -- --address
# Usage: address.sh ADDRESS [ANOTHER ADDRESS ...]
set -euo pipefail
[[ $# -gt 0 ]] || { echo "Give at least one address, for example game.example.com" >&2; exit 1; }
for a in "$@"; do [[ "$a" =~ ^[a-z0-9.-]+$ ]] || { echo "Not an address: $a" >&2; exit 1; }; done
file="${CADDY_DIR:-/etc/caddy}/Caddyfile"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$file" "$work/before"
names="$*"
# The game's block is the one that passes everything on to port 8080. Its first line names the addresses.
awk -v names="${names// /, }" '
  { line[NR] = $0 }
  /^[^ \t{}#(].*\{$/ { head = NR }
  /reverse_proxy 127\.0\.0\.1:8080/ && !found { found = head }
  END { if (!found) exit 1; for (i = 1; i <= NR; i++) print i == found ? names " {" : line[i] }
' "$work/before" > "$work/after" || { echo "The game is not in $file. Run the setup first." >&2; exit 1; }
back() {
  echo "The web server refused the addresses. Going back." >&2
  cat "$work/before" > "$file"
  exit 1
}
cat "$work/after" > "$file"
caddy validate --config "$file" --adapter caddyfile > "$work/log" 2>&1 || { tail -n 3 "$work/log" >&2; back; }
${RELOAD:-systemctl reload caddy} || back
echo "The game answers at: $names"
