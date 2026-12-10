# Islands 11 — Swarm: Program Notes and Track Anatomy

> A stand-alone edition covering only Islands 11. It includes an introduction to the app, the history of the work leading up to 11, and how to read the video, so this document can be read on its own.
>
> - **Part 1, Program notes**, is written for an interviewer reading it alongside the rendered video.
> - **Part 2, Track anatomy**, is a technical description of every track.
>
> Text in `[ ]` is for the composer to confirm or fill in. Colours and names are read directly from the Space Master settings of the preset file. The reference file is the 26 November version used for the video render (`~/Downloads/islands_11.json`). It has the same sounding tracks, spatial settings and modulations as the 25 November version in `example/`. The one difference is that some Warps are handled by the Chaos, Wave and Cloud studios. In the rendered video, each name is shown as a label next to its trajectory (when the label size is not 0).

---

# Part 1 · Program notes

## 1. What Flexatone is

**Flexatone** is a browser-based composition environment [that I developed]. It rests on one idea: **sound is treated not as notes but as lines drawn over time.**

The app is made of several **studios**, each with its own way of drawing sound over time.

| Studio | What it does | In Islands 11 |
|---|---|---|
| **Glissando** | Draws pitch as a continuous curve | Five stations (S1 · S3 · S5 · S7 · S8), the stutter clips and control tracks, most Warps |
| **Draw** | Turns hand-drawn strokes into sound | Three stations (S2 · S4 · S6) and the Floor |
| **Sampler** | Plays a recording along those lines | Every sound |
| **Space** | Places sounds in 3-D space around a listener and moves them. The listener's head orientation can move too | Every layer's position, and the listener's rotation |
| **Chaos** | Bakes the trajectory of an attractor (Lorenz, Rössler, Duffing, …) into pitch lines | 1 Warp (Rössler) |
| **Wave** | Solves a wave equation on a string to make a field on the pitch axis | 1 Warp |
| **Cloud** | Makes a cloud of grains from centre and width rules | 2 Warps |
| **Manager** | Stacks several studios as tracks into one piece (the DAW mixer role) | The whole piece |
| Risset · Field · Grid · Tempo · Fractal, etc. | Endlessly rising/falling tones, vector-field particles, space warping, canons, fractals | Not used (Risset and Field remain only as muted tracks) |

In this piece Chaos, Wave and Cloud make no sound. They are used only as Warp tracks, supplying lines that bend other tracks. Every sound is a recorded sample.

Four devices matter most in this piece.

1. **The Sampler's two reading modes**
   - **Tape**: when the line rises, the recording speeds up and its pitch rises with it, like varispeed on old tape.
   - **Pitch**: the recording is read in short grains, so the duration stays and only the pitch follows the line. Lowering the playback speed to 0.2–0.6× stretches the recording 2–5 times into a smeared sound.
2. **The Space Master** — each Manager track takes a place around the listener and moves along a 3-D trajectory.
   - As it moves away it becomes quieter, darker and arrives later.
   - As it approaches or recedes, the Doppler effect bends its pitch.
   - The speed of sound is lowered to 30% of the real value to exaggerate all of this.
   - Output is binaural (3-D audio for headphones). [Confirm performance/submission format]
3. **Listener rotation** — the listener stays in the centre but turns and tilts their head. The direction each sound arrives from never stops changing.
4. **Warp** — control lines that make no sound. They bend other tracks' pitch, time, level, tremolo and brightness. Layers also act on each other: when one layer sounds, another is pushed down (ducking), trembles, or brightens. A Warp's line is either drawn directly in Glissando or taken from a line made by the Chaos (attractor), Wave (wave field) or Cloud (cloud centre) studio.

### How the pieces were made

[Choose wording to fit the submission.] I set the conditions of each piece in words: the number of layers, contrasts of duration, principles of spatial placement, degrees of instability, and so on. The generator scripts that turn those conditions into thousands of actual sound fragments and trajectories were written [with Claude Code]. Levels were set by rendering each track separately in the app and measuring it.

---

## 2. Up to Islands 11 — a history of the work

Islands 11 stands at the end of a chain of requests that began with manager 16–21 and ran up to a revision on 26 November 2026. At each stage the composer set conditions in words, and generator scripts turned them into sound fragments and trajectories. Each stage's result became material for the next.

| Date | Stage | The composer's request (gist) | What remains in 11 |
|---|---|---|---|
| 11-24 | manager 16–18 · Root / Fifth / Third | Use every studio and the Sampler, centred on harmonics such as fifths and thirds rather than tonal melody | Dividing registers on a harmonic series |
| 11-24, night | Same three pieces · trajectories | The orbits are all circles or line segments at one height, so the many sources are hard to tell apart; change their shapes and angles | 3-D trajectories that are not circles, use of height |
| [confirm date] | manager 19–21 · Cuts (3 min) | Keep the sound changing through 0.5–4 s region solos, contrast in turn by level → timbre → pitch, emphasise the source with the strongest Doppler, let the meta-rhythm of the rules accelerate | A form whose sections keep changing |
| 11-25 | Islands 1–3 (3 min) | Duplicate 19–21 with the first minute of manager_20 as reference. Seven shared conditions (below). 1 a zigzag relay of short fragments, 2 four layers of different lengths interacting, 3 endless instability with at most four layers | All the shared conditions, the relay |
| 11-25 | Islands 4–6 | Propose ten ways to make them "more aggressive and active" and apply at least seven to each piece | Pumping, retrigger stutter, time shocks, square-wave tremolo, brightness bursts, dives, antiphony |
| 11-25 | Islands 7–9 | Take parts of 4, 5 and 6 and mix them (collage · braid · cut-up) | Upper and lower limits on the number of layers |
| [confirm date and order] | manager 22–27 | [Confirm request wording] Every effect automated, polyrhythmic retrigger stutters, reverse · mirror · rate takes | 3:2 retrigger stutter |
| 11-25 | **Islands 10–12** (7′30″–8′) | "Using the presets worked on most recently, three of 7–8 minutes, fierce, with sound moving without pause (position, pitch, level, register, every parameter)" | The piece 11 itself |
| 11-26 | Revision of 10–12 | [Confirm request wording] Some Warps replaced by Chaos, Wave and Cloud tracks | Rössler brightness, Wave level, boundary drops held by Cloud |

**The seven shared conditions of Islands 1–3** (carried through to 11)

1. A compound source that keeps changing through fades
2. A different frequency band for each layer, with slightly different gains
3. A different place in space for each layer
4. Not only circles but spirals and custom trajectories, with effective use of height
5. Placement that allows for the delay due to distance from the listener — no empty space in the sound
6. Effective use of Warp
7. Additive-synthesis synth sounds replaced by recordings (sf-5, sf-6)

**The ten "aggressive ideas" of Islands 4–6** (proposed by Claude and chosen per piece; the idea numbers in the table below)

