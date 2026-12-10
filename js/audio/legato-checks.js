/**
 * Flexatone — audio/legato-checks.js
 * Self-checks of Legato Join in the studios outside Glissando (core/legato.js): Grid runs, Field
 * particles, Draw pieces, Fractal branches. Each: off = as before, on = pieces that meet are one
 * oscillator (fewer pieces, no level dip at the join), peak ≤ 1. Imported by audio/studio-clips.js.
 * 글리산도 밖 스튜디오 레가토 연결 자가진단: 꺼짐 = 이전과 같음, 켜짐 = 맞닿은 조각이 오실레이터 하나 (접점 패임 없음).
 */

import { registerSelfCheck } from '../core/state.js';
import { measurePeak } from './audio-engine.js';
import { sanitizeWarpStack } from '../modules/space-warp.js';
import { createDefaultGridParams, sanitizeGridParams, gridPresetSpace, GRID_OWN } from '../studios/grid/grid-engine.js';
import { getGridTimeline, renderGridBuffer } from '../studios/grid/grid-audio.js';
import { createDefaultFieldParams } from '../studios/field/vector-field-engine.js';
import { fieldChains, renderFieldBuffer } from '../studios/field/field-audio.js';
import { createDefaultDrawParams } from '../studios/draw/draw-engine.js';
import { getProcessedMap } from '../studios/draw-studio.js';
import { getBakedMap, fieldTouchingEnds } from '../studios/field-studio.js';
import { lookupBakedSampleExt } from '../studios/field/vector-field-engine.js';
import { getDrawTimeline, renderDrawBuffer, createDrawWindowPlan, renderDrawWindow } from '../studios/draw/draw-audio.js';
import { normalizeFractalParams } from '../studios/fractal/fractal-engine.js';
import { getFractalBake } from '../studios/fractal-studio.js';
import { fractalPlayVoices, renderFractalBuffer } from '../studios/fractal/fractal-audio.js';

const SR = 24000;
const LEG = { on: true, glideMs: 12, gapMs: 2 };
const offline = () => !!(globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext);

/** Lowest / median 5 ms RMS within ±0.2 s of `at` (1 = no dip). / 접점 주변 최저·중앙 RMS 비 */
function joinDip(buf, at) {
  const d = buf.getChannelData(0);
  const w = Math.round(0.005 * SR);
  const xs = [];
  for (let s = Math.round((at - 0.2) * SR); s + w < Math.min(d.length, (at + 0.2) * SR); s += w) {
    let a = 0;
    for (let i = 0; i < w; i++) a += d[s + i] * d[s + i];
    xs.push(Math.sqrt(a / w));
  }
  const so = [...xs].sort((x, y) => x - y);
  return so[0] / Math.max(1e-9, so[so.length >> 1]);
}

registerSelfCheck('Legato (Grid): stepped space — runs that meet join, render peak ≤ 1', async (a) => {
  const base = { ...createDefaultGridParams(), source: { studio: GRID_OWN }, sound: 'grid', affect: 'voices', space: sanitizeWarpStack(gridPresetSpace('stutter')) }; // voices carried by the steps / 보이스가 계단에 실려 감
  const off = sanitizeGridParams(base);
  const on = sanitizeGridParams({ ...base, legato: { ...LEG, gapMs: 80 } });
  a.equal(off.legato, undefined, 'a document without legato stays without it');
  a.ok(on.legato.on && on.legato.gapMs === 80, 'legato settings are kept');
  const nOff = getGridTimeline(off).items.length;
  const nOn = getGridTimeline(on).items.length;
  a.ok(nOn < nOff, `stutter: ${nOff} runs → ${nOn} joined`);
  const joined = getGridTimeline(on).items.filter((it) => it.run.joined > 1);
  a.ok(joined.every((it) => it.run.pts.every((q, i) => i === 0 || q.t > it.run.pts[i - 1].t)), 'joined runs go forward in time');
  if (!offline()) return;
  const buf = await renderGridBuffer({ params: on, sampleRate: SR, outputStage: false });
  a.ok(measurePeak(buf) <= 1, `peak ${measurePeak(buf).toFixed(3)} ≤ 1`);
}, { group: 'audio' });

