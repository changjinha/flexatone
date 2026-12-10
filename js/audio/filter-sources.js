/**
 * Flexatone — audio/filter-sources.js
 * Layer 3 (audio): what each studio contributes when its Manager track **filters** (warp.filter.on,
 * modules/line-filter.js) — the studio's own data read as what is cut out of the target tracks.
 * Read-only: no studio document is changed, no sound is made here. The companion of warp-sources.js.
 * 계층 3 (audio): 매니저 트랙이 필터일 때 스튜디오마다 무엇을 쓰는지 — 대상 트랙에서 지워질 자리. 읽기 전용.
 *
 *   Glissando  audible voices → one gliding notch each
 *   Risset     the voices on S¹ as they sound (rotation included, cut at the wraps); the bell amplitude is the
 *              strength, so a notch fades in and out at the edges — an endless (barber-pole) comb
 *   Field      particle trajectories as heard (a swarm = a moving band of notches)
 *   Draw · Chaos · Fractal · Tempo · Grid   the baked lines (the same as the Master View; Grid = its result)
 *   Space      source 'obs' : observed pitch (with Doppler) · 'src' : source pitch f_s
 *   Cloud      source 'band'   : one broad cut, centre c(t), full width 2·width·(1 − collapse) (≥ 0.5 st)
 *              source 'grains' : every grain a short cut
 *   Wave       source 'field'  : the energy density of the precomputed field as a map (largest value = full
 *                                strength; width / harmonics do not apply)
 *              source 'ridges' : the ridge lines
 * Sources are cached by (source key, filter source, duration). / (출처 키, 필터 출처, 길이)로 캐시.
 */

import { clamp } from '../core/math-utils.js';
import { registerSelfCheck, createDefaultVoice } from '../core/state.js';
import { midiToFreq } from '../core/units.js';
import { buildFilterTracks, buildFilterMap, filterStrength, filterSourceBytes } from '../modules/line-filter.js';
import { glissandoLines, fieldLines, spaceSourceLines } from './warp-sources.js';
import { clipStudioLines } from './studio-clips.js';
import { simulateSegments } from '../studios/risset/risset-core.js';
import { resolveRissetDoc } from '../studios/risset/risset-audio.js';
import { normalizeCloudParams, cloudBandAt } from '../studios/cloud/cloud-engine.js';
import { getWaveBake } from '../studios/wave-studio.js';

const MAX_SOURCE_SEC = 600;
const RISSET_SIM_RATE = 25;

/** Risset voices as wrap-cut lines with the bell amplitude (largest = 1). / 리세 보이스 (래핑에서 끊김, 종 진폭) */
export function rissetFilterLines(params, seconds) {
  const segs = simulateSegments(params, { bakeSec: clamp(Number(seconds) || 0, 0.1, MAX_SOURCE_SEC), rate: RISSET_SIM_RATE });
  let max = 0;
  for (const s of segs) for (const x of s.amp) if (x > max) max = x;
  const k = max > 0 ? 1 / max : 0;
  return segs.map((s) => {
    const n = s.midi.length;
    const pts = [];
    for (let i = 0; i < n; i++) pts.push({ t: n > 1 ? s.t0 + ((s.t1 - s.t0) * i) / (n - 1) : s.t0, m: s.midi[i], a: s.amp[i] * k });
    return { pts };
  });
}

function cloudBandLines(params, duration) {
  const p = normalizeCloudParams(params);
  const len = Math.max(0.1, p.length);
  const end = Math.min(len, duration);
  const n = clamp(Math.ceil(end * 20), 2, 6000);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = (end * i) / n;
    const u = clamp(t / len, 0, 1);
    const bd = cloudBandAt(p, u); // centre ± width·(1 − collapse), or the tendency mask / 경향 마스크 포함
    pts.push({ t, m: bd.c, w: Math.max(0.5, 2 * bd.w) });
  }
  return [{ pts }];
}

function waveFieldMap(params) {
  const bake = getWaveBake(params);
  return buildFilterMap({ frames: bake.frames, frameRate: bake.rate, N: bake.N, pLo: bake.pLo, dp: bake.dp, value: (f, i) => bake.W[f * bake.N + i] });
}

