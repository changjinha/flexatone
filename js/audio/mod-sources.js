/**
 * Flexatone — audio/mod-sources.js
 * Layer 3 (audio): evaluates the Manager **Modulation** matrix (core/mod-config.js) in cycle time.
 * For a target track it returns what audio/manager-mixer.js folds into the track's Warp hooks:
 *   pitch(T) → semitones, level(T) → dB, trem(T), bright(T)   (added to the Warp of that track)
 *   doc: { 'cloud.density': (T) → fraction of the curve range, … } (applied to the document before render)
 *   retrig: [cycle times]                                        (the clip restarts there)
 * Sources:
 *   pitch → a line of the source track (audio/send-sources.js lines, or their mean) normalised to 0…1
 *   env   → loudness of the source clip as heard (rendered once, 10 ms RMS frames, −60…0 dB → 0…1), follower
 *   trig  → events: onsets of the source's lines, upward crossings of a line's centre, or loudness peaks;
 *           as an attack / decay pulse (0…1), or as restart times for Retrigger
 * Source envelopes are rendered asynchronously; until one is ready its routes read 0 and the target's key says
 * "pending", so the target is re-rendered when it arrives (onReady → syncMixer).
 * 계층 3 (audio): 모듈레이션 매트릭스를 사이클 시간으로 평가. 엔벨로프는 비동기 렌더, 준비되면 대상 재렌더.
 */

import { getInstance, listInstances, trackRates } from '../core/manager-state.js';
import { MOD_TARGETS, MEAN_KEY, usesSound, followEnvelope, dbToUnit, findPeaks, findCrossings, pulseTrain, frameAt } from '../core/mod-config.js';
import { listModStatuses } from '../core/manager-mods.js';
import { listSourceLines } from '../studios/trajectory-link.js';
import { spaceSignalLines, applySpaceDocMods } from './space-mod.js';
import { getInstanceDoc } from '../core/manager-state.js';
import { resolveClipParams } from './studio-clips.js';
import { bakeSpace } from '../studios/space/space-engine.js';
import { isSourceAudible } from '../studios/space/space-doc.js';
import { compileLane, normalizeLane } from '../studios/space/space-lanes.js';
import { t } from '../core/i18n.js';
import { cacheRead, cacheWrite, cachePrune } from '../core/opfs-cache.js';
import { registerSelfCheck } from '../core/state.js';
import './send-sources.js'; // registers the line sources of every studio / 스튜디오별 선 등록

const ENV_SR = 22050;
const DT = 0.01; // envelope frame (s) / 엔벨로프 프레임

let deps = {
  clipLength: () => 0,
  plainLength: () => 0, // one pass in real seconds, without Warp time density / 곡률 시간 밀도 없는 1회 길이
  soundKey: () => '', // what a track's lines depend on / 선이 의존하는 것
  heardKey: () => '', // what a track's sound depends on / 소리가 의존하는 것
  renderHeard: async () => null, // (inst, sampleRate, L) → AudioBuffer of the clip as heard / 들리는 그대로의 클립
  heardWindows: null, // (inst, sampleRate, L) → the same samples as they arrive, or null (see renderEnv) / 같은 샘플을 도착하는 대로
  onEnvProgress: null, // a growing envelope moved on / 자라는 엔벨로프가 진행됨
  onReady: () => {},
};

/** Wire the mixer in (avoids a circular import). / 믹서 연결 */
export function configureModSources(d) {
  deps = { ...deps, ...d };
}

// --------------------------------------------------------------------------
// Placement: cycle time ↔ the source's own time / 배치: 사이클 시간 ↔ 출처 시간
// --------------------------------------------------------------------------

function placement(inst) {
  const L = deps.clipLength(inst);
  const one = inst.studio === 'risset' ? 0 : deps.plainLength(inst);
  return { start: Number(inst.start) || 0, L, loopP: inst.loop && one > 0.02 && Number.isFinite(one) ? one : 0, rate: trackRates(inst).rate || 1 };
}

