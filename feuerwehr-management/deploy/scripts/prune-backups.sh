#!/bin/bash
# =============================================================================
# Begrenzt die Tages-Backups auf einem Backup-Host, der Backups nur per
# transfer.sh empfängt und selbst kein backup.sh ausführt (z. B. -2).
# Auf -1 räumt backup.sh selbst auf, auf -3 übernimmt das archive-backup.sh.
#
# - löscht Tages-Backups älter als KEEP_DAILY Tage
# - behält aber immer die neuesten KEEP_MIN Backups, auch wenn sie älter sind:
#   bleibt der Transfer längere Zeit aus, wird so nie alles gelöscht
#
# Installation (als root):
#   install -m 700 prune-backups.sh /usr/local/sbin/feuerwehr-prune-backups.sh
#   echo '30 6 * * * root /usr/local/sbin/feuerwehr-prune-backups.sh >> /var/log/feuerwehrmanagement/prune.log 2>&1' \
#     > /etc/cron.d/feuerwehr-prune-backups
# =============================================================================
set -u

BACKUP_DIR="${BACKUP_DIR:-/var/www/feuerwehrmanagement/backups/daily}"
KEEP_DAILY=30
KEEP_MIN=7

log() { echo "$(date '+%F %T') $*"; }

[[ -d "$BACKUP_DIR" ]] || { log "FEHLER: ${BACKUP_DIR} fehlt"; exit 1; }

# Neueste KEEP_MIN Backups sind geschützt
mapfile -t PROTECTED < <(ls -1t "$BACKUP_DIR"/feuerwehr_*.tar.gz 2>/dev/null | head -n "$KEEP_MIN")

DELETED=0
while IFS= read -r f; do
    for p in "${PROTECTED[@]}"; do [[ "$f" == "$p" ]] && continue 2; done
    rm -f "$f" && DELETED=$((DELETED + 1))
done < <(find "$BACKUP_DIR" -name 'feuerwehr_*.tar.gz' -mtime +${KEEP_DAILY})

REMAINING=$(find "$BACKUP_DIR" -name 'feuerwehr_*.tar.gz' | wc -l)
log "Aufräumen: ${DELETED} Backup(s) älter als ${KEEP_DAILY} Tage gelöscht, ${REMAINING} verbleiben"
