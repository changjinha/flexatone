/**
 * Flexatone — studios/space/space-emphasis.js
 * Layer 2 (studios, view helper): **emphasis** of the sources that sound now — used by the video export so a
 * busy scene stays readable: sources that are silent at the shown time are drawn as faint silhouettes, the
 * sounding ones in full colour, and (sub-option) their brightness follows their level.
 * 계층 2 (studios, 보기 헬퍼): 지금 소리 나는 음원 **강조** — 동영상 내보내기용. 지금 조용한 음원은 흐린 실루엣,
 * 소리 나는 음원은 원래 색, (하위 옵션) 밝기는 음량을 따름.
 *
 *   level(s, T) = distance gain(T) · baseGain · trim · gain lane(T) · fades · content(τ)
 *     content(τ) = RMS envelope (≈ 20 ms) of the source's sound at its emission time τ (import / Manager
 *     track); 1 for synth sources and for a sound that is not rendered yet.
 *   sounding ⇔ level > −60 dB.  brightness = 0.3 + 0.7 · clamp((dB − ref + 36) / 36), ref = max(loudest now, −30 dB).
 *   level = 거리 게인 · 기본 게인 · 트림 · 게인 레인 · 페이드 · 내용(τ의 RMS). −60 dB 초과면 소리 남.
 *
 * View state only (module variable, not in the document): the video dialog switches it on while it is open.
 * 문서가 아닌 보기 상태 — 동영상 대화상자가 열려 있는 동안만 켬.
 *
 * Speed (0.61.0): the level needs only the source's RMS envelope (50 points / s), never the sound itself, so
 *   - an envelope is kept per sound (content key), apart from the audio buffer cache — evicting a buffer from
 *     that cache (900 s cap) no longer makes the next frame render the whole track again;
 *   - looking up a source never starts a render (peek only); a sound not known yet counts as sounding;
 *   - every buffer rendered anywhere (e.g. while the video's sound is rendered) leaves its envelope behind;
 *   - `prepareEmphasis()` (video render start) fills the missing ones once — from the disk cache, else by
 *     rendering at 22.05 kHz (enough for a 50 Hz envelope) — and freezes source → envelope for the frames;
 *   - envelopes are stored on disk (OPFS), so a second render of the same document renders nothing for them.
 * 속도: 음량에는 소리 자체가 아니라 RMS 엔벨로프만 필요 — 소리별로 엔벨로프를 따로 보관하고(버퍼 캐시에서 밀려나도
 * 다시 렌더하지 않음), 조회는 렌더를 시작하지 않으며, 렌더 시작 시 한 번 채워 고정. 엔벨로프는 디스크(OPFS)에도 저장.
 */

import { clamp } from '../../core/math-utils.js';
import { sha256Hex, cacheRead, cacheWrite, cachePrune } from '../../core/opfs-cache.js';
import { sampleBake } from './space-engine.js';
import { spaceSourceWindow, importState } from './space-audio.js';
import { isSourceAudible, getSpaceBake } from './space-doc.js';
import { getInstance, isInstanceAudible } from '../../core/manager-state.js';
import { describeInstance, peekInstanceBuffer, requestInstanceBuffer, onInstanceBuffer } from '../../audio/instance-source.js';

const emph = { sound: false, gain: false };
const SILENT_DB = -60;
export const GHOST = 0.14; // alpha of a silent source's silhouette / 조용한 음원 실루엣의 불투명도
const RMS_RATE = 50; // envelope points per second / 초당 엔벨로프 점

// Size of the editing marks (spline nodes, their numbers and handles, path handles) — 1 = as in the editor,
// 0 = hidden. Set by the video export. / 편집 표시(스플라인 노드·번호·핸들, 경로 핸들) 크기 — 1 = 편집기 그대로, 0 = 숨김
let nodeScale = 1;
export const getNodeScale = () => nodeScale;
export function setNodeScale(v) { nodeScale = clamp(Number(v) || 0, 0, 3); }

/** Current emphasis switches. / 현재 강조 설정 */
export function getEmphasis() { return { ...emph }; }
/** patch = { sound?: boolean, gain?: boolean } / 강조 설정 변경 */
export function setEmphasis(patch) {
  if ('sound' in patch) emph.sound = !!patch.sound;
  if ('gain' in patch) emph.gain = !!patch.gain;
}

