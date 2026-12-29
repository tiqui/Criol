🇧🇷 [Português](README.md) | 🇺🇸 English

# Criol for desktop and web

The Electron app (Windows, Linux, macOS) and the web version of Criol, with the same interface.
It plays music from folders on your computer, from Navidrome/Subsonic servers and from Jellyfin
servers. To download and use it, see the [main README](../README.en.md).

## Development

Requires Node.js 24 and pnpm 11. Run the commands inside this folder (`desktop/`).

```bash
pnpm install
pnpm dev            # desktop app with hot reload
pnpm dev:web        # web version at http://localhost:5180
pnpm lint           # types + ESLint
pnpm test           # tests
pnpm build          # desktop and web
pnpm package        # installers for the current OS (release/ folder)
```

The Docker image is built from this folder (`docker build -t criol .`).

## Structure

- `src/main`: the Electron main process (window, folder scanning, covers and streaming of local
  files).
- `src/renderer`: the interface (React), the same on desktop and web.
  - `sources`: a client for each source (Subsonic, Jellyfin, folder on desktop, folder in the
    browser).
  - `library`: library index, favorites and playlists.
  - `player`: queue, audio engine, radio and Auto DJ.
  - `insights`: history, statistics, profile, mixes and recaps.
- `src/shared`: code used by both sides (lyrics, text, types).

## Where your data lives

Everything stays on the device: the cached library, the listening history, the profile and the
mixes. Music files are only read, never modified. For servers, Criol stores only an access token,
not the password. The history can be exported and imported in **Settings → Profile and
history**; it accepts files from Criol (Android, desktop and web) and from Crify.

On first launch, data from Crify (this version's former name) is brought over automatically: on
desktop, the `Crify` folder in the app data is copied to `Criol` (`src/main/legacy-data.ts`); in
the browser and on desktop, the `crify_*` keys and `crify-*` databases are renamed to
`criol_*`/`criol-*` (`src/renderer/app/legacy-storage.ts`).