/**
 * Filter source of one track over `duration` seconds of its own (document) time.
 * `params` = the studio's resolved document (Glissando: { voices }).
 * 출처 트랙 하나의 필터 출처 (자체 문서 시간 기준).
 */
export function buildFilterSource(studio, params, filter, duration) {
  const dur = clamp(Number(duration) || 0, 0, MAX_SOURCE_SEC);
  const tracks = (lines) => buildFilterTracks(lines || [], { duration: dur });
  switch (studio) {
    case 'glissando': return tracks(glissandoLines(params));
    case 'risset': return tracks(rissetFilterLines(params, dur));
    case 'field': return tracks(fieldLines(params));
    case 'space': return tracks(filter?.source === 'src' ? spaceSourceLines(params) : clipStudioLines('space', params));
    case 'cloud': return tracks(filter?.source === 'grains' ? clipStudioLines('cloud', params) : cloudBandLines(params, dur));
    case 'wave': return filter?.source === 'ridges' ? tracks(clipStudioLines('wave', params)) : waveFieldMap(params);
    default: return tracks(clipStudioLines(studio, params)); // draw, chaos, fractal, tempo, grid
  }
}

const cache = new Map();
const CACHE_MAX = 64;
const CACHE_MAX_BYTES = 128e6;

/** Cached buildFilterSource; `key` must name everything the source depends on. / 캐시된 필터 출처 */
export function getFilterSource(key, studio, params, filter, duration) {
  if (cache.has(key)) {
    const v = cache.get(key);
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  let src;
  try {
    src = buildFilterSource(studio, params, filter, duration);
  } catch (err) {
    console.error(`[Flexatone] filter source (${studio}) failed:`, err);
    src = null;
  }
  cache.set(key, src);
  let bytes = 0;
  for (const s of cache.values()) bytes += filterSourceBytes(s);
  while (cache.size > 1 && (cache.size > CACHE_MAX || bytes > CACHE_MAX_BYTES)) {
    const oldest = cache.keys().next().value;
    bytes -= filterSourceBytes(cache.get(oldest));
    cache.delete(oldest);
  }
  return src;
}

registerSelfCheck('Filter sources: a Glissando voice is a gliding notch, Risset is a rotating comb weighted by the bell, Cloud is a band', (a) => {
  const voice = createDefaultVoice(0, { f0Midi: 48, f0Hz: midiToFreq(48), f1Midi: 72, f1Hz: midiToFreq(72), startTime: 0, duration: 4 });
  const g = buildFilterSource('glissando', { voices: [voice] }, {}, 4);
  a.near(filterStrength(g, 0.02, 48, { width: 1 }), 1, 0.05, 'the notch starts on the voice');
  a.near(filterStrength(g, 3.98, 72, { width: 1 }), 1, 0.05, 'and ends where the voice ends');
  a.near(filterStrength(g, 0.02, 72, { width: 1 }), 0, 1e-6, 'nothing where the voice is not');
  const rp = resolveRissetDoc({ rateHz: 0.05 });
  const lines = rissetFilterLines(rp, 8);
  a.ok(lines.length > 0, 'Risset gives lines');
  let lo = Infinity; let hi = -Infinity; let amax = 0;
  for (const l of lines) for (const p of l.pts) { lo = Math.min(lo, p.m); hi = Math.max(hi, p.m); amax = Math.max(amax, p.a); }
  a.ok(lo >= rp.baseMidi - 0.01 && hi <= rp.baseMidi + rp.spanSemitones + 0.01, 'its notches stay inside [base, base + span) — the rotation wraps');
  a.near(amax, 1, 1e-6, 'the loudest partial is full strength');
  const r = buildFilterSource('risset', rp, {}, 8);
  const centre = rp.baseMidi + rp.spanSemitones * (Number(rp.envCenter) || 0.5);
  let best = 0;
  for (let m = centre - 6; m <= centre + 6; m += 0.25) best = Math.max(best, filterStrength(r, 4, m, { width: 1 }));
  a.ok(best > 0.5, 'near the bell centre a notch is strong');
  const c = buildFilterSource('cloud', {}, { source: 'band' }, 4);
  a.ok(c.kind === 'tracks' && c.slots === 1 && !!c.W, 'Cloud band: one line with its own width');
}, { group: 'audio' });
