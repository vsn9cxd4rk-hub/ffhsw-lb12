#!/bin/bash
# =============================================================================
# Richtet das wöchentliche unbeaufsichtigte OS-Update (pacman -Syu) ein.
# Ausführen als: sudo bash setup-os-update-cron.sh
# =============================================================================
set -e

RED='\033[0;31m'; GREEN='\033[0;32m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}[INFO]${NC}  $*"; }
success() { echo -e "${GREEN}[OK]${NC}    $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

[[ $EUID -ne 0 ]] && error "Bitte als root ausführen: sudo bash setup-os-update-cron.sh"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="/usr/local/sbin/os-update.sh"
CRON_FILE="/etc/cron.d/os-update"
LOG="/var/log/os-update.log"

cp "${SCRIPT_DIR}/os-update.sh" "$TARGET"
chmod 700 "$TARGET"
success "Skript installiert: ${TARGET}"

# Sonntag 05:00 – nach Backup (02:00), Transfer (03:00) und Restore (04:30)
cat > "$CRON_FILE" << 'EOF'
# Wöchentliches unbeaufsichtigtes OS-Update (Manjaro/pacman)
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

0 5 * * 0 root /usr/local/sbin/os-update.sh >> /var/log/os-update.log 2>&1
EOF
chmod 644 "$CRON_FILE"
success "Cron-Job angelegt: ${CRON_FILE} (sonntags 05:00)"

systemctl is-active --quiet cronie || { systemctl enable --now cronie; success "cronie aktiviert"; }

info "Log: ${LOG}"
info "Manueller Test: sudo ${TARGET}"
info "Entfernen:      sudo rm ${CRON_FILE} ${TARGET}"
