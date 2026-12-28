---
name: "lb12-server-admin"
description: "Use when die LB12-Rechner (pcffwhswlb12-1 produktiv, -2 und -3 Backup) geprüft oder gewartet werden sollen: Läuft alles, sind die Backups in Ordnung, Systemstatus, Restore, Langzeitarchiv, Festplatten/SMART, OS-Update, Neustart, Cron-Jobs, Dienste. Nicht für das Einspielen eines Release-Pakets (dafür manjaro-release-update)."
---

# LB12-Rechner prüfen und warten

Produktivsystem einer Feuerwehr: Stabilität und Nachvollziehbarkeit gehen vor Tempo.

## Status prüfen

Auf `pcffwhswlb12-1` als `lb12admin` (nur lesend, unter einer Minute; -2/-3 per SSH-Schlüssel):

    bash <skill-ordner>/check-systems.sh        # alle; einzelne: check-systems.sh 3

`<skill-ordner>` ist der Ordner dieser Datei. Letzte Zeile: `RESULT: x Fehler, y Warnungen`
(Exit 0 ok, 1 Warnungen, 2 Fehler).

Jede WARN- und FEHLER-Zeile an der Quelle nachgehen, bevor sie gemeldet wird. Antwort an den Nutzer:
zuerst das Gesamturteil, dann je Rechner Dienste und Backups, dann Auffälligkeiten mit Vorschlag.
Auch nennen, was nicht prüfbar war (INFO-Zeilen, z. B. fehlendes `smartctl`).

## Rechner und Abläufe

| Rechner | Rolle |
| --- | --- |
| -1 | produktiv; erstellt die Backups; sshd ist aus |
| -2 | Backup-Host, spielt das Backup nächtlich ein |
| -3 | wie -2, zusätzlich Langzeitarchiv auf externer Platte `/mnt/archiv` |

| Zeit | Wo | Was | Log |
| --- | --- | --- | --- |
| alle 5 min | alle | `check-health.sh` (nur Probleme im Log) | `health.log` |
| 02:00 | -1 | `backup.sh` | `backup.log` |
| 03:00 | -1 | `transfer.sh` nach -3 und -2 | `/var/log/scp_transfer.log` |
| 04:30 | -2, -3 | `restore-auto.sh` | `restore-auto.log` |
| 06:00 | -3 | `archive-backup.sh` | `archiv.log` |
| 06:30 | -2 | `prune-backups.sh` | `prune.log` |
| So 05:00 | alle | `os-update.sh`, startet nie selbst neu | `/var/log/os-update.log` |

`smartd` läuft auf allen drei Rechnern (`/etc/smartd.conf`: täglich 12 Uhr Kurztest, monatlich Langtest);
Warnungen übernimmt `check-health.sh` ins `health.log`.

Logs ohne Pfad liegen in `/var/log/feuerwehrmanagement/`. Cron-Einträge stehen je nach Rechner in
`crontab -l`, `sudo crontab -l` oder `/etc/cron.d/`. Quellen der Skripte: `deploy/scripts/`;
installiert in `/var/www/feuerwehrmanagement/scripts/` und `/usr/local/sbin/`.

-2 und -3 werden jede Nacht mit dem Stand von -1 überschrieben: Daten nur auf -1 ändern.

## Änderungen

1. Ist-Zustand aller betroffenen Rechner erheben, Risiken nennen.
2. Was sofort wirkt (Updates, Neustart, Cron, Pakete, Restore, Löschen), erst anbieten und nach dem
   Ja des Nutzers ausführen.
3. Zuerst auf -3 testen, dann auf die übrigen Rechner, -1 zuletzt.
4. Danach `check-systems.sh` ausführen und das Ergebnis melden, auch Fehlschläge.
5. Skripte unter `deploy/scripts/` ablegen; Commit auf `support/1.5.0`, dann `--no-ff`-Merge in
   `main`; pushen nur auf Ansage.

**Neustart von -3:** Der Rechner bleibt dabei manchmal im BIOS-Menü hängen, dann hilft nur Aus- und
Einschalten vor Ort. Vorher klären, dass jemand vor Ort ist.

**Nach einem MariaDB-Update** prüfen, ob `mariadb-upgrade` nötig ist.
