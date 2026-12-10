# Browser support — what is known / 브라우저 지원 — 알려진 것

Written 2026-12-02. This file states what was actually checked, not what should work.
2026-12-02 작성. 동작해야 하는 것이 아니라 실제로 확인한 것을 적음.

## Checked / 확인한 것

| Browser | What was checked | By |
|---|---|---|
| Chromium (Claude desktop Browser pane, macOS) | Every step of the 2026-12 redesign (CHANGELOG 0.61 – 0.73): shell, view levels, Manager screen, icon font, light theme, Discretize, Import lines, Swarm, start screen, command palette; `runSelfCheck()` 251 / 251 | automated clicks and reads, screenshots |
| Safari / iPad | Video export with sound (CHANGELOG 0.60.1) | the author, before the redesign |

Nothing of the redesign (0.61 and later) was opened in Safari, Firefox, or on a phone or tablet.
재설계(0.61 이후)의 어떤 것도 Safari, Firefox, 휴대폰·태블릿에서 열어 보지 않음.

## What the app needs from the browser / 앱이 브라우저에 요구하는 것

| Feature | Used for | Without it |
|---|---|---|
| ES modules, `<script type="module">` | the whole app | does not start |
| Web Audio: `AudioContext`, `OfflineAudioContext` | playback, every render and export | no sound |
| `AudioWorklet` | Risset voice bank, Wave spectral bank (live) | Wave falls back to oscillators; Risset live playback needs it |
| Origin private file system (`navigator.storage.getDirectory`) | disk cache of rendered tracks (0.63.0) | tracks render again after a reload ("not cached"), nothing else changes |
| WebCodecs `VideoEncoder` / `MediaRecorder` | MP4 / video export | no video export |
| Web MIDI (`requestMIDIAccess`) | MIDI learn, playing from a controller | those two features only |
| `DataTransfer` constructor, `File` | start-screen examples (0.73.0) | examples do not open; Load still works |
| CSS: custom properties, `rgb(r g b / a)`, `display: contents`, `text-wrap: balance`, `:focus-visible`, `unicode-range` | layout, themes, icon font | wrong colours or layout in old browsers |
| Network | nothing since 0.74.0: Tailwind and the fonts are files of the project (`vendor/`, `fonts/`) | — |

## Known gaps / 알려진 빈 곳

- Offline use: the app makes no request to another host (0.74.0); it was not opened with the network actually off.
- The light theme is a first pass (CHANGELOG 0.67.0 lists what it does not cover).
- Touch: the toolbox column, Manager timeline drags and canvas editing were built with a mouse; not tried by touch since the redesign.
- Width under 900 px: the rail becomes a row; only the Manager placement was read at 800 px.
- UI zoom other than 100 %: the Manager screen offsets were not checked.
- Accessibility: controls have focus outlines and most have labels or titles; there was no screen-reader pass, canvases have no text alternative, and colour contrast was not measured.
