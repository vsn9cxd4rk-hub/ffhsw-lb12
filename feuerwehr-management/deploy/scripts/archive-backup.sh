#!/bin/bash
# =============================================================================
# Langzeitarchiv der Backups auf einer externen Platte (Backup-Host).
# Wird täglich per Cron als root ausgeführt (siehe setup-archive-cron.sh).
#
# - kopiert jedes Tages-Backup (daily/ und das alte lokale archiv/) nach
#   ARCHIV/feuerwehr/taeglich und jedes Monats-Backup nach .../monatlich;
#   im Archiv wird nie etwas gelöscht
# - jede Kopie wird byteweise verglichen, bevor sie als fertig gilt
# - löscht lokal Tages-Backups älter als KEEP_LOCAL_DAYS, aber nur, wenn eine
#   identische Kopie im Archiv liegt
# - ist die Archivplatte nicht eingehängt, passiert nichts (Fehler im Log)
# =============================================================================
set -u

ARCHIV="/mnt/archiv"
SRC="/var/www/feuerwehrmanagement/backups"
DEST="${ARCHIV}/feuerwehr"
KEEP_LOCAL_DAYS=30

log() { echo "$(date '+%F %T') $*"; }

if ! mountpoint -q "$ARCHIV"; then
    log "FEHLER: ${ARCHIV} ist nicht eingehängt – Archivierung übersprungen"
    exit 1
fi

mkdir -p "${DEST}/taeglich" "${DEST}/monatlich"
RC=0
COPIED=0

# $1 = Quelldatei, $2 = Zielverzeichnis
archive_file() {
    local src="$1" target="$2/$(basename "$1")"
    [[ -f "$target" ]] && return 0
    if cp -p "$src" "${target}.part" && cmp -s "$src" "${target}.part" && mv "${target}.part" "$target"; then
        COPIED=$((COPIED + 1))
    else
        log "FEHLER: Kopie von ${src} fehlgeschlagen"
        rm -f "${target}.part"
        RC=1
    fi
}

shopt -s nullglob
for f in "${SRC}"/daily/*.tar.gz "${SRC}"/archiv/*.tar.gz; do
    archive_file "$f" "${DEST}/taeglich"
done
for f in "${SRC}"/monthly/*.tar.gz; do
    archive_file "$f" "${DEST}/monatlich"
done

# Erst alles auf die Platte schreiben, bevor lokal gelöscht wird
sync -f "$DEST"

# Lokal aufräumen: nur Tages-Backups, die identisch im Archiv liegen
DELETED=0
while IFS= read -r f; do
    if cmp -s "$f" "${DEST}/taeglich/$(basename "$f")"; then
        rm -f "$f" && DELETED=$((DELETED + 1))
    else
        log "WARNUNG: $(basename "$f") nicht identisch im Archiv – lokal behalten"
    fi
done < <(find "${SRC}/daily" -name 'feuerwehr_*.tar.gz' -mtime +${KEEP_LOCAL_DAYS})

FREE=$(df -h --output=avail "$ARCHIV" | tail -1 | tr -d ' ')
log "Archivierung: ${COPIED} neu archiviert, ${DELETED} lokal gelöscht (älter als ${KEEP_LOCAL_DAYS} Tage), Archiv frei: ${FREE}"
exit $RC
