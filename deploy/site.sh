#!/usr/bin/env bash
# Puts the landing page on the server that also runs the game. Safe to run again.
# tools/deploy-site.mjs copies the files over first and then runs this.
# The page lives at www.ADDRESS, and ADDRESS alone sends people there.
# It leaves the game, its address and its matches alone.
# Usage: site.sh ADDRESS RELEASE
set -euo pipefail
address="${1:?Give the address, for example example.com}"
release="${2:?Give the name of the release}"
[[ "$address" =~ ^[a-z0-9.-]+$ && "$release" =~ ^[A-Za-z0-9]+$ ]] || { echo "Not an address or a release" >&2; exit 1; }
root="${SITE_ROOT:-/srv}/$address"
caddy="${CADDY_DIR:-/etc/caddy}"
[[ -f "$root/releases/$release/index.html" ]] || { echo "The files are missing: $root/releases/$release" >&2; exit 1; }

# The Android app is not in the repository, so a release without it keeps the one that is there.
if [[ -f "$root/current/tanks.apk" && ! -f "$root/releases/$release/tanks.apk" ]]; then
	cp -p "$root/current/tanks.apk" "$root/releases/$release/tanks.apk"
fi

install -d -m 755 "$caddy/sites"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$caddy/Caddyfile" "$work/Caddyfile"
site="$caddy/sites/$address.caddy"
[[ -f "$site" ]] && cp "$site" "$work/site"

cat > "$site" <<CADDY
$address {
	header Cache-Control "max-age=3600"
	redir https://www.$address{uri} permanent
}
www.$address {
	root * $root/current
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
		Cache-Control "public, max-age=300"
	}
	@app path *.apk
	header @app {
		Content-Type "application/vnd.android.package-archive"
		X-Robots-Tag noindex
	}
	file_server
}
CADDY
grep -q '^import sites/\*\.caddy$' "$caddy/Caddyfile" || printf 'import sites/*.caddy\n' >> "$caddy/Caddyfile"

back() {
	echo "The web server refused the new page. Going back." >&2
	cp "$work/Caddyfile" "$caddy/Caddyfile"
	if [[ -f "$work/site" ]]; then cp "$work/site" "$site"; else rm -f "$site"; fi
	exit 1
}
caddy validate --config "$caddy/Caddyfile" --adapter caddyfile > "$work/log" 2>&1 || { tail -n 3 "$work/log" >&2; back; }
ln -sfn "releases/$release" "$root/next" && mv -Tf "$root/next" "$root/current"
${RELOAD:-systemctl reload caddy} || back
find "$root/releases" -mindepth 1 -maxdepth 1 | sort | head -n -4 | xargs -r rm -rf
echo "The page is in place. $address and www.$address must point to this machine."