// RMS envelope per AudioBuffer (mono sum), computed once / 버퍼별 RMS 엔벨로프 (한 번 계산)
const rmsCache = new WeakMap();
function rmsEnvelope(buf) {
  let env = rmsCache.get(buf);
  if (env) return env;
  const hop = Math.max(1, Math.round(buf.sampleRate / RMS_RATE));
  const n = Math.ceil(buf.length / hop);
  const out = new Float32Array(n);
  const ch = [];
  for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
  const k = 1 / ch.length;
  for (let j = 0; j < n; j++) {
    const i0 = j * hop;
    const i1 = Math.min(buf.length, i0 + hop);
    let acc = 0;
    for (let i = i0; i < i1; i++) {
      let x = 0;
      for (const a of ch) x += a[i];
      x *= k;
      acc += x * x;
    }
    out[j] = Math.sqrt(acc / Math.max(1, i1 - i0));
  }
  env = { rate: buf.sampleRate / hop, data: out, dur: buf.duration };
  rmsCache.set(buf, env);
  return env;
}

// ---- envelopes per sound (content key), apart from the audio buffers / 소리별 엔벨로프 (버퍼와 별도)

const ENV_MAX = 400;
const ENV_DIR = 'emphasis';
const envByKey = new Map(); // `${content}|${key}` → envelope (LRU) / 엔벨로프
const envKey = (content, key) => `${content}|${key}`;

function keepEnv(k, env) {
  envByKey.delete(k);
  envByKey.set(k, env);
  if (envByKey.size > ENV_MAX) envByKey.delete(envByKey.keys().next().value);
  return env;
}

// Every rendered sound leaves its envelope (≈ 50 ms for 8 min of stereo) / 렌더된 소리마다 엔벨로프를 남김
onInstanceBuffer((target, info) => {
  if (!info?.buffer || !info.key || info.buffer.duration > 3600) return;
  const k = envKey(info.content, info.key);
  if (!envByKey.has(k)) keepEnv(k, rmsEnvelope(info.buffer));
});

/** What a source plays: { frozen } | { target, content } | null. / 음원이 내는 소리 */
function inputOf(s) {
  const kind = s.input?.kind;
  if (kind !== 'import' && kind !== 'track') return null;
  if (kind === 'track') return { target: s.input.target, content: 'heard' }; // as importState / importState와 같음
  if (s.input.frozen) return { frozen: s.input.frozen };
  return s.input.target ? { target: s.input.target, content: s.input.content || 'doc' } : null;
}

/** Envelope of a source now known, without rendering: env | 'unknown' | null (no sound). / 렌더 없이 아는 엔벨로프 */
function knownEnv(s) {
  const inp = inputOf(s);
  if (!inp) return null;
  if (inp.frozen) {
    let st;
    try { st = importState(s); } catch { return 'unknown'; }
    return st?.buffer ? rmsEnvelope(st.buffer) : 'unknown';
  }
  const d = describeInstance(inp.target, inp.content);
  if (!d.ok) return 'unknown';
  const k = envKey(inp.content, d.key);
  const hit = envByKey.get(k);
  if (hit) return hit;
  const p = peekInstanceBuffer({ target: inp.target, content: inp.content, key: d.key });
  return p ? keepEnv(k, rmsEnvelope(p.buffer)) : 'unknown';
}

// source → envelope. Frozen for a video render (until releaseEmphasis); otherwise each entry is looked up again
// LIVE_MS after it was found, because the Manager tracks are edited in place and the lookup itself (the track's
// content key, Warps included) can take long. / 동영상 렌더 동안 고정, 그 밖에는 항목마다 LIVE_MS 뒤 다시 조회
const LIVE_MS = 5000;
let prepared = null; // video render: { doc, map: Map<id, env|'unknown'|null> } / 동영상 렌더용
const live = new Map(); // id → { doc, t, v } / 실시간 조회

function envOf(s, doc) {
  if (prepared && prepared.doc === doc && prepared.map.has(s.id)) return prepared.map.get(s.id);
  const e = live.get(s.id);
  if (e && e.doc === doc && performance.now() - e.t < LIVE_MS) return e.v;
  const v = knownEnv(s);
  live.set(s.id, { doc, t: performance.now(), v });
  if (live.size > 2000) live.clear();
  return v;
}

