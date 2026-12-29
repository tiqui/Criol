🇧🇷 [Português](README.md) | 🇺🇸 English

# Criol

A music player with a profile, automatic mixes, synced lyrics and a monthly recap of what you
listened to. It comes in two versions that share the same library, profile and mixes:

- **Android** ([`android/`](android)): plays the music in your phone's folders.
- **Desktop and web** ([`desktop/`](desktop)): Windows, Linux, macOS and the browser. Plays music
  from folders on your computer and from **Navidrome/Subsonic** and **Jellyfin** servers.

## What it looks like

### Android

<table>
  <tr>
    <td width="25%"><img src="prints/app/inicio.jpg" alt="Home with the daylist, On Repeat and the genre mixes"></td>
    <td width="25%"><img src="prints/app/tocando-agora.jpg" alt="Now playing with cover art, star rating and controls"></td>
    <td width="25%"><img src="prints/app/fila.jpg" alt="Queue with Auto DJ turned on"></td>
    <td width="25%"><img src="prints/app/letra.jpg" alt="Synced lyrics over the cover's color"></td>
  </tr>
  <tr>
    <td><b>Home</b>: daylist, On Repeat, time-of-day mixes and genre mixes.</td>
    <td><b>Now playing</b>: cover art, favorite, star rating and the skip back/forward buttons.</td>
    <td><b>Queue</b>: drag to reorder, with Auto DJ keeping the queue filled.</td>
    <td><b>Lyrics</b>: synced, over the cover's color.</td>
  </tr>
</table>

### Desktop and web

**Home**: shortcuts to what you played last, the Made for you mixes and your recently played
tracks.

![Criol home screen](prints/web/inicio.png)

**Lyrics on the side**: synced lyrics open in a panel on the right, next to the queue, without
leaving the screen you are on.

![Home screen with synced lyrics in the side panel](prints/web/inicio-com-letra.png)

**Now playing**: a full-screen view with the cover, the controls and the lyrics, over a
background made from the blurred cover itself.

![Now playing screen with cover art and synced lyrics](prints/web/tocando-agora.png)

**Profile**: minutes listened, day streak, Music DNA, Music clock, top charts, monthly
recaps, achievements and what you played last.

<img src="prints/web/perfil.png" alt="Profile page with stats, top charts and achievements" width="720">

## Download

The desktop installers are on the [releases page](https://github.com/tiqui/Criol/releases):

| System  | File |
| ------- | ---- |
| Windows | `Criol-<version>-win-x64.exe` (installer) or `.zip` |
| Linux   | `.AppImage`, `.deb` or `.tar.xz` |
| macOS   | `.dmg` (Apple Silicon and Intel) |

The installers are not signed. On Windows, click **More info → Run anyway** the first time; on
macOS, right-click the app → **Open**.

The Android app is built with Android Studio (see [`android/README.en.md`](android/README.en.md)).

## Web version (Docker)

```yaml
services:
    criol:
        image: ghcr.io/tiqui/criol:latest
        restart: unless-stopped
        ports:
            - 9180:9180
        volumes:
            - ./criol-data:/data # accounts and each user's data
            - /path/to/your/music:/music:ro # optional: your music folder
        environment:
            - CRIOL_SERVER_URL=https://navidrome.example.com # optional
            - CRIOL_SERVER_FALLBACK_URL=http://100.64.0.1:4533 # optional: another address for the same server
            - CRIOL_SERVER_TYPE=navidrome # navidrome, subsonic or jellyfin
            - CRIOL_SERVER_NAME=My music # optional
            - CRIOL_SERVER_LOCK=false # true: only this server can be used
```

With your music folder mounted at `/music`, Criol itself becomes the music server, with no need
for Navidrome or Jellyfin: it reads tags, genres, covers and lyrics from the files (the same code
as the desktop app) and checks the folder on its own every 15 minutes
(`CRIOL_MUSIC_RESCAN_MINUTES`). In the app, it shows up as **Server folder** when you add a
source.

Open `http://localhost:9180`. On the first visit, Criol asks you to create the administrator
account; after that, the administrator creates accounts for other people in **Settings →
Account**, as in Jellyfin. Each account has its own profile, listening history, settings, queue
and music servers (with their logins), all stored in the container (the `/data` folder): signing
in from another browser, another device or another address brings everything back, including the
track you stopped at. The `CRIOL_SERVER_*` variables only pre-fill the music server when you add
a source. With `CRIOL_ACCOUNTS=false`, there are no accounts and the data stays in each browser.
On the web, the local folder works in Chrome and Edge (the browser asks for permission to read the
folder) and stays in that browser only.

## Features

- **Library**: songs, albums, artists, genres, folders, playlists and favorites, with an
  accent-insensitive search.
- **Player**: queue with drag-to-reorder, shuffle, repeat, playback speed, sleep timer and system
  media controls. The queue and position are restored when you open the app.
- **Synced lyrics**: from `.lrc` files, from tags, from lyrics folders and, on desktop, from the
  server and from LRCLIB.
- **Made for you**: daylist, Morning/Afternoon/Evening Mix, On Repeat, Repeat Rewind, Discovery
  radar and genre mixes.
- **Song radio** and **Auto DJ**.
- **Profile**: minutes listened, day streak, Music DNA, Music clock, top charts, achievements
  and a **monthly recap**.
- **Appearance**: 16 themes and an accent color.
- **Server with two addresses** (desktop and web): a main one and a fallback, for example the
  local network IP and the Tailscale one. If one doesn't respond, Criol switches to the other on
  its own.

The listening history exported from one version can be imported into the other.

## Project structure

- [`desktop/`](desktop): Electron + React + TypeScript. How to run and build it is in
  [`desktop/README.en.md`](desktop/README.en.md).
- [`android/`](android): Kotlin + Jetpack Compose.

## License

[MIT](LICENSE).
