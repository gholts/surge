SNELL V6 SERVER

Installs sing-box with a single Snell v6 inbound on Debian or Ubuntu (systemd, root).

  scp -r srv SSH_ALIAS:/tmp/srv
  ssh SSH_ALIAS sudo bash /tmp/srv/setup.sh

Options:
  --port PORT   Listener port for a new config (default 8443). Open it (TCP) in the cloud firewall.
  --tune        Apply BBR/fq, TCP Fast Open and PMTU settings system-wide.

A random PSK is generated on the server. An existing Snell config is kept; any
other config is saved as /etc/sing-box/config.json.bak. Read the PSK with:

  ssh SSH_ALIAS "sudo jq -r '.inbounds[0].psk' /etc/sing-box/config.json"

Surge:

  NAME = snell, HOST, 8443, psk=PSK, version=6, reuse=true

Update sing-box with apt; the service restarts on the new binary if it accepts
the existing config:

  sudo apt update && sudo apt install --only-upgrade sing-box

Never commit PSKs, hostnames or generated configs.