/** Document seconds of the source at cycle time T, or null outside its clip. / 사이클 T의 문서 초 */
function docTime(pl, T) {
  let u = T - pl.start;
  if (!(u >= 0) || u > pl.L) return null;
  if (pl.loopP > 0) u %= pl.loopP;
  return u * pl.rate;
}

/** Cycle times of document-time events (every loop pass inside the clip). / 문서 시각 → 사이클 시각 */
function eventTimes(pl, docTimes) {
  const out = [];
  const passes = pl.loopP > 0 ? Math.min(512, Math.ceil(pl.L / pl.loopP)) : 1;
  for (let r = 0; r < passes; r++) {
    for (const t of docTimes) {
      const u = t / pl.rate;
      if (pl.loopP > 0 && u >= pl.loopP - 1e-6) continue;
      const v = r * pl.loopP + u;
      if (v >= 0 && v <= pl.L) out.push(pl.start + v);
    }
  }
  return out.sort((a, b) => a - b);
}

// --------------------------------------------------------------------------
// Lines / 선
// --------------------------------------------------------------------------

/** Lines a track offers (its studio's send lines, plus 'mean'). / 트랙이 내놓는 선 */
export function modLinesOf(inst) {
  if (!inst || inst.studio === 'risset') return [];
  const lines = listSourceLines(inst.studio, inst.id);
  if (inst.studio !== 'space') return lines;
  // Space: distance, radial speed, direction, Doppler shift and the approach gate of every source (space-mod.js)
  // 스페이스: 음원마다 거리·시선 속도·방향·도플러 편이·접근 게이트
  try {
    const p = resolveClipParams('space', getInstanceDoc(inst));
    return [...lines, ...spaceSignalLines(p.sources.filter((s) => isSourceAudible(s, p)), bakeSpace(p), (k) => t(`space.sig.${k}`))];
  } catch (err) {
    console.error('[Flexatone] space signals failed:', err);
    return lines;
  }
}

function pickLine(inst, key) {
  const lines = modLinesOf(inst);
  return lines.find((l) => String(l.key) === String(key)) || lines.find((l) => l.key === MEAN_KEY) || lines[0] || null;
}

/** Normalised table of a line over its own span: { t0, t1, v: Float32Array } (v ∈ 0…1). / 정규화 표 */
function lineTable(line, n = 512) {
  const pts = line.pts.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.m)).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) { lo = Math.min(lo, p.m); hi = Math.max(hi, p.m); }
  if (hi - lo < 0.5) { const c = 0.5 * (lo + hi); lo = c - 0.25; hi = c + 0.25; }
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const v = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + ((t1 - t0) * i) / (n - 1);
    while (j < pts.length - 2 && pts[j + 1].t < t) j++;
    const a = pts[j];
    const b = pts[j + 1];
    const f = Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-9, b.t - a.t)));
    v[i] = (a.m + f * (b.m - a.m) - lo) / (hi - lo);
  }
  return { t0, t1, v };
}

function tableAt(tab, t) {
  if (t <= tab.t0) return tab.v[0];
  if (t >= tab.t1) return tab.v[tab.v.length - 1];
  const x = ((t - tab.t0) / (tab.t1 - tab.t0)) * (tab.v.length - 1);
  const i = Math.floor(x);
  return tab.v[i] + (x - i) * (tab.v[i + 1] - tab.v[i]);
}

// --------------------------------------------------------------------------
// Envelopes (async) / 엔벨로프 (비동기)
// --------------------------------------------------------------------------

// key → { db, done, live, upto, pending }
//   done  the envelope is whole (db = every frame)
//   live  it is being filled from the start as the source's windows arrive: frames [0, upto) are final, db has
//         its full length already. Routes that only follow the level read it right away ('ready' in their key);
//         whoever renders a target must not read past the horizon (modHorizon) or wait for the end (modSettled).
// 엔벨로프 항목: done = 전부 준비, live = 출처의 창이 도착하는 대로 앞에서부터 채워지는 중 ([0, upto) 프레임 확정)
const envCache = new Map();
let envGen = 0;
/** Counts envelopes as they arrive: keys that say 'pending' / 'ready' change with it. / 엔벨로프 도착 횟수 */
export function envGeneration() {
  return envGen;
}

