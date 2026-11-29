# ChemQuest

A gamified, offline-first flashcard app (a progressive web app) for IB Chemistry SL, installed on an iPhone home screen. It has spaced repetition (Leitner boxes), XP and levels named after the elements, daily streaks with freezes, a syllabus world map with medals, boss battles and badges. Progress syncs to Firebase, and there is a live, read-only parent dashboard.

- **App:** `index.html`
- **Parent dashboard:** `dashboard.html`
- **Cards:** built from the Obsidian vault's `Flashcards/*.md` by `node tools/build.mjs`

## Develop

```sh
node tools/build.mjs        # rebuild data/cards.json and stamp a new service-worker version
node tools/test.mjs         # logic tests
python3 -m http.server 8765 # then open http://127.0.0.1:8765/index.html?local&demo&nosw
```

URL flags (for previewing only): `?local` runs without Firebase (progress is saved in the browser only), `&demo` seeds fake progress, `&nosw` skips the service worker, and `&view=session|map|badges|me|boss-S2` opens a screen directly.

Always run the build before publishing. It changes the service-worker version, which is what makes installed phones pick up the update.
