# Test: Automatischer Sync (Schritt 1)

Diese Testversion (Branch `test/auto-sync`, Version 1.1.0-test) prüft auf deiner echten Uhr drei Fragen:

1. Kann die Uhr-App über einen **Hintergrund-Dienst** senden? Test 1 prüft das bei offener Seite, Test 2 und 3 ohne.
2. Startet ein **Weckalarm** den Sync zuverlässig, auch wenn die Uhr gesperrt ist?
3. Laufen **tägliche Syncs am Morgen und am Abend**? Der Abend-Sync soll den Puls vor Mitternacht abdecken.

Nebenbei klären wir die **Einheit der Erholungszeit**.

Der bisherige manuelle Sync auf der Startseite funktioniert unverändert. Supabase musst du für diesen Test nicht anpassen.

## Installieren

```bash
git fetch origin
git checkout test/auto-sync
npm install
zeus preview
```

Scanne den QR-Code mit der Zepp-App, wie bei der ersten Installation. Die Zepp-App am iPhone muss während der Tests im Hintergrund offen bleiben, also nicht wegwischen.

## Test 1: Hintergrund-Dienst (2 Minuten)

Mach diesen Test zuerst: Hier erlaubst du der Uhr einmalig Hintergrunddienste. Ohne diese Erlaubnis können die Alarme in Test 2 und 3 still scheitern.

1. Öffne auf der Uhr **My Performance Sync**, scrolle ganz nach unten und tippe auf **Auto-Sync testen**.
2. Tippe auf **1. Jetzt im Hintergrund**. Beim ersten Mal fragt die Uhr nach der Erlaubnis für Hintergrunddienste: erlauben.
3. Nach ein paar Sekunden, spätestens nach 45 Sekunden, sollte im Protokoll stehen: `Test jetzt: OK bis Supabase`.

## Test 2: Weckalarm bei gesperrter Uhr (5 Minuten)

1. Tippe auf **2. Weckalarm in 2 Min**.
2. Verlasse sofort die App und lass die Uhr dunkel werden. Das iPhone darf gesperrt sein, die Zepp-App muss aber im Hintergrund laufen.
3. Warte 3 Minuten, öffne dann wieder **Auto-Sync testen** und lies das Protokoll.

Mögliche Ergebnisse:

| Protokoll | Bedeutung |
| --- | --- |
| `Weckalarm-Test: OK bis Supabase` | Funktioniert, Ziel erreicht |
| `Weckalarm-Test: Bluetooth/Zepp-App-Fehler` | Uhr ist aufgewacht, aber die Zepp-App am iPhone hat nicht geantwortet (iOS hat sie pausiert) |
| `Weckalarm-Test: keine Antwort (Timeout)` | Dienst lief, aber nach 45 Sekunden kam keine Antwort von der Zepp-App |
| `Weckalarm-Test: gestartet`, auch nach 1 Minute nichts danach | Dienst ist gestartet und abgestürzt |
| Kein Eintrag | Der Alarm hat den Dienst nicht gestartet |
| `Netzfehler`, `HTTP-Fehler`, `Konfig fehlt` | Uhr und iPhone haben geklappt, aber der Upload zu Supabase nicht (wie beim manuellen Sync) |
| `lief schon, ignoriert` | Ein zweiter Start kam, während der erste noch lief; unkritisch |

Mach Test 2 zweimal: einmal mit der Zepp-App gerade erst im Hintergrund, einmal nachdem das iPhone mindestens 30 Minuten gesperrt war.

## Test 3: Tägliche Syncs (über Nacht)

1. Stelle mit **Morgenzeit ändern** ein, wann du meistens wach bist (06:00 bis 09:00). Der Abend-Sync ist in dieser Testversion fest auf 23:30. Die Uhrzeit kommt von der Uhr selbst. Nach der Zeitumstellung Ende März einmal aus- und wieder einschalten.
2. Tippe auf **3. Täglich an/aus**. Im Status muss stehen: `Täglich AN`.
3. Am nächsten Morgen: Protokoll ansehen. Die Einträge `Abend` und `Morgen` sollten beide `OK bis Supabase` zeigen.
4. Lass die täglichen Syncs zwei bis drei Nächte laufen.

## Test 4: Einheit der Erholungszeit (1 Minute)

Auf der Startseite steht `Erholung: <Zahl>`. Vergleiche die Zahl mit der Erholungszeit in der Zepp-App (in Stunden). Notier dir beide Werte.

## Was du mir danach schickst

- Ergebnis von Test 1 und beiden Durchläufen von Test 2 (gern ein Foto vom Protokoll)
- Protokoll nach 2 bis 3 Nächten von Test 3
- Erholungszeit: Wert auf der Uhr und Wert in der Zepp-App

Danach kommt **Schritt 2 (Stopp)**: Ich zeige dir die Ergebnisse, das Datenmodell und den Bauplan mit Zeitschätzung. Erst nach deinem OK geht es weiter.

## Technische Hinweise

- Neuer Hintergrund-Dienst: `app-service/auto_sync.js`. Er sammelt dieselben Sensoren wie der manuelle Sync und schickt sie über die Zepp-App an `sync-health-snapshot`. Danach beendet er sich selbst.
- Jeder Snapshot trägt jetzt das Feld `syncTrigger` (`manual`, `service_start`, `alarm_test`, `alarm_morning`, `alarm_evening`). Die Edge Function legt es mit im Rohdaten-Archiv `health_snapshots` ab, eine Migration ist nicht nötig.
- Das Protokoll liegt auf der Uhr in `auto_sync_log.json` (die letzten 20 Läufe).
- Neue Berechtigungen: `device:os.bg_service`, `device:os.alarm`.
- Ausschalten: **3. Täglich an/aus** erneut tippen. Das bitte immer zuerst tun, bevor du zurück auf `main` wechselst und neu installierst, sonst können gespeicherte Alarme übrig bleiben.
