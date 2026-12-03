---
name: "manjaro-release-update"
description: "Bestehende Installation des Feuerwehr Management Systems unter Manjaro/Linux (/var/www/feuerwehrmanagement) automatisiert mit einem Release-Paket (feuerwehr-management-system_vX.Y.Z.tar.gz) aktualisieren: Vorprüfung, update.sh aus dem Paket, Migrationen, Nachprüfung, Rollback-Hinweise. Direkt auf dem Server (Claude Code dort, ohne Repo) oder vom Entwicklungsrechner per SSH."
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

## Wo der Skill liegt, wo er läuft

- **Skill-Ordner** (`<skill-ordner>` unten): der Ordner dieser `SKILL.md`. Claude Code nennt ihn
  beim Laden des Skills als „Base directory“. Der Skill kommt entweder aus dem Repo
  (`feuerwehr-management/.claude/skills/manjaro-release-update`) oder aus dem Claude-Konto
  (claude.ai → Einstellungen → Skills; dann auf jedem Rechner mit diesem Konto verfügbar, auch
  ohne Repo). Liegt `apply-release.sh` nicht im Skill-Ordner, den Nutzer bitten, den Skill
  vollständig (mit Skript) neu hochzuladen; das Skript nicht nachbauen.
- **Betriebsart** feststellen:
  - **Auf dem Server:** `uname -s` ist `Linux` und `/var/www/feuerwehrmanagement` existiert.
    Claude Code läuft dort unter dem normalen Benutzer (z.B. `lb12admin`), nicht als root.
  - **Per SSH** vom Entwicklungsrechner: sonst. Den SSH-Host erfragen, z.B.
    `lb12admin@feuerwehr-server`.
- **Arbeitsordner** ist in beiden Fällen `~/fwm-release` auf dem Server: Dort liegen Paket und
  `apply-release.sh`, damit die Befehle für `sudo` kurz und immer gleich sind.

## sudo

`apply-release.sh` braucht root. Claude kann kein sudo-Passwort eingeben.

1. Prüfen, ob sudo ohne Passwort geht: `sudo -n true 2>/dev/null && echo sudo-ok`
   (per SSH: `ssh <host> 'sudo -n true 2>/dev/null && echo sudo-ok'`).
2. **Geht es:** Claude führt die Befehle selbst aus (das Update nur nach OK, siehe Schritt 5).
3. **Geht es nicht:** Claude nennt dem Nutzer den **vollständigen Befehl** und bittet, ihn mit
   vorangestelltem `!` einzugeben, z.B.
   `! sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --check`.
   Die Ausgabe landet im Gespräch, Claude wertet sie aus.
   - Klappt die Passwortabfrage über `!` nicht, den Befehl in einem zweiten Terminal ausführen
     lassen, mit `2>&1 | tee ~/fwm-release/<check|update>.log` am Ende; danach liest Claude
     die Log-Datei.
4. Keine sudoers-Regeln anlegen oder ändern, um das Passwort zu umgehen.

## Ablauf

### 1. Eingaben klären

- **System:** Produktiv- oder Backup-System? Empfehlung: erst das Backup-System, dort im
  Browser prüfen, dann das Produktivsystem.
- **Paket:** Pfad zum `.tar.gz`. Pakete nie selbst neu bauen, ohne dass der Nutzer es will.
  - Im Repo: meist `feuerwehr-management/releases/feuerwehr-management-system_v<version>.tar.gz`.
  - Auf dem Server suchen (ohne sudo):
    ```bash
    find ~ /tmp /media /run/media -maxdepth 4 -name 'feuerwehr-management-system_v*.tar.gz' -printf '%TY-%Tm-%Td %p\n' 2>/dev/null | sort
    ```
    Mehrere Treffer: die höchste Version vorschlagen und bestätigen lassen.
  - Nichts gefunden: Der Nutzer kopiert das Paket auf den Server, z.B. vom Entwicklungsrechner
    `scp feuerwehr-management/releases/<paket>.tar.gz <host>:fwm-release/` oder per USB-Stick.
- **Installierte Version** (ohne sudo):
  `grep -m1 '"version"' /var/www/feuerwehrmanagement/backend/package.json`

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

### 3. Arbeitsordner vorbereiten

```bash
# auf dem Server
mkdir -p ~/fwm-release
cp <skill-ordner>/apply-release.sh ~/fwm-release/
cp -n <paket> ~/fwm-release/        # entfällt, wenn es schon dort liegt
# per SSH vom Entwicklungsrechner
ssh <host> 'mkdir -p ~/fwm-release'
scp <paket> <skill-ordner>/apply-release.sh <host>:fwm-release/
```

Das Skript immer frisch aus dem Skill-Ordner kopieren, damit keine alte Fassung läuft.

### 4. Vorprüfung (ändert nichts)

```bash
# auf dem Server
sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --check
# per SSH
ssh -t <host> 'sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --check'
```

Ohne sudo-Rechte für Claude (Abschnitt „sudo“) gibt der Nutzer den Befehl mit `!` ein.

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
# auf dem Server
sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --yes
# per SSH
ssh -t <host> 'sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --yes'
```

- Führt Claude den Befehl selbst aus: im Hintergrund starten (`run_in_background`), weil er
  länger als 10 Minuten dauern kann, und auf die Benachrichtigung warten.
- Führt der Nutzer ihn mit `!` aus: Hinweis, dass die Eingabe bis zum Ende blockiert
  (10–20 Minuten) und die Verbindung (SSH, Terminal) so lange offen bleiben muss.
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
# falls nötig: Datenbank und Uploads aus dem Pre-Update-Backup (interaktiv, Nutzer führt aus;
# Rückfragen im Skript gehen nicht über Claude, daher in einem eigenen Terminal)
sudo bash /var/www/feuerwehrmanagement/scripts/restore.sh
# Programmstand: altes Paket einspielen; apply-release.sh nimmt dessen update.sh
sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<altes-paket>.tar.gz --yes --allow-downgrade
```

## Regeln

- Kein `--yes` ohne Zustimmung im aktuellen Gespräch, auch nicht nach einem erfolgreichen `--check`.
- Backups nie löschen. Nur `/opt/feuerwehr-releases` räumt das Skript selbst auf (die letzten drei bleiben).
- Keine Passwörter, Secrets oder `.env`-Inhalte ausgeben oder in Befehle schreiben.
- `update.sh` nicht von Hand mit einem anderen Quellordner aufrufen, solange `apply-release.sh` reicht.
- Nach dem Update keine Testdaten anlegen. Übungslagen o.ä. nur, wenn der Nutzer es will, und danach wieder löschen.