registerSelfCheck('Legato (Field): two particles of different timbres back to back — joined, no dip', async (a) => {
  const p = createDefaultFieldParams();
  if (p.voices.length < 2) { a.ok(true, 'default has one particle — skipped'); return; }
  const v0 = p.voices[0];
  // another timbre: joins too, the two timbres crossfade / 다른 음색도 연결, 두 음색이 교차
  // its start on the first one's end, pitch too (a candidate is an end meeting a start) / 시작 = 앞 입자의 끝 (음고 포함)
  p.voices[1] = { ...p.voices[1], startTime: v0.startTime + v0.duration, f0Midi: v0.f1Midi, timbre: { ...v0.timbre, saw: 0.9, sine: 0.1 } };
  p.locks = { ids: [`${v0.id}>${p.voices[1].id}`], mode: 'bend' }; // the field may pull the ends apart: lock them / 벡터장이 벌리면 잠금
  const on = { ...p, legato: LEG };
  a.equal(fieldChains(p).length, p.voices.length, 'off: one chain per particle');
  a.equal(fieldChains(on).length, p.voices.length - 1, 'on: the two particles join');
  if (!offline()) return;
  const at = v0.startTime + v0.duration;
  const d0 = joinDip(await renderFieldBuffer({ params: p, sampleRate: SR, outputStage: false, channels: 1 }), at);
  const d1 = joinDip(await renderFieldBuffer({ params: on, sampleRate: SR, outputStage: false, channels: 1 }), at);
  a.ok(d1 > d0 + 0.2, `level at the join ${d0.toFixed(2)} → ${d1.toFixed(2)}`);
}, { group: 'audio' });

registerSelfCheck('Legato (Draw): two strokes of different timbres back to back — one piece, no dip, windows = whole, picks', async (a) => {
  const p = createDefaultDrawParams();
  const s = p.strokes[0];
  if (!s) { a.ok(true, 'no stroke — skipped'); return; }
  const pc = getProcessedMap(p).get(s.id).pieces[0];
  const dp = pc.pB - pc.pA; // the copy starts where the first one ends, in pitch too / 복사본은 첫 획의 끝 음고에서 시작
  p.strokes.push({ ...JSON.parse(JSON.stringify(s)), id: `${s.id}_lg`, raw: s.raw.map((q) => ({ ...q, t: q.t + pc.dur, p: q.p + dp })), timbre: { ...s.timbre, saw: 0.9, sine: 0.1 } });
  a.equal(getDrawTimeline({ ...p, legato: { ...LEG }, strokes: [p.strokes[0], { ...p.strokes[1], raw: p.strokes[1].raw.map((q) => ({ ...q, p: q.p + 5 })) }] }).items.length, 2, 'starts 5 st away from the end → not a candidate');
  const on = { ...p, legato: LEG };
  a.equal(getDrawTimeline(p).items.length, 2, 'off: two pieces');
  a.equal(getDrawTimeline(on).items.length, 1, 'on: one joined piece (two timbres)');
  a.equal(getDrawTimeline({ ...p, legato: { ...LEG, picks: [] } }).items.length, 2, 'candidate not picked → two pieces');
  a.equal(getDrawTimeline({ ...p, legato: { ...LEG, picks: [], manual: [`${s.id}:0>${s.id}_lg:0`] } }).items.length, 1, 'hand-set join → one piece');
  if (!offline()) return;
  const at = pc.t0 + pc.dur;
  const d0 = joinDip(await renderDrawBuffer({ params: p, sampleRate: SR, outputStage: false, channels: 1 }), at);
  const whole = await renderDrawBuffer({ params: on, sampleRate: SR, outputStage: false, channels: 1 });
  const d1 = joinDip(whole, at);
  a.ok(d1 > d0 + 0.2, `level at the join ${d0.toFixed(2)} → ${d1.toFixed(2)}`);
  const f0 = Math.round((at - 0.5) * SR);
  const win = await renderDrawWindow(createDrawWindowPlan({ params: on, sampleRate: SR, channels: 1 }), f0, f0 + SR);
  const wd = whole.getChannelData(0);
  let err = 0;
  let rms = 0;
  for (let i = 0; i < win[0].length; i++) { err = Math.max(err, Math.abs(win[0][i] - wd[f0 + i])); rms += wd[f0 + i] ** 2; }
  a.ok(rms > 1e-3 && err < 1e-4, `a window over the join = the whole render (max ${err.toExponential(1)})`);
}, { group: 'audio' });

registerSelfCheck('Legato (Fractal): L-system branches continue on one oscillator, smooth pitch', async (a) => {
  const p = normalizeFractalParams({ mode: 'lsystem', lsys: { axiom: 'X', rules: [{ from: 'X', to: 'F[+FX][-FX]' }, { from: 'F', to: 'FF' }], iterations: 4, angleSemitones: 2, stepSec: 0.6, glide: true, startNote: 60 }, voicesMax: 32 });
  const on = normalizeFractalParams({ ...p, legato: LEG });
  const bake = getFractalBake(p);
  a.equal(fractalPlayVoices(p, bake).length, bake.voices.length, 'off: every branch on its own');
  const pv = fractalPlayVoices(on, bake);
  a.ok(pv.length < bake.voices.length, `${bake.voices.length} branches → ${pv.length} lines`);
  let step = 0;
  for (const { v } of pv) for (let i = 1; i < v.hz.length; i++) step = Math.max(step, Math.abs(Math.log2(v.hz[i] / v.hz[i - 1])));
  a.ok(step < 0.05, `largest pitch step ${step.toFixed(4)} oct`);
  if (!offline()) return;
  const buf = await renderFractalBuffer({ params: on, sampleRate: SR, outputStage: false });
  a.ok(measurePeak(buf) <= 1, `peak ${measurePeak(buf).toFixed(3)} ≤ 1`);
}, { group: 'audio' });

