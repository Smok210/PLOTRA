#!/usr/bin/env bash
# Einmalige Grundeinrichtung eines frischen Debian-13- oder Ubuntu-24.04-Servers für PLOTRA (als root ausführen).
#  - Updates, automatische Sicherheitsupdates, Firewall (22, 80, 443), fail2ban
#  - Docker Engine + Compose aus dem offiziellen Docker-Repository
#  - Benutzer „plotra“ (Docker, gleicher SSH-Schlüssel wie root), Ordner /opt/plotra
#  - SSH: Anmeldung nur mit Schlüssel – erst NACHDEM der Schlüssel für „plotra“ hinterlegt ist
#  - nächtliche Datenbanksicherung (03:15) und wöchentliches Aufräumen alter Docker-Images
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "als root ausführen"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl gnupg ufw fail2ban unattended-upgrades rsync sqlite3
dpkg-reconfigure -f noninteractive unattended-upgrades

# Docker (offizielles Repository)
install -m 0755 -d /etc/apt/keyrings
. /etc/os-release
case "$ID" in debian|ubuntu) ;; *) echo "nicht unterstützt: $ID"; exit 1 ;; esac
curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
apt-get update -q
apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

# Benutzer und Ordner
id plotra >/dev/null 2>&1 || useradd -m -s /bin/bash -G docker plotra
install -d -m 700 -o plotra -g plotra /home/plotra/.ssh
if [ -s /root/.ssh/authorized_keys ]; then
  install -m 600 -o plotra -g plotra /root/.ssh/authorized_keys /home/plotra/.ssh/authorized_keys
fi
install -d -o plotra -g plotra /opt/plotra /opt/plotra/src /opt/plotra/backups

# Firewall
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

# SSH nur mit Schlüssel – nur wenn ein Schlüssel für plotra vorhanden ist (sonst Aussperren)
if [ -s /home/plotra/.ssh/authorized_keys ]; then
  cat > /etc/ssh/sshd_config.d/10-plotra.conf <<'CFG'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
CFG
  systemctl reload ssh || systemctl reload sshd
  echo "SSH: Passwort-Anmeldung abgeschaltet"
else
  echo "WARNUNG: kein SSH-Schlüssel hinterlegt – Passwort-Anmeldung bleibt vorerst an"
fi

# Sicherung und Aufräumen
cat > /etc/cron.d/plotra <<'CRON'
15 3 * * * plotra cd /opt/plotra/src/deploy && docker compose exec -T api node apps/api/scripts/backup.mjs /data/backups >> /opt/plotra/backups/backup.log 2>&1
30 4 * * 0 root docker image prune -af --filter "until=168h" >/dev/null 2>&1
CRON
echo "fertig: Docker $(docker --version | cut -d' ' -f3), Benutzer plotra, Firewall aktiv"
