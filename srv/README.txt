Snell v6 server on sing-box, for Debian and Ubuntu.

  scp -r srv HOST:/tmp/srv
  ssh HOST sudo bash /tmp/srv/setup.sh

The generated PSK is in /etc/sing-box/config.json. Open TCP 8443 in the firewall.
