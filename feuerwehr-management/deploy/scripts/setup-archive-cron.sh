#!/bin/bash
# =============================================================================
# Richtet das tägliche Langzeitarchiv der Backups auf dem Backup-Host ein.
# Voraussetzung: die Archivplatte ist per fstab unter /mnt/archiv eingehängt
# (ext4, Optionen nofail,x-systemd.device-timeout=10s, damit der Rechner
# auch ohne Platte startet).
# Ausführen als: sudo bash setup-archive-cron.sh
# =============================================================================
set -e

RED='\033[0;31m'; GREEN='\033[0;32m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}[INFO]${NC}  $*"; }
success() { echo -e "${GREEN}[OK]${NC}    $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

[[ $EUID -ne 0 ]] && error "Bitte als root ausführen: sudo bash setup-archive-cron.sh"
mountpoint -q /mnt/archiv || error "/mnt/archiv ist nicht eingehängt – erst Platte einrichten (siehe Kopf dieses Skripts)"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="/usr/local/sbin/feuerwehr-archive-backup.sh"
CRON_FILE="/etc/cron.d/feuerwehr-archive-backup"
LOG_DIR="/var/log/feuerwehrmanagement"

cp "${SCRIPT_DIR}/archive-backup.sh" "$TARGET"
chmod 700 "$TARGET"
mkdir -p "$LOG_DIR"
success "Skript installiert: ${TARGET}"

# Täglich 06:00 – nach Transfer (03:00), Restore (04:30) und OS-Update (So 05:00)
cat > "$CRON_FILE" << 'EOF'
# Feuerwehr Management System - Langzeitarchiv der Backups auf /mnt/archiv
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

0 6 * * * root /usr/local/sbin/feuerwehr-archive-backup.sh >> /var/log/feuerwehrmanagement/archiv.log 2>&1
EOF
chmod 644 "$CRON_FILE"
success "Cron-Job angelegt: ${CRON_FILE} (täglich 06:00)"

info "Log:            ${LOG_DIR}/archiv.log"
info "Manueller Lauf: sudo ${TARGET}"
info "Entfernen:      sudo rm ${CRON_FILE} ${TARGET}"