function envKey(inst) {
  const pl = placement(inst);
  return `${inst.id}|${deps.heardKey(inst)}|${pl.L.toFixed(3)}`;
}

const ENV_CACHE_DIR = 'envelopes';
const ENV_CACHE_KEEP = 96; // files / 파일 수

// Whoever waits for an envelope to become readable or whole / 엔벨로프가 읽을 수 있게 되거나 끝나기를 기다리는 쪽
let envWaiters = [];
function envEvent() {
  const w = envWaiters;
  envWaiters = [];
  for (const fn of w) fn();
}
const nextEnvEvent = () => new Promise((resolve) => envWaiters.push(resolve));

/** Level of one 10 ms frame of the clip as heard (dB; a sine at 0 dBFS reads 0). / 프레임 하나의 레벨 */
function frameDb(chans, s0, s1) {
  let acc = 0;
  for (const d of chans) { const e = Math.min(s1, d.length); for (let i = s0; i < e; i++) acc += d[i] * d[i]; } // past its end a channel is silent / 끝을 넘으면 무음
  const ms = acc / Math.max(1, (s1 - s0) * chans.length);
  return ms > 1e-12 ? 10 * Math.log10(ms) + 3.01 : -120; // RMS of a sine at 0 dBFS reads 0 dB / 사인 0 dBFS = 0 dB
}

/** Frames [f0, f1) of an envelope from the channels of a buffer of `length` samples. / 버퍼 → 엔벨로프 프레임 */
function fillEnv(db, chans, length, win, f0, f1) {
  for (let f = f0; f < f1; f++) {
    const s0 = f * win;
    db[f] = frameDb(chans, s0, Math.min(length, s0 + win));
  }
}

async function renderEnv(inst, key, entry) {
  const L = Math.min(600, deps.clipLength(inst));
  let db = new Float32Array(0);
  const finish = (out) => {
    entry.db = out;
    entry.upto = out.length;
    entry.done = true;
    entry.live = false;
    entry.pending = null;
    envGen++;
    envEvent();
    return out;
  };
  // An envelope is a few kilobytes that cost a whole render of its source: kept on disk under a name the
  // mixer makes from the key and its code stamp (null = no disk cache). Any failure = render as before.
  // 엔벨로프는 몇 KB지만 출처 트랙 전체 렌더가 필요 → 키와 코드 스탬프로 만든 이름으로 디스크에 보관
  let name = null;
  try { name = deps.envCacheName ? await deps.envCacheName(`${key}|${ENV_SR}|${DT}`) : null; } catch { name = null; }
  const bytes = name ? await cacheRead(`${ENV_CACHE_DIR}/${name}`) : null;
  if (bytes && bytes.byteLength >= 4 && bytes.byteLength % 4 === 0) return finish(new Float32Array(bytes));
  if (L >= 0.02) {
    const win = Math.max(1, Math.round(DT * ENV_SR));
    // The clip as heard, window by window (the mixer says when it can): the envelope grows from the start and
    // targets render behind it. The frames are the ones the whole buffer gives. / 창 단위로 도착하면 앞에서부터 채움
    let live = null;
    try { live = progressive && deps.heardWindows ? deps.heardWindows(inst, ENV_SR, L) : null; } catch (err) { console.error(err); live = null; }
    if (live) {
      const frames = Math.ceil(live.length / win);
      const grow = new Float32Array(frames);
      entry.db = grow;
      entry.upto = 0;
      entry.live = true;
      envGen++; // routes that follow the level now say 'ready' / 레벨을 따르는 라우트는 이제 'ready'
      const step = () => {
        // a frame is final once every sample of it is / 프레임의 모든 샘플이 확정되면 그 프레임도 확정
        const have = live.upto();
        const f1 = have >= live.length ? frames : Math.min(frames, Math.floor(have / win));
        if (f1 > entry.upto) { fillEnv(grow, live.chans, live.length, win, entry.upto, f1); entry.upto = f1; envEvent(); deps.onEnvProgress?.(); }
      };
      live.onProgress(step);
      envEvent();
      deps.onEnvProgress?.();
      let ok = false;
      try { ok = await live.done; } catch (err) { console.error('[Flexatone] modulation envelope failed:', err); }
      if (ok) { step(); db = grow; }
      if (ok && entry.upto === frames) {
        finish(db);
        if (envCache.size > 64) { envCache.delete(envCache.keys().next().value); envGen++; }
        if (name && db.length) cacheWrite(`${ENV_CACHE_DIR}/${name}`, db.slice().buffer).then((w) => { if (w) cachePrune(ENV_CACHE_DIR, ENV_CACHE_KEEP); });
        deps.onEnvProgress?.();
        return db;
      }
      // the windows failed: the whole clip, as before (the frames written so far are the same) / 창 실패 → 통째로
      db = new Float32Array(0);
    }
    let buf = null;
    try { buf = await deps.renderHeard(inst, ENV_SR, L); } catch (err) { console.error('[Flexatone] modulation envelope failed:', err); }
    if (buf) {
      const w = Math.max(1, Math.round(DT * buf.sampleRate));
      const frames = Math.ceil(buf.length / w);
      db = new Float32Array(frames);
      fillEnv(db, Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c)), buf.length, w, 0, frames);
    }
    if (entry.live && entry.db && db.length === entry.db.length) { entry.db.set(db); db = entry.db; } // readers hold the array / 읽는 쪽이 배열을 잡고 있음
    else if (entry.live && entry.db) { entry.db.fill(-120); entry.db.set(db.subarray(0, Math.min(db.length, entry.db.length))); db = entry.db; }
  }
  finish(db);
  if (envCache.size > 64) { envCache.delete(envCache.keys().next().value); envGen++; }
  if (name && db.length) cacheWrite(`${ENV_CACHE_DIR}/${name}`, db.slice().buffer).then((ok) => { if (ok) cachePrune(ENV_CACHE_DIR, ENV_CACHE_KEEP); });
  deps.onEnvProgress?.();
  return db;
}

