# SimpleTube
YouTube without distractions

Eine ablenkungsfreie, schlanke YouTube-Client-App auf Basis von **React Native** und **Expo**. SimpleTube zeigt ausschließlich reguläre Videos (keine Shorts) aus deinen selbst gewählten Kanälen an – ganz ohne YouTube-Login, Algorithmus-Empfehlungen oder API-Key.

## Features

- **Kuratierter Feed ohne Shorts:** Lädt Videos direkt über die öffentlichen YouTube-RSS-Feeds und wandelt Kanal-IDs (`UC...`) automatisch in Long-Form-Playlists (`UULF...`) um.
- **In-App-Kanalverwaltung:** Neue Kanäle direkt in der App per YouTube-Link (`@Handle`), Video-URL oder `UC...`-ID hinzufügen und lokal speichern (`AsyncStorage`).
- **Lokaler Fortschritt & Fortsetzen:** Speichert die genaue Wiedergabeposition lokal auf dem Gerät, zeigt Fortschrittsbalken sowie Status-Badges (`✓ Geschaut` ab 90 %, `⏸ Weiter bei MM:SS`) an und setzt angefangene Videos automatisch fort.
- **Fokus-Player ohne Bild-in-Bild:** Integrierter YouTube-Player mit Schnellsteuerung (`-15s`, `+15s`, Geschwindigkeit `1x`–`2x`, `Von vorne`), ohne PiP und mit automatischer Pause beim Minimieren der App.

## Projektstruktur

```text
SimpleTube/
├── App.tsx                         # Hauptansicht, RSS-Fetcher, Player & Kanal-Modal
├── src/
│   ├── channels.ts                 # Standard-Kanäle & UULF-Playlist-Konvertierung
│   ├── channelStorage.ts           # Lokale Kanal-Speicherung & URL/@Handle-Parser
│   └── watchHistory.ts             # Lokale Speicherung von Fortschritt & Geschaut-Status
├── .github/workflows/update.yml    # Optionaler Workflow für automatische EAS Updates
├── app.json                        # Expo-Konfiguration
└── package.json                    # Abhängigkeiten
```

## Installation & Start

### 1. Repository klonen & Abhängigkeiten installieren

```bash
git clone [https://github.com/jan-sltze/SimpleTube.git](https://github.com/jan-sltze/SimpleTube.git)
cd SimpleTube
npm install --legacy-peer-deps
```

### 2. Lokal mit Expo Go starten

```bash
npx expo start
```

Anschließend den QR-Code mit der **Expo Go**-App (iOS oder Android) scannen.

### 3. Eigene App / Android-APK über EAS Build erstellen (optional)

1. Kostenlosen Account auf [expo.dev](https://expo.dev) anlegen und `eas-cli` installieren:
   ```bash
   npm install -g eas-cli
   eas login
   eas init
   ```
2. Für eine installierbare Android-APK in `app.json` unter `"android"` einen Paketnamen ergänzen (z. B. `"package": "com.deinname.simpletube"`) und bauen:
   ```bash
   eas build -p android --profile preview
   ```

## Lizenz

Dieses Projekt steht unter der **MIT-Lizenz** – freie Nutzung, Anpassung und Weitergabe sind ausdrücklich erlaubt.
