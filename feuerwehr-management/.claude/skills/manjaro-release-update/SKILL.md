---
name: "manjaro-release-update"
description: "Bestehende Installation des Feuerwehr Management Systems unter Manjaro/Linux (/var/www/feuerwehrmanagement) automatisiert mit einem Release-Paket (feuerwehr-management-system_vX.Y.Z.tar.gz) aktualisieren: Vorprüfung, update.sh aus dem Paket, Migrationen, Nachprüfung, Rollback-Hinweise. Lokal auf dem Server oder per SSH."
---

# Release-Paket auf Manjaro einspielen

Aktualisiert eine **bestehende** Installation (`/var/www/feuerwehrmanagement`, pm2-Prozess
`feuerwehr-backend`, nginx) mit einem Paket aus `./create-release.sh`. Für Neuinstallationen
gilt `deploy/INSTALL-MANJARO.md`, nicht dieser Skill.

Die eigentliche Arbeit macht `apply-release.sh` (liegt neben dieser Datei). Es
- prüft das Paket (Aufbau, Version, keine Pfade außerhalb des Paketordners),
- prüft die Vorbedingungen: Node.js laut `engines` des neuen Backends, pm2, `.env`
  (JWT-Secret ≥ 32 Zeichen, `NODE_ENV`, `DATABASE_URL`), LibreOffice, `backup.sh`, 2 GB frei,
- verweigert gleiche oder ältere Versionen ohne `--allow-same` / `--allow-downgrade`,
- entpackt nach `/opt/feuerwehr-releases/<paket>` (die letzten drei bleiben für Rollbacks),
- installiert **`update.sh` aus dem Paket** (ein älteres Skript passt nicht zu neuen
  Prisma-Versionen, z.B. bricht das 1.4.x-Skript mit 1.5.0 ab),
- führt `update.sh` aus: Pre-Update-Backup, `npm ci`, Builds, SQL-Migrationen, pm2-Reload,
- prüft danach installierte Version, Health-Check, pm2, nginx und listet die Datenmigrationen.

Die letzte Ausgabezeile beginnt immer mit `RESULT:`:

| RESULT | Bedeutung |
| --- | --- |
| `PRECHECK_OK` | `--check` ohne Fehler; Warnungen trotzdem lesen |
| `PRECHECK_FAILED` | Vorbedingung fehlt, nichts geändert (Exit 2) |
| `ABORTED` | Paket ungültig, Version passt nicht oder kein root; nichts geändert (Exit 1) |
| `UPDATED a -> b` | erfolgreich, enthält Backup-Datei, Quellordner und Protokoll |
| `UPDATE_FAILED` | `update.sh` abgebrochen (Exit 3), System teilweise aktualisiert |
| `VERIFY_FAILED` | Update gelaufen, Nachprüfung schlägt fehl (Exit 4) |

## Ablauf

### 1. Eingaben klären

- **Paket:** Pfad zum `.tar.gz`. Liegt es im Repo, ist es meist
  `feuerwehr-management/releases/feuerwehr-management-system_v<version>.tar.gz`. Fehlt es,
  fragen. Pakete nie selbst neu bauen, ohne dass der Nutzer es will.
- **Ziel:** Läuft Claude Code auf dem Server selbst (`uname -a` zeigt Linux, und
  `/var/www/feuerwehrmanagement` existiert), dann lokal. Sonst einen SSH-Host erfragen, z.B.
  `lb12admin@feuerwehr-server`.
- **System:** Produktiv- oder Backup-System? Empfehlung: erst das Backup-System, dort im
  Browser prüfen, dann das Produktivsystem.

### 2. Paket lesen, bevor etwas auf den Server geht

```bash
PKG=<pfad>; TOP=$(tar -tzf "$PKG" | head -1 | cut -d/ -f1)
tar -xOzf "$PKG" "$TOP/CHANGELOG.md" | sed -n '1,60p'   # ältere Pakete ohne CHANGELOG.md: webapp/frontend/src/config/changelog.ts
tar -xOzf "$PKG" "$TOP/deploy/UPDATE-MANJARO.md" | sed -n '1,200p'
```

Danach die installierte Version ermitteln (Schritt 4 zeigt sie ebenfalls) und in
`UPDATE-MANJARO.md` **alle Abschnitte zwischen installierter und neuer Version** lesen.
Dem Nutzer knapp zusammenfassen:
- was sich für die Benutzer ändert,
- welche **manuellen Schritte** `apply-release.sh` nicht erledigt. Beispiele:
  - 1.3 → 1.4: JWT-Secret in der `.env` und die nginx-Konfiguration,
  - neue Berechtigungen, die in den Gruppen freigeschaltet werden müssen.

Manuelle Schritte am Server nur mit ausdrücklicher Zustimmung ausführen. Die `.env` nie
ausgeben: höchstens Längen prüfen oder `grep -c` verwenden.

### 3. Übertragen (nur bei SSH)

```bash
ssh <host> 'mkdir -p ~/fwm-release'
scp "$PKG" <skill-ordner>/apply-release.sh <host>:fwm-release/
```

`<skill-ordner>` ist `feuerwehr-management/.claude/skills/manjaro-release-update`. Läuft Claude
lokal auf dem Server, die Dateien direkt verwenden.