let progressive = true;
/** Switch: envelopes readable while they grow (off = whole envelopes only, as before 0.77). / 진행형 엔벨로프 스위치 */
export function setProgressiveEnvelopes(on) {
  if (on !== undefined) progressive = !!on;
  return progressive;
}

/** Sources whose sound a route needs, in order (their own sound-deps first). / 필요한 엔벨로프 출처 */
function neededEnvSources() {
  const ids = new Set();
  for (const { mod, status } of listModStatuses()) if (status === 'ok' && usesSound(mod.src)) ids.add(mod.src.inst);
  return [...ids].map(getInstance).filter(Boolean);
}

/** Whether every route that reads the sound of `inst` only follows its level (a growing envelope serves it). */
function levelOnly(inst) {
  for (const { mod, status } of listModStatuses()) if (status === 'ok' && mod.src.inst === inst.id && usesSound(mod.src) && mod.src.kind !== 'env') return false;
  return true;
}

/**
 * Render every envelope a route needs. A source whose own sound depends on another envelope waits until that
 * one can be read. Resolves true when something new was rendered — once every envelope is whole, or, with
 * `usable`, as soon as each one is whole or readable while it grows (see envCache).
 * 필요한 엔벨로프를 모두 렌더 (출처가 다른 엔벨로프에 의존하면 그것을 읽을 수 있게 된 뒤). usable = 읽을 수 있게 되면 반환.
 */
