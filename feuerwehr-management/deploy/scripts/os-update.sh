#!/bin/bash
# =============================================================================
# Unbeaufsichtigtes Betriebssystem-Update (Manjaro/pacman).
# Wird wöchentlich per Cron als root ausgeführt (siehe setup-os-update-cron.sh).
#
# - aktualisiert zuerst die Keyrings, dann das komplette System (pacman -Syu)
# - startet MariaDB/nginx neu, wenn sie aktualisiert wurden; nach einem
#   MariaDB-Update läuft mariadb-upgrade
# - startet NICHT automatisch neu: wurde der Kernel aktualisiert, steht ein
#   Hinweis im Log und in /var/run/reboot-required
# =============================================================================
set -u

LOCK="/run/os-update.lock"
exec 9>"$LOCK"
if ! flock -n 9; then
    echo "$(date '+%F %T') Abbruch: os-update läuft bereits"
    exit 1
fi

log() { echo "$(date '+%F %T') $*"; }

[[ $EUID -ne 0 ]] && { log "FEHLER: muss als root laufen"; exit 1; }

export LANG=C
STAMP=$(mktemp)
pkgver() { pacman -Q "$1" 2>/dev/null | awk '{print $2}'; }

MARIADB_BEFORE=$(pkgver mariadb)
NGINX_BEFORE=$(pkgver nginx)

log "=== OS-Update auf $(hostname) gestartet ==="

# Keyrings zuerst, damit neue Signaturschlüssel das Update nicht blockieren
if ! pacman -Sy --needed --noconfirm archlinux-keyring manjaro-keyring; then
    log "FEHLER: Keyring-Update fehlgeschlagen"
    rm -f "$STAMP"; exit 1
fi

if ! pacman -Su --noconfirm; then
    log "FEHLER: pacman -Su fehlgeschlagen – System prüfen!"
    rm -f "$STAMP"; exit 1
fi
log "Paket-Update abgeschlossen"

# Dienste nach Update neu starten
MARIADB_AFTER=$(pkgver mariadb)
if [[ -n "$MARIADB_BEFORE" && "$MARIADB_BEFORE" != "$MARIADB_AFTER" ]]; then
    log "MariaDB aktualisiert ($MARIADB_BEFORE -> $MARIADB_AFTER), Neustart + mariadb-upgrade"
    systemctl try-restart mariadb && mariadb-upgrade || log "WARNUNG: MariaDB-Neustart/-Upgrade fehlgeschlagen"
fi

NGINX_AFTER=$(pkgver nginx)
if [[ -n "$NGINX_BEFORE" && "$NGINX_BEFORE" != "$NGINX_AFTER" ]]; then
    log "nginx aktualisiert ($NGINX_BEFORE -> $NGINX_AFTER), Neustart"
    nginx -t && systemctl try-restart nginx || log "WARNUNG: nginx-Neustart fehlgeschlagen"
fi

# Neue .pacnew-Dateien melden (Konfiguration wird von pacman nicht überschrieben)
NEW_PACNEW=$(find /etc -name '*.pacnew' -newer "$STAMP" 2>/dev/null)
[[ -n "$NEW_PACNEW" ]] && log "HINWEIS: neue .pacnew-Dateien, bitte prüfen: $(echo $NEW_PACNEW)"
rm -f "$STAMP"

# Kernel aktualisiert? Module des laufenden Kernels fehlen dann
if [[ ! -d "/usr/lib/modules/$(uname -r)" ]]; then
    log "HINWEIS: Kernel aktualisiert – Neustart erforderlich (läuft noch $(uname -r))"
    touch /var/run/reboot-required
fi

log "=== OS-Update beendet ==="
