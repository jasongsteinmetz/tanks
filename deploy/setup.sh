#!/usr/bin/env bash
# Prepares a fresh Ubuntu machine for the tank game. Safe to run again.
# tools/deploy.mjs copies this file over and runs it: npm run deploy -- --setup
# Usage: setup.sh PUBLIC_ADDRESS [ANOTHER_ADDRESS ...]
set -euo pipefail
address="${1:?Give the public address, for example game.example.com}"
for a in "$@"; do [[ "$a" =~ ^[a-z0-9.-]+$ ]] || { echo "Not an address: $a" >&2; exit 1; }; done
names="$*"
[[ $EUID -eq 0 ]] || { echo "Run this as root" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

# Without names every download below waits for minutes. A private network such as Tailscale
# can hand out name servers that this machine cannot reach.
timeout 20 getent hosts deb.nodesource.com > /dev/null || {
  echo "This machine cannot look up internet names. With Tailscale, try: tailscale set --accept-dns=false" >&2
  exit 1
}

echo "== Programs"
apt-get update -q
apt-get install -yq curl gnupg ca-certificates debian-keyring debian-archive-keyring apt-transport-https ufw unattended-upgrades
install -d -m 755 /etc/apt/keyrings
if [[ ! -f /etc/apt/sources.list.d/nodesource.list ]]; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  chmod 644 /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_26.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  printf 'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n' > /etc/apt/preferences.d/nodejs
fi
if [[ ! -f /etc/apt/sources.list.d/caddy-stable.list ]]; then
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list
  chmod 644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
fi
apt-get update -q
apt-get install -yq nodejs caddy
node -e 'if (parseInt(process.versions.node) < 24) { console.error("Node is too old: " + process.version); process.exit(1); }'

echo "== Memory"
# A little swap keeps package updates from running out of memory on a 1 GB machine.
if ! swapon --show | grep -q .; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile > /dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== Service"
id tanks > /dev/null 2>&1 || useradd --system --home-dir /opt/tanks --shell /usr/sbin/nologin tanks
install -d -m 755 /opt/tanks /opt/tanks/releases
cat > /etc/systemd/system/tanks.service <<'UNIT'
[Unit]
Description=Tank game: page, lobbies and matches
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=tanks
WorkingDirectory=/opt/tanks/current
ExecStart=/usr/bin/node --max-old-space-size=384 server.mjs
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=8080 ADDRESS_HEADER=x-forwarded-for
Restart=always
RestartSec=2
MemoryMax=600M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
LockPersonality=true

[Install]
WantedBy=multi-user.target
UNIT
# Restarts the game when it runs but no longer answers.
cat > /etc/systemd/system/tanks-check.service <<'UNIT'
[Unit]
Description=Check that the tank game answers

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'systemctl is-active -q tanks || exit 0; curl -fsS -m 5 --retry 3 --retry-all-errors --retry-delay 3 -o /dev/null http://127.0.0.1:8080/healthz || systemctl restart tanks'
UNIT
cat > /etc/systemd/system/tanks-check.timer <<'UNIT'
[Unit]
Description=Check the tank game every minute

[Timer]
OnBootSec=90
OnUnitActiveSec=60

[Install]
WantedBy=timers.target
UNIT

echo "== Web address"
# Caddy gets and renews the certificate by itself. It passes WebSockets through.
# When Cloudflare's proxy stands in front, only its own machines may name the real visitor.
proxies="$( { curl -fsSL -m 10 https://www.cloudflare.com/ips-v4; echo; curl -fsSL -m 10 https://www.cloudflare.com/ips-v6; } 2> /dev/null | grep -E '^[0-9a-f.:]+/[0-9]+$' | tr '\n' ' ' || true)"
# Other pages on this machine, such as the landing page, have a file each (deploy/site.sh).
install -d -m 755 /etc/caddy/sites
cat > /etc/caddy/Caddyfile <<CADDY
{
	servers {
		trusted_proxies static ${proxies:-private_ranges}
		client_ip_headers Cf-Connecting-Ip X-Forwarded-For
	}
}
${names// /, } {
	reverse_proxy 127.0.0.1:8080 {
		header_up X-Forwarded-For {client_ip}
	}
	header Strict-Transport-Security "max-age=31536000"
}
import sites/*.caddy
CADDY
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > /dev/null

echo "== Firewall"
# Remote access stays exactly as it is. Only the web ports are added.
ufw allow 80/tcp > /dev/null
ufw allow 443/tcp > /dev/null

systemctl daemon-reload
systemctl enable -q tanks tanks-check.timer caddy
systemctl start tanks-check.timer
systemctl reload-or-restart caddy
echo "Ready for a release. These addresses must point to this machine: $names"