export async function ensureModEnvelopes({ notify = true, usable = false } = {}) {
  let any = false;
  // the envelopes this call follows; a key is worked out again only when an envelope became readable or whole
  // (a source's key holds the state of its own sources), not on every step of a growing one
  // 이 호출이 따라가는 엔벨로프. 키는 엔벨로프가 읽을 수 있게 되거나 끝났을 때만 다시 계산 (자랄 때마다 하지 않음)
  let followed = null;
  let blocked = 0;
  let seenLive = -1;
  for (let guard = 0; guard < 100000; guard++) {
    const live = envLiveCount();
    if (live !== seenLive || !followed) {
      seenLive = live;
      followed = [];
      blocked = 0;
      for (const inst of neededEnvSources()) {
        const key = envKey(inst); // includes the source's own modulation key / 출처 자신의 모듈레이션 포함
        let e = envCache.get(key);
        if (e?.done) continue;
        if (!e) {
          if (modKey(inst).includes('pending')) { blocked++; continue; } // waits for its own sources / 자기 출처를 기다림
          e = { db: null, done: false, live: false, upto: 0, pending: null };
          envCache.set(key, e);
          e.pending = renderEnv(inst, key, e);
          any = true;
        }
        followed.push({ e, levelOnly: levelOnly(inst) });
      }
      if (envLiveCount() !== seenLive) continue; // (a disk hit may finish at once) / 디스크 적중은 바로 끝날 수 있음
    }
    let waiting = 0;
    let notYet = 0;
    for (const f of followed) {
      if (f.e.done) continue;
      waiting++;
      if (!(f.e.live && f.levelOnly)) notYet++;
    }
    if (!waiting && !blocked) break;
    if (!waiting) break; // (a source left waiting for one that never comes stays pending, as before)
    if (usable && !notYet && !blocked) break;
    await nextEnvEvent();
    if (notify && envLiveCount() !== live) deps.onReady(); // keys changed to 'ready' / 키가 'ready'로 바뀜
  }
  if (any && notify && !usable) deps.onReady();
  return any;
}

function envLiveCount() {
  let n = 0;
  for (const e of envCache.values()) if (e.live || e.done) n++;
  return n;
}

/** Cycle time up to which a growing envelope of `src` is final. / 자라는 엔벨로프가 확정된 사이클 시각 */
function liveEntries(inst) {
  const out = [];
  for (const { mod } of routesTo(inst)) {
    if (!usesSound(mod.src)) continue;
    const src = getInstance(mod.src.inst);
    const e = src ? envCache.get(envKey(src)) : null;
    if (e && e.live && !e.done && !out.some((x) => x.e === e)) out.push({ e, id: src.id, start: placement(src).start });
  }
  return out;
}

/**
 * For a render of `inst` that goes window by window: null when every envelope it reads is whole, else a
 * function → the cycle second before which they are final now (Infinity once they are whole). Bound to the
 * envelopes of this moment. / 창 단위 렌더용: 읽는 엔벨로프가 확정된 사이클 시각을 주는 함수 (모두 끝났으면 null)
 */
export function modHorizon(inst) {
  const list = inst && !building.has(inst.id) ? liveEntries(inst) : [];
  if (!list.length) return null;
  const horizon = () => {
    let h = Infinity;
    // frameAt reads frames i and i + 1 / frameAt은 i, i+1 프레임을 읽음
    for (const { e, start } of list) if (!e.done) h = Math.min(h, start + (e.upto - 1) * DT);
    return h;
  };
  horizon.srcs = list.map((x) => x.id); // the tracks whose envelopes it waits for / 기다리는 엔벨로프의 출처 트랙
  return horizon;
}

/** For a render of `inst` in one go: a promise for the envelopes it reads being whole, or null. / 통째 렌더용 */
export function modSettled(inst) {
  const list = inst && !building.has(inst.id) ? liveEntries(inst) : [];
  return list.length ? Promise.all(list.map((x) => x.e.pending)).then(() => {}, () => {}) : null;
}

/**
 * Follower over an envelope that may still grow: the same numbers as followEnvelope over the whole series,
 * computed as far as the envelope goes when a value is read. / 자라는 엔벨로프 위의 팔로워 (전체 계산과 같은 값)
 */
function liveFollower(e, attackMs, releaseMs) {
  const out = new Float32Array(e.db.length);
  const ka = attackMs > 0 ? 1 - Math.exp(-DT / (attackMs / 1000)) : 1;
  const kr = releaseMs > 0 ? 1 - Math.exp(-DT / (releaseMs / 1000)) : 1;
  let y = 0;
  let n = 0;
  return () => {
    const upto = Math.min(out.length, e.upto);
    for (; n < upto; n++) {
      const x = Math.fround(dbToUnit(e.db[n])); // followEnvelope reads a Float32Array of units / followEnvelope는 Float32 단위값을 읽음
      y += (x - y) * (x > y ? ka : kr);
      out[n] = y;
    }
    return out;
  };
}