/** End of a video render: look envelopes up live again. / 동영상 렌더 끝: 다시 실시간 조회 */
export function releaseEmphasis() {
  prepared = null;
}

/** A video render is drawing frames with frozen envelopes (panels may skip costly read-outs). / 동영상 렌더 중 */
export const isEmphasisFrozen = () => !!prepared;

const envFile = async (k) => `${ENV_DIR}/${await sha256Hex(k)}.f32`;

async function loadEnv(k) {
  const ab = await cacheRead(await envFile(k));
  if (!ab || ab.byteLength < 8) return null;
  const head = new Float32Array(ab, 0, 2);
  return { rate: head[0], dur: head[1], data: new Float32Array(ab.slice(8)) };
}

async function storeEnv(k, env) {
  const out = new Float32Array(2 + env.data.length);
  out[0] = env.rate;
  out[1] = env.dur;
  out.set(env.data, 2);
  await cacheWrite(await envFile(k), out);
}

const ENV_RATE = 22050; // enough for a 50 Hz RMS envelope / 50 Hz 엔벨로프에 충분
const ENV_WAIT_MS = 15 * 60 * 1000;

/**
 * Render a sound once at ENV_RATE and wait for its envelope (left by the onInstanceBuffer listener). Waits for the
 * render's own "ready" notice instead of polling (awaitInstanceBuffer gives up after ~10 s, shorter than a long
 * track). / ENV_RATE로 한 번 렌더하고 완료 알림을 기다림 (폴링은 긴 트랙보다 먼저 포기함)
 */
function renderEnv(inp, k, cancelled) {
  return new Promise((resolve) => {
    let off = null;
    let timer = null;
    let poll = null;
    const finish = (v) => { off?.(); clearTimeout(timer); clearInterval(poll); resolve(v); };
    off = onInstanceBuffer((target, info) => {
      if (envByKey.has(k)) finish(envByKey.get(k));
      else if (info?.key && envKey(info.content, info.key) === k && !info.buffer) finish(null); // rendered empty / 빈 렌더
    });
    timer = setTimeout(() => finish(envByKey.get(k) || null), ENV_WAIT_MS);
    poll = setInterval(() => { if (cancelled()) finish(null); }, 500);
    const r = requestInstanceBuffer({ target: inp.target, content: inp.content, sampleRate: ENV_RATE, immediate: true });
    if (r.buffer && r.status !== 'rendering') finish(envByKey.get(k) || keepEnv(k, rmsEnvelope(r.buffer)));
    else if (r.status !== 'rendering') finish(null); // missing / empty / error
  });
}

/**
 * Make sure every source of `doc` has its envelope (video render start), then freeze source → envelope while the
 * documents stay unchanged. Missing envelopes come from the disk cache, else from one render at 22.05 kHz.
 * Resolves to { rendered, cached } counts. / 모든 음원의 엔벨로프를 준비하고 고정 (렌더 시작 시)
 * @param {{ onProgress?: (done: number, total: number) => void, cancelled?: () => boolean }} [o]
 */
export async function prepareEmphasis(doc, { onProgress = () => {}, cancelled = () => false } = {}) {
  const map = new Map();
  const srcs = (doc?.sources || []).filter((s) => inputOf(s));
  let rendered = 0;
  let cached = 0;
  let wrote = false;
  for (let i = 0; i < srcs.length; i++) {
    if (cancelled()) break;
    const s = srcs[i];
    onProgress(i, srcs.length);
    let v = knownEnv(s);
    const inp = inputOf(s);
    if (v === 'unknown' && inp.target) {
      const d = describeInstance(inp.target, inp.content);
      if (d.ok) {
        const k = envKey(inp.content, d.key);
        const disk = await loadEnv(k);
        if (disk) { v = keepEnv(k, disk); cached++; } else {
          const env = await renderEnv(inp, k, cancelled);
          if (env) { v = env; rendered++; }
        }
        if (v !== 'unknown' && !disk) { await storeEnv(k, v); wrote = true; }
      }
    } else if (v && v !== 'unknown' && inp.target) {
      // known in memory (e.g. left by the sound render): keep a copy on disk for the next time / 다음을 위해 디스크에도
      const d = describeInstance(inp.target, inp.content);
      if (d.ok) { const k = envKey(inp.content, d.key); if (!(await cacheRead(await envFile(k)))) { await storeEnv(k, v); wrote = true; } }
    }
    map.set(s.id, v);
  }
  if (wrote) cachePrune(ENV_DIR, 300);
  onProgress(srcs.length, srcs.length);
  prepared = { doc, map };
  return { rendered, cached, total: srcs.length };
}

