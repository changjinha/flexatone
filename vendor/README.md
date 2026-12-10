# vendor / fonts — third-party files kept in the project so the app works offline

| File | What | Source | Licence |
|---|---|---|---|
| `vendor/tailwind-3.4.17.js` | Tailwind CSS Play CDN build 3.4.17 (generates the utility classes in the browser) | https://cdn.tailwindcss.com/3.4.17 | MIT |
| `fonts/plex.css`, `fonts/plex/*.woff2` | IBM Plex Mono 400 / 500, IBM Plex Sans KR 400 / 500 / 600 (294 unicode-range slices) | Google Fonts (fonts.googleapis.com / fonts.gstatic.com), copied 2026-12-02 | SIL Open Font License 1.1 |
| `fonts/flexatone-icons.ttf` | the app's own icon glyphs | built by `tools/build-icon-font.py` | project's own |

To update Tailwind: download the new versioned file next to the old one and change the `<script src>` in `index.html`.