let readyTimer = null;
function scheduleEnvRender() {
  clearTimeout(readyTimer);
  readyTimer = setTimeout(() => { ensureModEnvelopes().catch((err) => console.error(err)); }, 60);
}

// --------------------------------------------------------------------------
// Route signals / 라우트 신호
// --------------------------------------------------------------------------

/** { key, fn: (T) → 0…1, times: [cycle s] | null } of one route, or null. / 라우트 하나의 신호 */
function routeSignal(mod) {
  const src = getInstance(mod.src.inst);
  if (!src) return null;
  const pl = placement(src);
  const base = JSON.stringify([mod.src, mod.invert, mod.attackMs, mod.releaseMs, pl]);
  let fn = null;
  let times = null;
  let key;
  if (mod.src.kind === 'env' || (mod.src.kind === 'trig' && mod.src.trig === 'peak')) {
    const ek = envKey(src);
    const e = envCache.get(ek);
    // level followers read an envelope while it grows; peaks need all of it / 레벨 팔로워는 자라는 엔벨로프도 읽음
    const ok = !!e && (e.done || e.live && mod.src.kind === 'env');
    key = `${base}|${ek}|${ok ? 'ready' : 'pending'}`;
    if (!ok) { scheduleEnvRender(); return { key, fn: () => 0, times: [] }; }
    if (mod.src.kind === 'env') {
      const fol = liveFollower(e, mod.attackMs, mod.releaseMs);
      fn = (T) => { const u = T - pl.start; return u >= 0 && u <= pl.L ? frameAt(fol(), DT, u) : 0; };
    } else {
      const db = e.db;
      times = findPeaks(db, DT, mod.src.thrDb).map((u) => pl.start + u).filter((T) => T <= pl.start + pl.L);
    }
  } else {
    key = `${base}|${deps.soundKey(src)}`;
    if (mod.src.kind === 'pitch') {
      const line = pickLine(src, mod.src.line);
      const tab = line ? lineTable(line) : null;
      if (!tab) return { key, fn: () => 0, times: null };
      fn = (T) => { const t = docTime(pl, T); return t === null ? 0 : tableAt(tab, t); };
    } else if (mod.src.trig === 'cross') {
      const line = pickLine(src, mod.src.line);
      times = eventTimes(pl, line ? findCrossings(line.pts) : []);
    } else { // onset: the first point of every line / 모든 선의 시작
      const docT = [];
      for (const l of modLinesOf(src)) {
        if (l.key === MEAN_KEY) continue;
        const p = l.pts.find((q) => Number.isFinite(q.t) && Number.isFinite(q.m));
        if (p) docT.push(p.t);
      }
      times = eventTimes(pl, docT);
    }
  }
  if (times) fn = pulseTrain(times, mod.attackMs, mod.releaseMs);
  const out = mod.invert ? (T) => 1 - fn(T) : fn;
  return { key, fn: out, times };
}

const memo = new Map(); // target id → { key, value } / 대상별 메모
const building = new Set(); // re-entrancy guard / 재진입 방지

function routesTo(inst) {
  return listModStatuses().filter(({ mod, status }) => status === 'ok' && mod.dst.inst === inst.id && getInstance(mod.src.inst));
}

/**
 * Whether the sound of a track may depend on a Modulation envelope, so an offline render of it has to wait
 * for ensureModEnvelopes: a track some route reaches, a take (its forward clip is rendered as another track),
 * or a Space track (it can import other tracks as heard). Every other track sounds the same before and after.
 * 트랙 소리가 모듈레이션 엔벨로프에 의존할 수 있는지 (라우트가 닿는 트랙·테이크·스페이스 트랙) — 그 외는 엔벨로프와 무관.
 */
export function waitsForEnvelopes(inst) {
  if (!inst) return false;
  if (inst.studio === 'space' || inst.take?.on) return true;
  return routesTo(inst).length > 0;
}