### 4. Vorprüfung (ändert nichts)

```bash
# lokal auf dem Server
sudo bash <skill-ordner>/apply-release.sh <paket> --check
# per SSH
ssh -t <host> 'sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --check'
```

Fragt `sudo` nach einem Passwort, kann Claude es nicht eingeben. Dann den Nutzer bitten, den
Befehl selbst mit vorangestelltem `!` auszuführen (z.B. `! ssh -t <host> 'sudo …'`), und die
Ausgabe lesen.

- Bei `PRECHECK_FAILED` die `[FEHLER]`-Zeilen erklären und die Abhilfe nennen, die das Skript
  angibt (z.B. `sudo pacman -Syu nodejs npm`). Systempakete nur nach Rückfrage installieren.
- Warnungen (LibreOffice fehlt, pm2 nicht online, `NODE_ENV`) dem Nutzer nennen; sie blockieren
  das Update nicht.

### 5. Update ausführen – nur nach ausdrücklichem OK

Vor dem Start bestätigen lassen und dabei nennen:
- System und Versionssprung,
- Dauer ca. 10–20 Minuten, das Backend ist ca. 1 Minute nicht erreichbar,
- dass vorher automatisch ein Backup angelegt wird.

Ein OK für das Backup-System gilt nicht für das Produktivsystem.

```bash
sudo bash <skill-ordner>/apply-release.sh <paket> --yes
ssh -t <host> 'sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --yes'
```

- Den Befehl im Hintergrund starten (`run_in_background`), weil er länger als 10 Minuten
  dauern kann, und auf die Benachrichtigung warten.
- Nach einem Abbruch die gleiche Version erneut einspielen: `--allow-same`.
  - Das ist sicher: Die SQL-Migrationen sind idempotent, und Datenmigrationen laufen nur einmal.

### 6. Ergebnis auswerten

**`UPDATED`:** Dem Nutzer melden:
- Version alt → neu,
- Backup-Datei und Protokollpfad,
- die Datenmigrationen aus der Ausgabe.

Danach die Browser-Prüfung aus dem passenden Abschnitt „Prüfen“ von `UPDATE-MANJARO.md`
nennen. Mindestens:
1. Mit Strg+F5 neu laden und anmelden.
2. Im Dialog „Über diese Anwendung“ steht die neue Version.
3. Ein PDF erzeugen (prüft LibreOffice).

**`UPDATE_FAILED`:** Die Zeilen am Ende des Protokolls lesen (das Skript gibt sie aus). Nicht
blind wiederholen. Typische Ursachen:

| Meldung | Ursache / Abhilfe |
| --- | --- |
| `npm ci` … `ENOSPC` / `ENOMEM` | Platz bzw. Speicher; aufräumen, dann `--allow-same` |
| `npm ci` … Netzwerkfehler | Registry nicht erreichbar; später `--allow-same` |
| `Script input, only 1 must be provided` | altes `update.sh` lief; kann mit `apply-release.sh` nicht passieren, sonst Skript aus dem Paket kopieren |
| SQL-Fehler bei `prisma db execute` | Migration und Datenbankstand prüfen, Ausgabe dem Nutzer zeigen; nicht von Hand ins Schema eingreifen ohne OK |
| `JWT_ACCESS_SECRET ist …` im pm2-Log | `.env` korrigieren (UPDATE-MANJARO.md, 1.4.0 Schritt 3), dann `pm2 reload feuerwehr-backend` |

**`VERIFY_FAILED`:** Ausgeben lassen:
- `pm2 logs feuerwehr-backend --lines 80 --nostream`,
- `curl -s http://127.0.0.1:3001/api/health`.

Mit dem Nutzer entscheiden: korrigieren oder Rollback.

### 7. Rollback (nur auf Wunsch)

Erst den Abschnitt „Rollback“ der neuen Version in `UPDATE-MANJARO.md` lesen. Er sagt, ob ein
Datenbank-Restore nötig ist. Bei 1.5.0 → 1.4.1 ist keiner nötig, bei 1.4.0 → 1.3.x schon.

```bash
# falls nötig: Datenbank und Uploads aus dem Pre-Update-Backup (interaktiv, Nutzer führt aus)
sudo bash /var/www/feuerwehrmanagement/scripts/restore.sh
# Programmstand: altes Paket einspielen; apply-release.sh nimmt dessen update.sh
sudo bash apply-release.sh <altes-paket>.tar.gz --yes --allow-downgrade
```

## Regeln

- Kein `--yes` ohne Zustimmung im aktuellen Gespräch, auch nicht nach einem erfolgreichen `--check`.
- Backups nie löschen. Nur `/opt/feuerwehr-releases` räumt das Skript selbst auf (die letzten drei bleiben).
- Keine Passwörter, Secrets oder `.env`-Inhalte ausgeben oder in Befehle schreiben.
- `update.sh` nicht von Hand mit einem anderen Quellordner aufrufen, solange `apply-release.sh` reicht.
- Nach dem Update keine Testdaten anlegen. Übungslagen o.ä. nur, wenn der Nutzer es will, und danach wieder löschen.
