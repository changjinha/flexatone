# Islands 10–12 — Program Notes and Track Anatomy

> This is a stand-alone edition covering only the three long pieces of the Islands series (10 Vortex · 11 Swarm · 12 Fault lines). It includes the shared background, so it can be read without knowing Islands 1–9.
>
> - **Part 1, Program notes**, is written for an interviewer reading it alongside the rendered videos.
> - **Part 2, Track anatomy**, is a technical description of every track.
>
> Text in `[ ]` is for the composer to confirm or fill in. Colours and names are read directly from the Space Master settings of each preset file. The reference files are the 26 November versions used for the video renders (`~/Downloads/islands_10.json` · `11` · `12`). These have the same sounding tracks, spatial settings and modulations as the 25 November versions in `example/`. The one difference is that some Warps are handled by the Chaos, Wave and Cloud studios. In the rendered video, each name is shown as a label next to its trajectory (when the label size is not 0).

---

# Part 1 · Program notes

## 1. What Flexatone is

**Flexatone** is a browser-based composition environment [that I developed]. It rests on one idea: **sound is treated not as notes but as lines drawn over time.**

The app is made of several **studios**, each with its own way of drawing sound over time.

| Studio | What it does | In Islands 10–12 |
|---|---|---|
| **Glissando** | Draws pitch as a continuous curve | Most layers and most Warps |
| **Draw** | Turns hand-drawn strokes into sound | Some layers |
| **Sampler** | Plays a recording along those lines | Every sound |
| **Space** | Places sounds in 3-D space around a listener and moves them. The listener's head orientation can move too | Every layer's position, and the listener's rotation |
| **Chaos** | Bakes the trajectory of an attractor (Lorenz, Rössler, Duffing, …) into pitch lines | 3 Warps (one per piece) |
| **Wave** | Solves a wave equation on a string to make a field on the pitch axis | 3 Warps (one per piece) |
| **Cloud** | Makes a cloud of grains from centre and width rules | 8 Warps (2 in 10 and 11, 4 in 12) |
| **Manager** | Stacks several studios as tracks into one piece (the DAW mixer role) | The whole piece |
| Risset · Field · Grid · Tempo · Fractal, etc. | Endlessly rising/falling tones, vector-field particles, space warping, canons, fractals | Not used (Risset and Field remain only as muted tracks) |

In these three pieces Chaos, Wave and Cloud make no sound. They are used only as Warp tracks, supplying lines that bend other tracks. Every sound is a recorded sample.

Four devices matter most in these pieces.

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

## 2. How to read the videos

- **Centre** = the listener. **Dot** = one layer. **Line traced by a dot** = that layer's trajectory. **Label** = the layer's name.
- **Bright dot** = a layer that is sounding now. Brightness follows its level relative to the loudest sound at that moment. A silent layer remains only as a faint ring.
- **Expanding circle** = the sound's wavefront. Because the speed of sound is slowed, a distant dot is heard only after its circle reaches the listener.
- **Listener rotation**: the app's Space view draws the sources in a fixed room and turns only the heading (nose) of the listener marker in the centre. So in the video it is the centre marker that turns, not the dots. In the sound it is the opposite: every sound turns around the head. [Check that the listener heading marker is visible in the video]
- Warps are not lines, so they do not appear in the video. They show only in the sound and in the brightness of the dots.
- [Video layout: state whether it is the top view or the 4-way split (top · front · side · 3-D). Height changes are easiest to see in the front/side or 3-D views.]

**Colour names and their role in each piece**

| Colour | Name | 10 Vortex | 11 Swarm | 12 Fault lines |
|---|---|---|---|---|
| `#38bdf8` | sky blue | Risset tone (core) | S1 · front (lowest station) | F5 · repeated notes right beside the listener |
| `#a78bfa` | violet | Hand strokes on a star path | S2 · back | F1 · chord blocks |
| `#f472b6` | pink | Darts (fastest dot) | S3 · left | F2 · shards |
| `#fbbf24` | yellow | Sustained tones behind | S4 · right | F3 · dives |
| `#34d399` | green | Shepard fall (largest spiral) | S5 · high front | High bed |
| `#fb923c` | orange | High whirls | S6 · low back | F4 · whirl |
| `#e879f9` | magenta | — | S7 · farthest station, stutter clip a | — |
| `#f87171` | red | — | S8 · nearest station (highest register) | — |
| `#64748b` | slate | — | Floor | Low bed |
| `#22d3ee` | cyan | — | Stutter clip b | — |

In 12, the two beds and the takes (dots that light up again in other places after 5:05) keep the colour of their original layer.

---

## 3. Where the three pieces sit

**The series**: Islands is a series of twelve pieces. 1–3 are three-minute prototypes, duplicated from earlier work (manager 19–21) and rebuilt with different time structures. 4–6 apply 8–9 of ten "ways to make them more aggressive and active" to 1–3, and 7–9 take parts of 4–6 and mix them. 10–12 are long pieces requested separately afterwards.