/** Key of everything that modulates a track ('' = nothing). / 트랙을 움직이는 모든 것의 키 */
export function modKey(inst) {
  return modOfTrack(inst)?.key || '';
}

/**
 * The modulation of a target track, or null. / 대상 트랙의 모듈레이션 (없으면 null)
 * @returns {null | { key, pitch, level, trem, bright, doc, retrig }}
 */
export function modOfTrack(inst) {
  if (!inst || building.has(inst.id)) return null;
  const routes = routesTo(inst);
  if (!routes.length) { memo.delete(inst.id); return null; }
  building.add(inst.id);
  try {
    const sigs = routes.map(({ mod }) => ({ mod, sig: routeSignal(mod) })).filter((x) => x.sig);
    const key = `mod:${sigs.map((x) => `${x.mod.id}:${x.mod.amount}:${x.mod.dst.param}:${x.sig.key}`).join('§')}`;
    const hit = memo.get(inst.id);
    if (hit && hit.key === key) return hit.value;
    const by = {};
    let retrig = null;
    for (const { mod, sig } of sigs) {
      const p = mod.dst.param;
      if (p === 'retrig') { if (sig.times) retrig = [...(retrig || []), ...sig.times]; continue; }
      (by[p] = by[p] || []).push((T) => mod.amount * sig.fn(T));
    }
    const sum = (list) => (list && list.length ? (T) => { let v = 0; for (const f of list) v += f(T); return v; } : null);
    const doc = {};
    for (const p of Object.keys(by)) if (MOD_TARGETS[p]?.doc) doc[p] = sum(by[p]);
    const value = {
      key: key + (retrig ? `|rt:${retrig.map((x) => x.toFixed(3)).join(',')}` : ''),
      pitch: sum(by.pitch),
      level: sum(by.gain),
      trem: sum(by.trem),
      bright: sum(by.bright),
      doc: Object.keys(doc).length ? doc : null,
      retrig: retrig ? retrig.sort((a, b) => a - b) : null,
    };
    memo.set(inst.id, { key, value });
    return value;
  } finally {
    building.delete(inst.id);
  }
}

/**
 * Sampled signal of one route over [0, C] for the matrix card (n points, values after invert, before
 * amount). Envelopes that are not ready read 0. / 라우트 신호 미리보기
 */
export function routePreview(mod, C, n = 160) {
  const sig = routeSignal(mod);
  if (!sig) return null;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) v[i] = sig.fn((C * i) / (n - 1));
  return { v, times: sig.times, pending: sig.key.endsWith('pending') };
}

/** Tracks that could be a source or a target (every track that is not a Warp-only source). / 후보 트랙 */
export function modTracks() {
  return listInstances().filter((i) => !i.warp?.on);
}

// --------------------------------------------------------------------------
// Document targets (Cloud curves) / 문서 대상 (클라우드 곡선)
// --------------------------------------------------------------------------

const CLOUD_RANGE = { density: [0.2, 200], width: [0, 48], collapse: [0, 1], center: [12, 120] }; // = cloud-engine CURVE_RANGES
// amount unit: × the curve's own range (hi − lo); flat curve: density × its value, width / centre ±12 st, collapse ±1

/**
 * Apply document modulation to resolved params of a clip whose first sample sits at cycle time `start`
 * (rate = document seconds per real second). Returns new params (or the same). / 문서 모듈레이션 적용
 * `evalCurve(curve, tn, key)` = the studio's curve evaluator (cloud-engine evalCloudCurve).
 */