1. Sidechain pumping (−12…−18 dB, 5 ms attack)
2. Retrigger stutter
3. Very fast close trajectories (2.5× faster, 40% closer, sound ×0.3)
4. Time-Warp shocks (tape)
5. Square-wave tremolo gating 3→14 Hz
6. Density acceleration
7. Dynamic contrast (3× attack, ±5 dB accents)
8. Brightness bursts + noise hits
9. Tape dives (−7…−12 semitones)
10. Spatial antiphony (front↔back, above↔below)

**Where 11's devices came from**

The pairings below were drawn up by comparing the design of the presets and generator scripts. The conversations of the time did not state "this comes from there".

| Device in 11 | Source |
|---|---|
| Eight stations, each with its own register, place and gain | Islands 1–3 conditions 2 · 3 |
| Star, Lissajous and conical-spiral trajectories, heights differing by 2–12 m | The night-of-11-24 trajectory request, condition 4 |
| Sections change every 8–25 s, never the same kind twice in a row | The contrast rules of manager 19–21 |
| Relay sections (streams overlapping as they change station) | Islands 1 relay |
| Stutter sections and the 3:2 retrigger stutter clips | The retrigger stutter of Islands 5 (idea 2), the polyrhythmic stutters of manager 22–27 |
| The opposite station's answer, the S1↔S8 pitch mirror | Idea 10, spatial antiphony (realised as a pitch mirror in 6) |
| Other stations ducked when the far or near station strikes | Idea 1, sidechain pumping |
| The Floor's square-wave tremolo 2→14 Hz | Idea 5, square-wave tremolo |
| Time zigzag on the eight stations | Idea 4, time-Warp shocks (tape) |
| Brightness bursts and noise hits at the peaks | Idea 8 |
| −9-semitone drop at boundaries, tape dive after stutters | Idea 9, tape dives |
| Each fragment moved earlier by its distance delay, at least three sounding | Condition 5 |
| Grain sections (the swarm rotating), chorale sections, the moving register centre | New in 10–12 |
| Listener rotation, per-source spatial lanes, intensity arcs | New in 10–12 |
| Rössler-attractor brightness, Wave level, drops held by Cloud | The revision of 11-26 |

---

## 3. How to read the video

- **Centre** = the listener. **Dot** = one layer. **Line traced by a dot** = that layer's trajectory. **Label** = the layer's name.
- **Bright dot** = a layer that is sounding now. Brightness follows its level relative to the loudest sound at that moment. A silent layer remains only as a faint ring.
- **Expanding circle** = the sound's wavefront. Because the speed of sound is slowed, a distant dot is heard only after its circle reaches the listener.
- **Listener rotation**: the app's Space view draws the sources in a fixed room and turns only the heading (nose) of the listener marker in the centre. So in the video it is the centre marker that turns, not the dots. In the sound it is the opposite: every sound turns around the head. [Check that the listener heading marker is visible in the video]
- Warps are not lines, so they do not appear in the video. They show only in the sound and in the brightness of the dots.
- [Video layout: state whether it is the top view or the 4-way split (top · front · side · 3-D). Height changes are easiest to see in the front/side or 3-D views.]

