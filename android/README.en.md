🇧🇷 [Português](README.md) | 🇺🇸 English

# Criol

A music player for Android that plays files from folders on the phone itself.

> The Android app's interface is in Brazilian Portuguese. Where this README names a button or
> menu, the on-screen label is shown in parentheses.

## How to build

1. In Android Studio: **File > Open** and pick this folder (`android/`).
2. Wait for Gradle to sync.
3. Connect your phone (with USB debugging on) and click **Run**. Or build the APK with
   **Build > Generate App Bundles or APKs > Generate APKs**.

Use the **release** variant for everyday use (Build Variants > app > release). It goes through
R8, weighs ~5 MB and runs much more smoothly than the debug build. It is signed with the debug
key, so it installs straight onto the phone.

## First run

Open the app, tap **Add folder** (*Adicionar pasta*) and pick the folder where your music is (for
example, `Music`). You can add more than one in **Settings** (*Configurações*).

## Features

- Home with carousels: recently played, recently added, most played, explore, genres, favorite
  albums and new releases.
- Library: songs, albums (grid or list), artists, genres, folders and favorites, with sorting and
  fast scrolling.
- Accent-insensitive search.
- Album, artist, genre and folder pages, with a header in the cover's color.
- Full-screen player with a blurred cover background, swipe the cover to change tracks, drag
  down to close, buttons to skip back/forward a few seconds, shuffle and repeat.
- Queue with drag-to-reorder. Shuffle is handled by the player itself: the current song keeps
  playing, the queue shows the shuffled order, "Play next" goes right after the current song and
  turning shuffle off restores the original order.
- Synced lyrics (an `.lrc` next to the song, in a lyrics folder chosen in Settings, matched by
  file name, "Artist - Title" or title, or embedded in MP3, FLAC, OGG/Opus and M4A tags). Tap a
  line to jump to it.
- Favorites, 0 to 5 star ratings and play counts.
- Playlists (create, rename, delete, reorder, a custom image that can be a GIF) and automatic
  playlists.
- Sleep timer, playback speed, notification with controls, lock screen, Bluetooth headphones and
  pause when the headphones are disconnected.
- The queue and position are restored when you open the app.
- Auto DJ: when the queue is running out, it adds similar songs (or albums).
- **Song radio** (in the three-dot menu of any song or in the player menu): plays the song
  followed by a never-ending queue of similar ones. It uses genre, artist, era, artists that
  appear together on tracks and what you usually listen to in the same session; it avoids playing
  the same artist back to back and live/remastered versions of the same song. You can stop the
  radio from the queue.
- 3×1, 3×3 and 4×4 widgets in the app's theme colors; the 3×3 and 4×4 have the blurred cover as
  background, a progress bar and times. They work even with the app closed.
- 16 themes and a customizable accent color. **Follow the day**: light from 6 AM to 6 PM, dark at
  night.
- **Sound** (Settings): even volume across songs (ReplayGain from the tags, per track or per
  album; on the phone it only lowers volume), smooth transitions from 1 to 12 s (smooth or linear
  curve, with an option to join tracks from the same album) and a 10-band equalizer with 12
  presets.
- **Updates**: the app checks for new versions in the GitHub releases (tag `android-vX.Y` with
  the `.apk` attached), shows a notice on Home, and in Settings > About shows what changed and
  downloads and installs it. The notice can be turned off. This is the only thing that uses the
  internet.
- **Made for you** (on Home): the **daylist**, which changes with each part of the day (morning,
  afternoon, evening, late night) and has your genres, the day of the week and the time of day in
  its title; plus **On Repeat**, **Repeat Rewind**, **Morning/Afternoon/Evening Mix**,
  **Discovery radar** and genre mixes. With no history yet, they use play counts and the library.
  You can regenerate any mix and save it as a playlist.
- **Profile** (tap the avatar on Home): name, bio, photo and banner (both accept GIFs) and color;
  minutes listened, plays, day streak; music DNA (Night Owl, Explorer, Loyal...); listening clock
  by hour and day of the week; top artists, songs and genres (4 weeks, 6 months or all time);
  achievements (you can pin one to your profile); recently played; export, import and delete the
  history.
- **Monthly recap**: when the month ends, Criol builds a recap (time listened, artist and song of
  the month, minutes per day, top charts) and lets you know. The current month shows as "So far".
- Listening history recording can be turned off in Settings > Profile and history.

## Fast scan

With permission to read music (the app asks when you pick the first folder; you can turn it on in
Settings > Library > Fast scan (*Leitura rápida*)), Criol still uses only the folders you chose,
but:
- it gets the tags from Android's media index in a single query, instead of opening file by file
  (only for new or changed songs; if the index doesn't match the file, it reads the file);
- it doesn't scan the folders when the app opens if nothing has changed on the device since the
  last scan (Android 11+, folders on the device storage or SD card);
- it notices new songs on its own while it is open.

Without the permission, everything works as before.

## Where your data lives

Everything is kept in the app's internal storage:
- `criol.db` (SQLite): favorites, ratings, plays, playlists and listening history. Each change
  writes only the row that changed;
- `library.bin` (tag cache), `queue.json` (the queue; the position is kept in the app's
  preferences), the `art/` folder (covers), `profile.json` (profile and monthly recaps),
  `mixes.json` (generated mixes), the profile photo and banner, and the `playlist_images/` folder
  (playlist images).

When updating from an old version, `userdata.json` and the files in `listening/` are imported
into the database once; the original is kept as `userdata.json.migrated` and in
`listening/backup/`. Your music files are only read, never modified.