export function applyDocMods(inst, params, start, rate, evalCurve) {
  const m = modOfTrack(inst);
  if (m?.doc && inst.studio === 'space' && params) {
    // a Space lane at x ∈ 0…1 of its range / 스페이스 레인의 x ∈ 0…1 값
    const laneAt = (lane, kind, x) => compileLane(kind === 'yaw' ? { ...lane, dom: null } : normalizeLane(kind, { ...lane, dom: null }), [0, 1])(x);
    return applySpaceDocMods(m.doc, params, start, rate, laneAt);
  }
  if (!m?.doc || inst.studio !== 'cloud' || !params || !evalCurve) return params;
  const out = { ...params, pitch: { ...params.pitch }, glide: { ...params.glide } };
  const L = Math.max(0.05, Number(params.length) || 1);
  const N = 64;
  const slot = { density: [out, 'density'], width: [out.pitch, 'width'], collapse: [out.glide, 'clusterCollapse'], center: [out.pitch, 'center'] };
  for (const [p, fn] of Object.entries(m.doc)) {
    const name = p.split('.')[1];
    const [holder, field] = slot[name] || [];
    if (!holder || !fn || !holder[field]) continue;
    const curve = holder[field];
    const [rmin, rmax] = CLOUD_RANGE[name];
    // amount × the curve's range; a flat curve uses a span of its own kind / 평평한 곡선은 종류별 기본 폭
    const range = Math.abs((Number(curve.hi) || 0) - (Number(curve.lo) || 0));
    const flat = { density: Math.max(1, evalCurve(curve, 0.5, name)), width: 12, collapse: 1, center: 12 }[name];
    const span = range > 1e-6 ? range : flat;
    const vals = [];
    for (let i = 0; i < N; i++) {
      const tn = i / (N - 1);
      const T = start + (tn * L) / Math.max(1e-6, rate);
      vals.push(Math.min(rmax, Math.max(rmin, evalCurve(curve, tn, name) + fn(T) * span)));
    }
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (hi - lo < 1e-6) hi = lo + 1e-6;
    holder[field] = { ...curve, engine: 'custom', reverse: false, inverse: false, lo: Number(lo.toFixed(4)), hi: Number(hi.toFixed(4)), customPoints: vals.map((v, i) => ({ x: Number((i / (N - 1)).toFixed(4)), y: Number(((v - lo) / (hi - lo)).toFixed(4)), handles: [] })) };
  }
  return out;
}

// --------------------------------------------------------------------------
// Self-check / 자가진단
// --------------------------------------------------------------------------

registerSelfCheck('Modulation envelope read while it grows = the whole envelope (frames and follower, bit for bit)', (a) => {
  const sr = ENV_SR;
  const win = Math.max(1, Math.round(DT * sr));
  const length = Math.round(3.337 * sr);
  const mk = (seed, n) => { const d = new Float32Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1664525 + 1013904223) >>> 0; d[i] = (x / 4294967296 - 0.5) * (0.2 + 0.8 * Math.abs(Math.sin(i / 3100))) * (i > sr && i < 1.4 * sr ? 0 : 1); } return d; };
  const chans = [mk(1, length), mk(7, length - 5000)]; // the second channel ends early: silent from there / 둘째 채널은 일찍 끝남
  const frames = Math.ceil(length / win);
  const whole = new Float32Array(frames);
  fillEnv(whole, chans, length, win, 0, frames);
  const e = { db: new Float32Array(frames), upto: 0, done: false, live: true };
  const fol = liveFollower(e, 30, 180);
  const ref = followEnvelope(Float32Array.from(whole, dbToUnit), DT, 30, 180);
  let bad = 0;
  let early = 0;
  for (const have of [0, 100, 9000, 9001, 30000, length - 1, length]) {
    const f1 = have >= length ? frames : Math.min(frames, Math.floor(have / win));
    fillEnv(e.db, chans, length, win, e.upto, f1);
    e.upto = Math.max(e.upto, f1);
    const f = fol();
    for (let i = 0; i < e.upto; i++) if (f[i] !== ref[i] || e.db[i] !== whole[i]) bad++;
    for (let i = e.upto; i < frames; i++) if (f[i] !== 0) early++;
  }
  a.ok(e.upto === frames && frames === Math.ceil(length / win) && frames > 300, `every frame arrives (${e.upto} of ${frames})`);
  a.ok(bad === 0, `frames and follower equal the whole computation at every step (${bad} differ)`);
  a.ok(early === 0, 'nothing is written past what has arrived');
  a.ok(whole.some((v) => v === -120) && whole.some((v) => v > -30), 'the series has silence and sound');
}, { group: 'audio' });