registerSelfCheck('Legato (Glissando): document settings, gap bridged by hand, Sampler next to synth', async (a) => {
  const { createDefaultVoice } = await import('../core/state.js');
  const { buildLegatoChains, renderOfflineBuffer } = await import('./audio-engine.js');
  const mk = (i, t0, hz) => { const v = createDefaultVoice(i, { startTime: t0, duration: 0.4 }); v.f0Hz = hz; v.f1Hz = hz; return v; };
  const A = mk(0, 0, 330);
  const B = mk(1, 0.5, 330); // 100 ms after A / A보다 100 ms 뒤
  a.equal(buildLegatoChains([A, B], { legato: { on: true } }).length, 2, 'a 100 ms gap is not a candidate at sensitivity 0');
  a.equal(buildLegatoChains([A, B], { legato: { on: true, gapMs: 150 } }).length, 1, 'sensitivity 150 ms finds it');
  a.equal(buildLegatoChains([A, B], { legato: { on: true, manual: [`${A.id}>${B.id}`] } }).length, 1, 'hand-set join across the gap');
  if (!offline()) return;
  const sep = await renderOfflineBuffer({ voices: [A, B], channels: 1, sampleRate: SR, legatoCfg: { on: true } });
  const brd = await renderOfflineBuffer({ voices: [A, B], channels: 1, sampleRate: SR, legatoCfg: { on: true, gapMs: 150 } });
  const rmsAt = (buf, t) => { const d = buf.getChannelData(0); const i0 = Math.round((t - 0.01) * SR); let q = 0; for (let i = 0; i < 0.02 * SR; i++) q += d[i0 + i] ** 2; return Math.sqrt(q / (0.02 * SR)); };
  a.ok(rmsAt(sep, 0.45) < 0.02 * rmsAt(sep, 0.2), 'apart: silence in the gap');
  a.ok(rmsAt(brd, 0.45) > 0.3 * rmsAt(brd, 0.2), 'bridged: the sound glides across the gap');
}, { group: 'audio' });

registerSelfCheck('End-point lock (Field): later start follows the earlier end; bend keeps the end, shift moves all; touching ends found without the field', (a) => {
  const p = createDefaultFieldParams();
  if (p.voices.length < 2) { a.ok(true, 'default has one particle — skipped'); return; }
  const [v0, v1raw] = p.voices;
  const v1 = { ...v1raw, startTime: v0.startTime + v0.duration, f0Midi: v0.f0Midi, f1Midi: v0.f1Midi };
  p.voices = [v0, v1];
  const midi = (doc, v, u) => v.f0Midi + (v.f1Midi - v.f0Midi) * lookupBakedSampleExt(v, getBakedMap(doc).get(v.id), u).y;
  const id = `${v0.id}>${v1.id}`;
  const bend = { ...p, locks: { ids: [id], mode: 'bend' } };
  const shift = { ...p, locks: { ids: [id], mode: 'shift' } };
  const end0 = midi(p, v0, 1);
  const d = Math.abs(midi(p, v1, 0) - end0);
  a.ok(Math.abs(midi(bend, v1, 0) - midi(bend, v0, 1)) < 1e-6, `bend: start on the end (was ${d.toFixed(3)} st apart)`);
  a.ok(Math.abs(midi(bend, v1, 1) - midi(p, v1, 1)) < 1e-6, 'bend: the later line keeps its end');
  a.ok(Math.abs(midi(bend, v0, 1) - end0) < 1e-9, 'the earlier line does not move');
  const off = midi(shift, v1, 0) - midi(p, v1, 0);
  a.ok(Math.abs(midi(shift, v1, 1) - midi(p, v1, 1) - off) < 1e-6 && Math.abs(midi(shift, v1, 0) - end0) < 1e-6, 'shift: the whole line moves by the offset');
  a.ok(Math.abs(midi({ ...p, locks: { ids: [`${v1.id}>${v0.id}`] } }, v0, 0) - midi(p, v0, 0)) < 1e-9, 'a lock backwards in time does nothing');
  const found = fieldTouchingEnds(p);
  a.ok(Array.isArray(found), `touching ends without the field: ${found.length}`);
  // a pair that touches in pitch without the field is found / 벡터장 없이 맞닿은 쌍은 찾음
  const pure = { ...p, fieldEnabled: false };
  const gap = Math.abs(midi(pure, v1, 0) - midi(pure, v0, 1));
  a.equal(found.includes(id), gap <= 0.25, `found ⇔ touching without the field (gap ${gap.toFixed(3)} st)`);
});