**Colour names** (the table in section 5 gives each station's sound and place)

| Colour | Name | In Islands 11 |
|---|---|---|
| `#38bdf8` | sky blue | S1 · front (lowest station) |
| `#a78bfa` | violet | S2 · back |
| `#f472b6` | pink | S3 · left |
| `#fbbf24` | yellow | S4 · right |
| `#34d399` | green | S5 · high front |
| `#fb923c` | orange | S6 · low back |
| `#e879f9` | magenta | S7 · farthest station, stutter clip a |
| `#f87171` | red | S8 · nearest station (highest register) |
| `#64748b` | slate | Floor |
| `#22d3ee` | cyan | Stutter clip b |

---

## 4. Request and material

**The request**: "Using the presets worked on most recently, make three presets of 7–8 minutes. They must be fierce, with sound moving without pause (position, pitch, level, register — every possible parameter included)." The composer added that the earlier presets need not be carried over as they were. 11 is the second of the three pieces made from this request (10 Vortex, 11 Swarm, 12 Fault lines). Combining the devices of Islands 1–9 with those of manager 22–27 and using every recording in the Islands folder was decided during generation. [Confirm whether it was the composer's instruction] Because the pieces are long, the app's timeline limit was raised from 300 to 600 seconds at the composer's instruction.

**Revision of 26 November**: some Warps were later replaced by Chaos, Wave and Cloud studio tracks. The sound sources are unchanged, and the video was rendered from this version. [Confirm the wording of the request for this revision]

**Who decided what**

| Decided by | What |
|---|---|
| Composer | 7–8 minutes, starting from the most recent presets, every parameter (position, pitch, level, register, …) moving without pause, no need to carry the earlier presets over as they were, raising the timeline limit to 600 s |
| Generation (Claude) | Reading "the most recent presets" as Islands 1–9 and manager 22–27, the form of Swarm (eight stations, four kinds of section), the choice of segments, listener rotation and per-source lanes, intensity arcs, level calibration, fragment chains for render speed |
| To confirm | The wording of the questions and answers exchanged during the work, and of the request for the 26 November revision (Chaos · Wave · Cloud) |

**Material**: seven recordings — an organ (*Mirage-Fantasy-Afterimage*), sf-1, sf-3, sf-4, sf-5, sf-6, and cicadas recorded in Venice. [One line on what each recording is] 11 uses 18 segments cut from these. No synthesised sound is used.

**Harmony**: the fundamental is F#1 (46.249 Hz), and the eight stations divide its harmonic series from the bottom (harmonics 2–4) to the top (harmonics 27–82). The fundamentals of 10 and 12, made with it, are D1 and A#0, so the three fundamentals form an augmented triad, a major third apart. [Confirm whether this was intended and whether to mention it]

**Render figures** (25 November version, Space on / off): RMS −22.5 / −18.5 dB, peak 0.89 / 0.95, quietest second −34.4 / −25.9 dB. By the numbers there is no clipping and no gap, but the render has not been listened to.

---

## 5. Islands 11 — Swarm (7′45″, fundamental F#1)

**In one line**: there are eight stations around and above the listener, each with its own register and a small, fast trajectory. The sound moves between these eight stations in swarms.

| Colour | Label | Register (harmonics) | Sound | Station |
|---|---|---|---|---|
| sky blue | S1 · Front | 2–4 | Low sf-6, low organ | 9 m in front |
| violet | S2 · Back | 3–7 | Organ, sf-4 | 9 m behind |
| pink | S3 · Left | 4–11 | sf-4, dark sf-6 | A five-pointed star on the left, 10–13 m away, 4–8 m high |
| yellow | S4 · Right | 7–14 | sf-6, sf-1 | 9 m to the right |
| green | S5 · High front | 8–21 | High sf-6, sf-3, cicadas | Above and in front, 8–12 m high |
| orange | S6 · Low back | 14–33 | sf-5, cicadas, bright sf-6 | Behind and below, 2–6 m lower than the listener |
| magenta | S7 · Far left-front | 20–50 | sf-5 noise, sf-3 | The farthest station, left-front, 14–24 m |
| red | S8 · Near right-back | 27–82 | sf-5, sf-1, cicadas | The nearest station, a star 4–10 m away at right-back |
| slate | Floor | 1–6 | Swells of low organ and sf-6, tape dives | A wide conical spiral circling the floor |
| magenta / cyan | Stutter clip 1–4 a / b | — | sf-5 noise + sf-1 / noisy sf-4 + bright sf-6 | Above and in front, left (a) and right (b) |

- **Four kinds of section** alternate (30 sections of 8–25 s; the same kind never comes twice in a row).
  - **Relay** (7 sections): 3–6 streams overlap, changing station as they go.
  - **Grain** (8): grains travel round the eight stations in order of azimuth, so the whole swarm rotates. They speed up to 30 per second.
  - **Stutter** (6): one station repeats the same gesture faster and faster, and the opposite station answers with a long note.
  - **Chorale** (9): four stations overlap long, tilting glissandi of 3–7 s. During these, vibrato is applied to all eight stations.
- **The register centre moves.** The station where sound gathers sweeps from the low station (S1) to the high one (S8) on a 71-second cycle, sometimes leaping.
- **Retrigger stutters**: 1:00–1:22, 2:48–3:16, 4:30–5:00, 6:24–6:58. The magenta clip restarts from its beginning 3 times per bar and the cyan clip 2 times. The bar shrinks from 1.2 s to 0.45 s, so a 3:2 polyrhythm accelerates.
- **Events at section boundaries**: at 13 boundaries (including the start of all six stutter sections), every sound drops 9 semitones and comes back. At the end of each stutter section the Floor makes a 14-semitone tape dive.
- **Warps from other studios**: the 13 boundary drops are carried by the centre lines of two Cloud tracks. The brightness wobble of the four upper stations (S5–S8) is handled by Chaos (a Rössler attractor) from 2:20 to 6:20, and the level wobble of the three lower stations (S1–S3) by Wave from 3:00 to 5:00.
- **Peaks** 0:27, 1:29, 2:05, 3:11, 3:45, 4:54, 5:35, 6:48, 7:16: everything brightens by +10 dB and magenta S7 strikes five noise hits.
- **Listener**: every 3–11 s it swings 45–180° (about 90 times, up to 336° per second). A slow drifting rotation lies beneath.
- **How layers react to each other**: when the far magenta S7 strikes, S1 and S2 in front and behind are ducked; when the near red S8 strikes, S3 is ducked. When the Floor swells, S5 slowly draws back, as if breathing. When S1's pitch rises, S8's falls in mirror.

**What to watch in the video**: the eight dots each circle in place, and the lit dots move about like a swarm. In grain sections the lit dot travels round the circle. In stutter sections only two opposite dots are lit.

## 6. To check before submission

- [ ] Wording of the app introduction: who developed it, and whether and how to mention AI tools
- [ ] One line on the source of each of the seven recordings
- [ ] The [confirm date] / [confirm request wording] cells of the history table (date of manager 19–21, request and order of manager 22–27, request for the 26 November revision)
- [ ] Video layout (top view / 4-way split) and whether name labels are on
- [ ] Compare the times and the "What to watch" descriptions with the video. The times are design values and have not been checked against the actual video
- [ ] Directions (left/right/front) follow the layer names and room coordinates. Check that the top of the video is the front of the room (+y)
- [ ] How the listener rotation looks in the video (the direction of the centre marker). During rotation, "left/right" no longer matches the listener's ears
- [ ] Whether any "Generation" item under "Who decided what" was in fact set by the composer in an answer (wording of the questions and answers during the work)
- [ ] That the video was rendered from the 26 November version (`~/Downloads/islands_11.json`)

---


# Part 2 · Track anatomy

> Every value was read by script directly from the presets used for the video renders (`~/Downloads/islands_11.json`, saved 2026-11-26) and from the generator `gen_long.py` (`.backup/2026-11-25-islands-long/`). The generator made the 25 November version (`example/islands_11.json`); the 26 November version replaces some of their Warps with Chaos, Wave and Cloud tracks (1.6).
> The values of the Chaos, Wave and Cloud Warps were computed by running the app's own Warp code (`js/audio/warp-sources.js`, `js/modules/pitch-warp.js`) in the browser.
> The exceptions are delay, distance attenuation, Doppler and air absorption. These four were computed from the paths in the files and the app's formulas (`js/studios/space/space-engine.js`).
> Times are score times (seconds). A "fragment" is one voice (Glissando) or one stroke (Draw) in a track.
> `[check in render]` marks points judged from the code but not yet heard in a render.

---

## 0. Common signal flow

```
segment ─▶ Sampler voice ─▶ fragment envelope ─▶ track (Manager channel) ─▶ Space Master ─▶ master limiter
(sample)   tape/pitch read     fade in/out          fader · tremolo            delay · distance att.   ceiling −1 dB
               ▲                                      ▲   ▲                    air absorption · Doppler
               │ pitch line (Glissando curve /        │   │                    per-source spatial lanes
               │            Draw stroke)              │   │                    listener orientation lanes
               │                                      │   │                    binaural panning
               │                                      │   └── modulation input (sent by another track)
               └─────────────── Warp track ───────────┘       level · pitch · brightness · tremolo · retrigger
                               bends pitch · time · level · tremolo · brightness
```

### 0.1 Material: recording segments ("sounds")

The segments below were cut from seven recordings. The generator (`smp()` in `gen_islands.py`) set a sample gain for each segment to bring its RMS to about −20 dB, so every segment starts at the same level. Some segments are used under several names (high a · high b · smear of sf-6 156–178 s; tone · noise of sf-5).

**Segments carried over from 1–9**

| Name (label in file) | Source segment | Root (MIDI) | Use |
|---|---|---|---|
| sf-6 low | sf-6 112–120 s | 46.1 | Low register. Pitch mode ×0.5 (2× stretch), ×0.2 (5× stretch, smeared) |
| sf-6 high a | sf-6 156–166 s | 69.1 | Mid-high register |
| sf-6 high b | sf-6 168–178 s | 78.0 | High register |
| sf-6 smear | sf-6 156–178 s | 72.0 | Pitch ×0.22 (about 4.5× stretch). For the Shepard fall |
| sf-5 tone | sf-5 2.6–7.2 s | 85.2 | Pitched part. Tape, or pitch ×0.6 |
| sf-5 noise | sf-5 0–2.4 s | 85.2 | Noisy attack part. Darts and noise hits |
| Organ | organ 14–22 s | 44.0 (G#) | Tape, or pitch ×0.4 |
| sf-4 | sf-4 46–52 s | 53.95 | Tape, or pitch ×0.4 |
| sf-1 | whole | 69.2 | Tape |
| sf-3 | sf-3 10–15.5 s | 90.0 | Tape |
| Venice cicadas | cicadas 60–66 s | 72.0 | Tape |

The root of sf-3 (10–15.5 s) was raised from 72 in 1–9 to 90, so that the tape ratio stays near 1 in high registers and the noise is not sped up too much.

**Segments newly cut for 10–12** (11 uses 10 of them)

| Name | Source segment | Root | Use |
|---|---|---|---|
| Organ (28–36 s) | organ 28–36 s | 51.0 | Tape, or pitch ×0.4 |
| Organ (48–58 s, low) | organ 48–58 s | 42.1 | Low register. Pitch ×0.3 |
| Venice cicadas (68–76 s) | cicadas 68–76 s | 72.0 | Tape, or pitch ×0.5 |
| sf-3 (22–32 s) | sf-3 22–32 s | 90.0 | Noise. Tape |
| sf-4 (40–46 s, noisy) | sf-4 40–46 s | 92.0 | Noise. Tape |
| sf-4 (8–14 s) | sf-4 8–14 s | 58.9 | Tape, or pitch ×0.4 |
| sf-6 (28–36 s, dark) | sf-6 28–36 s | 54.1 | Tape, or pitch ×0.35 |
| sf-6 (64–72 s) | sf-6 64–72 s | 60.1 | Tape, or pitch ×0.4 |
| sf-6 (188–198 s, low) | sf-6 188–198 s | 46.1 | Low register. Pitch ×0.3 |
| sf-6 (212–219 s, bright) | sf-6 212.5–219.5 s | 78.4 | High register. Tape, or pitch ×0.5 |

Counted from the file's `samples` list, 11 uses 18 segments. Of the segments newly cut for 10–12, Organ 38–46 s (bright organ) is not used in 11.

### 0.2 The Sampler's two reading modes

- **Tape**: playback rate is `2^((pitch line − root)/12)`. As the pitch rises the recording runs faster and shorter, and its formants and noise texture rise with it.
- **Pitch**: grain resynthesis (90–180 ms grains). The read position advances at `speed`, and only each grain's pitch follows the pitch line. `speed` 0.5 equals a 2× stretch and 0.2 a 5× stretch, so the time structure of the original recording is smeared.
- **Loop**: every segment plays as a loop with a 120–500 ms crossfade at the seam, so a fragment longer than its segment does not break.

### 0.3 Fragments and pitch lines

- **Glissando track**: one fragment is one voice. A voice has a start time, a duration, a pitch curve (40–80 custom points on a log scale) and a gain envelope (about 20–40 points).
- **Draw track**: one fragment is one hand stroke. A stroke is a series of (time, pitch, thickness) points, and the thickness becomes gain.
- **Pitch unit**: given as the harmonic number (n) of the fundamental F#1 = 46.249 Hz (MIDI 30). The MIDI value of harmonic n is `30 + 12·log2(n)`.

### 0.4 Warp tracks

A Warp track is a track that makes no sound. In this piece most are Glissando tracks and some are Chaos, Wave or Cloud tracks (1.6). In a Glissando Warp, the displacement D(t) of a line from its reference point is added to a parameter of the target tracks. Sensitivity is 1 everywhere.

| Parameter | Meaning of D |
|---|---|
| pitch | semitones |
| bright | high-shelf dB |
| level | dB |
| trem | tremolo depth. Depth = \|D\|/12, so D 12 is depth 1.0 (`warp-config.js`) |
| time | moves the playback time earlier or later |

- **Time modes**
  - `keep`: moves only time and keeps pitch.
  - `tape`: time and pitch move together; faster means higher.
- **After the line ends**
  - `return`: goes back to 0 over 0.6 s (2.5 s in some cases).
  - `hold`: keeps the last value.
- **Targets**: an empty list means every sounding track in the piece ("ALL" in the tables below).
- **Video**: Warp tracks are not registered as sources in the Space Master, so they never appear as dots or trajectories.

### 0.5 Modulation (track → track)

- **Source side (src)**
  - `env`: envelope. Responds when an onset crosses a −30 dB threshold.
  - `pitch`: pitch.
  - `trig`: onset trigger.
- **Destination side (dst)**
  - `gain`: dB. Negative means ducking.
  - `pitch`: semitones. Follows the source's pitch movement in mirror.
  - `bright`: brightness. When the source's pitch rises, the destination brightens.
  - `trem`: tremolo depth.
  - `retrig`: restarts a clip from its beginning.
- **Response**: attack and release are set in ms. A 5 ms attack with a 120–180 ms release sounds like "pumping"; a 900 ms release sounds like "breathing". In the diagrams, `(5/160)` means attack 5 ms, release 160 ms.

### 0.6 Space Master

- **Listener**: at the origin (0, 0, 0); at yaw 0° the front faces +y. The head orientation moves with the lanes in 1.1.
- **Panning**: binaural.
- **Reference distance**: 8 m. Distance attenuation is `8 / max(r, 8)`, so it is 0 dB within 8 m and −6 dB at 16 m.
- **Air absorption** (on tracks where enabled): low-pass cutoff `18 kHz / (1 + r/40 m)`. 14.7 kHz at 9 m, 11.6 kHz at 22 m. The filter is not strong; distant sounds just lose a little top end.
- **Speed of sound**: 343 × 0.3 = 102.9 m/s. Delay is `r / c`.
- **Doppler**: since path speed v is constant, the upper bound of the pitch shift is `−12·log2(1 − v/c)` semitones when approaching and `12·log2(1 + v/c)` when receding. The actual shift is smaller, as only the component towards the listener counts. In 11 this is further raised to the power of the `dopplerAmt` lane (1.2).
- **Delay compensation**: the generator moved each fragment earlier by the extra delay computed from the path position at that time (that track's delay − the piece's minimum delay), so the heard time matches the score time.
- **Paths**: all paths are 3-D splines.
  - `loop`: circles a closed curve continuously.
  - `pingpong`: goes back and forth along an open curve.

### 0.7 The two muted tracks

Risset (off) and Field (off) (`is11_risset_off`, `is11_field_off`). The app's Manager always creates the Risset and Field studios when a project opens, so these two tracks remain in the files.

- State: muted, −60 dB, outside the cycle.
- They contribute nothing to the sound or the video.

---

## 1. Devices added in 10–12

The generator is `gen_long.py`. It reuses the layer, path, Warp and modulation functions of `gen_islands.py` (the generator of 1–9) and adds the following. The eleven new segments are listed in 0.1.

### 1.1 Listener orientation lanes (`listener.orient.mode = 'lanes'`)

- Yaw, pitch (forward/back tilt) and roll (sideways tilt) are time lanes (900 · 400 · 400 points). The generator defined an angular velocity ω(t) and integrated it to build the yaw lane.
- The position is fixed at the origin, so distance, delay, distance attenuation and Doppler are independent of the rotation. Only the direction of binaural panning changes. This is also why the delay compensation (0.6) still holds.
- One lane step is about 0.5 s. Although the generator wrote fast turns of 0.2–0.8 s, the audible turn is spread to 0.5 s or more by the lane resolution.
- Display: the Space view draws sources in room coordinates and rotates only the listener marker (`listenerStateAt` in `space-engine.js` puts the yaw into `headingDeg`).

### 1.2 Per-source spatial lanes (`source.lanes`, `space-engine.js:1292–1306`)

| Lane | Unit | Effect |
|---|---|---|
| `gain` | dB | Applied on top of distance attenuation |
| `bright` | octaves | Low-pass cutoff × 2^value, clamped to 200 Hz–20 kHz. Tracks without air absorption start from 20 kHz |
| `dopplerAmt` | exponent 0–2 | Observed frequency = source frequency × (Doppler ratio)^value. At 2 the Doppler shift in semitones doubles |
| `width` | 0–1 | Source width (0 = point, 1 = widest) |
| `air` | factor | Divides the 40 m air-absorption distance. Higher values darken the top end more |

"Doppler max" in the cards below is the formula in 0.6 multiplied by that track's maximum `dopplerAmt`.

### 1.3 Fragment chains

When fragments shorter than 0.8 s use the same segment and follow each other within 3 s (chain length up to 25 s), they were joined inside one voice (or stroke) with silent gaps. The sound is the same; only the number of voices to render drops by 4–14 times. That is why the cards list "voices" and "fragments" separately. The "gesture" counts in the cards were taken from fragment names, and a chain carries the name of its first fragment, so they are approximate (especially grain, stutter and relay in 11).

### 1.4 Gap filling

From 2 s until 3 s before the end, at least three layers at 20% level or more are always sounding. Where there were too few, the fragment that had just ended was extended.

### 1.5 Intensity arcs

Nine arcs in `ARCS` define an intensity I(t) between 0.45 and 1.0. I(t) multiplies fragment length, accents, repetition rate, Warp width, Doppler strength and listener rotation. A brightness burst and noise hits are placed at the peak of each arc.

### 1.6 Warps drawn by other studios (Chaos · Wave · Cloud)

In the 26 November versions some Warps were replaced by tracks of other studios. These tracks make no sound either (a track with Warp on is excluded from the sounding tracks). They are not Space Master sources, so they do not appear in the video. The app reads each studio as a Warp as follows (`warp-sources.js`).

| Studio | What becomes the Warp | Displacement D |
|---|---|---|
| Cloud | Not the grains but the rules: cloud centre c(t) and width | c(t) − c(0). With constant width and collapse 0 the scale is 1, so D is the same at every pitch |
| Chaos | The pitch line mapped from the attractor trajectory (the line shown in the Master View) | line − reference; with reference `mean`, the line's mean |
| Wave | The string's displacement field u(t, pitch) — the field itself, not the ridges (`disp` mode) | amount · u / max\|u\|, smoothed over 0.5 s |

- **2 Cloud Warps**: between events the centre curve is flat at 0.5 (D = 0). At each event it bends in the same shape as the generator's short Warp. The curve's range is 36–84 (48 semitones), so 0.01 of curve height is 0.48 semitones. The boundary drops, which used to be 13 short Glissando Warps, are grouped into 2 tracks. According to the preset description, this keeps the track count within the Space Master's source limit (64).
- **2 Chaos and Wave Warps**: each takes over a 120–240 s stretch of one Glissando Warp. Over that stretch the Glissando Warp falls to 0 over 4 s (measured: D = 0 from 4–5 s after the start of the stretch until 4–5 s before its end), and the new track fades in and out over 4 s. Targets are the same, and the width of the wobble (standard deviation) was matched to the original Warp.

| Track | Piece | Studio · settings | Warp taken over · span | Target | Measured D |
|---|---|---|---|---|---|
| `cx11_bright` | 11 | Chaos · Rössler (a 0.2, b 0.2, c 5.7), x → 58.5–73.5, mean reference | `wx11_bright` brightness · 140–380 s | S5–S8 | brightness −6.8 … +8.1 dB |
| `wv11_level` | 11 | Wave · wave equation, absorbing boundary, 2 drivers (x 0.3 · 0.09 Hz, x 0.75 · 0.14 Hz), pitch 38–74, amount 4.2 | `wx11_level` level · 180–300 s | S1–S3 | level −3.7 … +3.5 dB |

- The Wave drivers are on only for 0–95 s and 8–98 s; the remaining 20-odd seconds are waves dying away at the absorbing boundary. Because the field lies on the pitch axis, D differs slightly with the target's pitch (within 0.2 dB).
- The character of each attractor remains in its Warp. Lorenz x jumps irregularly between two wings, Rössler x circles almost periodically with occasional large excursions, and Duffing x moves between two wells. So even at the same width it moves irregularly, unlike the sine products of the Glissando Warps. [check in render]

---

## 2. Islands 11 — Swarm (17 sounding tracks + 8 control tracks + 2 muted, 27 Warps (Glissando 23 · Chaos 1 · Wave 1 · Cloud 2), 15 modulations)

465 s, fundamental F#1 = 46.249 Hz.

```
magenta S7 ──env −10 dB (5/150)──▶ sky blue S1, violet S2
red S8 ──env −8 dB (5/120)───▶ pink S3
orange S6 ──pitch → bright ×1.2──▶ violet S2
slate Floor ──env −5 dB (20/800)──▶ green S5     ("breath")
yellow S4 ──env → trem +0.4 ────▶ slate Floor
sky blue S1 ──pitch → pitch ×−5──▶ red S8      (pitch mirror)
control cx11_ka/kb ──trig → retrig──▶ stutter clips v11_stutka/kb  (k = 0–3, 8 of them)
```

**30 sections** (reconstructed from the generator's seed 1111 and checked against the Warp spans)

| Kind | Count | Sections (start, s) |
|---|---|---|
| Grain | 8 | 0 · 22.5 · 143.4 · 181.0 · 227.5 · 269.5 · 303.2 · 357.9 |
| Chorale | 9 | 12.1 · 31.2 · 108.4 · 210.7 · 259.5 · 319.2 · 347.5 · 392.6 · 426.8 |
| Relay | 7 | 53.5 · 93.8 · 200.8 · 281.6 · 327.5 · 379.8 · 455.7 |
| Stutter | 6 | 76.7 · 132.9 · 165.7 · 249.7 · 409.5 · 436.5 |

Section length is 9–28 × (1.15 − 0.4I) s, and the same kind never comes twice in a row.

**Choosing stations** (`pick`): the eight stations are ordered by register (S1 = 0 … S8 = 7).

- Register centre c(t) = 3.5 + 3.3·sin(2πt/71 − 1.2) + 1.2·sin(2πt/23). In one of every three 37-second units it jumps by ±2.5.
- Each station's weight is exp(−((i − c)/2.2)²) + 0.05. Stations already sounding are excluded.
- So the station where sound gathers sweeps between low and high on a 71-second cycle.

**Generation rules by section kind**

- **Relay**: 3 + round(3I) streams. Fragments 0.8–3.2 × (1.2 − 0.5I) s; each next fragment enters at another station over the previous one's fade-out. Glides (40%), wobbles (35%), 1–2 semitone tilts (25%), accents {−5, 0, 0, +3, +5} dB.
- **Grain**: travels round the eight stations in their current order of azimuth (50% in reverse). Accelerates from 10–18 × (0.8 + 0.6I) per second up to 30 per second; grains are 0.07–0.25 s. The 0th and 4th stations in the order (roughly opposite each other) hold sustained tones throughout the section.
- **Stutter**: one station repeats a single 1–7 semitone glide for 2–5 s, starting at 5–9 per second and speeding up ×1.07 per note (up to 26 per second). The opposite station (7 − i: S1↔S8, S2↔S7, S3↔S6, S4↔S5) answers with a long note of the same length.
- **Chorale**: every 2.5–4.5 s, four stations overlap long notes of 3–7 s. Each note tilts by ±3 semitones and wobbles 0.2–0.9 semitones at 1–5 Hz.

**Listener**: ω(t) = 14·sin(2πt/41) °/s plus fast turns.

- Fast turns: every 3–11 × (1.2 − 0.5I) s, a 45–180° turn over 0.3–0.8 s with a sin² shape. The direction is slightly biased towards bringing the accumulated angle back to 0.
- Values read from the lane: about 90 turns faster than 70°/s, max 336°/s, 104 reversals, yaw range −657° … +799°.
- Pitch 25·sin(2πt/31)·I = ±25°. Roll 15·sin(2πt/47 + 1) = ±15°.

**Shared lanes (S1–S8, Floor)**: gain 3·sin(2πt/(17 + 5i) + i), ±3 dB (periods 17–57 s). dopplerAmt 0.6 + 1.0·I·(0.5 + 0.5·sin(2πt/(29 + 3i))) = 0.6–1.6.

**Influences shared by the eight stations**

- Time: `wx11_jolt` (S1–S8, tape, ±(2 + 6I), every 0.35–1.2 s, measured ±7.5).
- Pitch
  - `wx11_reg` (ALL): 2.2·sin(2πt/83) + 0.8·sin(2πt/19), ±3 semitones.
  - 9 chorale vibratos (S1–S8): one per chorale section, 0.5–1.6 semitones, 3.9–8.5 Hz.
  - 13 boundary drops (Cloud `cl11_dropa` · `cl11_dropb`, ALL, −9 semitones, a − 0.2 … a + 3.5 s): at the start of sections 3 · 6 · 9 · 11 · 13 · 16 · 17 · 19 · 22 · 26 · 27 · 28 · 29.
- Brightness: 9 bursts (ALL, +10 dB, 6 s) at peaks 27.0 · 89.0 · 125.0 · 191.2 · 225.0 · 293.5 · 335.0 · 408.0 · 436.1 s.

The cards below list only what is not among these shared influences.

### `v11_s1` — sky blue · S1 · Front

| Item | Value |
|---|---|
| Studio | Glissando · 148 voices (36 chains) · 572 fragments · sounding 254 s |
| Gestures | grain 389 · relay 85 · stutter 70 · chorale 22 · sustain/answer 6 |
| Range | D#2–A3 = harmonics 1.7–4.8 (station harmonics 2, 3, 4) |
| Material | All tape or low pitch-mode: sf-6 188–198 tape (215) · Organ 48–58 tape (184) · sf-6 112–120 pitch ×0.5 (173) |
| Fader | −4.0 dB |
| Path | Lissajous centred at front (0, 9, 2), amplitudes 3 · 2 · 2 m, 1:2:3, 6 s period, 5.6 m/s |
| Spatial values | 7.5–11.6 m → delay 72–112 ms · 0 … −3.2 dB · Doppler max +1.5 / −1.4 |

- **Role**: the lowest of the eight stations. When the register centre is low, sound gathers here.
- **Contribution**: the low register in front. It supports the bass with the Floor, but unlike the Floor it is cut short.
- **Affected by**: `wx11_level` (S1–S3): 5·sin(2πt/13)·sin(2πt/3.7), ±5 dB; 180–300 s is handled by Wave `wv11_level` (−3.7 … +3.5 dB). `md11_duck` from magenta S7: −10 dB (5/150).
- **Affects**: `md11_pp` → red S8 pitch ×−5. When S1 rises, the opposite S8 falls. The opposite pair of the stutter sections (S1↔S8) is also tied by pitch.

### `v11_s2` — violet · S2 · Back

| Item | Value |
|---|---|
| Studio | Draw · 138 strokes (42 chains) · 743 fragments · sounding 233 s |
| Gestures | grain 395 · stutter 235 · relay 88 · chorale 21 · sustain/answer 4 |
| Range | A#2–E4 = harmonics 2.5–7.3 (station harmonics 3–6) |
| Material | All tape: Organ 28–36 (322) · sf-4 8–14 (263) · Organ 14–22 (158) |
| Fader | −0.3 dB |
| Path | Lissajous centred behind (0, −9, 1), amplitudes 4 · 2 · 2 m, 2:1:3, 7 s period, 6.2 m/s |
| Spatial values | 7.5–12.0 m → delay 73–117 ms · 0 … −3.5 dB · Doppler max +1.7 / −1.6 |

- **Role**: S1's partner behind. The station with the most organ.
- **Contribution**: the low-mid registers in front (S1) and behind (S2) stand symmetrically, so when the listener turns 180° the two stations swapping places is heard most clearly.
- **Affected by**: `wx11_level` (±5 dB; Wave at 180–300 s). magenta S7 `md11_duck2` (−10 dB). orange S6 `md11_light`: when S6's pitch rises, S2 brightens (×1.2).
- **Affects**: nothing.

### `v11_s3` — pink · S3 · Left

| Item | Value |
|---|---|
| Studio | Glissando · 150 voices (50 chains) · 986 fragments (the most of the eight) · sounding 221 s |
| Gestures | grain 534 · stutter 358 · relay 72 · chorale 19 · answer 3 |
| Range | G3–B4 = harmonics 4.2–10.9 (station harmonics 5–9) |
| Material | All tape: sf-6 28–36 (469) · sf-6 64–72 (259) · sf-4 46–52 (258) |
| Fader | −5.9 dB |
| Path | Pentagram centred at left (−9, 0), radius 4 m, height 6 ± 2 m, one turn per 4 s, 10.5 m/s |
| Spatial values | 9.6–13.5 m → delay 93–131 ms · −1.6 … −4.5 dB · Doppler max +3.0 / −2.7 |

- **Role**: the middle register, left and above.
- **Contribution**: the second-fastest of the eight; the Doppler breaks at every point of the star. It carries the most stutters, so the "left-hand repetitions" in stutter sections are usually here.
- **Affected by**: `wx11_level` (±5 dB; Wave at 180–300 s). red S8 `md11_duck3` (−8 dB, 5/120).
- **Affects**: nothing.

### `v11_s4` — yellow · S4 · Right

| Item | Value |
|---|---|
| Studio | Draw · 132 strokes (36 chains) · 640 fragments · sounding 243 s |
| Gestures | grain 416 · stutter 133 · relay 64 · chorale 20 · answer 7 |
| Range | D#4–E5 = harmonics 6.7–14.3 (station harmonics 8–12) |
| Material | sf-1 tape (269) · sf-6 156–178 pitch ×0.5 (215) · sf-6 64–72 pitch ×0.4 (156) |
| Fader | −0.9 dB |
| Path | Lissajous centred at right (9, 0, 0), amplitudes 2 · 4 · 3 m, 3:2:1, 5 s period, 8.9 m/s |
| Spatial values | 7.2–11.9 m → delay 70–116 ms · 0 … −3.5 dB · Doppler max +2.4 / −2.2 |

- **Role**: S3's partner on the right. It is at the listener's ear height (±3 m), so the left–right contrast is clear.
- **Contribution**: mid-high register. This station receives no level or brightness Warp (`wx11_level`, `wx11_bright`, or the Wave and Chaos tracks that take over from them), so it is the least affected by Warps of the eight.
- **Affected by**: shared influences only.
- **Affects**: `md11_shiver` → Floor tremolo +0.4 (10/400). When S4 sounds, the Floor trembles.

### `v11_s5` — green · S5 · High front

| Item | Value |
|---|---|
| Studio | Glissando · 147 voices (44 chains) · 878 fragments · sounding 256 s |
| Gestures | stutter 381 · grain 375 · relay 100 · chorale 17 · sustain/answer 5 |
| Range | G4–B5 = harmonics 8.4–21 (station harmonics 12–18) |
| Material | sf-3 22–32 tape (398) · sf-6 156–178 pitch ×0.5 (260) · cicadas 60–66 tape (220) |
| Fader | −9.5 dB |
| Path | Lissajous centred above and in front (4, 5, 10), amplitudes 3 · 3 · 2 m, 2:3:1, 6.5 s period, 7.1 m/s |
| Spatial values | 10.0–15.8 m → delay 97–154 ms · −1.9 … −5.9 dB · Doppler max +2.0 / −1.8 |

- **Role**: the mid-high register overhead. The head-pitch lane (±25°) moves this station the most.
- **Contribution**: at 8–12 m high, it comes down from the crown towards the front and back up as the head nods forward and back.
- **Affected by**: `wx11_bright` (S5–S8): 10·sin(2πt/31)·sin(2πt/7), ±10 dB; 140–380 s is handled by Chaos `cx11_bright` (Rössler, −6.8 … +8.1 dB). The Floor's `md11_breath`: −5 dB when the Floor swells, attack 20 ms, release 800 ms. It draws back slowly and returns, like breathing.
- **Affects**: nothing.

### `v11_s6` — orange · S6 · Low back

| Item | Value |
|---|---|
| Studio | Draw · 149 strokes (36 chains) · 766 fragments · sounding 304 s (the longest of the eight) |
| Gestures | grain 380 · stutter 277 · relay 76 · chorale 21 · sustain/answer 12 |
| Range | D#5–F#6 = harmonics 13.6–33 (station harmonics 16–24) |
| Material | All tape: sf-5 (431) · cicadas 68–76 (179) · sf-6 212–219 (156) |
| Fader | −1.5 dB |
| Path | Lissajous centred behind and below (−4, −5, −4), amplitudes 3 · 3 · 2 m, 1:3:2, 4.5 s period, 9.6 m/s |
| Spatial values | 3.2–10.9 m → delay 31–106 ms · 0 … −2.7 dB · Doppler max +2.7 / −2.5 |

- **Role**: despite the name "Low back", its register is high. "Low" means it is 2–6 m below the listener: a high sound from behind, near the feet.
- **Contribution**: one of the stations that come closest (3.2 m), so its delay is short and it is loud.
- **Affected by**: `wx11_bright` (±10 dB; Chaos at 140–380 s).
- **Affects**: `md11_light` → violet S2 brightness ×1.2.

### `v11_s7` — magenta · S7 · Far left-front

| Item | Value |
|---|---|
| Studio | Glissando · 157 voices (48 chains) · 683 fragments · sounding 234 s |
| Gestures | grain 389 · stutter 126 · relay 77 · chorale 15 · sustain/answer 5 · noise hits (by design 5 per peak, 45 in all) |
| Range | A#5–D7 = harmonics 20–50 (station harmonics 24–40) |
| Material | All tape: sf-5 (256) · sf-3 22–32 (238) · sf-3 10–15.5 (189) |
| Fader | −10.5 dB |
| Path | Lissajous centred at left-front (−14, 12, 5), amplitudes 4 · 4 · 3 m, 2:1:3, 8 s period, 6.8 m/s |
| Spatial values | 13.6–23.5 m → delay 132–229 ms (the latest in the piece) · −4.6 … −9.4 dB · Doppler max +1.9 / −1.8 |

- **Role**: the noise layer at the farthest station.
- **Contribution**: being far, it arrives quiet (down to −9.4 dB) and late (up to 229 ms), which gives the space its depth. The noise hits at the peaks also come from this far station.
- **Affected by**: `wx11_bright` (±10 dB; Chaos at 140–380 s).
- **Affects**: `md11_duck` → S1 −10 dB, `md11_duck2` → S2 −10 dB. When the far noise strikes, the two near low stations are pushed down, so the far sound seems to step forward.

### `v11_s8` — red · S8 · Near right-back

| Item | Value |
|---|---|
| Studio | Glissando · 151 voices (40 chains) · 612 fragments · sounding 216 s |
| Gestures | grain 432 · relay 93 · stutter 70 · chorale 13 · sustain/answer 4 |
| Range | D#6–A#7 = harmonics 27–82 (station harmonics 32–64, the highest in the piece) |
| Material | sf-1 tape (229) · cicadas 68–76 pitch ×0.5 (220) · sf-5 pitch ×0.6 (163) |
| Fader | −3.9 dB |
| Path | Heptagram {7/3} centred at right-back (5, −4), radius 3 m, height 3 ± 1.5 m, one turn per 3.5 s, 12.9 m/s |
| Spatial values | 3.7–10.2 m → delay 36–100 ms · 0 … −2.1 dB · Doppler max +3.7 / −3.2 |

- **Role**: the highest and nearest station — the exact opposite of S7.
- **Contribution**: the fastest station (12.9 m/s), so it has the largest Doppler, and it circles sharply right behind the ear.
- **Affected by**: `wx11_bright` (±10 dB; Chaos at 140–380 s). sky blue S1 `md11_pp` (pitch ×−5, mirror).
- **Affects**: `md11_duck3` → pink S3 −8 dB.

### `v11_floor` — slate · Floor

| Item | Value |
|---|---|
| Studio | Draw · 60 strokes (54 swells, 6 tape dives) · all of 0–464.4 s · mean stroke 12.4 s, max 19.9 s |
| Range | C#1–C#4 = harmonics 0.7–6 (the dives go below the fundamental) |
| Material | sf-6 112–120 pitch ×0.2 (15) · ×0.5 (14) · sf-6 188–198 pitch ×0.3 (14) · Organ 48–58 pitch ×0.3 (11) · Organ 48–58 tape (6, dives) |
| Fader | +2.0 dB · tremolo: square 2 → 14 Hz (exponential), base depth 0 |
| Path | Conical spiral, radius 16 → 10 m, height −5 → 2 m, 2 turns per 55 s (ping-pong), 3.0 m/s, air absorption on |
| Spatial values | 10.2–16.8 m → delay 99–163 ms · −2.1 … −6.4 dB · low-pass 14.3–12.7 kHz · Doppler ≤ ±0.8 |
| Lanes | Shared lanes + width 0.1–0.9 (37 s) + bright ±1.5 octaves (27 s) |

- **Structure**: swells of 8–20 s overlap at 55–75% of the previous one. Each starts at harmonics 1–4 and glides by one of 0, +7.02 (fifth), −4.98 (fourth below) or +3.86 (major third). At the end of every stutter section a low-organ tape dive comes in (from harmonic 4 down 14 semitones, 3 s).
- **Role**: the floor beneath the eight stations, and the only layer that never breaks.
- **Contribution**: it circles the outline of the space slowly, and the width lane moves it between a point and a wide sound. Its tremolo speeds up from 2 Hz to 14 Hz over the piece.
- **Affected by**
  - `wx11_trem`: depth D = 6 + 6·sin(2πt/43), i.e. 0–1.0. Every 43 s the tremolo comes in and goes out.
  - yellow S4 `md11_shiver`: +0.4 (10/400).
  - `wx11_reg`, 13 boundary drops, 9 brightness bursts. It does not receive the time Warp (`wx11_jolt`) or level Warps.
- **Affects**: `md11_breath` → green S5 −5 dB (20/800).

### `v11_stut0a`–`v11_stut3b` · `cx11_0a`–`cx11_3b` — magenta/cyan stutter clips and control tracks (16, grouped)

| Window | Clip a (magenta, 3 beats) | Clip b (cyan, 2 beats) | Triggers a / b |
|---|---|---|---|
| 1 · 60–82 s | `v11_stut0a` / `cx11_0a` | `v11_stut0b` / `cx11_0b` | 85 / 57 |
| 2 · 168–196 s | `stut1a` / `cx11_1a` | `stut1b` / `cx11_1b` | 108 / 72 |
| 3 · 270–300 s | `stut2a` / `cx11_2a` | `stut2b` / `cx11_2b` | 116 / 78 |
| 4 · 384–418 s | `stut3a` / `cx11_3a` | `stut3b` / `cx11_3b` | 132 / 88 |

- **Clip a** (fader −5.7 dB): a 0.9 s gesture of two overlapping notes. sf-5 noise falls from harmonic 32 to 24 and sf-1 from 48 to 40 (C#6–C#7). Path: Lissajous centred front-left-above (−7, 6, 4), 3 s period, 8.3–12.1 m.
- **Clip b** (fader −9.8 dB): a 1.0 s gesture. Noisy sf-4 falls from harmonic 12 to 9 and bright sf-6 from 18 to 16 (G#4–G#5). Path centred front-right-above (7, 6, 4), 7.5–12.6 m.
- **Control tracks**: muted, −60 dB. Each has one 50 ms line at every trigger time. Within a window the bar shrinks from 1.2 s to 0.45 s; a strikes 3 times per bar and b 2 times. `md11_rt*` (trig → retrig, attack 2 ms, release 60 ms) restarts the clip from its beginning each time.
- **Role**: two fixed points where a 3:2 polyrhythm accelerates, in contrast with the eight stations moving in swarms.
- **Contribution**: when the bar reaches 0.45 s, a restarts 6.7 times per second and b 4.4 times. Each gesture is cut before it ends, leaving a tremor of attacks only.
- **Affected by**: `wx11_reg`, boundary drops, brightness bursts (all ALL). The control tracks are muted and receive no Warps.
- **Affects**: control track → clip (retrigger). The clips do not affect other tracks.

### Islands 11 Warp tracks (27)

| Track | Parameter | Span | Target | D | End |
|---|---|---|---|---|---|
| `wx11_jolt` | time (tape) | 3–462 | S1–S8 | zigzag ±(2 + 6I), 0.35–1.2 s, measured ±7.5 | return |
| `wx11_reg` | pitch | 0–465 | ALL | 2.2·sin(83 s) + 0.8·sin(19 s), ±3 | hold |
| `wx11_bright` | brightness | 0–140, 380–465 (0 in between) | S5–S8 | 10·sin(31 s)·sin(7 s) | hold |
| `cx11_bright` (Chaos) | brightness | 140–380 | S5–S8 | Rössler x − mean, −6.8 … +8.1 | hold |
| `wx11_trem` | tremolo | 0–465 | Floor | 6 + 6·sin(43 s), 0–12 | hold |
| `wx11_level` | level | 0–180, 300–465 (0 in between) | S1–S3 | 5·sin(13 s)·sin(3.7 s) | hold |
| `wv11_level` (Wave) | level | 180–300 | S1–S3 | string displacement field, −3.7 … +3.5 | hold |
| `wx11_vib0–8` | pitch | the 9 chorale sections | S1–S8 | 0.5–1.6 semitones, 3.9–8.5 Hz | return |
| `cl11_dropa` · `cl11_dropb` (Cloud) | pitch | 21.3–226.9 · 226.9–440.9 (5 · 8 events, section start −0.2 … +3.5 s) | ALL | centre line 0 → −9 semitones (1.6 s) → 0 | return |
| `wx11_burst0–8` | brightness | peak ±3 s | ALL | 0 → +10 dB → 0 | return |

A boundary drop is always placed at the start of each of the six stutter sections, and at the other sections with 30% probability.

---
