#!/usr/bin/env bash
set -euo pipefail
umask 077

dir=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
config=/etc/sing-box/config.json
port=8443
tune=false

usage() { echo 'Usage: setup.sh [--port 1..65535] [--tune]'; }
while (($#)); do
    case $1 in
    --port)
        port=${2:?Missing port}
        shift 2
        ;;
    --tune)
        tune=true
        shift
        ;;
    --help | -h)
        usage
        exit 0
        ;;
    *)
        usage >&2
        exit 2
        ;;
    esac
done
if [[ ! $port =~ ^[1-9][0-9]{0,4}$ ]] || ((port > 65535)); then
    usage >&2
    exit 2
fi
[[ $EUID == 0 ]] || {
    echo 'Run as root.' >&2
    exit 1
}

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl jq openssl
install -d -m 755 /etc/apt/keyrings
curl -fsSL https://sing-box.app/gpg.key -o /etc/apt/keyrings/sagernet.asc
chmod 644 /etc/apt/keyrings/sagernet.asc
install -m 644 "$dir/config/sagernet.sources" /etc/apt/sources.list.d/sagernet.sources

install -d -m 755 /etc/systemd/system/sing-box.service.d
install -m 644 "$dir/config/restart.conf" /etc/systemd/system/sing-box.service.d/restart.conf
install -m 755 "$dir/sing-box-restart-if-updated" /usr/local/sbin/sing-box-restart-if-updated
install -m 644 "$dir/config/90sing-box-restart" /etc/apt/apt.conf.d/90sing-box-restart

apt-get update
apt-get install -y -o Dpkg::Options::=--force-confold sing-box

if jq -e 'any(.inbounds[]?; .type == "snell")' "$config" >/dev/null 2>&1; then
    echo "Keeping existing $config"
else
    [[ ! -f $config ]] || cp -p "$config" "$config.bak"
    pending=$(mktemp /etc/sing-box/.config.XXXXXXXX)
    trap 'rm -f -- "$pending"' EXIT
    openssl rand -base64 32 |
        jq --rawfile psk /dev/stdin --argjson port "$port" \
            '.inbounds[0].psk = ($psk | rtrimstr("\n")) | .inbounds[0].listen_port = $port' \
            "$dir/config/sing-box.json" >"$pending"
    sing-box check -c "$pending"
    mv -f -- "$pending" "$config"
fi

if [[ $tune == true ]]; then
    install -d -m 755 /etc/modules-load.d /etc/sysctl.d
    install -m 644 "$dir/config/bbr.conf" /etc/modules-load.d/bbr.conf
    install -m 644 "$dir/config/99-proxy.conf" /etc/sysctl.d/99-proxy.conf
    modprobe tcp_bbr
    sysctl -p /etc/sysctl.d/99-proxy.conf
fi

systemctl daemon-reload
systemctl enable sing-box.service
systemctl restart sing-box.service
sleep 3
systemctl is-active --quiet sing-box.service || {
    journalctl -u sing-box.service -n 30 --no-pager >&2
    exit 1
}
sing-box version | head -1