function contentAt(s, b, T, doc) {
  const env = envOf(s, doc);
  if (env === null) return 1;
  if (env === 'unknown') return 1; // not rendered yet: assume it sounds / 아직 렌더 전: 소리 난다고 봄
  const te = sampleBake(b, 'te', T);
  if (!Number.isFinite(te)) return 0;
  let off = te - (b.teStart ?? b.te[0]) + (Number(s.input.offset) || 0);
  if (s.input.play === 'loop') off = ((off % env.dur) + env.dur) % env.dur;
  if (off < 0 || off >= env.dur) return 0;
  const x = off * env.rate;
  const i = Math.min(env.data.length - 1, Math.floor(x));
  const j = Math.min(env.data.length - 1, i + 1);
  // ×√2: a full-scale sine reads 1 / 정현파 최대값 기준
  return (env.data[i] + (env.data[j] - env.data[i]) * (x - i)) * Math.SQRT2;
}

/** Linear level of source s at listener time T (0 = silent). / T 시점 음원의 선형 음량 */
export function sourceLevel(s, doc, bake, T) {
  if (!isSourceAudible(s, doc)) return 0;
  if (s.input?.kind === 'track') { // a muted / warp / out-of-cycle Manager track is silent / 음소거·곡률·사이클 밖 트랙은 무음
    const inst = getInstance(s.input.target);
    if (!inst || !isInstanceAudible(inst) || inst.inCycle === false) return 0;
  }
  const b = bake.sources.get(s.id);
  if (!b) return 0;
  const W = spaceSourceWindow(s, b);
  if (!(T >= W.t0 && T <= W.t1)) return 0;
  const g0 = sampleBake(b, 'gain', T);
  if (!Number.isFinite(g0)) return 0;
  const isImport = s.input?.kind === 'import' || s.input?.kind === 'track';
  let g = Math.max(0, g0 * (Number(s.baseGain) || 0) * (isImport ? Math.pow(10, (Number(s.input.trimDb) || 0) / 20) : 1));
  if (b.gainLane) g *= sampleBake(b, 'gainLane', T) || 0;
  return g * contentAt(s, b, T, doc);
}

const toDb = (a) => (a > 1e-9 ? 20 * Math.log10(a) : -200);

let memo = { doc: null, T: NaN, emph: '', map: null };
/**
 * Look of every source at T: Map id → { lit, a } (a = alpha factor 0…1). With emphasis off every source is
 * { lit: true, a: 1 }, so the views draw as before. / T 시점 음원별 표시 (강조가 꺼져 있으면 모두 a = 1)
 */
export function sourceLooks(doc, T, bake = getSpaceBake(doc)) {
  const key = `${emph.sound}${emph.gain}`;
  if (memo.doc === doc && memo.T === T && memo.emph === key) return memo.map;
  const map = new Map();
  if (!emph.sound) {
    for (const s of doc.sources) map.set(s.id, { lit: true, a: 1 });
  } else {
    const db = new Map();
    let top = -200;
    for (const s of doc.sources) { const d = toDb(sourceLevel(s, doc, bake, T)); db.set(s.id, d); if (d > top) top = d; }
    const ref = Math.max(top, -30);
    for (const s of doc.sources) {
      const d = db.get(s.id);
      const lit = d > SILENT_DB;
      const a = !lit ? GHOST : emph.gain ? 0.3 + 0.7 * clamp((d - ref + 36) / 36, 0, 1) : 1;
      map.set(s.id, { lit, a });
    }
  }
  memo = { doc, T, emph: key, map };
  return map;
}

/** Look of one source (see sourceLooks). / 음원 하나의 표시 */
export function sourceLook(doc, s, T, bake) {
  return sourceLooks(doc, T, bake).get(s.id) || { lit: true, a: 1 };
}
