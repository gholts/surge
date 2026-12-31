#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/config"
config=/etc/sing-box/config.json

apt-get update
apt-get install -y ca-certificates curl procps
curl -fsSL --create-dirs https://sing-box.app/gpg.key -o /etc/apt/keyrings/sagernet.asc
install -m 644 sagernet.sources /etc/apt/sources.list.d/
install -m 644 90sing-box-restart /etc/apt/apt.conf.d/
install -m 644 99-proxy.conf /etc/sysctl.d/
apt-get update
apt-get install -y -o Dpkg::Options::=--force-confold sing-box

if ! grep -q '"snell"' "$config"; then
    psk=$(sing-box generate rand --base64 32)
    template=$(<sing-box.json)
    install -b -m 600 /dev/null "$config"
    printf '%s\n' "${template/\"PSK\"/\"$psk\"}" >"$config"
fi
sing-box check -C /etc/sing-box
sysctl -p /etc/sysctl.d/99-proxy.conf
systemctl enable sing-box
systemctl restart sing-box
