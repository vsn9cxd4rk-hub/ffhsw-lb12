#!/bin/bash
# Überträgt das neueste tägliche Backup an alle Backup-Server.
# Ein Fehler bei einem Ziel hält die übrigen nicht auf; Exit-Code 1, wenn mindestens eines fehlschlug.

BACKUP_DIR="/var/www/feuerwehrmanagement/backups/daily"
DEST_USER="lb12admin"
DEST_HOSTS="pcffwhswlb12-3.local pcffwhswlb12-2.local"
DEST_PATH="/var/www/feuerwehrmanagement/backups/daily"
LOG="/var/log/scp_transfer.log"

LATEST=$(ls -t "$BACKUP_DIR"/*.tar.gz 2>/dev/null | head -n 1)

if [ -z "$LATEST" ]; then
    echo "$(date): FEHLER - Keine Backup-Datei gefunden in $BACKUP_DIR" >> "$LOG"
    exit 1
fi

RC=0
for DEST_HOST in $DEST_HOSTS; do
    echo "$(date): Übertrage $(basename "$LATEST") nach $DEST_HOST" >> "$LOG"
    if scp -i ~/.ssh/id_ed25519 -o BatchMode=yes -o ConnectTimeout=10 \
        "$LATEST" "$DEST_USER@$DEST_HOST:$DEST_PATH/" >> "$LOG" 2>&1; then
        echo "$(date): OK - $(basename "$LATEST") nach $DEST_HOST übertragen" >> "$LOG"
    else
        echo "$(date): FEHLER - Übertragung nach $DEST_HOST fehlgeschlagen" >> "$LOG"
        RC=1
    fi
done
exit $RC