**The request**: "Using the presets worked on most recently, make three presets of 7–8 minutes. They must be fierce, with sound moving without pause (position, pitch, level, register — every possible parameter included)." The composer added that the earlier presets need not be carried over as they were. On that basis, the devices of Islands 1–9 (sample layers, spatial trajectories, distance-delay compensation, Warps, modulation) were combined with those of manager 22–27 (every effect automated, polyrhythmic retrigger stutters, reverse / mirror / rate takes), and every recording in the Islands folder was used. That choice of material and devices was made during generation. [Confirm whether it was the composer's instruction] Because the pieces are long, the app's timeline limit was raised from 300 to 600 seconds at the composer's instruction.

**Revision of 26 November**: some Warps were later replaced by Chaos, Wave and Cloud studio tracks. The sound sources are unchanged, and the videos were rendered from this version. [Confirm the wording of the request for this revision]

**Who decided what**

| Decided by | What |
|---|---|
| Composer | 7–8 minutes, three pieces, starting from the most recent presets, every parameter (position, pitch, level, register, …) moving without pause, no need to carry the earlier presets over as they were, raising the timeline limit to 600 s |
| Generation (Claude) | Reading "the most recent presets" as Islands 1–9 and manager 22–27, the forms of the three pieces (Vortex · Swarm · Fault lines), the choice of 19 segments, listener rotation and per-source lanes, intensity arcs, level calibration, fragment chains for render speed |
| To confirm | The wording of the questions and answers exchanged during the work, and of the request for the 26 November revision (Chaos · Wave · Cloud) |

Levels were set by rendering each track separately in the app and measuring it. Render figures of the 25 November version (Space on / off) are below. By the numbers there is no clipping and no gap, but the renders have not been listened to.

| Piece | RMS | Peak | Quietest second |
|---|---|---|---|
| 10 | −24.3 / −21.1 dB | 0.89 / 0.91 | −33.9 / −29.0 dB |
| 11 | −22.5 / −18.5 dB | 0.89 / 0.95 | −34.4 / −25.9 dB |
| 12 | −23.8 / −18.7 dB | 0.90 / 0.94 | −36.2 / −27.8 dB |

**Material**: seven recordings — an organ (*Mirage-Fantasy-Afterimage*), sf-1, sf-3, sf-4, sf-5, sf-6, and cicadas recorded in Venice. [One line on what each recording is] Nineteen segments are cut from these (18 in 10 and 11, 19 in 12). No synthesised sound is used.

**Harmony**: the fundamentals are D1 (10) · F#1 (11) · A#0 (12), and each layer takes one register of that harmonic series. The three notes are a major third apart, so together they form an augmented triad. [Confirm whether this was intended and whether to mention it]

**What is new compared with 1–9**

1. **The listener turns.** The listener's yaw, pitch (forward/back tilt) and roll (sideways tilt) are automated as time lanes. The listener stands at the origin and only turns the head, so distance and arrival delay stay the same; only the direction sounds arrive from changes.
2. **Every source has spatial lanes.** Each layer's level, brightness, Doppler strength, source width and air absorption change over time. Doppler strength can be raised up to 2×, so the pitch of fast layers bends further.
3. **More material.** Eleven more segments were cut from the same seven recordings: three other organ segments, another cicada segment, and new segments of sf-3, sf-4 and sf-6.
4. **Intensity arcs drive the long form (10 and 11).** Nine intensity arcs of 41–62 seconds raise and lower density, accents, the width of the wobbles and the listener's rotation together. Each arc has one peak, where a brightness burst and noise hits arrive.
5. **Several studios draw the Warps.** Short pitch and brightness events (the dives in 10, the boundary drops in 11, the cut flicks and brightness spikes in 12) are carried by the centre line of Cloud. In each piece two long wobbles are taken over from Glissando Warps for one stretch each, by Chaos (Lorenz in 10, Rössler in 11, Duffing in 12) and by Wave. Over that stretch the Glissando Warp fades to 0 over 4 seconds while the new Warp fades in over 4 seconds. Targets and the width of the wobble stay the same.

**Principles shared by all three**

- Each layer gets its own register, a slightly different level, and its own place.
- Trajectories are not circles but spirals, Lissajous figures, knots, spherical spirals, figure-eights and stars, and their height changes.
- Each fragment is moved earlier by the time it takes to reach the listener, so near and far sounds join without gaps.
- There is never a moment with only one sound. From 2 s until 3 s before the end, at least three layers are always sounding.

| Piece | Length | Fundamental | In one line |
|---|---|---|---|
| 10 Vortex | 8′00″ | D1 | The listener turns while six layers race along close, fast trajectories without rest |
| 11 Swarm | 7′45″ | F#1 | Sound moves in swarms between eight stations |
| 12 Fault lines | 7′30″ | A#0 | An accelerating cut-up over two beds that never stop |

---

## 4. Islands 10 — Vortex (8′00″, fundamental D1)

**In one line**: the whole space turns. While the listener spins — speeding up, slowing down, reversing — six layers race without rest along close, fast trajectories.

| Colour | Label | Sound and transformation | Trajectory |
|---|---|---|---|
| sky blue | Risset core that turns | A Risset tone from sf-6 and sf-5 stretched by grains. Four voices 12 semitones apart cycle through four octaves, and the direction of the rise/fall keeps changing. The higher the intensity, the faster it turns | A spiral on a sphere of radius 11 m, going up and down between −4 and +10.5 m every 26 s |
| green | Shepard fall, speed changing | A Shepard fall of low organ and smeared sf-6. The fall rate surges between 0.2 and 0.9 semitones per second, and at the climaxes 4:40–5:30 and 6:32–7:20 it briefly bends upward. A sine tremolo speeds up from 0.5 Hz to 14 Hz | The widest conical spiral (radius 20 → 6 m, height −3 → 14 m), 13.5–20 m away |
| orange | Whirls high | sf-5, cicadas, bright sf-6. Wobbles, chirps, flicks and widening vibrato change every 1–4 s (shorter at higher intensity). Tremolo depth fades in and out on a 26-second cycle | A trefoil knot above and in front, one turn every 7 s |
| violet | Swings mid, star path | Hand strokes reading organ, sf-4 and sf-6 as tape. Dives, flicks, wobbles. Time jumps like tape, and level surges | A five-pointed star (height alternates −1 / +7 m at the points), one turn every 5 s, 18.5 m/s |
| pink | Darts | 4,388 short grains of sf-5 noise, sf-3, sf-1 and sf-4. Bursts of 1–6 s grow denser with intensity, and the repetition rate reaches 22 per second | A 3:2:5 Lissajous figure, 5-second period, 41 m/s (40% of the speed of sound). Doppler alone bends the pitch by up to +15 / −10 semitones |
| yellow | Orbit tones behind | Overlapping sustained tones of dark sf-6, sf-4 and organ. They glide between harmonics 5 and 12, and 15% are one-octave tape dives. A square-wave tremolo speeds up from 3 Hz to 12 Hz | A figure-eight 10 m behind the listener, height ±5 m |

- **Arc peaks**: 0:36, 1:36, 2:15, 3:30, 4:05, 5:15, 5:49, 7:13, 7:32.
  - At each peak every layer brightens by +10 dB, and pink strikes six noise hits.
  - Right after the even-numbered peaks (1:36, 3:30, 5:15, 7:13), sky blue, violet and yellow plunge an octave and come back.
- **Present throughout**: every layer's pitch zigzags every 0.5–1.7 s (normally ±2 semitones, ±6 at climaxes).
- **Warps from other studios**: sky blue's brightness wobble is handled by Chaos (a Lorenz attractor) from 2:30 to 6:30, and green's breathing level by Wave (waves on a string with two drivers) from 3:20 to 5:20. The four octave plunges are carried by the centre lines of two Cloud tracks.
- **Listener**: turns at up to 167° per second and reverses direction 49 times. At its furthest it is 1,572° (four and a half turns) from where it started. Head pitch is ±22°, roll ±18°.
- **How layers react to each other**: each time pink strikes, green and yellow are pushed down like pumping. When orange sounds, sky blue is ducked; when violet sounds, orange trembles.

**What to watch in the video**: the pink dot crosses the screen fastest and lights up only when it strikes. Green slowly draws the biggest spiral, and yellow always stays behind. At every peak all the dots light up at once.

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

## 6. Islands 12 — Fault lines (7′30″, fundamental A#0)

**In one line**: a cut-up. A phrase whose cuts accelerate from 20-second to 3-second intervals and end in a long block of a little over 20 seconds repeats five times, and the piece ends at the start of the sixth phrase. Underneath, two beds never stop.

| Colour | Label | Sound and transformation | Trajectory |
|---|---|---|---|
| slate | Bed low | 7–18 s sustained tones of low sf-6 and organ. The pitch bends without rest (±2.5 semitones at first, ±4 after 5 minutes), and tremolo comes in on a 34-second cycle | A wide conical spiral on the floor |
| green | Bed high | Glitter of cicadas, bright sf-6 and sf-5. Time surges like tape and the level undulates | A spherical spiral overhead, 6–10 m high |
| violet | F1 · Blocks | Three-note chords of organ and sf-4 (fifth + octave, just major triad, fourth + natural seventh, fifth + major seventh) gliding together. Square-wave tremolo | 7–10 m in front |
| pink | F2 · Shards | 2,735 shards of sf-5, sf-3, sf-1 and sf-4 noise, up to 24 per second | A seven-pointed star circling the listener at 10 m, 2–10 m high, one turn every 4.5 s, 32% of the speed of sound. Doppler bends it by up to +13 / −9 semitones |
| yellow | F3 · Dives | sf-6 and sf-4 dropped (2/3) or raised (1/3) by 9–19 semitones as tape | A bow-shaped back-and-forth on the left |
| orange | F4 · Whirl | Wobbles and chirps of sf-5, sf-6 and cicadas | A trefoil knot behind |
| sky blue | F5 · Pulse | Repeated notes of sf-1, sf-4 and organ. Cycles through small cells of 2–4 notes, speeding up from 3–6 to 18 per second | Right beside the listener (0.3–7.6 m), one turn every 3.6 s |

- **Section rule**: for each of the 39 sections, 2 (long sections) or 3 (short sections) of the five foreground layers are chosen.
  - The chosen layers are transposed by one of 0, +2, +3, +4, +5, +7, −2 or −4 semitones (0 is twice as likely).
  - Doppler strength, level, and the width and air absorption of the beds change within 0.4 s at the cut.
  - Cut fades are breaks: 0.02 s in, 0.05–0.2 s out.
- **What happens at each cut** (38 cuts): for about 0.7 s everything brightens by about +8 dB, or the foreground flicks its pitch by +4 / +7 / −5 / −7 / −12 semitones and returns. Sometimes both. At the same time the listener turns 40–170° in 0.2–0.45 s.
- **Warps from other studios**: the brightness spikes and pitch flicks at the cuts (27 each) are carried by the centre lines of four Cloud tracks. The pitch bending of the low bed is handled by Chaos (a Duffing oscillator, moving between two wells) from 2:00 to 6:00, and the level undulation of the high bed by Wave from 2:50 to 4:50.
- **Long blocks**: 0:59, 2:32, 4:03, 5:27, 6:39. In long sections, vibrato is applied to violet and orange, and the listener's head tilts by up to ±25°.
- **Takes** (after 5:05): at several points, a passage heard earlier is replayed in another place and in another way.

| Time | Take | Original passage | Method | Heard from |
|---|---|---|---|---|
| 5:05–5:13 | sky blue F5 Pulse | 4:00–4:07 | ◀ reverse (the sound itself backwards) | Front right, above |
| 5:13–5:19 | pink F2 Shards | 1:51–1:59 | ×1.5 faster (and a fifth higher) | Back left, above |
| 5:19–5:24 | sky blue F5 Pulse | 1:38–1:43 | ◁ settings retrograde (only the score backwards; attacks stay) | Fixed overhead, in front |
| 5:24–5:27 | pink F2 Shards | 4:49–4:51 | ×2/3 slower (and a fifth lower) | Right, behind |
| 5:27–5:48 | yellow F3 Dives | 5:05–5:27 | ◀ reverse | Front right, above |
| 5:48–6:09 | yellow F3 Dives | 0:57–1:28 | ×1.5 | Back left, above |
| 6:09–6:23 | sky blue F5 Pulse | 0:59–1:14 | ◁ settings retrograde | Fixed overhead, in front |
| 6:36–6:39 | orange F4 Whirl | 2:29–2:31 | ×2/3 | Right, behind |

- The yellow take at 5:27 runs backwards through what yellow did in the 20 seconds just before.
- **How layers react to each other**: when the pink shards strike, the low bed is ducked; when the sky-blue repeated notes strike, the high bed is ducked. When the violet chords rise, the high bed brightens. When yellow falls, orange rises in mirror.

**What to watch in the video**: at every cut the combination of lit dots changes suddenly. The sky-blue dot circles almost close enough to touch the listener. After 5:05 a second dot of the same colour lights up somewhere other than its original trajectory — that is a take.

---

## 7. To check before submission

- [ ] Wording of the app introduction: who developed it, and whether and how to mention AI tools
- [ ] One line on the source of each of the seven recordings
- [ ] Video layout (top view / 4-way split) and whether name labels are on
- [ ] Compare the times and the "What to watch" descriptions with the videos. The times are design values and have not been checked against the actual videos
- [ ] Directions (left/right/front) follow the layer names and room coordinates. Check that the top of the video is the front of the room (+y)
- [ ] How the listener rotation looks in the video (the direction of the centre marker). During rotation, "left/right" no longer matches the listener's ears
- [ ] Whether to mention in the introduction that D · F# · A# form an augmented triad
- [ ] Whether any "Generation" item under "Who decided what" was in fact set by the composer in an answer (wording of the questions and answers during the work)
- [ ] The wording of the request for the 26 November revision, and that the videos were rendered from that version (`~/Downloads`)

---

# Part 2 · Track anatomy

> Every value was read by script directly from the presets used for the video renders (`~/Downloads/islands_10.json` · `11` · `12`, saved 2026-11-26) and from the generator `gen_long.py` (`.backup/2026-11-25-islands-long/`). The generator made the 25 November versions (`example/`); the 26 November versions replace some of their Warps with Chaos, Wave and Cloud tracks (1.6).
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
| Venice cicadas | cicadas 60–66 s | 72.0 | Tape. 11 and 12 only |

The root of sf-3 (10–15.5 s) was raised from 72 in 1–9 to 90, so that the tape ratio stays near 1 in high registers and the noise is not sped up too much.

**Eleven segments newly cut for 10–12**

| Name | Source segment | Root | Use |
|---|---|---|---|
| Organ (28–36 s) | organ 28–36 s | 51.0 | Tape, or pitch ×0.4 |
| Organ (48–58 s, low) | organ 48–58 s | 42.1 | Low register. Pitch ×0.3 |
| Organ (38–46 s, bright) | organ 38–46 s | 43.1 | Tape, or pitch ×0.45. 10 and 12 only |
| Venice cicadas (68–76 s) | cicadas 68–76 s | 72.0 | Tape, or pitch ×0.5 |
| sf-3 (22–32 s) | sf-3 22–32 s | 90.0 | Noise. Tape |
| sf-4 (40–46 s, noisy) | sf-4 40–46 s | 92.0 | Noise. Tape |
| sf-4 (8–14 s) | sf-4 8–14 s | 58.9 | Tape, or pitch ×0.4 |
| sf-6 (28–36 s, dark) | sf-6 28–36 s | 54.1 | Tape, or pitch ×0.35 |
| sf-6 (64–72 s) | sf-6 64–72 s | 60.1 | Tape, or pitch ×0.4 |
| sf-6 (188–198 s, low) | sf-6 188–198 s | 46.1 | Low register. Pitch ×0.3 |
| sf-6 (212–219 s, bright) | sf-6 212.5–219.5 s | 78.4 | High register. Tape, or pitch ×0.5 |

Counted from each file's `samples` list, 10 and 11 use 18 segments and 12 uses 19. Cicadas 60–66 s is missing from 10, and Organ 38–46 s from 11.

### 0.2 The Sampler's two reading modes

- **Tape**: playback rate is `2^((pitch line − root)/12)`. As the pitch rises the recording runs faster and shorter, and its formants and noise texture rise with it.
- **Pitch**: grain resynthesis (90–180 ms grains). The read position advances at `speed`, and only each grain's pitch follows the pitch line. `speed` 0.5 equals a 2× stretch and 0.2 a 5× stretch, so the time structure of the original recording is smeared.
- **Loop**: every segment plays as a loop with a 120–500 ms crossfade at the seam, so a fragment longer than its segment does not break.

### 0.3 Fragments and pitch lines

- **Glissando track**: one fragment is one voice. A voice has a start time, a duration, a pitch curve (40–80 custom points on a log scale) and a gain envelope (about 20–40 points).
- **Draw track**: one fragment is one hand stroke. A stroke is a series of (time, pitch, thickness) points, and the thickness becomes gain.
- **Pitch unit**: given as the harmonic number (n) of the piece's fundamental. The MIDI value of harmonic n is `fundamental + 12·log2(n)`.
  - Islands 10: D1 = 36.708 Hz (MIDI 26)
  - Islands 11: F#1 = 46.249 Hz (MIDI 30)
  - Islands 12: A#0 = 29.135 Hz (MIDI 22)

### 0.4 Warp tracks

A Warp track is a track that makes no sound. In these pieces most are Glissando tracks and some are Chaos, Wave or Cloud tracks (1.6). In a Glissando Warp, the displacement D(t) of a line from its reference point is added to a parameter of the target tracks. Sensitivity is 1 everywhere.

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

### 0.6 Space Master (settings shared by all three pieces)

- **Listener**: at the origin (0, 0, 0); at yaw 0° the front faces +y. The head orientation moves with the lanes in 1.1.
- **Panning**: binaural.
- **Reference distance**: 8 m. Distance attenuation is `8 / max(r, 8)`, so it is 0 dB within 8 m and −6 dB at 16 m.
- **Air absorption** (on tracks where enabled): low-pass cutoff `18 kHz / (1 + r/40 m)`. 14.7 kHz at 9 m, 11.6 kHz at 22 m. The filter is not strong; distant sounds just lose a little top end.
- **Speed of sound**: 343 × 0.3 = 102.9 m/s. Delay is `r / c`.
- **Doppler**: since path speed v is constant, the upper bound of the pitch shift is `−12·log2(1 − v/c)` semitones when approaching and `12·log2(1 + v/c)` when receding. The actual shift is smaller, as only the component towards the listener counts. In 10–12 this is further raised to the power of the `dopplerAmt` lane (1.2).
- **Delay compensation**: the generator moved each fragment earlier by the extra delay computed from the path position at that time (that track's delay − the piece's minimum delay), so the heard time matches the score time.
- **Paths**: all paths are 3-D splines.
  - `loop`: circles a closed curve continuously.
  - `pingpong`: goes back and forth along an open curve.

### 0.7 The two muted tracks

Risset (off) and Field (off) (`is10_/is11_/is12_risset_off`, `field_off`). The app's Manager always creates the Risset and Field studios when a project opens, so these two tracks remain in the files.

- State: muted, −60 dB, outside the cycle.
- They contribute nothing to the sound or the video.
- The Risset studio's synthesis is not used; the Risset tone in 10 is rebuilt from sf-6 and sf-5 samples on a Glissando track.

---

## 1. Devices added for the long pieces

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

### 1.5 Intensity arcs (10 and 11)

Nine arcs in `ARCS` define an intensity I(t) between 0.45 and 1.0. I(t) multiplies fragment length, accents, repetition rate, Warp width, Doppler strength and listener rotation. A brightness burst and noise hits are placed at the peak of each arc.

### 1.6 Warps drawn by other studios (Chaos · Wave · Cloud)

In the 26 November versions some Warps were replaced by tracks of other studios. These tracks make no sound either (a track with Warp on is excluded from the sounding tracks). They are not Space Master sources, so they do not appear in the video. The app reads each studio as a Warp as follows (`warp-sources.js`).

| Studio | What becomes the Warp | Displacement D |
|---|---|---|
| Cloud | Not the grains but the rules: cloud centre c(t) and width | c(t) − c(0). With constant width and collapse 0 the scale is 1, so D is the same at every pitch |
| Chaos | The pitch line mapped from the attractor trajectory (the line shown in the Master View) | line − reference; with reference `mean`, the line's mean |
| Wave | The string's displacement field u(t, pitch) — the field itself, not the ridges (`disp` mode) | amount · u / max\|u\|, smoothed over 0.5 s |

- **8 Cloud Warps**: between events the centre curve is flat at 0.5 (D = 0). At each event it bends in the same shape as the generator's short Warp. The curve's range is 36–84 (48 semitones), so 0.01 of curve height is 0.48 semitones. Events that used to be many short Glissando Warps are grouped into 2–4 tracks. According to the preset description, this keeps the track count within the Space Master's source limit (64).
- **6 Chaos and Wave Warps**: each takes over a 120–240 s stretch of one Glissando Warp. Over that stretch the Glissando Warp falls to 0 over 4 s (measured: D = 0 from 4–5 s after the start of the stretch until 4–5 s before its end), and the new track fades in and out over 4 s. Targets are the same, and the width of the wobble (standard deviation) was matched to the original Warp.

| Track | Piece | Studio · settings | Warp taken over · span | Target | Measured D |
|---|---|---|---|---|---|
| `cx10_rbright` | 10 | Chaos · Lorenz (σ 10, ρ 28, β 8/3), 1 voice, x → pitch 55.8–76.2, mean reference | `wx10_bright_r` brightness · 150–390 s | sky blue Risset | brightness −10.4 … +8.6 dB |
| `wv10_slevel` | 10 | Wave · wave equation, absorbing boundary, 2 drivers (x 0.3 · 0.09 Hz, x 0.75 · 0.14 Hz), pitch 28–80, amount 7.1 | `wx10_slev` level · 200–320 s | green Shepard | level −6.3 … +5.9 dB |
| `cx11_bright` | 11 | Chaos · Rössler (a 0.2, b 0.2, c 5.7), x → 58.5–73.5, mean reference | `wx11_bright` brightness · 140–380 s | S5–S8 | brightness −6.8 … +8.1 dB |
| `wv11_level` | 11 | Wave · same drivers, pitch 38–74, amount 4.2 | `wx11_level` level · 180–300 s | S1–S3 | level −3.7 … +3.5 dB |
| `cx12_bedbend` | 12 | Chaos · Duffing (δ 0.3, α −1, β 1, γ 0.37, ω 1.2), x → 63.7–68.3, mean reference | `wx12_bedbend` pitch · 120–360 s | Bed low | pitch −2.3 … +2.2 semitones |
| `wv12_hilev` | 12 | Wave · same drivers, pitch 62–94, amount 4.3 | `wx12_hilev` level · 170–290 s | Bed high | level −3.8 … +3.5 dB |

- The Wave drivers are on only for 0–95 s and 8–98 s; the remaining 20-odd seconds are waves dying away at the absorbing boundary. Because the field lies on the pitch axis, D differs slightly with the target's pitch (within 0.2 dB).
- The character of each attractor remains in its Warp. Lorenz x jumps irregularly between two wings, Rössler x circles almost periodically with occasional large excursions, and Duffing x moves between two wells. So even at the same width it moves irregularly, unlike the sine products of the Glissando Warps. [check in render]

---

## 2. Islands 10 — Vortex (6 tracks + 2 muted, 25 Warps (Glissando 21 · Chaos 1 · Wave 1 · Cloud 2), 6 modulations)

480 s, fundamental D1 = 36.708 Hz.

```
pink Darts ──env −12 dB (5/160)──▶ green Shepard
           └─env −10 dB (5/140)──▶ yellow Orbit
violet Swing ──env → trem +0.6 ──▶ orange Whirl ──env −6 dB (10/300)──▶ sky blue Risset
sky blue Risset ──pitch → bright ×1.2──▶ yellow Orbit
green Shepard ──pitch → bright ×−1.0──▶ violet Swing
```

Arc peaks: 36.4 · 95.5 · 135.0 · 209.6 · 245.2 · 315.0 · 348.6 · 432.8 · 452.3 s.

**Listener**: ω(t) = 85·sin(2πt/53) + 70·I·sin(2πt/11.3 + 1) + 30·I²·sin(2πt/4.1) °/s.

- Values read from the lane: max 167°/s, mean 60°/s, 49 reversals, yaw range −93° … +1,572°.
- Pitch 22·sin(2πt/37)·(0.4 + 0.6I) = ±22°. Roll 18·sin(2πt/29 + 0.7)·I = ±18°.

### `v10_risset` — sky blue · Risset core that turns

| Item | Value |
|---|---|
| Studio | Glissando · 101 fragments · all of 0–480 s |
| Range | E2–E6 = harmonics 2.2–36 (48 semitones) |
| Material | sf-5 pitch ×0.6 (43) · sf-6 156–178 pitch ×0.5 (29) · sf-6 188–198 pitch ×0.3 (20) · sf-6 212–219 pitch ×0.5 (9) |
| Fader | −2.4 dB |
| Path | Spherical spiral, radius 11 m, latitude −20° → 72°, 3 turns per 26 s (ping-pong), 6.4 m/s, air absorption on |
| Spatial values | Distance fixed at 11.0 m → delay 107 ms · −2.8 dB · low-pass 14.1 kHz · Doppler max +1.9 / −1.8 |
| Lanes | gain ±5 dB (31 s · 9 s periods) · dopplerAmt 1.04–1.70 (= 0.5 + 1.2I) |

- **Structure**: the same Risset engine (`phase_copies`) as the Risset tone in Islands 3. Four voices 12 semitones apart cycle through 48 semitones; level is a sin² bell over the position in the range.
  - Phase speed: (1.6 + 2.2I)·(sin(2πt/27) + 0.6·sin(2πt/9.1 + 1) + 0.35·sin(2πt/3.3)) + 0.25·sin(2πt/151) semitones/s. At intensity 1 it reaches about ±7 semitones/s.
  - The recording changes with phase: sf-5 in the top 30%, then bright sf-6, sf-6 b, sf-6 a, and low sf-6 at the bottom. As a voice rises, its material brightens.
- **Role**: the axis of the piece — continuous pitch motion that keeps changing direction.
- **Contribution**: a sustained tone filling four octaves at once. Since the distance is fixed, the only spatial changes are direction and height (−4 … +10.5 m). With the listener rotation added, this change of direction is heard most clearly here.
- **Affected by**
  - `wx10_lurch` (ALL): pitch zigzag, every 0.5–1.7 s, width 0.8 + 5.2I² semitones (≈ ±2 … ±6).
  - Brightness: at 0–150 s and 390–480 s, `wx10_bright_r` 9·sin(2πt/29)·sin(2πt/11) + 4·sin(2πt/71) (max −11.7 / +12.9 dB). In between, 150–390 s is handled by Chaos `cx10_rbright` (Lorenz, −10.4 … +8.6 dB).
  - 9 brightness bursts (ALL, +10 dB). 4 dives (Cloud `cl10_divea` · `cl10_diveb`): 96.5–103.5 · 210.6–217.6 · 316–323 · 433.8–440.8 s, −12 semitones.
  - orange `md10_duck`: −6 dB when orange sounds (10/300 ms).
- **Affects**: `md10_light` → yellow brightness ×1.2. When the Risset rises, yellow brightens.

### `v10_shepard` — green · Shepard fall, speed changing

| Item | Value |
|---|---|
| Studio | Glissando · 22 fragments · all of 0–480 s |
| Range | F#1–F#5 = harmonics 1.3–20 (MIDI 30–78) |
| Material | sf-6 112–120 pitch ×0.2 (13) · sf-6 smear ×0.22 (4) · Organ 48–58 pitch ×0.3 (3) · Organ 28–36 pitch ×0.4 (2) |
| Fader | +1.1 dB · tremolo: sine 0.5 → 14 Hz (exponential), depth 0.45, 10 s fade-in |
| Path | Conical spiral, radius 20 → 6 m, height −3 → 14 m, 3 turns per 48 s (ping-pong), 5.1 m/s, air absorption on |
| Spatial values | 13.5–20.2 m → delay 132–197 ms · −4.6 … −8.1 dB · low-pass 13.2–12.0 kHz · Doppler ≤ ±0.9 |
| Lanes | gain ±5 dB · bright ±1.3 octaves (37 s) · width 0.05–0.75 (41 s) |

- **Structure**: a four-voice Shepard fall (48-semitone span).
  - Fall rate: −(0.2 + 0.7·I·(0.5 + 0.5·sin(2πt/33))) semitones/s, so it surges between −0.2 and −0.9.
  - In 280–330 s and 392–440 s, +1.1·max(0, sin(2π(t − 280)/50)) is added, bending it briefly upward.
  - Low organ in the bottom 30%, then smeared sf-6, organ 28–36, and sf-6 smear at the top. All in pitch mode ×0.2–0.4, so the recordings are stretched 3–5 times.
- **Role**: the farthest and widest layer — the "falling floor" of the whole piece.
- **Contribution**: the largest trajectory, the longest delay (up to 197 ms) and a wide width lane make it draw the outline of the space. The tremolo turns from a 0.5 Hz breath into a 14 Hz shiver, so the piece grows rougher as it goes.
- **Affected by**
  - `wx10_slev`: level 4·sin(2πt/23) − 2·sin(2πt/7.7), ±6 dB. 200–320 s is handled by Wave `wv10_slevel` (−6.3 … +5.9 dB).
  - `wx10_lurch`, 9 brightness bursts (ALL).
  - pink `md10_pump1`: −12 dB at every pink strike (5/160 ms). Green pumps during the bursts.
- **Affects**: `md10_shade` → violet brightness ×−1.0. When green falls, violet brightens; when it bends upward, violet darkens.

### `v10_whirl` — orange · Whirls high

| Item | Value |
|---|---|
| Studio | Glissando · 287 fragments · 0.6–479.5 s, sounding 475 s · mean fragment 2.0 s, max 3.7 s |
| Range | G4–B6 = harmonics 10.7–54 |
| Material | cicadas 68–76 tape (86) · sf-5 tape (71) · sf-5 pitch ×0.6 (68) · sf-6 212–219 tape (62) |
| Gestures | wiggle 82 · spiral 81 · chirp 65 · bounce 59 |
| Fader | −6.0 dB · tremolo: sine 7 → 11 Hz, base depth 0 (depth comes from Warp and modulation) |
| Path | Trefoil knot, centre (0, 5, 6), size 7 m, height ±4 m, one turn per 7 s, 11.3 m/s |
| Spatial values | 3.4–14.2 m → delay 33–138 ms · 0 … −5.0 dB · Doppler max +3.4 / −3.1 |
| Lanes | gain ±5 dB · dopplerAmt 1.04–1.70 |

- **Structure**: `curvy()`. Fragment length (4.5 − 3.2I) × 0.7–1.3 s, 4% chance of a rest, accents {−5, 0, 0, +3, +5}·I dB. `spiral` (widening vibrato + glissando) is a gesture new in 10.
- **Role**: the highest and fastest melodic layer.
- **Contribution**: it winds closely above and in front of the listener, so it has the largest spread of delay (33–138 ms). Every approach makes it higher and louder.
- **Affected by**
  - `wx10_trem`: depth D = 12·|sin(πt/26)|·(0.4 + 0.6I). Every 26 s the tremolo fades in from 0 to a maximum of 1.0 and out again.
  - violet `md10_shiver`: depth +0.6 when violet sounds (10/300 ms).
  - `wx10_lurch`, 9 brightness bursts.
- **Affects**: `md10_duck` → sky blue −6 dB.

### `v10_swing` — violet · Swings mid, star path

| Item | Value |
|---|---|
| Studio | Draw · 191 strokes · 0.1–479.3 s, sounding 475 s · mean stroke 2.7 s, max 4.8 s |
| Range | G2–B4 = harmonics 2.7–13.5 |
| Material | All tape: sf-6 64–72 (63) · Organ 28–36 (47) · sf-4 8–14 (42) · Organ 38–46 (39) |
| Gestures | dive 58 · wiggle 46 · bounce 45 · spiral 42 |
| Fader | +1.0 dB |
| Path | Pentagram {5/2}, radius 9 m, point heights alternating −1 / +7 m, one turn per 5 s, 18.5 m/s |
| Spatial values | 3.0–11.4 m → delay 29–111 ms · 0 … −3.1 dB · Doppler max +3.4 / −2.9 (no lane) |
| Lanes | gain ±5 dB |

- **Structure**: `curvy()`, fragment length (5.5 − 3.5I) × 0.7–1.3 s, 5% rests. All in tape mode, so the speed and texture of the recording move as much as the pitch line does.
- **Role**: the gesture layer of the middle register.
- **Contribution**: the star path turns sharply at its points. There the Doppler flips suddenly, the pitch breaks, and the height jumps by 8 m.
- **Affected by**
  - `wx10_tape` (4–476 s, together with yellow): time zigzag ±(2 + 6I), every 0.4–1.4 s, tape mode. When time jumps, pitch jumps with it.
  - `wx10_level`: 5·sin(2πt/17)·sin(2πt/4.3), ±5 dB.
  - `wx10_lurch`, 9 brightness bursts, 4 dives (Cloud, −12 semitones).
  - green `md10_shade` (brightness).
- **Affects**: `md10_shiver` → orange tremolo +0.6.

### `v10_darts` — pink · Darts

| Item | Value |
|---|---|
| Studio | Glissando · 1,021 voices (757 chains) · 4,388 fragments · 0.9–479.2 s, sounding 291 s · mean fragment 0.08 s, max 0.5 s |
| Range | A#4–B7 = harmonics 12–108 |
| Material | All tape, in nearly equal shares: sf-4 40–46 (932) · sf-3 10–15.5 (869) · sf-3 22–32 (865) · sf-1 (863) · sf-5 (859) |
| Fader | −11.6 dB |
| Path | Lissajous, amplitudes 12 · 10 · 5 m, frequencies 3:2:5, 5 s period, 41.1 m/s = 0.40 c |
| Spatial values | 5.3–16.9 m → delay 51–165 ms · 0 … −6.5 dB · Doppler max +15.0 / −9.9 (+8.8 / −5.8 × 1.7) |
| Lanes | gain ±5 dB · dopplerAmt 1.04–1.70 |

- **Structure**
  - Bursts: length 1.0–3.8 × (0.8 + 0.7I) s. Gap to the next burst 0.6–5.0 × (1.25 − I) s. At high intensity, bursts are long and gaps short.
  - Inside a burst: the rate starts at 6–12 × (0.8 + 0.8I) per second and wanders randomly between 3 and 22 per second. Each grain glides 2–12 semitones; accents {−6, 0, +4, +6} dB; the first 20% of a burst swells and the last 40% fades.
  - Noise hits: 6 at every peak, 0.55 s apart (54 in all) — 0.4 s hits falling from harmonic 48 to 32.
- **Role**: the layer of rhythm and noise, and the engine that makes the other layers pump.
- **Contribution**: the fastest source in the piece. Because the grains are short, Doppler is heard not within a single grain but as the pitch difference between successive grains. Even on a repeated note, the difference between approach and retreat can reach 25 semitones (close to two octaves) at its upper bound.
- **Affected by**: `wx10_bright` (brightness ±12 dB), `wx10_lurch`, 9 brightness bursts.
- **Affects**: `md10_pump1` → green −12 dB, `md10_pump2` → yellow −10 dB. With a 5 ms attack and 140–160 ms release, the rhythm of the bursts is imprinted on the two sustained layers.

### `v10_orbit` — yellow · Orbit tones behind

| Item | Value |
|---|---|
| Studio | Draw · 171 strokes · 0.4–479.3 s, sounding 479 s · mean stroke 4.9 s, max 7.7 s |
| Range | F#2–A#4 = harmonics 2.5–12.5 |
| Material | sf-6 64–72 pitch ×0.4 (45) · sf-6 28–36 tape (43) · Organ 14–22 pitch ×0.4 (42) · sf-4 46–52 tape (41) |
| Fader | +1.0 dB · tremolo: square 3 → 12 Hz (exponential), depth 0.6, 20 s fade-in |
| Path | Figure-eight 10 m behind the listener, width ±8 m, height 2 ± 5 m, 8 s period, 6.8 m/s |
| Spatial values | 10.2–13.7 m → delay 99–133 ms · −2.1 … −4.7 dB · Doppler ≤ ±1.2 (no lane) |
| Lanes | gain ±5 dB · bright ±1.3 octaves (21 s; darkens down to 20 kHz × 2^−1.3 = 8.1 kHz) |

- **Structure**: sustained tones of 3–9 × (1.2 − 0.5I) s overlap, each next tone entering at 45–70% of the previous one. Each glides from one of harmonics {5, 6, 7, 8, 9, 10, 12} to another, with a slow wobble of 0.2–0.8 semitones. 15% (19) are one-octave tape dives.
- **Role**: the harmonic layer behind. The middle notes of the harmonic series always sound from behind.
- **Contribution**: while the front layers move fast, it raises a fixed wall of harmony behind. When the listener turns, this wall comes round to the front.
- **Affected by** (20 — the most in this piece)
  - `wx10_tape` (with violet, time ±(2 + 6I)).
  - 5 vibratos: 30–48 · 120–142 · 236–258 · 345–366 · 450–470 s, depth 0.4–1.5 semitones, rate 3.7–8.9 Hz (changing within each window).
  - `wx10_lurch`, 9 brightness bursts, 4 dives (Cloud).
  - pink `md10_pump2` (−10 dB), sky blue `md10_light` (brightness).
- **Affects**: nothing.

### Islands 10 Warp tracks (25)

| Track | Parameter | Span | Target | D | End |
|---|---|---|---|---|---|
| `wx10_lurch` | pitch | 0–480 | ALL | zigzag ±(0.8 + 5.2I²), every 0.5–1.7 s, measured −5.3 … +5.4 | hold |
| `wx10_tape` | time (tape) | 4–476 | violet, yellow | zigzag ±(2 + 6I), 0.4–1.4 s, measured −7.7 … +7.1 | return |
| `wx10_bright` | brightness | 0–480 | pink | 9·sin(29 s)·sin(11 s) + 4·sin(71 s) | hold |
| `wx10_bright_r` | brightness | 0–150, 390–480 (0 in between) | sky blue | same formula | hold |
| `cx10_rbright` (Chaos) | brightness | 150–390 | sky blue | Lorenz x − mean, −10.4 … +8.6 | hold |
| `wx10_trem` | tremolo | 0–480 | orange | 12·\|sin(πt/26)\|·(0.4 + 0.6I) | hold |
| `wx10_level` | level | 0–480 | violet | 5·sin(17 s)·sin(4.3 s) | hold |
| `wx10_slev` | level | 0–200, 320–480 (0 in between) | green | 4·sin(23 s) − 2·sin(7.7 s) | hold |
| `wv10_slevel` (Wave) | level | 200–320 | green | string displacement field, −6.3 … +5.9 | hold |
| `wx10_vib0–4` | pitch | the five windows above | yellow | vibrato 0.4–1.5 semitones, 3.7–8.9 Hz | return |
| `wx10_burst0–8` | brightness | peak −4 … +3 s | ALL | 10·sin³, 0 → +10 dB → 0 | return |
| `cl10_divea` · `cl10_diveb` (Cloud) | pitch | 95.5–266.8 · 266.8–441.8 (2 events each, peak +1 … +8 s) | sky blue, violet, yellow | centre line 0 → −12 semitones (4.2 s) → 0 | return |

---

## 3. Islands 11 — Swarm (17 sounding tracks + 8 control tracks + 2 muted, 27 Warps (Glissando 23 · Chaos 1 · Wave 1 · Cloud 2), 15 modulations)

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

## 4. Islands 12 — Fault lines (7 sounding tracks + 8 takes + 2 muted, 24 Warps (Glissando 18 · Chaos 1 · Wave 1 · Cloud 4), 5 modulations)

450 s, fundamental A#0 = 29.135 Hz.

```
pink F2 Shards ──env −10 dB (5/150)──▶ slate Bed low
sky blue F5 Pulse ──env −9 dB (4/110)───▶ green Bed high
violet F1 Blocks ──pitch → bright ×1.2──▶ green Bed high
slate Bed low ──env → trem +0.5 (10/400)──▶ orange F4 Whirl
yellow F3 Dives ──pitch → pitch ×−5──▶ orange F4 Whirl   (pitch mirror)
```

**39 sections, 6 phrases**: reconstructed from the times of the cut brightness and pitch events (the 54 events in the four Cloud Warps). Each cut has one or two events, so every cut time survives.

| Phrase | Sections | Cut intervals (s) | Final long block |
|---|---|---|---|
| 1 | 1–7 | 23.6 · 11.1 · 10.9 · 5.8 · 5.2 · 2.7 | 59.5–80.4 |
| 2 | 8–16 | 17.2 · 13.2 · 13.1 · 10.1 · 6.4 · 4.6 · 4.1 · 2.9 | 151.9–177.6 |
| 3 | 17–24 | 21.2 · 14.9 · 8.6 · 9.2 · 4.7 · 3.5 · 2.9 | 242.7–265.6 |
| 4 | 25–31 | 23.7 · 16.2 · 7.8 · 5.8 · 5.0 · 2.6 | 326.6–347.8 |
| 5 | 32–37 | 21.0 · 14.1 · 8.9 · 4.5 · 2.7 | 399.0–417.2 |
| 6 | 38–39 | 23.6 · 9.2 (cut off by the end of the piece) | — |

The generation rule: in each phrase, 5–8 sections shrink geometrically from 20 s to 3 s (each ×0.8–1.2), followed by one long block of 18–28 s.

**What changes at every section**

- **Active foreground**: sections longer than 12 s choose 2 of F1–F5, shorter ones 3. If the combination matches the previous section, it is drawn once more.
- **Transposition**: one of {0, 0, +2, +3, +4, +5, +7, −2, −4} semitones, applied to all active foreground layers.
- **Edges**: a section's first fragment enters in 0.02 s, and its last fragment leaves in 0.05, 0.1 or 0.2 s.
- **Lanes** (stepping with 0.4 s ramps, 1,200 points)
  - F1–F5: dopplerAmt 0.3–2.0, gain ±4 dB.
  - Bed low: width 0–1. Bed high: air 0.3–2.
- **Listener**: with 0.4 s ramps, head pitch changes to ±25° in long sections and ±8° in short ones. Roll is ±20°.

**54 cut events** (four Cloud tracks): each of the 38 cuts randomly gets brightness, pitch, or both (brightness only 11, pitch only 11, both 16).

- 27 brightness spikes (ALL, `cl12_spikea` 13 · `cl12_spikeb` 14): the generator's design is 9·exp(−((t − a − 0.1)/0.25)²) dB. Moved onto the Cloud centre line, the peak became +8.2 dB, followed by a slight dip to −0.6 dB for 0.2 s (overshoot of the curve interpolation). It brightens for about 0.7 s right after the cut.
- 27 pitch flicks (F1–F5 only, `cl12_lurcha` 15 · `cl12_lurchb` 12): +4 (6 times) · +7 (5) · −5 (6) · −7 (6) · −12 (4) semitones. They reach the target in 0.3 s, hold 0.4 s, and return over 1.1 s. The beds and takes do not receive them.

**Listener**: ω(t) = 6 + 9·sin(2πt/53) °/s. The mean is +6°/s, so it turns slowly in one direction.

- At each of the 38 cuts it turns 40–170° in 0.2–0.45 s with a sin² shape. The direction is slightly biased towards bringing the accumulated angle back to 0.
- Values read from the lane: max 341°/s, 45 reversals, yaw 0° → 2,410° (6.7 turns). Of the three pieces, it ends the farthest from where it started (10 ends at +116°, 11 at +445°).

### `v12_bedlo` — slate · Bed low

| Item | Value |
|---|---|
| Studio | Glissando · 62 fragments · all of 0–449.5 s · mean fragment 12.1 s, max 17.6 s |
| Range | F#1–F#3 = harmonics 1.6–6.5 (station harmonics 2–5) |
| Material | sf-6 112–120 pitch ×0.5 (21) · sf-6 188–198 pitch ×0.3 (15) · sf-6 112–120 pitch ×0.2 (14) · Organ 48–58 tape (12) |
| Fader | +0.2 dB · tremolo: sine 5 → 13 Hz (exponential), base depth 0 |
| Path | Conical spiral, centre (0, −2), radius 14 → 8 m, height −4 → 1 m, 2 turns per 60 s (ping-pong), 2.3 m/s, air absorption on |
| Spatial values | 8.2–14.7 m → delay 80–143 ms · −0.3 … −5.3 dB · low-pass 14.9–13.2 kHz · Doppler ≤ ±0.4 |
| Lanes | width 0–1 (stepped per section) |

- **Structure**: sustained tones of 7–18 s overlap at 50–70%. Each wobbles 0.3–1.2 semitones at 0.5–2.5 Hz and 0.25 semitones at 4–8 Hz, and drifts ±5 semitones.
- **Role**: a low register that never breaks, however often the cuts come — the ground beneath the faults.
- **Contribution**: its width changes between a point and a wide sound at every section, so the floor sounds like "a different room" after each cut.
- **Affected by**
  - `wx12_bedbend`: pitch zigzag ±(1 + 3·ARC), every 1–3 s, hold. ARC = 0.5 + 0.5·smooth(t/300) − 0.3·smooth((t − 420)/30). ±2.5 semitones at first, ±4 after 5 minutes, ±3.1 in the last 30 s. 120–360 s is handled by Chaos `cx12_bedbend` (Duffing, −2.3 … +2.2 semitones); there the bending jumps irregularly between two wells instead of zigzagging.
  - `wx12_lotrem`: depth D = 10·|sin(πt/34)|, i.e. 0–0.83. Tremolo comes in every 34 s.
  - 27 brightness spikes (ALL).
  - pink F2 `md12_pump`: −10 dB at every shard strike (5/150).
- **Affects**: `md12_shiver` → orange F4 tremolo +0.5 (10/400).

### `v12_bedhi` — green · Bed high

| Item | Value |
|---|---|
| Studio | Draw · 85 strokes · all of 0–449.4 s · mean stroke 6.3 s, max 11.1 s |
| Range | G#4–E6 = harmonics 14–45 |
| Material | sf-6 212–219 pitch ×0.5 (25) · cicadas 68–76 tape (23) · sf-5 tape (19) · cicadas 60–66 tape (18) |
| Gestures | wiggle 31 · spiral 27 · chirp 27 |
| Fader | −2.0 dB |
| Path | Spherical spiral of radius 10 m, latitude 35° → 80° (overhead), 2 turns per 42 s (ping-pong), 1.6 m/s, air absorption on |
| Spatial values | Distance fixed at 10.0 m, height 5.7–9.8 m → delay 97 ms · −1.9 dB · Doppler ≤ ±0.3 |
| Lanes | air 0.38–1.92 (stepped per section) → air-absorption distance 105–21 m, low-pass 16.4–12.2 kHz |

- **Structure**: `curvy()`, fragments 4–9 s, no rests, fades twice the usual length (fi_k = fo_k = 2).
- **Role**: a glittering ceiling overhead.
- **Contribution**: with a fixed distance, the only spatial changes are direction and air absorption. Air absorption changes at every cut, so the ceiling's brightness differs from section to section.
- **Affected by**
  - `wx12_bedtape` (2–448 s): time zigzag ±(3 + 4·ARC), every 0.8–2.4 s, tape mode, hold. The ceiling's speed and pitch surge together.
  - `wx12_hilev`: 5·sin(2πt/19)·sin(2πt/5.3), ±5 dB. 170–290 s is handled by Wave `wv12_hilev` (−3.8 … +3.5 dB).
  - 27 brightness spikes.
  - sky blue F5 `md12_pump2` (−9 dB, 4/110). violet F1 `md12_light` (brightness ×1.2).
- **Affects**: nothing.

### `v12_blocks` — violet · F1 · Blocks

| Item | Value |
|---|---|
| Studio | Glissando · 162 voices (54 chords × 3 voices) · 34.7–440.8 s, sounding 152 s · mean fragment 3.0 s, max 5.0 s |
| Range | D#2–F#5 = harmonics 2.7–25 |
| Material | All tape: Organ 14–22 (45) · sf-4 8–14 (42) · Organ 38–46 (40) · Organ 28–36 (35) |
| Fader | −1.4 dB · tremolo: square 2 → 11 Hz (exponential), depth 0.5, 30 s fade-in |
| Path | Lissajous centred in front (0, 8, 1), amplitudes 4 · 2 · 2 m, 1:2:1, 9 s period, 2.8 m/s |
| Spatial values | 7.3–10.0 m → delay 71–98 ms · 0 … −2.0 dB · Doppler max ±0.9 |
| Lanes | dopplerAmt 0.43–1.94 · gain −3.6 … +3.8 dB (per section) |

- **Structure**: three-note chords are built on a root harmonic {4, 5, 6, 8} + transposition. The chord is one of (0, 7.02, 12) fifth + octave, (0, 3.86, 7.02) just major triad, (0, 5, 9.69) fourth + natural seventh, or (0, 7.02, 10.88) fifth + major seventh. The three notes glide together towards a target of −5 … +3 semitones, but each voice's curve bends differently (−0.3 / 0 / +0.3), so the chord opens slightly as it glides. Chords last 1.5–5 s.
- **Role**: chord blocks in front. The layer where the "fault planes" of the cut-up show most clearly.
- **Contribution**: in the 16 sections where it is active, the whole chord changes together with the cut.
- **Affected by**
  - `wx12_fgbright` (F1–F5): 7·sin(2πt/41) + 3·sin(2πt/9), ±10 dB.
  - 12 long-block vibratos (F1, F4): in every section over 15 s, 0.4–1.6 semitones, 3.7–8.9 Hz.
  - 27 pitch flicks, 27 brightness spikes.
- **Affects**: `md12_light` → green Bed high brightness ×1.2.

### `v12_shards` — pink · F2 · Shards

| Item | Value |
|---|---|
| Studio | Glissando · 471 voices (397 chains) · 2,735 fragments · 0–449.9 s, sounding 163 s · mean fragment 0.07 s, max 0.9 s |
| Range | D#4–C8 = harmonics 11–140 (the widest in the piece) |
| Material | All tape, in nearly equal shares: sf-3 10–15.5 (582) · sf-5 (561) · sf-4 40–46 (550) · sf-1 (523) · sf-3 22–32 (519) |
| Fader | −7.5 dB |
| Path | Heptagram {7/3} around the listener, radius 10 m, height 6 ± 4 m, one turn per 4.5 s, 32.4 m/s = 0.32 c |
| Spatial values | 3.0–14.1 m → delay 29–137 ms · 0 … −4.9 dB · Doppler max +12.7 / −9.2 (+6.6 / −4.7 × 1.93) |
| Lanes | dopplerAmt 0.34–1.93 · gain ±4 dB (per section) |

- **Structure**: starting at 7–14 per second at the beginning of a section, it moves between 4 and 24 per second by a random walk (mean +5%). Each shard is 0.05–0.4 s and glides 2–12 semitones from harmonics 24–48 (+ transposition); accents {−6, 0, +4, +6} ± 3 dB.
- **Role**: the layer of rhythm and noise, and the fastest source in the piece.
- **Contribution**: the Doppler strength changes from 0.34× to 1.93× by section, so on the same trajectory the bending of pitch differs by more than five times between sections.
- **Affected by**: `wx12_fgbright`, 27 pitch flicks, 27 brightness spikes.
- **Affects**: `md12_pump` → slate Bed low −10 dB.

### `v12_dives` — yellow · F3 · Dives

| Item | Value |
|---|---|
| Studio | Draw · 61 strokes · 23.6–450 s, sounding 149 s · mean stroke 2.6 s, max 4.4 s |
| Range | F2–A6 = harmonics 2.9–60 |
| Material | All tape: sf-6 156–178 (20) · sf-6 64–72 (15) · sf-6 28–36 (14) · sf-4 46–52 (12) |
| Fader | −2.0 dB |
| Path | Bow-shaped back-and-forth on the left (−12, 6, −1) → (−6, −3, 9) → (−11, −9, 2), 7 s one way, 2.7 m/s |
| Spatial values | 10.0–14.4 m → delay 97–139 ms · −1.9 … −5.1 dB · Doppler max ±0.9 |
| Lanes | dopplerAmt 0.30–1.97 · gain ±3.9 dB |

- **Structure**: strokes of 1.5–4.5 s. Starting from harmonics 8–20 (+ transposition), 2/3 fall 9–19 semitones (accelerating curve k = 2.2) and 1/3 rise (k = 0.6). All in tape mode, so when they fall the recording also slows down and darkens.
- **Role**: the falling layer on the left — the sound of the fault "collapsing".
- **Contribution**: the trajectory is slow, so the change of height (−1 … +9 m) stands out more than the Doppler.
- **Affected by**
  - `wx12_jolt` (F3, F4): time zigzag ±(3 + 4·ARC), every 0.4–1.3 s, tape mode.
  - `wx12_fgbright`, 27 pitch flicks, 27 brightness spikes.
- **Affects**: `md12_pp` → orange F4 pitch ×−5. When yellow falls, orange rises.

### `v12_whirl` — orange · F4 · Whirl

| Item | Value |
|---|---|
| Studio | Glissando · 110 fragments · 0–416.4 s, sounding 223 s · mean fragment 2.3 s, max 4.0 s |
| Range | C#4–D7 = harmonics 9.5–80 |
| Material | sf-5 pitch ×0.6 (35) · sf-6 156–178 pitch ×0.5 (29) · sf-6 212–219 tape (27) · cicadas 68–76 pitch ×0.5 (19) |
| Gestures | wiggle 32 · chirp 28 · spiral 28 · bounce 22 |
| Fader | −5.9 dB |
| Path | Trefoil knot behind, centre (0, −8, 4), size 6 m, height ±3 m, one turn per 6 s, 10.7 m/s |
| Spatial values | 4.6–14.8 m → delay 45–144 ms · 0 … −5.3 dB · Doppler max +3.8 / −3.4 |
| Lanes | dopplerAmt 0.35–1.99 · gain ±3.7 dB |

- **Structure**: `curvy()` is run afresh for every section (fragments 1.2–3.5 s, no rests, short fades). Fragments are cut at the section edge, so nothing spills outside the section.
- **Role**: the high melodic layer behind.
- **Contribution**: the most heavily influenced track in the piece (18 Warp tracks — 68 counted as events — and 2 modulations).
- **Affected by**
  - `wx12_jolt` (time), `wx12_fgbright`, 12 long-block vibratos, 27 pitch flicks, 27 brightness spikes.
  - slate Bed low `md12_shiver`: tremolo +0.5 when the bed sounds. This track has no tremolo of its own, so only the depth is added to the app's default tremolo settings. [check in render]
  - yellow F3 `md12_pp`: pitch mirror ×−5.
- **Affects**: nothing.

### `v12_pulse` — sky blue · F5 · Pulse

| Item | Value |
|---|---|
| Studio | Glissando · 179 voices (141 chains) · 2,555 fragments · 23.6–449.9 s, sounding 120 s · mean fragment 0.06 s |
| Range | G#3–F5 = harmonics 7–24 |
| Material | sf-4 8–14 pitch ×0.4 (1,119) · Organ 38–46 pitch ×0.45 (536) · sf-1 tape (512) · sf-6 64–72 pitch ×0.4 (388) |
| Fader | −1.9 dB |
| Path | Lissajous, centre (3, 2, 0.5), amplitudes 3 · 3 · 1.5 m, 2:3:4, 3.6 s period, 14.7 m/s |
| Spatial values | 0.3–7.6 m → delay 3–74 ms · always 0 dB (within 8 m) · Doppler max +5.3 / −4.6 (+2.7 / −2.3 × 1.97) |
| Lanes | dopplerAmt 0.37–1.97 · gain −3.3 … +3.7 dB |

- **Structure**: in each section a cell of 2–4 notes is made from harmonics {8, 9, 10, 12, 14, 15, 16} (+ transposition) and repeated in a cycle. It starts at 3–6 per second and speeds up to 18 per second by the end of the section. Each note sags 0.4 semitones, and a single segment is used within a section.
- **Role**: the rhythm layer right beside the listener.
- **Contribution**: it comes as close as 0.3 m, so as it passes, the binaural direction flips to the other side almost instantly and the Doppler reverses just as fast. It is the only track with no distance attenuation at all.
- **Affected by**: `wx12_fgbright`, 27 pitch flicks, 27 brightness spikes.
- **Affects**: `md12_pump2` → green Bed high −9 dB (4/110).

### `v12_take0`–`v12_take7` — takes (8, grouped)

A take track does not play a document of its own. It re-creates the sound its source track made for `len` seconds from the original time `at`, including the Warps that reached the source at that time (`take-config.js`: `warps: null` = every Warp that reached it). The generation rule:

- In sections after 290 s, with 45% probability, the place of the lowest-numbered active foreground layer is replaced by a take.
- The source is chosen from earlier recorded foreground passages of a different layer. The method cycles ◀ → ×1.5 → ◁ → ×2/3.
- Fader and colour are the same as the source; only the path uses four places in turn (front right above · back left above · fixed overhead in front · right behind). dopplerAmt is fixed at 1.5.

| Track | Slot (s) | Source · original passage (s) | Method | Path · distance |
|---|---|---|---|---|
| `take0` | 305.5–313.2 | F5 Pulse · 239.8–247.5 | ◀ reverse (the sound itself) | Lissajous (8, 8, 3) · 7.7–15.1 m |
| `take1` | 313.2–319.0 | F2 Shards · 110.7–119.4 | ×1.5 (+7.02 semitones, shortened to 5.75 s) | Lissajous (−8, −6, 5) · 9.3–14.2 m |
| `take2` | 319.0–324.0 | F5 Pulse · 97.5–102.5 | ◁ settings retrograde (score only, attacks kept) | Fixed (0, 6, 9) · 10.8 m |
| `take3` | 324.0–326.6 | F2 Shards · 289.3–291.1 | ×2/3 (−7.02 semitones, stretched to 2.64 s) | Lissajous (10, −4, 0) · 8.1–13.9 m |
| `take4` | 326.6–347.8 | F3 Dives · 305.5–326.7 | ◀ | Lissajous (8, 8, 3) |
| `take5` | 347.8–368.8 | F3 Dives · 56.8–88.3 | ×1.5 | Lissajous (−8, −6, 5) |
| `take6` | 368.8–382.9 | F5 Pulse · 59.5–73.6 | ◁ | Fixed (0, 6, 9) |
| `take7` | 396.3–399.0 | F4 Whirl · 149.0–150.8 | ×2/3 | Lissajous (10, −4, 0) |

- **Role**: the piece takes back its own past from another place, adding memory to the cut-up.
- **Contribution**: sections 27–33 (5:05–6:23) each have one take. In the video, a dot of the source's colour lights up outside the source's trajectory. `take4` runs the previous 21 s of yellow backwards. `take2` and `take6` are fixed at one point overhead, so the repeated notes that used to come within 0.3 m are heard standing still 10.8 m above.
- **Affected by**: the Warps of the original passage (transposition, pitch flicks, brightness spikes, `fgbright`, etc.) are carried at their original times. In the new slot the take receives no pitch flicks (those target F1–F5 only), and it is not a modulation target.
- **Affects**: nothing. The modulations are attached to the source track ids, so it appears that no pumping of the beds happens when a take sounds. [check in render]

### Islands 12 Warp tracks (24)

| Track | Parameter | Span | Target | D | End |
|---|---|---|---|---|---|
| `cl12_spikea` · `cl12_spikeb` (Cloud) | brightness | 44.4–239.8 · 239.8–442.7 (13 · 14 events, cut −0.3 … +0.9 s) | ALL | centre line 0 → +8.2 dB → −0.6 → 0 | return |
| `cl12_lurcha` · `cl12_lurchb` (Cloud) | pitch | 22.5–234.6 · 234.6–443.4 (15 · 12 events, cut −0.2 … +1.6 s) | F1–F5 | +4 · +7 · −5 · −7 · −12 semitones | return |
| `wx12_bedbend` | pitch | 0–120, 360–450 (0 in between) | Bed low | zigzag ±(1 + 3·ARC), 1–3 s, measured ±4 | hold |
| `cx12_bedbend` (Chaos) | pitch | 120–360 | Bed low | Duffing x − mean, −2.3 … +2.2 | hold |
| `wx12_bedtape` | time (tape) | 2–448 | Bed high | zigzag ±(3 + 4·ARC), 0.8–2.4 s, measured ±6.8 | hold |
| `wx12_hilev` | level | 0–170, 290–450 (0 in between) | Bed high | 5·sin(19 s)·sin(5.3 s) | hold |
| `wv12_hilev` (Wave) | level | 170–290 | Bed high | string displacement field, −3.8 … +3.5 | hold |
| `wx12_lotrem` | tremolo | 0–450 | Bed low | 10·\|sin(πt/34)\| | hold |
| `wx12_fgbright` | brightness | 0–450 | F1–F5 | 7·sin(41 s) + 3·sin(9 s) | hold |
| `wx12_jolt` | time (tape) | 3–447 | F3, F4 | zigzag ±(3 + 4·ARC), 0.4–1.3 s, measured ±6.8 | return |
| `wx12_vib0–11` | pitch | the 12 sections over 15 s | F1, F4 | 0.4–1.6 semitones, 3.7–8.9 Hz | return |
