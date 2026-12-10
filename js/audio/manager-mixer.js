/**
 * Flexatone — audio/manager-mixer.js
 * Layer 3 (audio): the Manager's multi-instance mixer. Every studio instance is a track that
 * can sound at the same time as the others — like several apps running at once.
 * 계층 3 (audio): 매니저 멀티 인스턴스 믹서. 각 인스턴스는 다른 트랙과 동시에 소리 나는 트랙.
 * Term: a Manager "Track" is `trk` / `tracks` / `track…` in this file's identifiers (renamed from "channel" in
 * 0.82.0). "channel(s)" now always means an audio channel (L / R, `numberOfChannels`, `job.channels`).
 * 용어: 매니저 "트랙" = 이 파일의 trk / tracks / track… 식별자. "channel"은 항상 오디오 채널(L/R).
 *
 * Track graph / 트랙 그래프
 *   source ─▶ cycleGate ─┐
 *   source ─▶ freeGate  ─┴▶ trackGain (fader · mute/solo) ─▶ analyser ─▶ output bus (master fader)
 *   - Glissando / Field: the instance document is rendered offline into an AudioBuffer (cached by
 *     document content, re-rendered ~0.25 s after an edit and hot-swapped while playing).
 *   - Risset: an independent live engine per instance (createRissetEngine), stepped here.
 *   글리산도·필드 = 문서를 버퍼로 렌더링(편집 시 재렌더링·핫스왑), 리세 = 인스턴스별 실시간 엔진.
 *
 * Two ways to play / 두 가지 재생 방식
 *   - Launch (free): one track loops on its own until stopped.              런치: 트랙 단독 반복
 *   - Cycle: every instance with inCycle plays its clip [start, start+length) on a shared clock;
 *     the whole cycle repeats when cycleLoop is on. Serial / parallel = clip placement.
 *     사이클: 공용 시계 위에서 클립 배치대로 재생, cycleLoop면 전체 반복.
 *
 * Tempo Manager: every track plays at master tempo × instance tempo (trackRates). Glissando /
 * Field documents are time-scaled before rendering (pitch is unchanged), Risset's engine clock
 * runs at that rate. Arrangement times (start / length / fades) are real seconds; the master
 * tempo rescales them when it changes (core/manager-state.js setManagerTempo).
 * 템포 매니저: 트랙 재생 배속 = 마스터 × 인스턴스. 글리산도·필드는 문서 시간을 재스케일해 렌더링, 리세는 엔진 시계를 배속.
 *
 * Tape mode (tempo.tape): the tape part of the rate is NOT rendered into the document — the
 * buffer keeps its pitch and AudioBufferSourceNode.playbackRate does the varispeed, so a tempo
 * change just glides playbackRate (τ = glide / 3) with no re-render. Risset shifts baseMidi by
 * 12·log2(tape) and glides its clock. 테이프 모드: 버퍼는 그대로 두고 playbackRate로 속도·음고를 함께 바꿈 (재렌더 없음).
 *
 * The editor transport (header Play) is independent: switching studio tabs only stops the editor
 * preview, never the Manager. / 헤더 재생(에디터 미리듣기)과 독립 — 탭 전환이 매니저를 끄지 않음.
 */

import { stackSig } from '../core/stack-port.js';
import { isStackBaked } from '../core/studio-stack.js';
import { clamp } from '../core/math-utils.js';
import { dbToAmp, freqToMidi, midiToFreq } from '../core/units.js';
import { buildShapeMask, shapeMaskKey } from '../core/shape-select.js';
import { t } from '../core/i18n.js';
import { appState, subscribe, registerSelfCheck, withIsolatedState, createDefaultVoice } from '../core/state.js';
import { listInstances, getInstance, getInstanceDoc, isInstanceAudible, silencedSpans, listRegions, trackRates, warpSourcesFor, warpChainFor, contentRate } from '../core/manager-state.js';
import { setHeardLineProvider } from '../studios/trajectory-link.js';
import { createPitchWarp, createWarpMod, createWarpRate, gateAt } from '../modules/pitch-warp.js';
import { createDiscretizer, discretizeActive, chainPitchWarp, pitchHook } from '../modules/discretize.js';
import { pitchOrderKey, onFlowSourceChange } from '../core/signal-flow.js';
import { buildTimeMap, resampleTape, wsolaStretch, createWsola, resampleTapeRange, tapeInputRange } from '../modules/time-warp.js';
import { getWarpSourceTable, trackRefPitch, voiceSolos } from './warp-sources.js';
import { createLineFilter } from '../modules/line-filter.js';
import { applySpectralMask } from '../modules/spectral-mask.js';
import { getFilterSource } from './filter-sources.js';
import { tapeSemitones } from '../core/tempo.js';
import { takeLength, takeOffset } from '../core/take-config.js';
import { applyTempoToVoices, applyTempoToFieldParams } from '../modules/tempo-manager.js';
import { StudioRegistry } from '../studios/registry.js';
import { ensureAudioCtx, getAudioCtx, getPlayableTimeline, renderOfflineBuffer, encodeWav, triggerDownload, EXPORT_SAMPLE_RATE, createWindowPlan, renderOfflineWindow, chainSpan, frameTime, busCurveReader } from './audio-engine.js';
import { glissLegato } from '../core/legato.js';
import { getOutputBus, createOfflineOutput } from './output-bus.js';
import { renderMirrored } from './time-mirror.js';
import { createTremoloEvaluator } from '../modules/tremolo.js';
import { renderFieldBuffer, getFieldTimeline } from '../studios/field/field-audio.js';
import { createRissetEngine, resolveRissetDoc, renderRissetBuffer } from '../studios/risset/risset-audio.js';
import { rissetDuration } from '../studios/risset/risset-core.js';
import { isClipStudio, resolveClipParams, clipStudioLength, renderClipStudio, clipStudioScalesTime, clipStudioKey } from './studio-clips.js';
import { createDrawWindowPlan, renderDrawWindow, drawItemSpan } from '../studios/draw/draw-audio.js';
import { createStroke, createDefaultDrawParams } from '../studios/draw/draw-engine.js';
import { configureModSources, modOfTrack, ensureModEnvelopes, applyDocMods, waitsForEnvelopes, envGeneration, modHorizon, modSettled } from './mod-sources.js';
import { evalCloudCurve } from '../studios/cloud/cloud-engine.js';
import { sha256Hex, cacheRead, cacheWrite, cacheList, cacheRemove, cachePruneBytes } from '../core/opfs-cache.js';

const LEAD_SEC = 0.08;
const LOOKAHEAD_SEC = 0.5;
const SWAP_FADE = 0.025;
export const DEFAULT_RISSET_CLIP = 8;

const tracks = new Map(); // instId → track
let cycle = null; // { t0, nextAt, occ: [{ at, len }], timer }
let cue = 0; // cycle time where Play starts (Master View playhead) / 재생 시작 위치 (마스터 뷰 플레이헤드)
let tickTimer = null;
let lastTick = 0;
let syncTimer = null;
const listeners = new Set();

const notify = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };

/** Listen for mixer play-state changes. Returns unsubscribe. / 재생 상태 변경 구독 */
export function onMixerChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// --------------------------------------------------------------------------
// Documents & lengths / 문서와 길이
// --------------------------------------------------------------------------

/** Risset params with the spectrum moved by a tape ratio (static, for offline renders). */
function shiftRissetPitch(params, tape) {
  const semis = tapeSemitones(tape);
  return semis ? { ...params, baseMidi: params.baseMidi + semis } : params;
}

/** Full params of a non-Glissando instance. / 인스턴스 전체 파라미터 */
function resolveParams(inst, doc = getInstanceDoc(inst)) {
  if (inst.studio === 'risset') return resolveRissetDoc(doc);
  if (isClipStudio(inst.studio)) return resolveClipParams(inst.studio, doc);
  const plugin = StudioRegistry.get(inst.studio);
  return { ...(plugin ? plugin.defaultParams() : {}), ...(doc && typeof doc === 'object' ? doc : {}) };
}

function glissVoices(doc) {
  return Array.isArray(doc?.voices) ? doc.voices : [];
}

/**
 * Natural (one-pass) length of an instance in seconds; Infinity for Risset (continuous).
 * 인스턴스의 자연 길이 (리세는 연속 음장이므로 Infinity).
 */
export function naturalLength(inst, doc = inst ? getInstanceDoc(inst) : null) {
  if (!inst) return 0;
  if (inst.take?.on) return takeLength(inst.take); // a take is a fixed piece of audio (len / tape ratio) / 테이크는 길이가 정해진 오디오
  if (inst.studio === 'risset') return Infinity;
  let base;
  if (inst.studio === 'glissando') base = getPlayableTimeline(glissVoices(doc)).endSec;
  else if (isClipStudio(inst.studio)) base = clipStudioLength(inst.studio, resolveParams(inst, doc));
  else base = getFieldTimeline(resolveParams(inst, doc)).endSec;
  const real = base / trackRates(inst).rate; // every time field scales by 1 / rate / 모든 시간이 1/배속
  // Warp time density: the content lasts as long as the track clock needs to play it / 곡률 시간 밀도
  const tw = inst.warp?.on ? null : timeOf(inst);
  if (!tw) return real;
  // voice clock: the clip lasts until the slowest voice has played its content / 보이스별 시계: 가장 느린 보이스까지
  const refs = tw.clock === 'voice' ? voiceRefsOf(inst, doc) : null;
  return refs ? Math.max(...refs.map((ref) => timeMapAt(inst, tw, ref).toReal(real))) : trackMap(inst, tw, doc).toReal(real);
}

/**
 * Playback-rate (varispeed) part of a track: the tape ratio, or the whole rate for studios
 * without pitch-preserving time scaling (studio-clips.js). / 채널의 playbackRate 배율
 */
function varispeed(inst) {
  if (!inst) return 1;
  if (inst.take?.on) return Number(inst.take.rate) > 0 ? Number(inst.take.rate) : 1; // rendered at its real speed; only its own tape ratio remains / 테이크 자체의 테이프 배율만
  const r = trackRates(inst);
  return isClipStudio(inst.studio) && !clipStudioScalesTime(inst.studio) ? r.rate : r.tape; // Wave renders the doc rate itself / 웨이브는 문서 배속을 직접 렌더
}

/** Fixed cycle length in seconds, or null in 'auto' mode. / 고정 사이클 길이 (자동이면 null) */
export function fixedCycleLength() {
  const m = appState.manager;
  if (m?.cycleMode !== 'fixed') return null;
  const L = Number(m.cycleLen);
  return Number.isFinite(L) && L >= 0.1 ? L : null;
}

/**
 * Own length of an instance's clip, ignoring the fixed cycle (arrangement, drag handles).
 * In 'fixed' mode a looping clip with no explicit length fills the cycle from its start.
 * 클립 자체 길이 (고정 사이클로 자르지 않음). 고정 모드에서 길이 미지정 + 반복이면 사이클 끝까지 채움.
 */
export function ownClipLength(inst) {
  if (!inst) return 0;
  const fixed = fixedCycleLength();
  const auto = inst.length === null || inst.length === undefined;
  const fill = fixed !== null && auto && inst.loop ? Math.max(0, fixed - (Number(inst.start) || 0)) : null;
  // no length set in the Manager: the studio's own playing time / Manager에서 길이를 정하지 않았으면 스튜디오 재생 시간
  if (inst.studio === 'risset' && !inst.take?.on) return fill !== null ? fill : Number(inst.length) || rissetDuration(getInstanceDoc(inst));
  const nat = naturalLength(inst);
  const len = fill !== null ? fill : auto ? nat : Number(inst.length);
  return inst.loop ? len : Math.min(len, nat);
}

/** Played length of an instance's clip in the cycle (cut at a fixed cycle end). / 사이클 안 재생 길이 */
export function clipLength(inst) {
  const own = ownClipLength(inst);
  const fixed = fixedCycleLength();
  if (fixed === null) return own;
  return Math.max(0, Math.min(own, fixed - (Number(inst.start) || 0)));
}

/** Total length = last clip end (≥ 0.5 s), whatever the mode. / 전체 길이 = 마지막 클립 끝 */
export function totalLength(instances = listInstances()) {
  let end = 0;
  for (const i of instances) if (i.inCycle) end = Math.max(end, (Number(i.start) || 0) + ownClipLength(i));
  return Math.max(0.5, end);
}

/** Length of one cycle: the fixed length, or the total length in 'auto' mode. / 사이클 길이 */
export function cycleLength(instances = listInstances()) {
  const fixed = fixedCycleLength();
  return fixed !== null ? fixed : totalLength(instances);
}

// --------------------------------------------------------------------------
// Render keys / 렌더 키
// A track's key names everything its rendered buffer depends on. It is a short hash (two 53-bit hashes of
// the serialized dependencies), so keys nested in other keys (a take's forward clip, Warp and Modulation
// sources) stay short. Keys are memoized: a memo entry is good until the state changes (any dispatch
// notification), a Modulation envelope arrives, a mixer entry point runs (Play, Launch, export, syncMixer),
// or the current synchronous run ends — so a mutation that was not dispatched is still seen by the next run.
// 트랙 키 = 렌더된 버퍼가 의존하는 모든 것의 짧은 해시. 메모는 상태 변경·엔벨로프 도착·믹서 진입·현재 동기 실행 종료 시 무효.
// --------------------------------------------------------------------------

let keyEpoch = 0;
const keyMemo = new Map(); // `${kind}|${inst.id}` → { inst, stamp, key }
let keyMemoArmed = false;
subscribe(() => { keyEpoch++; });
onFlowSourceChange(() => { touchKeys(); syncMixer(); }); // the Signal flow order is part of the keys / 시그널 플로우 순서도 키의 일부

/** Forget every memoized key (the state may have changed without a notification). / 키 메모 비움 */
function touchKeys() {
  keyEpoch++;
  keyMemo.clear();
}

function memoKey(kind, inst, make) {
  if (!inst || !inst.id || 'ctxDoc' in inst) return make();
  const stamp = `${keyEpoch}|${envGeneration()}`;
  const id = `${kind}|${inst.id}`;
  const hit = keyMemo.get(id);
  if (hit && hit.inst === inst && hit.stamp === stamp) return hit.key;
  const key = make();
  keyMemo.set(id, { inst, stamp, key });
  if (!keyMemoArmed) { keyMemoArmed = true; queueMicrotask(() => { keyMemoArmed = false; keyMemo.clear(); }); }
  return key;
}

/** 106-bit hash of a string as 27 base-36 characters (cyrb53 with two seeds). / 문자열의 106비트 해시 */
export function hashKey(str) {
  let a1 = 0xdeadbeef, a2 = 0x41c6ce57, b1 = 0x9e3779b9, b2 = 0x85ebca6b;
  for (let i = 0; i < str.length; i++) {
    const trk = str.charCodeAt(i);
    a1 = Math.imul(a1 ^ trk, 2654435761);
    a2 = Math.imul(a2 ^ trk, 1597334677);
    b1 = Math.imul(b1 ^ trk, 2246822507);
    b2 = Math.imul(b2 ^ trk, 3266489909);
  }
  const fin = (h1, h2) => {
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).padStart(11, '0');
  };
  return `${fin(a1, a2)}${fin(b1, b2)}${str.length.toString(36)}`;
}

/**
 * JSON of a key's dependencies without the ids of morph nodes: those are made anew whenever a project is
 * loaded or a voice is copied and no sound depends on them, so the same document keeps the same key across
 * loads (the disk cache relies on it). / 모프 노드 id(로드·복사 때마다 새로 생김, 소리와 무관)를 뺀 JSON
 */
function keyJson(value) {
  return JSON.stringify(value).replace(/"id":"mn_[A-Za-z0-9]+"/g, '"id":0');
}

/** Key of a track's rendered buffer (memoized when asked for the track's own document). / 트랙 버퍼의 키 */
function docKey(inst, doc) {
  if (doc !== undefined) return hashKey(docKeyRaw(inst, doc));
  return memoKey('doc', inst, () => hashKey(docKeyRaw(inst, getInstanceDoc(inst))));
}

/** The serialized dependencies behind docKey (the key before hashing). / 해시 전의 키 */
function docKeyRaw(inst, doc) {
  if (inst.take?.on) {
    // a take depends on the forward clip it was taken from (rendered as the track `as` at `at`) / 테이크는 원래 클립에 의존
    const fwd = takeContext(inst);
    const r = trackRates(fwd);
    return keyJson(['take', inst.take.rev, !!inst.take.mirror, inst.take.len, takeOffset(inst.take), inst.take.loop, r.rate, r.tape, fwd.start, fwd.noRanges ? 'raw' : silencedSpans(fwd.id, listRegions()), docKey(fwd, doc)]);
  }
  // stack links (core/stack-config.js): the document sounds different when what its senders bake changes / 스택 연결: 보내는 쪽이 바뀌면 소리도 바뀜
  const links = (inst.studio === 'glissando' ? doc?.params : doc)?.stackIn;
  const stack = Array.isArray(links) && links.length ? stackSig(links) : '';
  return keyJson(stack ? [docSoundPart(inst, doc), ...docContextParts(inst), stack] : [docSoundPart(inst, doc), ...docContextParts(inst)]);
}

/** What the document itself contributes to the key. / 문서 자체가 키에 기여하는 부분 */
function docSoundPart(inst, doc) {
  if (inst.studio === 'glissando') return [glissVoices(doc), glissLegato(doc?.params), appState.sampleJoin, doc?.params?.voiceMod ?? null];
  // A studio may name what its sound depends on, so view-only edits do not re-render. / 뷰 편집은 재렌더하지 않도록
  const own = isClipStudio(inst.studio) ? clipStudioKey(inst.studio, resolveParams(inst, doc)) : null;
  return own ?? doc ?? null;
}

/** What the track around the document contributes: shape masks, tempo, tremolo, warps. / 문서 밖의 의존 */
function docContextParts(inst) {
  const shapes = shapeMaskKey(inst.id, listRegions());
  // mask is in cycle time; varispeed clips convert it with their rate / 사이클 시간 기준, varispeed 클립은 배속으로 변환
  const maskPart = shapes === '[]' ? '' : `${shapes}@${inst.start}${isClipStudio(inst.studio) ? `×${varispeed(inst)}` : ''}`;
  const rate = trackRates(inst).doc; // pitch-preserving part only; tape is playbackRate / 음고 유지 배속만 버퍼에 반영
  const trem = inst.tremolo?.on ? inst.tremolo : 0; // channel tremolo is baked into the buffer / 채널 트레몰로는 버퍼에 반영
  const fk = filterOf(inst).key; // Filter tracks that cut this one (absent = the key of before) / 이 트랙을 깎는 필터 트랙
  const w = fk ? `${warpOf(inst).key}¶${fk}` : warpOf(inst).key; // Warp tracks that bend this one / 이 트랙을 휘는 곡률 트랙
  // warps and modulation are read in cycle time, so the clip's own start is part of what it hears / 곡률·모듈레이션은 사이클 시간 기준
  const at = w ? `${w}@${Number(inst.start) || 0}` : w;
  const warp = at && inst.loop ? `${at}|loop ${clipLength(inst)}` : at; // looping + warped clips are unrolled / 반복+곡률 클립은 펼쳐서 렌더
  // discretization of the track (modules/discretize.js) is baked into the buffer; absent = the key of before / 트랙 이산화는 버퍼에 반영
  const quant = discretizeActive(inst.quant) ? inst.quant : 0;
  // Signal flow vibrato → Discretize (core/signal-flow.js) changes what the discretization reads; absent = the default
  // 시그널 플로우 비브라토 → 이산화는 이산화가 읽는 것을 바꿈 (없으면 기본 순서)
  const order = quant ? pitchOrderKey(inst.studio) : '';
  return quant ? (order ? [maskPart, rate, trem, warp, quant, order] : [maskPart, rate, trem, warp, quant]) : [maskPart, rate, trem, warp];
}

// --------------------------------------------------------------------------
// Warp (pitch-space curvature) / 곡률
// A Warp track is silent; while its clip plays in the cycle it bends the pitch space of its targets
// (modules/pitch-warp.js, audio/warp-sources.js). Warps are in cycle time, like the shape masks.
// 곡률 트랙은 소리 내지 않고, 클립이 재생되는 동안 대상 트랙의 피치 공간을 휨 (사이클 시간 기준).
// --------------------------------------------------------------------------

/** What a source's lines depend on (its document, not its mixer), as a short hash. / 출처 선이 의존하는 것 (짧은 해시) */
function sourceSoundKey(inst, doc) {
  const make = () => {
    if (inst.studio === 'glissando') return hashKey(keyJson(glissVoices(doc)));
    const own = isClipStudio(inst.studio) ? clipStudioKey(inst.studio, resolveParams(inst, doc)) : null;
    return hashKey(own ?? keyJson(doc ?? null));
  };
  return doc === getInstanceDoc(inst) || inst.studio === 'glissando' && glissVoices(doc) === glissVoices(getInstanceDoc(inst)) ? memoKey('sound', inst, make) : make();
}

/** One createPitchWarp stage for a Warp source track, or null. / 곡률 출처 트랙의 단계 */
function warpStage(src) {
  const L = clipLength(src);
  if (!(L >= 0.02)) return null;
  const rate = trackRates(src).rate;
  const nat = src.studio === 'risset' ? Infinity : naturalLength(src) * rate; // document seconds / 문서 초
  const loopLen = src.loop && Number.isFinite(nat) && nat > 0.02 ? nat : 0;
  const duration = Math.min(600, loopLen > 0 ? loopLen : L * rate);
  const doc = getInstanceDoc(src);
  const w = src.warp;
  // Grid space: with the time drive on the table is laid out in real time and carries its time part
  // 그리드 공간: 시간 구동이 켜지면 표를 실제 시간 기준으로 만들고 시간 성분도 실음
  const gridTime = src.studio === 'grid' && w.mode === 'space' && !!(w.params?.time?.on && Number(w.params.time.sens));
  const tableKey = JSON.stringify([src.studio, sourceSoundKey(src, doc), w.mode, w.rest, w.after, w.returnSec, w.radius, w.amount, w.smooth, w.sieve, Math.round(duration * 1000), gridTime]);
  const params = src.studio === 'glissando' ? { voices: glissVoices(doc) } : resolveParams(src, doc);
  const table = getWarpSourceTable(tableKey, src.studio, params, gridTime ? { ...w, gridTime } : w, duration);
  if (!table) return null;
  const start = Number(src.start) || 0;
  const fadeIn = src.fadeIn || 0;
  const fadeOut = src.fadeOut || 0;
  const sens = (k) => (w.params?.[k]?.on ? Number(w.params[k].sens) || 0 : 0);
  const mod = { level: sens('level'), trem: sens('trem'), bright: sens('bright'), time: sens('time') };
  return { table, depth: sens('pitch'), mod, timeMode: w.timeMode, timeClock: w.timeClock, start, length: L, rate, loopLen, fadeIn, fadeOut, key: `${tableKey}|${JSON.stringify(w.params)}|${mod.time ? `${w.timeMode}/${w.timeClock}` : ''}|${start}|${L}|${rate}|${loopLen}|${fadeIn}|${fadeOut}` };
}

/** One createLineFilter stage for a source track whose Filter drive is on, or null. / 필터 출처 트랙의 단계 */
function filterStage(src) {
  const f = src.warp?.filter;
  if (!f?.on || !(f.depth > 0)) return null;
  const L = clipLength(src);
  if (!(L >= 0.02)) return null;
  const rate = trackRates(src).rate;
  const nat = src.studio === 'risset' ? Infinity : naturalLength(src) * rate; // document seconds / 문서 초
  const loopLen = src.loop && Number.isFinite(nat) && nat > 0.02 ? nat : 0;
  const duration = Math.min(600, loopLen > 0 ? loopLen : L * rate);
  const doc = getInstanceDoc(src);
  const srcKey = JSON.stringify([src.studio, sourceSoundKey(src, doc), f.source, Math.round(duration * 1000)]);
  const params = src.studio === 'glissando' ? { voices: glissVoices(doc) } : resolveParams(src, doc);
  const source = getFilterSource(srcKey, src.studio, params, f, duration);
  if (!source) return null;
  const start = Number(src.start) || 0;
  const fadeIn = src.fadeIn || 0;
  const fadeOut = src.fadeOut || 0;
  return { source, start, length: L, rate, loopLen, fadeIn, fadeOut, shape: f.shape, acts: f.acts, depth: f.depth, width: f.width, harmonics: f.harmonics, follow: f.follow, key: `${srcKey}|${f.acts}|${f.shape}|${f.depth}|${f.width}|${f.harmonics}|${f.follow ? 1 : 0}|${start}|${L}|${rate}|${loopLen}|${fadeIn}|${fadeOut}` };
}

/**
 * Filter of a target track (modules/line-filter.js): { key, fn: (cycleSec, midi) → dB ≤ 0 | null }. The
 * sources are the same silent tracks that may bend it (warpSourcesFor), read through their Filter drive.
 * 대상 트랙의 필터: 곡률과 같은 무음 출처 트랙을 필터 구동으로 읽음.
 */
function filterOf(target) {
  if (!target) return NO_FILTER;
  const stages = warpSourcesFor(target).map(filterStage).filter(Boolean);
  if (!stages.length) return NO_FILTER;
  // 'signal' stages work on the rendered buffer (renderClipBuffer); a Risset target has no buffer of its own
  // (a field played live), so there every stage cuts per partial. / 신호 단계는 렌더된 버퍼에 적용 (리세 대상은 부분음 단위)
  const onSignal = (st) => st.acts === 'signal' && target.studio !== 'risset';
  return {
    key: stages.map((st) => st.key).join('§'),
    fn: createLineFilter(stages),
    gain: createLineFilter(stages.filter((st) => !onSignal(st))),
    signal: createLineFilter(stages.filter(onSignal)),
  };
}
const NO_FILTER = Object.freeze({ key: '', fn: null, gain: null, signal: null });

/**
 * The 'signal' part of a track's filter applied to its rendered clip buffer. Buffer second b is heard at cycle
 * time start + b / v and a frequency f of the buffer at f·v (v = the clip's varispeed).
 * 트랙 필터의 신호 부분을 렌더된 클립 버퍼에 적용. 버퍼의 b초 = 사이클 start + b / v, 주파수 f = 들리는 f·v.
 */
async function applySignalFilter(inst, buf) {
  const fn = buf ? filterOf(inst).signal : null;
  if (!fn) return buf;
  const v = varispeed(inst) || 1;
  const start = Number(inst.start) || 0;
  const semis = 12 * Math.log2(v);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const res = await applySpectralMask(chans, buf.sampleRate, (sec, m) => fn(start + sec / v, m + semis));
  if (!res.masked) return buf;
  const out = new AudioBuffer({ length: buf.length, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  res.channels.forEach((x, c) => out.getChannelData(c).set(x));
  return out;
}

/** Filter that cuts one track (cycle time), or null — for the Master View. / 트랙의 필터 */
export function getTrackFilter(id) {
  const inst = getInstance(id);
  return inst && !inst.warp?.on ? filterOf(inst).fn : null;
}

/**
 * Warp of a target track: { key, fn: (cycleSec, midi) → midi | null, mod: (cycleSec, midi) →
 * { levelDb, trem, bright } | null }. / 대상 트랙의 곡률 (음고 fn, 그 밖의 구동 mod)
 */
function warpOf(target, { matrix = true } = {}) {
  if (!target) return { key: '', fn: null, mod: null, rate: null };
  // A Warp track is bent only by the tracks that name it in their chain / 곡률 트랙은 연쇄로 지정한 트랙만이 휨
  const pairs = (target.warp?.on ? warpChainFor(target) : warpSourcesFor(target)).map((src) => ({ src, stage: warpStage(src) })).filter((p) => p.stage);
  const stages = pairs.map((p) => p.stage);
  const chains = pairs.map((p) => chainOf(p.src));
  // Modulation matrix (audio/mod-sources.js): adds pitch / level / tremolo / brightness on top of the Warp.
  // Time density never comes from it, so timeOf / lengths ask without it (no recursion through lengths).
  // 모듈레이션 매트릭스: 곡률 위에 음고·음량·트레몰로·밝기를 더함 (시간 밀도는 없음 → 길이 계산은 제외)
  const mm = matrix && target.id && !('ctxDoc' in target) ? modOfTrack(target) : null;
  if (!stages.length) return mm ? withMatrix({ key: '', fn: null, mod: null, rate: null }, mm) : { key: '', fn: null, mod: null, rate: null };
  const ts = stages.find((st) => st.mod.time); // the first time-driving source sets mode and clock / 시간 구동 첫 출처가 방식·시계를 정함
  const chained = chains.some(Boolean);
  const w = {
    key: chained ? stages.map((st, i) => (chains[i] ? `${st.key}⟲(${chains[i].key})` : st.key)).join('§') : stages.map((st) => st.key).join('§'),
    fn: chained ? createChainedPitchWarp(stages, chains) : createPitchWarp(stages),
    mod: createWarpMod(stages),
    rate: createWarpRate(stages),
    timeMode: ts?.timeMode || 'keep',
    timeClock: ts?.timeClock || 'track',
    end: Math.max(...stages.map((st) => st.start + st.length)),
  };
  return mm ? withMatrix(w, mm) : w;
}

// Chain: Warp track A bends Warp track B (A names B in `warp.chain`). For a target of B the pitch goes
// through B and then through A — B's space sits inside A's: (T, m) → A(T, B(T, m)), A weighted by B's clip
// gate (outside B's clip, or where B has no pitch drive, A does nothing for that target). So a line of B
// lands where A puts it, which is how the Master View draws B. Only the pitch is chained: the level /
// tremolo / brightness / time drives and the Filter of B are read from B as it is.
// 연쇄: 곡률 트랙 A가 곡률 트랙 B를 휨. B의 대상은 B를 지난 뒤 A를 지남 (B의 공간이 A의 공간 안에 놓임). 음고만 연쇄.
const chainBusy = new Set();
/** The Warp that bends the Warp track `src` ({ key, fn }), or null. A loop of chains is cut where it closes. */
function chainOf(src) {
  if (!src?.warp?.on || chainBusy.has(src.id) || !warpChainFor(src).length) return null;
  chainBusy.add(src.id);
  try {
    const w = warpOf(src, { matrix: false });
    return w.fn ? { key: w.key, fn: w.fn } : null;
  } finally {
    chainBusy.delete(src.id);
  }
}

function createChainedPitchWarp(stages, chains) {
  const singles = stages.map((st) => createPitchWarp([st]));
  if (!singles.some(Boolean)) return null;
  return (T, midi) => {
    let m = midi;
    for (let i = 0; i < stages.length; i++) {
      const f = singles[i];
      if (!f) continue;
      const st = stages[i];
      const local = T - st.start;
      if (!(local >= 0 && local < st.length)) continue;
      m = f(T, m);
      const c = chains[i];
      if (!c) continue;
      const g = gateAt(local, st.length, st.fadeIn, st.fadeOut);
      if (g > 0) m += g * (c.fn(T, m) - m);
    }
    return m;
  };
}

/** Fold a track's modulation into its Warp hooks. / 모듈레이션을 곡률 훅에 합침 */
function withMatrix(w, mm) {
  const fn0 = w.fn;
  const mod0 = w.mod;
  const anyMod = mm.level || mm.trem || mm.bright;
  return {
    ...w,
    key: `${w.key}|${mm.key}`,
    fn: mm.pitch ? (T, m) => (fn0 ? fn0(T, m) : m) + mm.pitch(T) : fn0,
    mod: anyMod ? (T, m) => {
      const r = mod0 ? mod0(T, m) : null;
      return {
        levelDb: (r?.levelDb || 0) + (mm.level ? mm.level(T) : 0),
        trem: clamp((r?.trem || 0) + (mm.trem ? mm.trem(T) : 0), 0, 1),
        bright: (r?.bright || 0) + (mm.bright ? mm.bright(T) : 0),
      };
    } : mod0,
  };
}

// --------------------------------------------------------------------------
// Warp time axis (modules/time-warp.js) / 곡률 시간축
// The target plays at r(T) = 2^(k·D/12): its content time is Φ(u) = ∫ r for real clip time u. Tape =
// resample (pitch × r), keep = WSOLA (pitch kept). Track clock: D read at the track's first pitch;
// voice clock: every voice rendered solo and re-timed at its own first pitch, then summed. The
// other hooks (pitch / level / brightness) read the real time of each sample (Φ⁻¹).
// 대상은 r(T)로 재생: 내용 시간 Φ(u). 테이프 = 재샘플링(음고 × r), 유지 = WSOLA. 트랙 시계 = 첫 음고,
// 보이스별 시계 = 보이스마다 따로 렌더해 자기 첫 음고로 시간 사상 후 합산.
// --------------------------------------------------------------------------

/** Time drive of a target: { rate, mode, clock, end } or null. / 대상의 시간 구동 */
function timeOf(inst) {
  if (!inst || inst.warp?.on || inst.studio === 'risset' && inst.take?.on) return null;
  const w = warpOf(inst, { matrix: false });
  return w.rate ? { rate: w.rate, mode: w.timeMode, clock: w.timeClock, end: w.end, key: w.key } : null;
}

const refMemo = new WeakMap();
/** Track first pitch (memo per document object). / 트랙 첫 음고 (문서 객체별 메모) */
function refPitchOf(inst, doc = getInstanceDoc(inst)) {
  const keyObj = inst.studio === 'glissando' ? glissVoices(doc) : doc;
  if (keyObj && typeof keyObj === 'object' && refMemo.has(keyObj)) return refMemo.get(keyObj);
  const params = inst.studio === 'glissando' ? { voices: glissVoices(doc) } : resolveParams(inst, doc);
  const ref = trackRefPitch(inst.studio, params);
  if (keyObj && typeof keyObj === 'object') refMemo.set(keyObj, ref);
  return ref;
}

const voiceRefMemo = new WeakMap();
/** First pitches of the voices for the voice clock (memo per document object), or null. / 보이스 첫 음고 */
function voiceRefsOf(inst, doc = getInstanceDoc(inst)) {
  const keyObj = inst.studio === 'glissando' ? glissVoices(doc) : doc;
  if (keyObj && typeof keyObj === 'object' && voiceRefMemo.has(keyObj)) return voiceRefMemo.get(keyObj);
  const params = inst.studio === 'glissando' ? { voices: glissVoices(doc) } : resolveParams(inst, doc);
  const refs = voiceSolos(inst.studio, params)?.map((x) => x.ref) || null;
  if (keyObj && typeof keyObj === 'object') voiceRefMemo.set(keyObj, refs);
  return refs;
}

const mapMemo = new Map();
/** Time map of a target read at pitch `ref` (real clip seconds from its start). / 기준 음고의 시간 사상 */
function timeMapAt(inst, tw, ref) {
  const start = Number(inst.start) || 0;
  const U = clamp(tw.end - start + 1, 1, 600);
  const key = `${inst.id}|${tw.key}|${Math.round(ref * 100)}|${start}|${U}`;
  let m = mapMemo.get(key);
  if (!m) {
    m = buildTimeMap((u) => tw.rate(start + u, ref), U);
    mapMemo.set(key, m);
    if (mapMemo.size > 64) mapMemo.delete(mapMemo.keys().next().value);
  }
  return m;
}

function trackMap(inst, tw, doc) {
  return timeMapAt(inst, tw, refPitchOf(inst, doc));
}

/**
 * Re-time sample arrays (buffer seconds, played at varispeed v) through a real-time map.
 * 샘플 배열을 시간 사상으로 다시 맞춤 (버퍼 초, varispeed v로 재생).
 */
function retimeArrays(inputs, map, v, outLen, sampleRate, mode) {
  const bufMap = v === 1 ? map : { toContent: (x) => v * map.toContent(x / v) };
  return mode === 'tape' ? resampleTape(inputs, bufMap, outLen, sampleRate) : wsolaStretch(inputs, bufMap, outLen, sampleRate);
}

/** One document (whole track or one solo voice) rendered and re-timed with `map`. / 문서 하나 렌더 후 재시간 */
async function renderRetimed(inst, doc, sampleRate, map, outLen, mode) {
  const start = Number(inst.start) || 0;
  const v = varispeed(inst);
  const L = clipLength(inst);
  const need = map.toContent(L) + 0.05; // content seconds the clip reaches / 클립이 닿는 내용 시간
  const first = await renderPass(inst, doc, sampleRate, start, (sec) => map.toReal(sec));
  if (!first) return null;
  const parts = [first];
  const P = first.duration / v;
  if (inst.loop && P > 0.02) {
    const reps = Math.min(UNROLL_MAX_PASSES, Math.ceil(need / P - 1e-6));
    for (let r = 1; r < reps; r++) parts.push(await renderPass(inst, doc, sampleRate, start, (sec) => map.toReal(r * P + sec)));
  }
  const n = first.length;
  const inputs = Array.from({ length: first.numberOfChannels }, (_, c) => {
    const x = new Float32Array(n * parts.length);
    parts.forEach((b, r) => { if (b) x.set(b.getChannelData(Math.min(c, b.numberOfChannels - 1)).subarray(0, n), r * n); });
    return x;
  });
  return retimeArrays(inputs, map, v, outLen, sampleRate, mode);
}

/**
 * Buffer of a clip whose time a Warp track bends: track clock = one render re-timed at the track's
 * first pitch; voice clock = each voice solo, re-timed at its own first pitch, summed (studios with
 * no separable voices, or too many, use the track clock). / 시간이 휘는 클립의 버퍼
 */
async function renderTimeWarped(inst, sampleRate, doc, tw) {
  const v = varispeed(inst);
  const outLen = Math.max(1, Math.ceil(clipLength(inst) * v * sampleRate));
  const params = inst.studio === 'glissando' ? { voices: glissVoices(doc) } : resolveParams(inst, doc);
  const solos = tw.clock === 'voice' ? voiceSolos(inst.studio, params) : null;
  const items = solos ? solos.map((x) => ({ doc: inst.studio === 'glissando' ? { ...doc, voices: x.params.voices } : x.params, ref: x.ref })) : [{ doc, ref: refPitchOf(inst, doc) }];
  let sum = null;
  for (const it of items) {
    const arr = await renderRetimed(inst, it.doc, sampleRate, timeMapAt(inst, tw, it.ref), outLen, tw.mode);
    if (!arr) continue;
    if (!sum) sum = arr;
    else for (let c = 0; c < sum.length; c++) { const a = sum[c]; const b = arr[Math.min(c, arr.length - 1)]; for (let i = 0; i < a.length; i++) a[i] += b[i]; }
  }
  if (!sum) return null;
  const out = new AudioBuffer({ length: outLen, numberOfChannels: sum.length, sampleRate });
  sum.forEach((x, c) => out.getChannelData(c).set(x));
  return out;
}

/**
 * Track clock of a target for the Master View: { clock, mode, map(ref), ref } or null.
 * 마스터 뷰용 대상 트랙 시계.
 */
export function getTrackTime(id) {
  const inst = getInstance(id);
  const tw = timeOf(inst);
  if (!tw) return null;
  return { clock: tw.clock, mode: tw.mode, ref: refPitchOf(inst), map: (ref) => timeMapAt(inst, tw, ref), voiceClock: tw.clock === 'voice' && !!voiceSolos(inst.studio, inst.studio === 'glissando' ? { voices: glissVoices(getInstanceDoc(inst)) } : resolveParams(inst)) };
}

let viewTime = undefined;
/** Rate field (cycleSec, midi) → r of the warps aimed at every track (else the first bent one), or null. */
export function getMasterViewTime() {
  if (viewTime === undefined) {
    viewTime = warpOf({ id: '\u0000view', warp: { on: false } }).rate;
    if (!viewTime) for (const inst of listInstances()) { if (inst.warp?.on) continue; const r = warpOf(inst).rate; if (r) { viewTime = r; break; } }
  }
  return viewTime;
}

/**
 * Gain of a target at (cycleSec, hz): Manager shape masks × the warp's level, tremolo and — for
 * Wave / Risset, whose sound is a spectrum of plain partials — brightness as a spectral tilt
 * (6 dB / oct per octave of drive, around the Wave range centre / the Risset bell centre).
 * Tremolo rate = the track's tremolo rate (0.5…12 Hz), phase from the cycle clock. Null when nothing applies.
 * 대상의 게인: 모양 마스크 × 곡률의 음량·트레몰로 (웨이브·리세는 밝기를 스펙트럼 기울기로).
 */
function makeGainAt(inst, mod) {
  const shape = buildShapeMask(inst.id, listRegions());
  const filt = filterOf(inst).gain; // Filter tracks that cut per line: dB at (cycleSec, midi) / 선 단위로 깎는 필터 트랙
  if (!shape && !mod && !filt) return null;
  const rate = clamp(Number(inst.tremolo?.rate) || 5, 0.5, 12);
  let centre = null;
  if (mod && (inst.studio === 'wave' || inst.studio === 'risset')) {
    const p = resolveParams(inst);
    centre = inst.studio === 'wave' ? 0.5 * (p.pLo + p.pHi) : p.baseMidi + p.spanSemitones * (Number(p.envCenter) || 0.5);
  }
  return (T, hz) => {
    const m = freqToMidi(Math.max(1e-3, hz));
    let g = shape ? shape(T, m) : 1;
    if (filt) { const db = filt(T, m); if (db < 0) g *= dbToAmp(db); }
    if (mod) {
      const r = mod(T, m);
      if (r.levelDb) g *= dbToAmp(r.levelDb);
      if (r.trem > 0) g *= 1 - r.trem * 0.5 * (1 - Math.cos(2 * Math.PI * rate * T));
      if (centre !== null && r.bright) g *= dbToAmp(clamp((6 * r.bright * (m - centre)) / 12, -24, 24));
    }
    return g;
  };
}

/** Gain hook for an offline render of a clip starting at cycle time `start` (replaces the bare mask). */
function renderGain(inst, start = Number(inst.start) || 0, toReal = null) {
  const ga = makeGainAt(inst, warpOf(inst).mod);
  return ga ? (sec, hz) => ga(start + (toReal ? toReal(sec) : sec), hz) : null;
}

/**
 * Brightness hook (high-shelf gain in dB above the 2nd harmonic) for oscillator studios, or null.
 * Wave / Risset get brightness through makeGainAt instead. / 밝기 훅 (2배음 위 하이셸프 dB)
 */
function renderBright(inst, start = Number(inst.start) || 0, toReal = null) {
  if (inst.studio === 'wave' || inst.studio === 'risset') return null;
  const { mod } = warpOf(inst);
  if (!mod) return null;
  return (sec, hz) => clamp(12 * mod(start + (toReal ? toReal(sec) : sec), freqToMidi(Math.max(1e-3, hz))).bright, -24, 24);
}

/** Pitch warp for an offline render of a clip starting at cycle time `start`: (localSec, hz) → hz. */
function renderWarp(inst, start = Number(inst.start) || 0, toReal = null) {
  const { fn } = warpOf(inst);
  const bend = fn ? (sec, hz) => midiToFreq(fn(start + (toReal ? toReal(sec) : sec), freqToMidi(Math.max(1e-3, hz)))) : null;
  // the track's own discretization (pitch axis) comes after the Warps that bend it / 트랙 자체의 이산화(음고 축)는 곡률 뒤에
  // both axes ride on the one hook; the time units count in the clip's own time / 두 축 모두 한 훅에 실림 (시간 단위는 클립 자체 시간)
  return discretizeActive(inst.quant) ? chainPitchWarp(bend, pitchHook(inst.quant)) : bend;
}

let viewWarp = undefined; // memo for the Master View, cleared by syncMixer / 마스터 뷰용 메모

/**
 * The warp that bends "every track" (sources aimed at all tracks), for drawing the bent grid in
 * the Master View: (cycleSec, midi) → midi, or null. / 마스터 뷰 격자용 곡률 (전체 대상)
 */
export function getMasterViewWarp() {
  if (viewWarp === undefined) {
    // Sources aimed at every track first; otherwise the warp of the first bent track / 전체 대상 곡률 우선, 없으면 처음 휘는 트랙
    viewWarp = warpOf({ id: '\u0000view', warp: { on: false } }).fn;
    if (!viewWarp) for (const inst of listInstances()) { if (inst.warp?.on) continue; const fn = warpOf(inst).fn; if (fn) { viewWarp = fn; break; } }
  }
  return viewWarp;
}

/** Warp that bends one track (cycle time), or null — for the Master View lines. / 트랙의 곡률 */
export function getTrackWarp(id) {
  // an id, or an instance-shaped object (a take context keeps its warpOnly filter) / id 또는 인스턴스 모양 객체
  const inst = id && typeof id === 'object' ? id : getInstance(id);
  const fn = warpOf(inst).fn;
  // the views draw what is heard: the track's discretization (pitch axis) after its Warps / 뷰는 들리는 것을 그림
  const step = stepOf(inst);
  return step ? (fn ? (sec, m) => step(fn(sec, m)) : (sec, m) => step(m)) : fn;
}

/** The chain that bends a WARP track's own lines (cycle time), or null — for the Master View. / 곡률 트랙의 선을 휘는 연쇄 */
export function getTrackChain(id) {
  const inst = id && typeof id === 'object' ? id : getInstance(id);
  return inst?.warp?.on ? chainOf(inst)?.fn || null : null;
}

/**
 * A track's lines "as heard": { key, map: (docSec, midi) → midi } — the Warps that bend it (a Warp track: its
 * chain) and its own discretization, read at the cycle time the clip's first pass plays that document second
 * (inside the clip's own fades) — or null when nothing bends it. Used by Sends (studios/trajectory-link.js, `from.heard`). Not included: the
 * clip's varispeed transposition, the time drive, later passes of a looping clip.
 * 트랙의 선을 "들리는 대로": 그 트랙을 휘는 곡률(곡률 트랙이면 연쇄)과 자체 이산화. 보내기의 from.heard가 사용.
 */
export function heardLineMap(id) {
  const inst = getInstance(id);
  if (!inst) return null;
  const fn = inst.warp?.on ? getTrackChain(inst) : getTrackWarp(inst.id);
  if (!fn) return null;
  const start = Number(inst.start) || 0;
  const rate = contentRate(inst) || 1;
  const w = warpOf(inst, { matrix: !inst.warp?.on });
  // The ends of a line lie where the clip is silent or still fading, and a Warp clip of the same span fades
  // its bend there too: the line is read where its own clip is at full level, so its ends do not snap back.
  // 선의 양 끝은 클립이 무음·페이드 중인 곳이고, 같은 구간의 곡률 클립도 거기서 휨을 페이드함 → 클립이 온전히 들리는 구간에서 읽음
  const L = clipLength(inst);
  const lo = L > 0.02 ? Math.min(Number(inst.fadeIn) || 0, L / 2) : 0;
  const hi = L > 0.02 ? Math.max(lo, L - Math.max(1e-3, Math.min(Number(inst.fadeOut) || 0, L / 2))) : Infinity;
  return { key: `${w.key}|${discretizeActive(inst.quant) ? JSON.stringify(inst.quant) : ''}|${start}|${rate}|${L}|${lo}|${hi}`, map: (sec, m) => fn(start + clamp(sec / rate, lo, hi), m) };
}
setHeardLineProvider(heardLineMap);

let stepMemo = { key: '', midi: null }; // last discretizer, by spec / 마지막 이산화기
function stepOf(inst) {
  if (!discretizeActive(inst?.quant)) return null;
  const key = JSON.stringify(inst.quant);
  if (stepMemo.key !== key) stepMemo = { key, midi: createDiscretizer(inst.quant).midi };
  return stepMemo.midi;
}

// --------------------------------------------------------------------------
// Tracks / 트랙
// --------------------------------------------------------------------------

function trackTarget(inst) {
  return isInstanceAudible(inst) ? dbToAmp(inst.gainDb || 0) : 0;
}

function ensureTrack(ctx, inst) {
  let trk = tracks.get(inst.id);
  if (trk) return trk;
  const trackGain = ctx.createGain();
  trackGain.gain.value = trackTarget(inst);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const cycleGate = ctx.createGain();
  cycleGate.gain.value = 0;
  const freeGate = ctx.createGain();
  freeGate.gain.value = 0;
  // Range solo/mute automation (cycle only) / 구간 솔로·뮤트 자동화 (사이클 전용)
  const regionGate = ctx.createGain();
  regionGate.gain.value = 1;
  cycleGate.connect(regionGate).connect(trackGain);
  freeGate.connect(trackGain);
  trackGain.connect(analyser);
  if (!trackRouter || !trackRouter(ctx, inst.id, analyser)) analyser.connect(getOutputBus(ctx)); // Space Master may take the track / 스페이스 마스터가 트랙을 받을 수 있음
  trk = {
    id: inst.id,
    studio: inst.studio,
    trackGain,
    analyser,
    cycleGate,
    freeGate,
    regionGate,
    scope: new Float32Array(analyser.fftSize),
    buf: { key: null, buffer: null, pending: null },
    free: null, // { src, gain, t0 } | { risset: true }
    winPlays: [], // clips playing from the windows of a chunked render in flight / 렌더 중인 창으로 재생 중인 클립
    chunkPrev: null, // what the last chunked render left for the next one (window keys and samples) / 지난 청크 렌더가 남긴 것
    cycleSrcs: [], // [{ src, gain, at, end, loop }]
    risset: null, // { engine, bus, memo }
    rt: (({ rate, tape }) => ({ rate, tape }))(trackRates(inst)), // gliding speed / tape ratio (Risset) / 미끄러지는 속도
  };
  tracks.set(inst.id, trk);
  return trk;
}

function disposeTrack(trk) {
  try { trackRouter?.(null, trk.id, null); } catch (err) { console.error(err); } // the router forgets the track / 라우터가 트랙을 잊음
  stopFree(trk, true);
  trk.cycleSrcs.forEach((s) => stopSource(s, 0));
  trk.cycleSrcs = [];
  trk.winPlays = [];
  trk.buf.chunk?.cancel();
  stopRisset(trk);
  setTimeout(() => [trk.cycleGate, trk.freeGate, trk.regionGate, trk.trackGain, trk.analyser].forEach((n) => { try { n.disconnect(); } catch { /* ignore */ } }), 300);
  tracks.delete(trk.id);
}

/**
 * Channel tremolo (instance-level, on top of any per-voice / per-particle tremolo): the rendered
 * clip is multiplied by the tremolo curve over its own length, so live playback, hot-swap and the
 * cycle WAV export all hear the same thing. Returns the input buffer when the tremolo is off.
 * 채널 트레몰로: 렌더된 클립에 클립 길이 기준 트레몰로 곡선을 곱함 (재생·핫스왑·WAV 동일).
 */
export function applyTrackTremolo(buffer, cfg) {
  if (!buffer) return buffer;
  const ev = createTremoloEvaluator({ ...cfg, sync: 'voice' }, { startTime: 0, duration: buffer.duration });
  if (!ev) return buffer;
  const n = buffer.length;
  const gains = new Float32Array(n);
  for (let i = 0; i < n; i++) gains[i] = ev.gainAtSec(i / buffer.sampleRate);
  const out = new AudioBuffer({ length: n, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < n; i++) dst[i] = src[i] * gains[i];
  }
  return out;
}

/** Buffer of a Glissando / Field instance (rendered when its document changed). / 인스턴스 버퍼 */
const UNROLL_MAX_SEC = 180;
const UNROLL_MAX_PASSES = 64;

/**
 * One pass of a Glissando / Field / clip-studio document whose first sample sits at cycle time
 * `start` (masks and warps are read from there), with the track tremolo. / 사이클 시각 start에서 시작하는 1회 렌더
 */
async function renderPass(inst, doc, sampleRate, start, toReal = null) {
  const ampMask = renderGain(inst, start, toReal);
  const pitchWarp = renderWarp(inst, start, toReal);
  const brightWarp = renderBright(inst, start, toReal);
  const rate = trackRates(inst).doc;
  let buf;
  if (inst.studio === 'glissando') buf = await renderOfflineBuffer({ voices: applyTempoToVoices(glissVoices(doc), rate), sampleRate, ampMask, pitchWarp, brightWarp, voiceMod: doc?.params?.voiceMod ?? null, legatoCfg: glissLegato(doc?.params) });
  else if (isClipStudio(inst.studio)) {
    // Modulation of document curves (Cloud) is written in before rendering / 문서 곡선 모듈레이션은 렌더 전에
    const params = applyDocMods(inst, resolveParams(inst, doc), start, trackRates(inst).rate, evalCloudCurve);
    buf = await renderClipStudio(inst.studio, params, sampleRate, { rate, ampMask, pitchWarp, brightWarp, varispeed: varispeed(inst) });
  }
  else buf = await renderFieldBuffer({ params: applyTempoToFieldParams(resolveParams(inst, doc), rate), sampleRate, outputStage: false, ampMask, pitchWarp, brightWarp });
  return applyTrackTremolo(buf, inst.tremolo);
}

/**
 * Buffer of a non-Risset clip. A looping clip that a Warp track bends is unrolled: every pass is
 * rendered at its own cycle time (pass r starts at start + r·P, P = one pass in real seconds) and the
 * passes are joined, so each repeat hears the warp of its own moment. Capped at UNROLL_MAX_SEC /
 * UNROLL_MAX_PASSES — past that the unrolled buffer loops. Without a warp: one pass, looped as before.
 * 반복 클립에 곡률이 걸리면 회차마다 자기 사이클 시각으로 렌더해 이어 붙임 (상한 넘으면 펼친 버퍼를 반복).
 */
async function renderClipBuffer(inst, sampleRate, doc = getInstanceDoc(inst)) {
  // rendered in one go: the Modulation envelopes it reads have to be whole first / 통째 렌더는 읽는 엔벨로프가 끝난 뒤
  const settled = modSettled(inst);
  if (settled) await settled;
  // Filter tracks that act on the signal cut the finished buffer / 신호에 작용하는 필터 트랙은 완성된 버퍼를 깎음
  return applySignalFilter(inst, await renderClipDry(inst, sampleRate, doc));
}

async function renderClipDry(inst, sampleRate, doc) {
  const tw = timeOf(inst);
  if (tw) return renderTimeWarped(inst, sampleRate, doc, tw); // Warp time density / 곡률 시간 밀도
  const start = Number(inst.start) || 0;
  const first = await renderPass(inst, doc, sampleRate, start);
  const wo = warpOf(inst);
  // (a filter is read in cycle time like a warp: every repeat hears its own moment) / 필터도 사이클 시간 기준
  if (!first || !inst.loop || !(wo.fn || wo.mod || filterOf(inst).fn)) return first;
  const P = first.duration / varispeed(inst); // real seconds of one pass (the loop period) / 1회 실제 길이
  if (!(P > 0.02)) return first;
  const total = Math.min(clipLength(inst), UNROLL_MAX_SEC);
  const reps = Math.min(UNROLL_MAX_PASSES, Math.ceil(total / P - 1e-6));
  if (reps <= 1) return first;
  const n = first.length;
  const out = new AudioBuffer({ length: n * reps, numberOfChannels: first.numberOfChannels, sampleRate: first.sampleRate });
  const put = (buf, r) => {
    for (let c = 0; c < out.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(Math.min(c, buf.numberOfChannels - 1)).subarray(0, n), r * n);
  };
  put(first, 0);
  for (let r = 1; r < reps; r++) {
    const buf = await renderPass(inst, doc, sampleRate, start + r * P);
    if (buf) put(buf, r);
  }
  return out;
}

/**
 * renderClipBuffer, in windows side by side when the clip allows it (chunkable): the same samples within float
 * rounding, several times sooner on a long document. For the callers that need the whole buffer anyway —
 * Modulation envelopes, takes. / 창으로 나눠 병렬 렌더할 수 있으면 그렇게 (엔벨로프·테이크용)
 */
async function clipBufferInWindows(inst, sampleRate, doc = getInstanceDoc(inst)) {
  // the track's own document (a Glissando document may be wrapped anew on every read: its voices are the same array)
  // 트랙 자신의 문서일 때만 (글리산도 문서는 읽을 때마다 새로 감싸질 수 있음 — 보이스 배열은 같음)
  const own = getInstanceDoc(inst);
  if ((doc === own || glissVoices(doc) === glissVoices(own) && (doc?.params?.voiceMod ?? null) === (own?.params?.voiceMod ?? null)) && chunkable(inst)) {
    const job = startChunkJob(inst, sampleRate, null, 0);
    if (job) {
      try { return await job.promise; } catch (err) { console.warn('[Flexatone] chunked render failed, rendering the whole clip:', err); }
    }
  }
  return renderClipBuffer(inst, sampleRate, doc);
}

// --------------------------------------------------------------------------
// Takes (core/take-config.js): a clip as it sounded, optionally reversed / 테이크: 들리던 그대로의 클립 (역행 가능)
// --------------------------------------------------------------------------

/** Tracks played from a buffer: every studio but live Risset — and Risset too when it plays a take. */
function isBufferClip(inst) {
  return inst.studio !== 'risset' || !!inst.take?.on;
}

/**
 * The forward clip a take was taken from, as an instance-shaped object: this track's own document,
 * tempo and tremolo, placed at take.at for take.len, and carrying the id of the track `as` (so the
 * shape masks and Warp tracks that reached that track apply). Not a stored instance.
 * 테이크의 원래(순행) 클립을 인스턴스 모양 객체로: 문서·템포·트레몰로는 이 트랙의 것, 위치는 take.at / take.len,
 * id는 as 트랙의 것(그 트랙에 닿던 모양 마스크·곡률이 적용되도록). 저장되는 인스턴스가 아님.
 */
export function takeContext(inst) {
  const tk = inst.take;
  const as = tk.as && getInstance(tk.as) ? tk.as : inst.id;
  // ctxDoc: getInstanceDoc() returns it for this object, whatever track the borrowed id belongs to / 빌린 id와 무관하게 이 문서를 사용
  return { ...inst, id: as, ctxDoc: getInstanceDoc(inst), start: tk.at, length: tk.len, loop: tk.loop, take: tk.inner && tk.inner.on ? tk.inner : null, inCycle: true, noRanges: !!tk.raw, warpOnly: Array.isArray(tk.warps) ? tk.warps : null };
}

function reverseBuffer(buf) {
  const out = new AudioBuffer({ length: buf.length, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = out.getChannelData(c);
    d.set(buf.getChannelData(c));
    d.reverse();
  }
  return out;
}

/**
 * The sound the clip `inst` makes over `L` real seconds from its start: its buffer played at its
 * varispeed (looped when the clip loops), or — Risset — an offline render of the field, gated by the
 * range solo / mute rules of its track. Stereo, exactly L seconds. / 클립이 시작부터 L초 동안 내는 소리 (varispeed·반복 포함, 리세는 오프라인 렌더). 정확히 L초.
 */
async function renderHeard(inst, doc, sampleRate, L) {
  let base;
  let rate = 1;
  let loop = false;
  if (inst.take?.on) {
    base = await renderTake(inst, doc, sampleRate);
    rate = varispeed(inst); // the take's own tape ratio / 테이크 자체의 테이프 배율
    loop = !!inst.loop;
  } else if (inst.studio === 'risset') {
    const settled = modSettled(inst);
    if (settled) await settled;
    const r = trackRates(inst);
    base = await renderRissetBuffer({ seconds: Math.min(180, Math.max(1, Math.ceil(L))), params: shiftRissetPitch(resolveParams(inst, doc), r.tape), sampleRate, outputStage: false, ampMask: renderGain(inst), pitchWarp: renderWarp(inst), timeScale: r.rate, extraTremolo: inst.tremolo?.on ? inst.tremolo : null });
  } else {
    base = retriggerBuffer(inst, await clipBufferInWindows(inst, sampleRate, doc));
    rate = varispeed(inst);
    loop = !!inst.loop;
  }
  if (!base) return null;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(2, Math.max(1, Math.ceil(L * sampleRate)), sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = base;
  src.playbackRate.value = rate;
  src.loop = loop;
  // Range solo / mute rules that silenced the clip are part of how it sounded / 구간 솔로·뮤트도 "들리던 소리"의 일부
  const gate = ctx.createGain();
  gate.gain.value = 1;
  if (!inst.noRanges) scheduleRegionMask(gate.gain, -(Number(inst.start) || 0), silencedSpans(inst.id, listRegions()), 0); // a raw take leaves them out / raw 테이크는 제외
  src.connect(gate).connect(ctx.destination);
  src.start(0);
  return ctx.startRendering();
}

/**
 * renderHeard as its samples arrive, for a clip whose heard sound is its window render itself (no take, loop,
 * varispeed or silenced range): { length, chans, upto(), onProgress(fn), done }. `chans` holds the
 * samples (silent past an audio channel's end), final below `upto()`; `done` resolves true when all arrived, false
 * when the windows failed. Null when the clip does not qualify. / 창 렌더가 곧 들리는 소리인 클립을 도착하는 대로
 */
function heardWindows(inst, sampleRate, L, windowSec = CHUNK_SEC) {
  if (inst.take?.on || inst.studio === 'risset' || inst.loop || !chunkable(inst) || varispeed(inst) !== 1) return null;
  if (!inst.noRanges && silencedSpans(inst.id, listRegions()).length) return null;
  const job = startChunkJob(inst, sampleRate, null, 0, windowSec);
  if (!job) return null;
  if (!(job.channels === 1 || job.channels === 2)) { job.cancel(); return null; }
  const length = Math.max(1, Math.ceil(L * sampleRate));
  // the envelope is read from the start on: windows up to a little past the cue first, then in step with Play
  // 엔벨로프는 처음부터 읽힘: 큐 조금 뒤까지의 창을 먼저, 그 뒤로는 재생과 나란히
  const cue = () => Math.max(0, getCycleCue() - (Number(inst.start) || 0));
  // (a clip whose time a Warp bends: the order of its content windows, in content seconds — close enough for an order)
  // (시간이 휘는 클립은 내용 창의 순서 — 내용 초 기준, 순서를 정하는 데는 충분)
  const t0 = Number(inst.start) || 0;
  (job.inner || job).prio = (k) => { const t = k * windowSec; const c = cue(); return t < c + 25 || t0 + t < envUrgent.get(inst.id) ? -1000 + k : t - c - 25; };
  let c = 0;
  const upto = () => { while (c < job.count && job.done[c]) c++; return c >= job.count ? Math.max(length, job.total) : c * job.Wf; };
  let listener = null;
  job.onWindow = () => listener?.();
  return {
    length,
    chans: job.channels === 1 ? [job.final[0], job.final[0]] : job.final, // mono plays on both sides / 모노는 양쪽으로
    upto,
    onProgress: (fn) => { listener = fn; },
    done: job.promise.then(() => true, () => false),
  };
}

/**
 * Buffer of a take track: the forward clip as it sounded, reversed when take.rev, or rendered with its
 * score mirrored when take.mirror (settings retrograde). / 테이크 버퍼 (rev면 역행, mirror면 설정 역행)
 */
async function renderTake(inst, doc, sampleRate) {
  const tk = inst.take;
  let buf;
  if (tk.mirror) buf = await renderHeardMirrored(takeContext(inst), doc, sampleRate, tk.len);
  else {
    buf = await renderHeard(takeContext(inst), doc, sampleRate, tk.len);
    if (buf && tk.rev) buf = reverseBuffer(buf);
  }
  return trimBufferStart(buf, takeOffset(tk));
}

/** `buf` without its first `sec` seconds (take.off: a take that begins inside the clip). / 앞 sec초를 잘라낸 버퍼 */
function trimBufferStart(buf, sec) {
  const skip = buf ? Math.min(buf.length - 1, Math.round(sec * buf.sampleRate)) : 0;
  if (!(skip > 0)) return buf;
  const out = new AudioBuffer({ length: buf.length - skip, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(c).subarray(skip));
  return out;
}

/**
 * Settings retrograde of the clip `inst` over its first L real seconds (audio/time-mirror.js): the
 * render's score is mirrored about the end of that window, so the clip runs backwards as music while
 * every sound in it plays forwards; range solo / mute come back mirrored too. A looping clip mirrors
 * one pass and loops it from the phase the reflection lands on. Falls back to a tape reversal where
 * the score cannot be mirrored: a take of a take, a Warp time drive, a looping clip a Warp unrolls.
 * 클립의 처음 L초를 설정 역행으로: 렌더의 악보를 창 끝을 축으로 뒤집음 (소리는 순방향). 구간 솔로·뮤트도 뒤집힘.
 * 반복 클립은 1회분을 뒤집어 반사 위상부터 반복. 뒤집을 수 없는 경우(테이크의 테이크, 곡률 시간 구동, 곡률로
 * 펼친 반복)는 테이프 역행으로 대체.
 */
async function renderHeardMirrored(inst, doc, sampleRate, L) {
  const settled = modSettled(inst);
  if (settled) await settled;
  const tape = async () => { const b = await renderHeard(inst, doc, sampleRate, L); return b ? reverseBuffer(b) : b; };
  const wo = inst.take?.on || inst.studio === 'risset' ? null : warpOf(inst);
  if (inst.take?.on || timeOf(inst) || inst.loop && wo && (wo.fn || wo.mod)) return tape();
  let base;
  let rate = 1;
  let loop = false;
  let res;
  if (inst.studio === 'risset') {
    const r = trackRates(inst);
    const sec = Math.min(180, Math.max(1, Math.ceil(L)));
    res = await renderMirrored(L, () => renderRissetBuffer({ seconds: sec, params: shiftRissetPitch(resolveParams(inst, doc), r.tape), sampleRate, outputStage: false, ampMask: renderGain(inst), pitchWarp: renderWarp(inst), timeScale: r.rate, extraTremolo: inst.tremolo?.on ? inst.tremolo : null }));
  } else {
    rate = varispeed(inst);
    loop = !!inst.loop;
    // one pass mirrored about its own length when looping; else about the window the clip plays / 반복이면 1회분 길이, 아니면 재생 창
    res = await renderMirrored(loop ? null : L * rate, () => renderPass(inst, doc, sampleRate, Number(inst.start) || 0));
  }
  if (!res.mirrored) return tape();
  base = res.buffer;
  if (!base) return null;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(2, Math.max(1, Math.ceil(L * sampleRate)), sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = base;
  src.playbackRate.value = rate;
  src.loop = loop;
  // forward real time u played buffer (u·rate) mod B; mirrored τ reads B − ((L − τ)·rate mod B) / 반사 위상
  const B = base.duration;
  const offset = loop && B > 0 ? ((((-L * rate) % B) + B) % B) : 0;
  const gate = ctx.createGain();
  gate.gain.value = 1;
  if (!inst.noRanges) {
    const a0 = Number(inst.start) || 0;
    const spans = silencedSpans(inst.id, listRegions()).map(([s0, s1]) => [L - (s1 - a0), L - (s0 - a0)]).filter(([s0, s1]) => s1 > 0 && s0 < L).sort((x, y) => x[0] - y[0]);
    scheduleRegionMask(gate.gain, 0, spans, 0);
  }
  src.connect(gate).connect(ctx.destination);
  src.start(0, offset);
  return ctx.startRendering();
}

// Takes made from the same clip (several entries of one track in an extension) share one rendered
// buffer: cached by what the take depends on, least recently used first out, bounded by seconds of audio.
// 같은 클립에서 만든 테이크들은 렌더된 버퍼 하나를 공유 (의존 내용으로 캐시, 오디오 초 단위 상한).
const takeCache = new Map(); // key → { job: Promise<AudioBuffer|null>, sec }
const TAKE_CACHE_SEC = 480;

function cachedTake(inst, doc, sampleRate) {
  const key = `${sampleRate}|${docKey(inst, doc)}`;
  let e = takeCache.get(key);
  if (e) { takeCache.delete(key); takeCache.set(key, e); return e.job; }
  e = { job: renderTake(inst, doc, sampleRate), sec: inst.take.len };
  takeCache.set(key, e);
  e.job.then((buf) => { if (!buf) takeCache.delete(key); }, () => takeCache.delete(key));
  let total = 0;
  for (const v of takeCache.values()) total += v.sec;
  for (const [k, v] of [...takeCache]) {
    if (total <= TAKE_CACHE_SEC || k === key) break;
    takeCache.delete(k);
    total -= v.sec;
  }
  return e.job;
}

/** Buffer a track plays: a take, or one (possibly unrolled) pass of its document. / 트랙이 재생하는 버퍼 */
async function renderTrackBuffer(inst, sampleRate) {
  const buf = await (inst.take?.on ? cachedTake(inst, getInstanceDoc(inst), sampleRate) : renderClipBuffer(inst, sampleRate));
  return retriggerBuffer(inst, buf);
}

/**
 * Retrigger (Modulation matrix, A4): every trigger time restarts the clip from its beginning; the part
 * before the first trigger plays as usual. Output = the clip's length in buffer seconds (loops like before).
 * 리트리거: 트리거마다 클립을 처음부터 다시 시작. 첫 트리거 전은 그대로.
 */
function retriggerBuffer(inst, buf) {
  if (!buf) return buf;
  const mm = modOfTrack(inst);
  if (!mm?.retrig?.length) return buf;
  const vs = varispeed(inst);
  const start = Number(inst.start) || 0;
  const L = clipLength(inst);
  const sr = buf.sampleRate;
  const outLen = Math.max(1, Math.ceil(L * vs * sr));
  const cuts = mm.retrig.map((T) => Math.round((T - start) * vs * sr)).filter((i) => i > 0 && i < outLen);
  if (!cuts.length) return buf;
  const segs = [0, ...new Set(cuts)].sort((a, b) => a - b);
  const fade = Math.max(1, Math.round(0.004 * sr));
  const out = new AudioBuffer({ length: outLen, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let k = 0; k < segs.length; k++) {
      const s0 = segs[k];
      const s1 = k + 1 < segs.length ? segs[k + 1] : outLen;
      for (let i = s0; i < s1; i++) {
        let j = k === 0 ? i : i - s0;
        if (inst.loop) j %= src.length;
        else if (j >= src.length) break;
        let g = 1;
        if (k > 0 && i - s0 < fade) g = (i - s0) / fade;
        if (k + 1 < segs.length && s1 - i < fade) g = Math.min(g, (s1 - i) / fade);
        dst[i] = src[j] * g;
      }
    }
  }
  return out;
}

/** One pass in real seconds without Warp time density (Modulation sources). / 곡률 시간 밀도 없는 1회 길이 */
function plainLength(inst, doc = getInstanceDoc(inst)) {
  if (!inst) return 0;
  if (inst.take?.on) return takeLength(inst.take);
  if (inst.studio === 'risset') return Infinity;
  let base;
  if (inst.studio === 'glissando') base = getPlayableTimeline(glissVoices(doc)).endSec;
  else if (isClipStudio(inst.studio)) base = clipStudioLength(inst.studio, resolveParams(inst, doc));
  else base = getFieldTimeline(resolveParams(inst, doc)).endSec;
  return base / trackRates(inst).rate;
}

/**
 * How loud every clip of the cycle is before its fader: Map id → { level, peak } in dBFS. `level` =
 * mean power of the louder half of its 100 ms windows (so long silences do not count), `peak` =
 * sample peak. Renders every clip once (as heard: masks, warps, tempo). Used by the Extend tools.
 * 사이클의 각 클립이 페이더 전에 얼마나 큰지: level = 100 ms 창 중 큰 절반의 평균 파워, peak = 샘플 피크.
 */
export async function measureClipLevels(sampleRate = EXPORT_SAMPLE_RATE) {
  touchKeys();
  const out = new Map();
  for (const inst of listInstances()) {
    if (!inst.inCycle || inst.warp?.on) continue;
    const L = clipLength(inst);
    if (L < 0.02) continue;
    let buf = null;
    try { buf = await renderHeard(inst, getInstanceDoc(inst), sampleRate, Math.min(L, 600)); } catch (err) { console.error('[Flexatone] level measure failed:', err); }
    if (!buf) continue;
    const win = Math.max(1, Math.round(0.1 * sampleRate));
    const pw = [];
    let peak = 0;
    for (let s0 = 0; s0 < buf.length; s0 += win) {
      let acc = 0;
      const s1 = Math.min(buf.length, s0 + win);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = s0; i < s1; i++) { const x = d[i]; acc += x * x; const ax = x < 0 ? -x : x; if (ax > peak) peak = ax; }
      }
      pw.push(acc / ((s1 - s0) * buf.numberOfChannels));
    }
    pw.sort((x, y) => y - x);
    const top = pw.slice(0, Math.max(1, Math.ceil(pw.length / 2)));
    const mean = top.reduce((x, y) => x + y, 0) / top.length;
    out.set(inst.id, { level: mean > 1e-12 ? 10 * Math.log10(mean) : -120, peak: peak > 1e-6 ? 20 * Math.log10(peak) : -120 });
  }
  return out;
}

// --------------------------------------------------------------------------
// Disk cache of rendered track buffers (core/opfs-cache.js) / 렌더된 트랙 버퍼의 디스크 캐시
// A rendered buffer is stored as 32-bit float samples (exactly what was rendered) in the browser's private
// file system, named by a hash of: the track key (docKey), the sample rate, the file format and a stamp of the
// app's own code (every module the mixer imports) — so a reopened project, or an undo back to a state that was
// already rendered, needs no render, and a changed renderer never reads an old file. Leading / trailing
// silence is not stored. The folder is capped (least recently used first out). Every failure = "not cached".
// 렌더된 버퍼를 32비트 float 그대로 OPFS에 저장. 이름 = 트랙 키 + 샘플레이트 + 형식 + 앱 코드 스탬프의 해시.
// 다시 연 프로젝트·실행 취소로 돌아간 상태는 렌더하지 않음. 용량 상한(오래 안 쓴 것부터 삭제). 실패는 모두 "캐시 없음".
// --------------------------------------------------------------------------

const TRACK_CACHE_DIR = 'tracks';
const TRACK_CACHE_FORMAT = 1;
const TRACK_CACHE_MAGIC = 0x42545846; // "FXTB"
const TRACK_CACHE_USED_KEY = 'flexatone.trackCache.used';
const trackCache = { on: true, maxBytes: 1.5e9, hits: 0, misses: 0, writes: 0, failed: 0, bytes: null };
let stampJob = null;
let pruneTimer = null;

/**
 * Hash of the source of every module this file imports (the import graph is walked from this file), so the
 * cache never outlives the code that rendered it. 'x' when the sources cannot be read (then nothing is cached).
 * 이 파일이 가져오는 모든 모듈 소스의 해시 — 렌더한 코드가 바뀌면 캐시도 바뀜. 읽을 수 없으면 캐시하지 않음.
 */
function codeStamp() {
  if (!stampJob) stampJob = (async () => {
    try {
      const seen = new Map();
      const walk = async (url) => {
        if (seen.has(url)) return;
        seen.set(url, '');
        const res = await fetch(url, { cache: 'force-cache' });
        if (!res.ok) return;
        const text = await res.text();
        seen.set(url, text);
        const deps = [];
        for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"\n]+?\.js)['"]/g)) deps.push(new URL(m[1], url).href);
        await Promise.all(deps.map(walk));
      };
      await walk(import.meta.url);
      if (seen.size < 2) return 'x';
      const urls = [...seen.keys()].sort();
      return await sha256Hex(urls.map((u) => `${new URL(u).pathname}\n${seen.get(u)}`).join('\n\u0000'));
    } catch {
      return 'x';
    }
  })();
  return stampJob;
}

async function trackCacheName(key, sampleRate) {
  const stamp = await codeStamp();
  if (stamp === 'x') return null;
  return `${await sha256Hex(`${TRACK_CACHE_FORMAT}|${stamp}|${sampleRate}|${key}`)}.f32`;
}

function usedMap() {
  try { return JSON.parse(globalThis.localStorage?.getItem(TRACK_CACHE_USED_KEY) || '{}') || {}; } catch { return {}; }
}

function markUsed(name) {
  try {
    const m = usedMap();
    m[name] = Date.now();
    globalThis.localStorage?.setItem(TRACK_CACHE_USED_KEY, JSON.stringify(m));
  } catch { /* no storage: files age by the time they were written / 저장소 없음 */ }
}

/** AudioBuffer → bytes: 8 × uint32 header, then the sounding span of every channel as float32. / 버퍼 → 바이트 */
export function packTrackBuffer(buf) {
  const n = buf.length;
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  let first = n;
  let last = -1;
  for (const d of chans) {
    let i = 0;
    while (i < first && d[i] === 0) i++;
    first = i;
    let j = n - 1;
    while (j > last && d[j] === 0) j--;
    last = j;
  }
  const count = last >= first ? last - first + 1 : 0;
  const out = new ArrayBuffer(32 + 4 * count * chans.length);
  new Uint32Array(out, 0, 8).set([TRACK_CACHE_MAGIC, TRACK_CACHE_FORMAT, chans.length, n, Math.round(buf.sampleRate), count ? first : 0, count, 0]);
  chans.forEach((d, c) => new Float32Array(out, 32 + 4 * count * c, count).set(d.subarray(first, first + count)));
  return out;
}

/** Bytes → AudioBuffer, or null when they are not a buffer of this format and sample rate. / 바이트 → 버퍼 */
export function unpackTrackBuffer(bytes, sampleRate) {
  try {
    if (!bytes || bytes.byteLength < 32) return null;
    const [magic, format, C, n, sr, first, count] = new Uint32Array(bytes, 0, 8);
    if (magic !== TRACK_CACHE_MAGIC || format !== TRACK_CACHE_FORMAT || sr !== Math.round(sampleRate)) return null;
    if (!(C >= 1 && C <= 32) || !(n >= 1) || first + count > n || bytes.byteLength !== 32 + 4 * count * C) return null;
    const buf = new AudioBuffer({ length: n, numberOfChannels: C, sampleRate });
    for (let c = 0; c < C; c++) buf.getChannelData(c).set(new Float32Array(bytes, 32 + 4 * count * c, count), first);
    return buf;
  } catch {
    return null;
  }
}

async function readTrackCache(key, sampleRate) {
  if (!trackCache.on) return null;
  try {
    const name = await trackCacheName(key, sampleRate);
    if (!name) return null;
    const bytes = await cacheRead(`${TRACK_CACHE_DIR}/${name}`);
    const buf = bytes ? unpackTrackBuffer(bytes, sampleRate) : null;
    if (!buf) {
      trackCache.misses++;
      if (bytes) cacheRemove(`${TRACK_CACHE_DIR}/${name}`); // unreadable file / 읽을 수 없는 파일
      return null;
    }
    trackCache.hits++;
    markUsed(name);
    return buf;
  } catch (err) {
    console.warn('[Flexatone] track cache read failed:', err);
    return null;
  }
}

async function trackCacheLimit() {
  let cap = trackCache.maxBytes;
  try {
    const est = await globalThis.navigator?.storage?.estimate?.();
    if (est && est.quota > 0) cap = Math.min(cap, 0.5 * est.quota);
  } catch { /* no estimate / 추정 불가 */ }
  return cap;
}

async function pruneTrackCache(share = 1) {
  try {
    const used = usedMap();
    const res = await cachePruneBytes(TRACK_CACHE_DIR, share * await trackCacheLimit(), (name) => used[name]);
    trackCache.bytes = res.bytes;
    if (res.removed) {
      const names = new Set((await cacheList(TRACK_CACHE_DIR)).map((f) => f.name));
      const m = usedMap();
      for (const k of Object.keys(m)) if (!names.has(k)) delete m[k];
      try { globalThis.localStorage?.setItem(TRACK_CACHE_USED_KEY, JSON.stringify(m)); } catch { /* ignore */ }
    }
  } catch (err) {
    console.warn('[Flexatone] track cache prune failed:', err);
  }
}

async function writeTrackCache(key, sampleRate, buffer) {
  if (!trackCache.on || !buffer) return false;
  try {
    const name = await trackCacheName(key, sampleRate);
    if (!name) return false;
    const bytes = packTrackBuffer(buffer);
    if (bytes.byteLength > 0.5 * await trackCacheLimit()) return false; // one track may not take half the cache / 트랙 하나가 절반을 넘지 않게
    let ok = await cacheWrite(`${TRACK_CACHE_DIR}/${name}`, bytes);
    if (!ok) {
      // most likely the quota: make room once, then try again / 대개 용량 부족: 한 번 비우고 재시도
      await pruneTrackCache(0.5);
      ok = await cacheWrite(`${TRACK_CACHE_DIR}/${name}`, bytes);
    }
    if (!ok) { trackCache.failed++; return false; }
    trackCache.writes++;
    markUsed(name);
    clearTimeout(pruneTimer);
    pruneTimer = setTimeout(() => pruneTrackCache(), 1500);
    return true;
  } catch (err) {
    trackCache.failed++;
    console.warn('[Flexatone] track cache write failed:', err);
    return false;
  }
}

/** Turn the disk cache on / off, or change its size cap in bytes. / 디스크 캐시 켜기·끄기, 용량 상한 */
export function setTrackCache({ on, maxBytes } = {}) {
  if (on !== undefined) trackCache.on = !!on;
  if (Number(maxBytes) > 0) { trackCache.maxBytes = Number(maxBytes); pruneTrackCache(); }
  return { ...trackCache };
}

/** Delete every cached track buffer. Resolves the number of files removed. / 캐시된 트랙 버퍼 모두 삭제 */
export async function clearTrackCache() {
  let n = 0;
  for (const f of await cacheList(TRACK_CACHE_DIR)) if (await cacheRemove(`${TRACK_CACHE_DIR}/${f.name}`)) n++;
  for (const f of await cacheList('envelopes')) if (await cacheRemove(`envelopes/${f.name}`)) n++; // Modulation envelopes (audio/mod-sources.js) / 모듈레이션 엔벨로프
  try { globalThis.localStorage?.removeItem(TRACK_CACHE_USED_KEY); } catch { /* ignore */ }
  trackCache.bytes = 0;
  return n;
}

/** Whether a track's key still says a Modulation envelope is missing (such a render is not worth keeping). */
function awaitsEnvelope(inst) {
  return warpOf(inst.take?.on ? takeContext(inst) : inst).key.includes('pending');
}

/**
 * The buffer a track plays at `sampleRate`, without rendering when it is already known: the track's own
 * current buffer, else the disk cache, else a render (which is then written to the disk cache).
 * Resolves { buffer, key, from: 'memory' | 'disk' | 'render' }; `key` is the key the buffer belongs to.
 * 트랙 버퍼: 이미 있으면(트랙의 현재 버퍼 → 디스크 캐시) 렌더하지 않음. 렌더한 것은 디스크 캐시에 기록.
 */
async function trackBufferCached(inst, sampleRate, key = docKey(inst)) {
  const trk = tracks.get(inst.id);
  if (trk && trk.buf.buffer && !trk.buf.pending && trk.buf.key === key && trk.buf.buffer.sampleRate === sampleRate) return { buffer: trk.buf.buffer, key, from: 'memory' };
  const cached = await readTrackCache(key, sampleRate);
  if (cached) return { buffer: cached, key, from: 'disk' };
  // The state may have moved while the cache was read: the render belongs to the key of this moment.
  // 캐시를 읽는 동안 상태가 바뀌었을 수 있음: 렌더는 지금 이 순간의 키에 속함.
  const now = docKey(inst);
  const t0 = performance.now();
  const buffer = await renderTrackBuffer(inst, sampleRate);
  renderStats.set(inst.id, { ms: performance.now() - t0, sec: buffer ? buffer.duration : 0 });
  if (buffer && docKey(inst) === now && !awaitsEnvelope(inst)) writeTrackCache(now, sampleRate, buffer);
  return { buffer, key: now, from: 'render' };
}

const renderStats = new Map(); // instId → { ms, sec } of its last render / 마지막 렌더 시간

// --------------------------------------------------------------------------
// Chunked render of Glissando tracks / 글리산도 트랙의 청크(창 단위) 렌더
// A Glissando track is rendered in windows of CHUNK_SEC seconds (audio-engine.js renderOfflineWindow) instead
// of one long offline pass:
//   - the windows render side by side, the ones at the playhead first, and Play may start once the audio
//     around the cue is ready (the rest renders ahead of the playhead);
//   - every window has its own key (the voices of the chains that reach it + what the whole track depends
//     on), so after an edit only the windows whose key changed are rendered again; the others are copied.
// Legato chains longer than CHUNK_LONG_WINDOWS windows are rendered apart, whole (a window would render them
// from their start every time): the track is the sum of that layer and the windows. The assembled buffer
// equals the whole-track render within float rounding. Tracks that stay on the whole-buffer path: every
// other studio, takes, clips whose time a Warp bends, looping clips a Warp unrolls, retriggered clips.
// 글리산도 트랙을 CHUNK_SEC초 창으로 렌더: 창을 병렬로(재생 위치부터), 큐 주변이 준비되면 재생 시작.
// 창마다 키가 있어 편집 후에는 키가 바뀐 창만 다시 렌더. 긴 체인은 따로 통째로 렌더해 더함.
// --------------------------------------------------------------------------

const CHUNK_SEC = 10;
const CHUNK_LONG_WINDOWS = 2; // chains longer than this many windows render apart / 이보다 긴 체인은 따로
const CHUNK_MIN_WINDOWS = 3; // shorter documents render whole / 이보다 짧은 문서는 통째로
const CHUNK_CURVE_SEC = 0.25; // more than the time between two curve points of any item (Glissando ≤ 7 ms, Draw ≤ 0.15 s at 600 s) / 곡선 점 간격보다 큼
const CHUNK_ENV_MARGIN = 0.5; // a render stays this far (s) behind a growing Modulation envelope / 자라는 엔벨로프와의 여유
const CHUNK_LEAD_SEC = 12; // audio ahead of the cue that must be ready before Play starts / 재생 전 준비되어야 할 길이
const CHUNK_MIN_SPEED = 2; // the rest must render this many times faster than it plays, else Play waits for all of it / 렌더 속도 하한
const CHUNK_AHEAD_SEC = 2.5; // how far ahead of the playhead window sources are scheduled / 창 소스 예약 범위
const CHUNK_FORMAT = 1;
// What a finished render keeps for the next edit (its windows before the long layer and tremolo, the long layer,
// the content of a time-warped clip) costs up to two more copies of the track: 184 MB each for an 8-minute
// stereo track at 48 kHz. Measured 2026-12-02 with nothing dropped: islands_10 (8:00, 6 long tracks) 1.11 GB,
// islands_11 (7:45, 9 long tracks) 2.85 GB, next to 1.10 / 1.70 GB of track buffers. Two limits, both beyond
// the tracks' own buffers:
//   trackBytes  one track — two copies of a 10-minute track (the longest timeline), so length alone never drops it
//   totalBytes  all tracks together — past it the track rendered longest ago gives its copies up, and re-renders
//               every window after its next edit. A quarter of the device's memory where the browser tells it
//               (0.5 … 2 GB; 1 GB where it does not): an 8-minute project like islands_10 fits with room to spare.
// 다음 편집을 위해 보관하는 중간 결과는 트랙 버퍼 외에 최대 두 벌(8분 스테레오 48 kHz에서 한 벌 184 MB).
// 트랙당 한도 = 10분 트랙 두 벌, 전체 한도 = 넘으면 가장 오래전에 렌더한 트랙부터 포기(그 트랙은 다음 편집 때 전부 다시 렌더).
const chunkKeep = {
  trackBytes: 480e6,
  totalBytes: clamp((Number(globalThis.navigator?.deviceMemory) || 4) * 0.25e9, 0.5e9, 2e9),
};
let keepSeq = 0;
/** Limits of the data kept for edits: { trackBytes, totalBytes } (see above). / 편집용 보관 한도 */
export function setChunkKeep({ trackBytes, totalBytes } = {}) {
  if (Number.isFinite(trackBytes) && trackBytes >= 0) chunkKeep.trackBytes = trackBytes;
  if (Number.isFinite(totalBytes) && totalBytes >= 0) chunkKeep.totalBytes = totalBytes;
  trimChunkKeep(null);
  return { ...chunkKeep };
}
/** Hold what a finished chunked render left (`kp` = job.keep()) within the limits. / 한도 안에서 보관 */
function keepChunk(trk, kp) {
  trk.keepWanted = kp.extraBytes || 0;
  trk.chunkPrev = kp.extraBytes > chunkKeep.trackBytes ? null : kp;
  trk.keepSeq = ++keepSeq;
  trimChunkKeep(trk);
}
/** Which of `items` ({ bytes, seq }) give their data up so the rest fits `limit`: oldest first, `latest` last. */
function keepDrops(items, latest, limit) {
  let total = items.reduce((n, it) => n + it.bytes, 0);
  const drop = [];
  for (const it of [...items].sort((x, y) => x.seq - y.seq)) {
    if (total <= limit) break;
    if (it === latest) continue; // the track just rendered goes last / 방금 렌더한 트랙은 마지막에
    total -= it.bytes;
    drop.push(it);
  }
  if (total > limit && latest && items.includes(latest)) drop.push(latest);
  return drop;
}
function trimChunkKeep(latest) {
  const items = [...tracks.values()].filter((c) => c.chunkPrev && c.chunkPrev.extraBytes > 0).map((c) => ({ trk: c, bytes: c.chunkPrev.extraBytes, seq: c.keepSeq || 0 }));
  for (const it of keepDrops(items, items.find((it) => it.trk === latest) || null, chunkKeep.totalBytes)) it.trk.chunkPrev = null;
}
const chunking = { on: true, progressive: true, retime: true };

/** Turn the chunked render (`on`), starting Play from the first windows (`progressive`), or the chunked render of clips whose time a Warp bends (`retime`) on / off. */
export function setChunkedRender({ on, progressive, retime } = {}) {
  if (on !== undefined) chunking.on = !!on;
  if (progressive !== undefined) chunking.progressive = !!progressive;
  if (retime !== undefined) chunking.retime = !!retime;
  return { ...chunking };
}

/** Whether a track's buffer can be rendered in windows. / 창 단위로 렌더할 수 있는 트랙인지 */
function chunkable(inst) {
  if (!chunking.on || !inst || !(inst.studio === 'glissando' || inst.studio === 'draw') || inst.take?.on || inst.warp?.on) return false;
  if (filterOf(inst).signal) return false; // a spectral mask works on the whole buffer / 스펙트럼 마스크는 버퍼 전체에 적용
  const tw = timeOf(inst);
  if (tw) {
    // Warp time density: the content is rendered in windows and re-timed as it arrives (startRetimedJob), on the
    // track clock; a looping clip is unrolled pass by pass and the voice clock re-times every voice apart: whole.
    // 곡률 시간 밀도: 트랙 시계는 창으로 렌더해 도착하는 대로 재시간. 반복 클립·보이스별 시계는 통째로.
    if (!chunking.retime || inst.loop) return false;
    if (tw.clock === 'voice' && voiceSolos(inst.studio, inst.studio === 'glissando' ? { voices: glissVoices(getInstanceDoc(inst)) } : resolveParams(inst))) return false;
  }
  if (inst.loop) { const wo = warpOf(inst); if (wo.fn || wo.mod) return false; } // unrolled passes / 펼친 반복
  if (modOfTrack(inst)?.retrig?.length) return false; // retrigger rebuilds the whole buffer / 리트리거
  return true;
}

/** Whether a clip may play from windows while its buffer still renders (one source per window). */
function playsFromWindows(inst) {
  return chunking.progressive && !inst.loop && varispeed(inst) === 1;
}

// Window renders of every track share a few slots; the window nearest ahead of its track's playhead goes first.
// 모든 트랙의 창 렌더가 슬롯을 나눠 씀 — 재생 위치 바로 앞의 창부터.
const winQueue = []; // { prio: () => number, run: () => Promise }
let winBusy = 0;
const WIN_SLOTS = Math.max(2, Math.min(6, (globalThis.navigator?.hardwareConcurrency || 4) - 2));

let wholeBusy = 0; // whole-track renders in flight (tracks that cannot be chunked) / 진행 중인 통짜 렌더 수
let chunkJobs = 0; // chunked renders in flight / 진행 중인 청크 렌더 수

const envWatchers = new Set(); // called when a growing envelope moves on / 자라는 엔벨로프가 진행되면 호출
const envUrgent = new Map(); // source track id → cycle second up to which Play waits for its growing envelope / 재생이 기다리는 엔벨로프의 끝

function pumpWindows() {
  while (winBusy < WIN_SLOTS && winQueue.length) {
    let best = Infinity;
    let bi = -1;
    // A task behind a growing Modulation envelope waits for it (`ok`). When Play waits for such a task, the
    // envelope's windows up to what the task needs come first (envUrgent, read by heardWindows).
    // 자라는 모듈레이션 엔벨로프 뒤의 작업은 대기. 재생이 그 작업을 기다리면, 필요한 데까지의 엔벨로프 창이 먼저.
    // (a source's own windows may wait for another envelope in turn: a few rounds settle it)
    // (출처의 창이 다시 다른 엔벨로프를 기다릴 수 있음: 몇 번 돌려 정함)
    envUrgent.clear();
    for (let round = 0, grew = true; round < 4 && grew; round++) {
      grew = false;
      for (const q of winQueue) {
        if (!q.ok || !q.srcs || q.ok() || q.prio() > CHUNK_LEAD_SEC + CHUNK_SEC) continue;
        for (const id of q.srcs) if (!(envUrgent.get(id) >= q.need)) { envUrgent.set(id, q.need); grew = true; }
      }
    }
    for (let i = 0; i < winQueue.length; i++) { const q = winQueue[i]; if (q.ok && !q.ok()) continue; const p = q.prio(); if (bi < 0 || p < best) { best = p; bi = i; } }
    if (bi < 0) return;
    // While whole-track renders run (Play waits for those), only the windows Play waits for run freely;
    // windows further ahead go one at a time. / 통짜 렌더 중에는 재생이 기다리는 창만 자유롭게, 나머지는 하나씩
    if (wholeBusy > 0 && best > CHUNK_LEAD_SEC + CHUNK_SEC && winBusy >= 1) return;
    const task = winQueue.splice(bi, 1)[0];
    winBusy++;
    Promise.resolve().then(task.run).catch((err) => console.error(err)).finally(() => { winBusy--; pumpWindows(); });
  }
}

/** Track tremolo gains for frames [f0, f1) of a buffer of `total` frames (= applyTrackTremolo), or null. */
function tremoloWindow(cfg, total, sampleRate) {
  const ev = createTremoloEvaluator({ ...cfg, sync: 'voice' }, { startTime: 0, duration: total / sampleRate });
  if (!ev) return null;
  return (f0, f1) => {
    const g = new Float32Array(f1 - f0);
    for (let i = 0; i < g.length; i++) g[i] = ev.gainAtSec((f0 + i) / sampleRate);
    return g;
  };
}

/**
 * What startChunkJob renders, behind one shape for both studios it knows:
 *   total / channels  frames and channels of the whole render
 *   items             what carries its own state: legato chains (Glissando), pieces (Draw)
 *   span(item)        [start, end] seconds; keyOf(item) what its sound depends on, as a string
 *   global            what every window depends on besides the track's context
 *   render(f0, f1, only)  the frames [f0, f1) of the items `only` lets through (all when null)
 *   renderFresh(…)        the same, sampling the hooks anew and keeping nothing for later renders
 * `toReal` (content second → real clip second) is set for the content of a time-warped clip.
 * Null when there is nothing to render in windows. / 창 작업이 렌더하는 것 (글리산도 = 체인, 드로 = 조각)
 */
function windowSource(inst, sampleRate, toReal = null, hooksOver = null) {
  const doc = getInstanceDoc(inst);
  const start = Number(inst.start) || 0;
  const hooks = { ampMask: renderGain(inst, start, toReal), pitchWarp: renderWarp(inst, start, toReal), brightWarp: renderBright(inst, start, toReal), ...(hooksOver || {}) };
  if (inst.studio === 'draw') {
    // as renderPass → renderClipStudio('draw') → renderDrawBuffer / renderPass와 같은 인자
    const params = applyDocMods(inst, resolveParams(inst, doc), start, trackRates(inst).rate, evalCloudCurve);
    const plan = createDrawWindowPlan({ params, sampleRate, timeScale: trackRates(inst).doc, ...hooks });
    if (!plan) return null;
    const strokeJson = new Map();
    const jsonOf = (st) => { let x = strokeJson.get(st); if (x === undefined) { x = keyJson(st); strokeJson.set(st, x); } return x; };
    return {
      plan, total: plan.totalFrames, channels: plan.channels, items: plan.items,
      span: (item) => drawItemSpan(plan, item),
      keyOf: (item) => `${jsonOf(item.stroke)}~${keyJson(item.piece)}`,
      global: [plan.master, plan.k, plan.endSec, params.voiceMod ?? null, params.legato ?? null], // joined pieces carry functions: the settings key them / 이은 조각은 함수를 가지므로 설정으로 키
      render: (f0, f1, only) => renderDrawWindow(plan, f0, f1, { only }),
      renderFresh: (f0, f1, only) => renderDrawWindow(plan, f0, f1, { only }), // a Draw plan keeps no curves / 드로 계획은 곡선을 보관하지 않음
    };
  }
  const voices = applyTempoToVoices(glissVoices(doc), trackRates(inst).doc);
  const voiceMod = doc?.params?.voiceMod ?? null;
  const legatoCfg = glissLegato(doc?.params); // the instance's own Legato settings / 인스턴스 자신의 레가토 설정
  const plan = createWindowPlan({ voices, sampleRate, voiceMod, legatoCfg, ...hooks });
  if (!plan) return null;
  const jsonMemo = new Map();
  const jsonOf = (v) => { let x = jsonMemo.get(v); if (x === undefined) { x = keyJson(v); jsonMemo.set(v, x); } return x; };
  // a timbre drawn from another voice's curve makes every voice global / 다른 보이스의 곡선에서 온 음색이면 모든 보이스가 전역
  const cross = voices.some((v) => v && v.timbreMode === 'func' && v.timbreFunc?.source === 'voice');
  return {
    plan, total: plan.totalFrames, channels: plan.channels, items: plan.chains,
    span: chainSpan,
    keyOf: (chain) => chain.map(jsonOf).join(','),
    global: [legatoCfg, appState.sampleJoin, voiceMod, plan.endSec, cross ? voices : 0],
    render: (f0, f1, only) => renderOfflineWindow(plan, f0, f1, { only }),
    // with curves of its own: what it samples is not kept for the other renders of the plan / 곡선을 따로 샘플링 (계획에 남기지 않음)
    renderFresh: (f0, f1, only) => renderOfflineWindow({ ...plan, curves: new Map() }, f0, f1, { only }),
  };
}

/**
 * Start rendering a chunkable track in windows. Returns null when the document is too short to be worth it
 * (the caller renders it whole). `prev` = `keep()` of the track's last job: windows with the same key are copied.
 *   promise           resolves the assembled AudioBuffer (rejects when a window fails: render whole instead)
 *   whenReady(from)   resolves when Play can start at clip second `from`
 *   focus(from)       render the windows at `from` first
 *   windowBuffer(k)   AudioBuffer of a finished window (for playing before the whole buffer exists)
 * 청크 렌더 시작. 문서가 너무 짧으면 null (통째로 렌더). prev = 지난 작업의 keep(): 키가 같은 창은 복사.
 */
function startChunkJob(inst, sampleRate, prev = null, from = 0, windowSec = CHUNK_SEC, content = null, opts = null) {
  // A clip whose time a Warp bends: this job renders its content (`content.toReal` = content second → real
  // clip second, for the hooks), startRetimedJob re-times it. / 시간이 휘는 클립: 내용은 이 작업이, 재시간은 startRetimedJob이
  const tw = content ? null : timeOf(inst);
  if (tw) return startRetimedJob(inst, sampleRate, prev, from, windowSec, tw);
  const toReal = content?.toReal || null;
  const src = windowSource(inst, sampleRate, toReal, opts?.hooks || null);
  const Wf = Math.round(windowSec * sampleRate);
  if (!src || src.total < CHUNK_MIN_WINDOWS * Wf) return null;
  const plan = src.plan;
  const total = src.total;
  const count = Math.ceil(total / Wf);
  const C = src.channels;
  const longSec = CHUNK_LONG_WINDOWS * windowSec;
  const spans = src.items.map(src.span);
  const longSet = new Set(src.items.filter((_, i) => spans[i][1] - spans[i][0] > longSec));
  const hasLong = longSet.size > 0;
  const trem = tremoloWindow(inst.tremolo, total, sampleRate);
  // A Modulation envelope this track reads may still be growing (mod-sources.js): a render waits until the
  // envelope is final up to the end of everything it schedules, so it hears the same values as a render made
  // after the envelope was whole. `horizon()` = cycle second before which the envelopes are final.
  // 읽는 모듈레이션 엔벨로프가 아직 자라는 중이면, 렌더가 스케줄하는 모든 것의 끝까지 확정된 뒤에 렌더 (값 동일)
  const horizon = opts && 'horizon' in opts ? opts.horizon : modHorizon(inst);
  const clipStart = Number(inst.start) || 0;
  const gateOf = (endSec) => {
    if (!horizon) return {};
    const need = clipStart + (toReal ? toReal(endSec) : endSec) + CHUNK_ENV_MARGIN;
    return { need, srcs: horizon.srcs || null, ok: () => job.cancelled || horizon() >= need };
  };

  // Keys. A window hears the chains that reach it and, through the master-bus curve, every voice sounding
  // around it; everything else the track depends on is in `global`. A timbre drawn from another voice's
  // curve makes every voice global. / 창의 키 = 창에 걸친 체인의 보이스 + 트랙 전체가 의존하는 것
  const global = hashKey(keyJson([CHUNK_FORMAT, docContextParts(inst), src.global, sampleRate, Wf, total, content ? content.key : 0]));
  const chainJson = src.items.map((item) => `${longSet.has(item) ? 'L' : 'S'}${src.keyOf(item)}`);
  const keys = [];
  for (let k = 0; k < count; k++) {
    const t0 = (k * Wf) / sampleRate - 0.06;
    const t1 = Math.min(total, (k + 1) * Wf) / sampleRate + 0.06;
    const parts = [];
    for (let i = 0; i < spans.length; i++) if (spans[i][1] > t0 && spans[i][0] < t1) parts.push(chainJson[i]);
    keys.push(hashKey(`${global}|${k}|${parts.join('|')}`));
  }
  const longKey = hasLong ? hashKey(`${global}|long|${chainJson.join('|')}`) : '';

  // `short` = the windows before the long layer and the tremolo; `final` = what the track plays.
  const short = Array.from({ length: C }, () => new Float32Array(total));
  const mixed = hasLong || !!trem;
  const final = mixed ? Array.from({ length: C }, () => new Float32Array(total)) : short;
  const done = new Uint8Array(count);
  const job = { plan, total, Wf, count, sampleRate, done, from, cancelled: false, rendered: 0, started: 0, prefixed: 0, copied: 0, key: null, channels: C, final, copiedWin: new Uint8Array(count), prio: null, onWindow: null, onFail: null };
  let nDone = 0;
  let long = null;
  // A window is done when its own render is in and every bundle of the long layer that reaches it has arrived
  // 창의 완료 = 자기 렌더 + 그 창에 닿는 긴 층 묶음이 모두 도착
  const shortDone = new Uint8Array(count);
  const needLong = new Uint16Array(count);
  let failed = false;
  const waiters = [];
  let settle;
  job.promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  job.promise.catch(() => {});

  let winMs = 0; // wall time of the windows rendered so far / 지금까지 렌더한 창의 소요 시간
  // Long bundles that gave Play a first stretch (see below) still have to come whole before the playhead leaves
  // that stretch, and they wait for the envelope: at the pace the envelope has grown so far, the time it needs
  // to reach the bundle's end must fit well inside the audio the stretch holds.
  // 앞부분만 먼저 준 긴 묶음은 재생이 그 구간을 벗어나기 전에 통째로 와야 함: 엔벨로프가 자라는 속도로 따져 여유 있게 닿아야 준비됨
  const stretches = []; // { bd, endSec } of bundles with a first stretch, until they are whole / 앞부분을 준 묶음
  const h0 = horizon ? horizon() : 0;
  const hT0 = performance.now();
  const gateReady = (sec) => {
    if (!horizon || !stretches.length) return true;
    const h = horizon();
    if (h === Infinity) return true;
    const pace = (h - h0) / Math.max(1e-3, (performance.now() - hT0) / 1000); // envelope seconds per second / 초당 엔벨로프 진행
    for (const st of stretches) {
      if (st.bd.whole || st.endSec <= sec || h >= st.bd.need) continue;
      if (!(pace > 0) || ((st.bd.need - h) / pace) * CHUNK_MIN_SPEED > st.endSec - sec) return false;
    }
    return true;
  };
  job.gateReady = gateReady;
  job.gated = !!horizon;
  const readyFor = (sec) => {
    if (nDone === count) return true;
    const k0 = Math.max(0, Math.floor((sec * sampleRate) / Wf));
    const k1 = Math.min(count - 1, Math.floor(((sec + CHUNK_LEAD_SEC) * sampleRate) / Wf));
    for (let k = k0; k <= k1; k++) if (!done[k]) return false;
    // The rest must render well ahead of the playhead: the time the remaining windows need (at the pace
    // measured so far, with this job's share of the slots) against the audio left to play.
    // 남은 창을 렌더하는 데 걸릴 시간(지금까지의 속도·슬롯 몫 기준)이 남은 재생 시간보다 충분히 짧아야 함
    if (!gateReady(sec)) return false;
    if (!job.rendered) return true; // nothing had to be rendered so far / 아직 렌더한 것이 없음 (모두 복사)
    const need = ((count - nDone) * (winMs / job.rendered)) / 1000 / Math.max(1, WIN_SLOTS / Math.max(1, chunkJobs));
    const have = Math.max(0, total / sampleRate - sec);
    return need * CHUNK_MIN_SPEED <= have;
  };
  const checkWaiters = () => {
    for (let i = waiters.length - 1; i >= 0; i--) if (failed || readyFor(waiters[i].sec)) waiters.splice(i, 1)[0].resolve(!failed);
  };
  chunkJobs++;
  let open = true;
  const close = () => { if (open) { open = false; chunkJobs--; envWatchers.delete(checkWaiters); } };
  if (horizon) envWatchers.add(checkWaiters); // Play may be waiting for the envelope's pace / 재생이 엔벨로프 속도를 기다릴 수 있음
  const fail = (err) => {
    if (failed) return;
    failed = true;
    job.cancelled = true;
    close();
    settle.reject(err);
    checkWaiters();
    job.onFail?.(err);
  };
  const settle1 = (k) => {
    if (done[k] || !shortDone[k] || needLong[k] > 0) return;
    const f0 = k * Wf;
    const n = Math.min(total, f0 + Wf) - f0;
    if (mixed) {
      const g = trem ? trem(f0, f0 + n) : null;
      for (let c = 0; c < C; c++) {
        const src0 = short[c];
        const lg = long ? long[c] : null;
        const dst = final[c];
        for (let i = 0; i < n; i++) dst[f0 + i] = (src0[f0 + i] + (lg ? lg[f0 + i] : 0)) * (g ? g[i] : 1);
      }
    }
    done[k] = 1;
    nDone++;
    if (nDone === count) {
      // content of a re-timed clip stays in `final`: no buffer of its own / 재시간 클립의 내용은 버퍼를 만들지 않음
      const buffer = content ? null : new AudioBuffer({ length: total, numberOfChannels: C, sampleRate });
      if (buffer) for (let c = 0; c < C; c++) buffer.copyToChannel(final[c], c);
      job.buffer = buffer;
      close();
      settle.resolve(buffer);
    }
    checkWaiters();
    notifySoon();
    job.onWindow?.(k);
  };
  const finish = (k, arr) => {
    const f0 = k * Wf;
    for (let c = 0; c < C; c++) short[c].set(arr[c], f0);
    shortDone[k] = 1;
    settle1(k);
  };
  const distance = (k) => {
    if (job.prio) return job.prio(k);
    // seconds from the playhead to the window; windows behind it come after everything ahead / 재생 위치 뒤의 창은 나중
    const d = (k * Wf) / sampleRate - job.from;
    return d > -windowSec ? Math.max(0, d) : 1e6 + d;
  };
  const queueWindows = () => {
    const reuse = prev && prev.sampleRate === sampleRate && prev.Wf === Wf && prev.total === total ? prev : null;
    for (let k = 0; k < count; k++) {
      const f0 = k * Wf;
      const f1 = Math.min(total, f0 + Wf);
      if (reuse && reuse.keys[k] === keys[k]) {
        job.copied++;
        job.copiedWin[k] = 1;
        finish(k, reuse.short.map((d) => d.subarray(f0, f1)));
        continue;
      }
      // everything this window schedules: the items that reach it, to their ends / 이 창이 스케줄하는 항목들의 끝
      let endSec = f1 / sampleRate;
      if (horizon) for (let i = 0; i < spans.length; i++) if (!longSet.has(src.items[i]) && spans[i][1] > f0 / sampleRate - 0.06 && spans[i][0] < f1 / sampleRate + 0.06) endSec = Math.max(endSec, spans[i][1]);
      winQueue.push({
        prio: () => distance(k),
        ...gateOf(endSec),
        run: async () => {
          if (job.cancelled) return;
          job.started++;
          try {
            const w0 = performance.now();
            const arr = await src.render(f0, f1, hasLong ? (item) => !longSet.has(item) : null);
            winMs += performance.now() - w0;
            job.rendered++;
            if (!job.cancelled) finish(k, arr);
          } catch (err) { fail(err); }
        },
      });
    }
    pumpWindows();
  };
  if (!hasLong) queueWindows();
  else if (prev && prev.longKey === longKey && prev.long && prev.sampleRate === sampleRate && prev.total === total) { long = prev.long; queueWindows(); }
  else {
    // The long layer: items longer than two windows are rendered whole, apart from the windows. They come in
    // bundles — items that start within one window length of each other — and a bundle renders only its own
    // span, so the cost follows what sounds, not the length of the document; a window waits only for the
    // bundles that reach it. (Items do not depend on each other; the master-bus gain is applied to each render.)
    // 긴 층: 창 둘보다 긴 항목은 창과 따로 통째로 렌더. 시작이 창 하나 길이 안에 모인 항목끼리 묶고, 묶음은 자기
    // 구간만 렌더 → 비용이 문서 길이가 아니라 소리 나는 길이를 따름. 창은 자기에게 닿는 묶음만 기다림.
    long = Array.from({ length: C }, () => new Float32Array(total));
    const sorted = [...longSet].sort((x, y) => src.span(x)[0] - src.span(y)[0]);
    const bundles = [];
    for (const item of sorted) {
      const [a, b] = src.span(item);
      let cur = bundles[bundles.length - 1];
      if (!cur || a > cur.a + windowSec || cur.set.size >= 12) { cur = { set: new Set(), a, b }; bundles.push(cur); }
      cur.set.add(item);
      cur.b = Math.max(cur.b, b);
    }
    for (const bd of bundles) {
      bd.f0 = Math.max(0, Math.floor(bd.a * sampleRate));
      bd.f1 = Math.min(total, Math.ceil((bd.b + 0.06) * sampleRate));
      bd.k0 = Math.floor(bd.f0 / Wf);
      bd.k1 = Math.min(count - 1, Math.floor(Math.max(bd.f0, bd.f1 - 1) / Wf));
      for (let k = bd.k0; k <= bd.k1; k++) needLong[k]++;
    }
    // A bundle behind a growing Modulation envelope waits for the envelope to reach its end — minutes for a
    // drone — and the first windows wait for the bundle. So it gives a first stretch early: the same items
    // rendered up to a little past Play's lead, with curves of their own (renderFresh: the hooks beyond the
    // envelope read nothing yet, and nothing of that may be kept). A curve point shapes the sound only up to
    // the next point (at most CHUNK_CURVE_SEC later), so that stretch is the sound the whole bundle gives.
    // The whole bundle then adds only what comes after the stretch.
    // 자라는 엔벨로프 뒤의 긴 묶음은 끝까지 엔벨로프를 기다림 → 앞부분(재생 리드 조금 뒤까지)을 따로 먼저 렌더.
    // 곡선의 한 점은 다음 점까지만 소리에 영향 → 앞부분은 통째 렌더와 같은 소리. 통째 렌더는 그 뒤만 더함.
    const stretchSec = opts?.stretchSec ?? CHUNK_LEAD_SEC + 2 * windowSec;
    for (const bd of bundles) {
      bd.need = horizon ? gateOf(bd.b).need : -Infinity;
      bd.kP = -1; // last window the first stretch covers / 앞부분이 덮는 마지막 창
      const kP = Math.floor(((job.from + stretchSec) * sampleRate) / Wf);
      if (!horizon || !src.renderFresh || kP < bd.k0 || kP >= bd.k1 || horizon() >= bd.need) continue;
      bd.kP = kP;
      const pf1 = (kP + 1) * Wf;
      stretches.push({ bd, endSec: pf1 / sampleRate });
      winQueue.push({
        prio: () => { let best = Infinity; for (let k = bd.k0; k <= kP; k++) { const d = distance(k); if (d < best) best = d; } return best - 0.5; },
        ...gateOf(pf1 / sampleRate + CHUNK_CURVE_SEC),
        run: async () => {
          if (job.cancelled || bd.whole) return; // the whole bundle came first / 통째 렌더가 먼저 옴
          bd.pre = true;
          job.started++;
          try {
            const w0 = performance.now();
            const part = await src.renderFresh(bd.f0, pf1, (item) => bd.set.has(item));
            winMs += performance.now() - w0;
            if (job.cancelled) return;
            job.prefixed++;
            for (let c = 0; c < C; c++) { const dst = long[c]; const add = part[c]; for (let i = 0; i < add.length; i++) dst[bd.f0 + i] += add[i]; }
            for (let k = bd.k0; k <= kP; k++) { needLong[k]--; settle1(k); }
          } catch (err) { fail(err); }
        },
      });
    }
    for (const bd of bundles) {
      winQueue.push({
        // just ahead of the first window it reaches from the playhead on (past its first stretch, if it gave one)
        // 재생 위치 이후로 처음 닿는 창 바로 앞 순서 (앞부분을 줬으면 그 뒤부터)
        prio: () => { let best = Infinity; for (let k = bd.pre ? bd.kP + 1 : bd.k0; k <= bd.k1; k++) { const d = distance(k); if (d < best) best = d; } return best - 0.5; },
        ...gateOf(bd.b),
        run: async () => {
          if (job.cancelled) return;
          job.started++;
          try {
            const w0 = performance.now();
            const part = bd.f1 > bd.f0 ? await src.render(bd.f0, bd.f1, (item) => bd.set.has(item)) : null;
            winMs += performance.now() - w0;
            if (job.cancelled) return;
            // a first stretch that has started keeps its frames and windows / 시작된 앞부분은 자기 프레임·창을 유지
            const skip = bd.pre ? (bd.kP + 1) * Wf - bd.f0 : 0;
            bd.whole = true;
            if (part) for (let c = 0; c < C; c++) { const dst = long[c]; const add = part[c]; for (let i = Math.max(0, skip); i < add.length; i++) dst[bd.f0 + i] += add[i]; }
            for (let k = skip > 0 ? bd.kP + 1 : bd.k0; k <= bd.k1; k++) { needLong[k]--; settle1(k); }
            checkWaiters();
          } catch (err) { fail(err); }
        },
      });
    }
    queueWindows();
  }

  job.whenReady = (sec) => (failed || readyFor(sec) ? Promise.resolve(!failed) : new Promise((resolve) => waiters.push({ sec, resolve })));
  job.focus = (sec) => { job.from = Math.max(0, Number(sec) || 0); };
  job.cancel = () => { if (nDone < count) fail(new Error('chunk render superseded')); };
  job.progress = () => ({ done: nDone, total: count });
  job.pace = () => (job.rendered ? winMs / job.rendered : 0); // ms per rendered window so far / 창 하나당 렌더 시간
  const winBufs = new Map();
  job.windowBuffer = (k) => {
    let b = winBufs.get(k);
    if (!b && done[k]) {
      const f0 = k * Wf;
      const f1 = Math.min(total, f0 + Wf);
      b = new AudioBuffer({ length: f1 - f0, numberOfChannels: C, sampleRate });
      for (let c = 0; c < C; c++) b.copyToChannel(final[c].subarray(f0, f1), c);
      winBufs.set(k, b);
    }
    return b || null;
  };
  job.dropWindowBuffer = (k) => { winBufs.delete(k); };
  // What the next render of this track may copy from. Without a long layer or tremolo the windows are the
  // buffer itself, so nothing is held twice. / 다음 렌더가 복사해 쓸 것 (긴 층·트레몰로가 없으면 버퍼 자체)
  // extraBytes = what keeping this costs beyond the track's own buffer / 트랙 버퍼 외에 보관에 드는 바이트
  job.keep = () => ({ sampleRate, Wf, total, keys, longKey, long, short: mixed || content ? short : Array.from({ length: C }, (_, c) => job.buffer.getChannelData(c)), extraBytes: ((mixed || content ? 1 : 0) + (long ? 1 : 0)) * C * total * 4 });
  return job;
}

/**
 * Chunked render of a Glissando clip whose time a Warp bends (track clock). Same sound as renderTimeWarped:
 * the content (the document rendered with its hooks reading real time through the map) comes from a
 * startChunkJob in windows, and is re-timed into the clip as it arrives —
 *   tape  every output frame reads two content frames, so an output window is computed as soon as the
 *         content windows it maps to are there, in any order;
 *   keep  WSOLA grains each continue the one before (modules/time-warp.js createWsola), so they run from the
 *         clip's start in order, as far as the content reaches. Play at a later cue waits for everything
 *         before it. After an edit, a grain whose content and predecessor are unchanged takes the position
 *         it had (no search), so only the grains around the edit are searched again.
 * The job has the interface of startChunkJob's (windows = output windows of the clip). It keeps the content
 * (for the next edit) next to the clip's buffer. / 시간이 휘는 글리산도 클립의 청크 렌더 (트랙 시계)
 */
function startRetimedJob(inst, sampleRate, prev, from, windowSec, tw) {
  const doc = getInstanceDoc(inst);
  const v = varispeed(inst);
  const ref = refPitchOf(inst, doc);
  const map = timeMapAt(inst, tw, ref);
  const bufMap = v === 1 ? map : { toContent: (x) => v * map.toContent(x / v) };
  const tape = tw.mode === 'tape';
  const outLen = Math.max(1, Math.ceil(clipLength(inst) * v * sampleRate));
  const reKey = hashKey(`${tw.key}|${ref}|${Number(inst.start) || 0}|${v}|${outLen}|${tw.mode}|${sampleRate}`);
  const old = prev && prev.retime === reKey ? prev : null;
  const inner = startChunkJob(inst, sampleRate, prev?.inner || null, bufMap.toContent(Math.max(0, Number(from) || 0)), windowSec, { toReal: (sec) => map.toReal(sec), key: reKey });
  if (!inner) return null;
  const x = inner.final;
  const C = inner.channels;
  const n = inner.total;
  const Wf = inner.Wf;
  const count = Math.ceil(outLen / Wf);
  const done = new Uint8Array(count);
  const ws = tape ? null : createWsola(x, bufMap, outLen, sampleRate);
  const out = tape ? Array.from({ length: C }, () => new Float32Array(outLen)) : ws.outs.map((y) => y.subarray(0, outLen));
  const job = {
    total: outLen, Wf, count, sampleRate, done, from, cancelled: false, key: null, inner, searched: 0, reused: 0,
    channels: C, final: out, onWindow: null, // the output as it arrives (final below the done windows) / 도착하는 대로의 출력
    get rendered() { return inner.rendered; },
    get copied() { return inner.copied; },
  };
  let nDone = 0;
  let failed = false;
  let innerDone = false;
  let finished = false;
  const waiters = [];
  let settle;
  job.promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  job.promise.catch(() => {});

  // content frames [lo, hi): rendered / unchanged since `prev` / 내용 프레임 구간: 렌더됨 / prev 이후 그대로
  const all = (flags, lo, hi) => {
    const a = Math.max(0, lo);
    const b = Math.min(n, hi);
    if (b <= a) return true;
    for (let k = Math.floor(a / Wf); k <= Math.floor((b - 1) / Wf); k++) if (!flags[k]) return false;
    return true;
  };
  let wsMs = 0; // time spent placing grains so far / 그레인 배치에 쓴 시간
  const readyFor = (sec) => {
    if (nDone === count) return true;
    const k0 = Math.max(0, Math.floor((sec * sampleRate) / Wf));
    const k1 = Math.min(count - 1, Math.floor(((sec + CHUNK_LEAD_SEC) * sampleRate) / Wf));
    for (let k = k0; k <= k1; k++) if (!done[k]) return false;
    if (!inner.gateReady(bufMap.toContent(sec))) return false; // long bundles behind a growing envelope / 자라는 엔벨로프 뒤의 긴 묶음
    // the rest must arrive well ahead of the playhead: content windows left + grains left / 남은 내용 창 + 남은 그레인
    const p = inner.progress();
    let need = ((p.total - p.done) * inner.pace()) / 1000 / Math.max(1, WIN_SLOTS / Math.max(1, chunkJobs));
    if (ws && ws.grains() > 0) need += ((ws.total - ws.grains()) * (wsMs / ws.grains())) / 1000;
    return need * CHUNK_MIN_SPEED <= Math.max(0, outLen / sampleRate - sec);
  };
  const checkWaiters = () => {
    for (let i = waiters.length - 1; i >= 0; i--) if (failed || readyFor(waiters[i].sec)) waiters.splice(i, 1)[0].resolve(!failed);
  };
  const fail = (err) => {
    if (failed || finished) return;
    failed = true;
    job.cancelled = true;
    envWatchers.delete(checkWaiters);
    settle.reject(err);
    checkWaiters();
  };
  if (inner.gated) envWatchers.add(checkWaiters);
  const complete = () => {
    if (finished || failed || nDone < count || !innerDone) return;
    finished = true;
    envWatchers.delete(checkWaiters);
    const buffer = new AudioBuffer({ length: outLen, numberOfChannels: C, sampleRate });
    for (let c = 0; c < C; c++) buffer.copyToChannel(out[c], c);
    job.buffer = buffer;
    settle.resolve(buffer);
  };
  const mark = (k) => { done[k] = 1; nDone++; };

  // tape: any output window whose content is there / 테이프: 내용이 준비된 출력 창부터
  const oldOut = old && old.tape && old.out && old.outLen === outLen && old.Wf === Wf ? old.out : null;
  const pumpTape = () => {
    for (let k = 0; k < count; k++) {
      if (done[k]) continue;
      const f0 = k * Wf;
      const f1 = Math.min(outLen, f0 + Wf);
      const [lo, hi] = tapeInputRange(bufMap, f0, f1, sampleRate);
      if (!all(inner.done, lo, hi)) continue;
      if (oldOut && all(inner.copiedWin, lo, hi)) { for (let c = 0; c < C; c++) out[c].set(oldOut[c].subarray(f0, f1), f0); job.reused++; }
      else resampleTapeRange(x, bufMap, out, f0, f1, sampleRate);
      mark(k);
    }
  };

  // keep: grains in order, in slices of a few milliseconds / 유지: 그레인을 순서대로, 몇 ms씩 끊어서
  const oldPos = old && !old.tape && old.pos && old.outLen === outLen && old.Wf === Wf ? old.pos : null;
  let same = true; // the grain before this one sits where it did in `prev` / 앞 그레인이 prev 때와 같은 위치
  let kNext = 0;
  let again = null;
  const channel = ws && typeof MessageChannel === 'function' ? new MessageChannel() : null;
  const later = () => {
    if (again) return;
    again = true;
    if (channel) channel.port2.postMessage(0);
    else setTimeout(pump, 0);
  };
  const flush = () => {
    const to = ws.finalTo();
    let got = false;
    while (kNext < count && Math.min(outLen, (kNext + 1) * Wf) <= to) {
      ws.normalize(Math.min(outLen, (kNext + 1) * Wf));
      mark(kNext++);
      got = true;
    }
    if (got) checkWaiters();
  };
  const pumpKeep = () => {
    const t0 = performance.now();
    let more = false;
    for (let i = 0; ; i++) {
      if ((i & 15) === 15) {
        flush();
        // while Play waits for this clip the grains come first: one long slice up to what Play needs (about
        // half a second of work for the 12 s lead); otherwise short slices, so the page stays responsive
        // 재생이 이 클립을 기다리는 동안은 그레인을 우선 (필요한 만큼 한 번에), 아니면 짧게 끊어 화면 반응을 우선
        if (performance.now() - t0 > (waiters.length ? 500 : 12)) { more = true; break; }
      }
      const need = ws.peek();
      if (!need) { ws.step(); break; }
      if (!all(inner.done, need.lo, need.hi)) break;
      const g = ws.grains();
      const known = oldPos && same && g < oldPos.length && oldPos[g] >= 0 && all(inner.copiedWin, need.lo, need.hi) ? oldPos[g] : -1;
      ws.step(known);
      same = !!oldPos && g < oldPos.length && ws.pos[g] === oldPos[g];
    }
    job.searched = ws.searched();
    wsMs += performance.now() - t0;
    flush();
    if (more) later();
  };
  function pump() {
    again = null;
    if (failed || finished || job.cancelled) return;
    const before = nDone;
    if (tape) pumpTape();
    else pumpKeep();
    if (nDone !== before) { checkWaiters(); notifySoon(); job.onWindow?.(); }
    complete();
    if (finished && channel) { channel.port1.onmessage = null; channel.port1.close(); }
  }
  if (channel) channel.port1.onmessage = pump;

  // keep needs the content from its start up to the playhead's lead, in order; the rest by distance
  // 유지 방식은 처음부터 재생 위치 앞(리드)까지의 내용이 순서대로 필요
  if (!tape) {
    inner.prio = (k) => {
      const sec = (k * Wf) / sampleRate;
      const upTo = bufMap.toContent(job.from + CHUNK_LEAD_SEC) + windowSec;
      return sec <= upTo ? k * 1e-3 : sec - upTo + 1;
    };
  }
  inner.onWindow = () => { if (tape) pump(); else later(); };
  inner.onFail = (err) => fail(err);
  inner.promise.then(() => { innerDone = true; pump(); }, () => {});
  pump();

  job.whenReady = (sec) => (failed || readyFor(sec) ? Promise.resolve(!failed) : new Promise((resolve) => waiters.push({ sec, resolve })));
  job.focus = (sec) => { job.from = Math.max(0, Number(sec) || 0); inner.focus(bufMap.toContent(job.from)); };
  job.cancel = () => { if (!finished) { fail(new Error('chunk render superseded')); inner.cancel(); if (channel) { channel.port1.onmessage = null; channel.port1.close(); } } };
  job.progress = () => { const p = inner.progress(); return { done: p.done + nDone, total: p.total + count }; };
  const winBufs = new Map();
  job.windowBuffer = (k) => {
    let b = winBufs.get(k);
    if (!b && done[k]) {
      const f0 = k * Wf;
      const f1 = Math.min(outLen, f0 + Wf);
      b = new AudioBuffer({ length: f1 - f0, numberOfChannels: C, sampleRate });
      for (let c = 0; c < C; c++) b.copyToChannel(out[c].subarray(f0, f1), c);
      winBufs.set(k, b);
    }
    return b || null;
  };
  job.dropWindowBuffer = (k) => { winBufs.delete(k); };
  job.keep = () => { const ik = inner.keep(); return { retime: reKey, inner: ik, tape, outLen, Wf, sampleRate, out: tape ? Array.from({ length: C }, (_, c) => job.buffer.getChannelData(c)) : null, pos: ws ? ws.pos : null, extraBytes: ik.extraBytes }; };
  return job;
}

/**
 * Play the clip [a, b) (context seconds) from the windows of a chunked render in flight: one source per
 * window, started on the context's frame grid so consecutive windows meet sample to sample; a window that is
 * not ready when its time comes joins late (short fade), as a clip does after a seek. / 렌더 중인 창으로 클립 재생
 */
function startWindowPlay(ctx, trk, job, a, b, begin) {
  const wp = { job, a0: Math.round(a * ctx.sampleRate), b, begin, next: 0, late: 0 };
  trk.winPlays.push(wp);
  pumpWindowPlay(ctx, trk, wp);
}

function pumpWindowPlay(ctx, trk, wp) {
  const { job } = wp;
  const sr = ctx.sampleRate;
  const now = ctx.currentTime;
  while (wp.next < job.count) {
    const k = wp.next;
    const f0 = k * job.Wf;
    const f1 = Math.min(job.total, f0 + job.Wf);
    const tS = (wp.a0 + f0) / sr;
    const tE = (wp.a0 + f1) / sr;
    if (tS >= wp.b) { wp.next = job.count; break; }
    if (tE <= Math.max(now + 0.03, wp.begin)) { wp.next++; continue; } // already over / 이미 지남
    if (tS > now + CHUNK_AHEAD_SEC) break;
    if (!job.done[k]) { if (tS < now + 0.05 && !wp.waiting) { wp.waiting = true; wp.late++; } break; }
    wp.waiting = false;
    const buffer = job.windowBuffer(k);
    const startAt = Math.max(tS, wp.begin, now + 0.02);
    const late = startAt > tS + 1e-7;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    if (late) {
      // entered inside the window (seek, or the render was late): as playSource does mid-clip / 창 중간에서 시작
      gain.gain.setValueAtTime(0, now);
      gain.gain.setValueAtTime(0, startAt);
      gain.gain.linearRampToValueAtTime(1, startAt + 0.01);
      src.start(startAt, startAt - tS);
    } else {
      const at = frameTime(wp.a0 + f0, sr);
      if (k === 0) {
        // the clip's own 3 ms start fade (playSource) / 클립 시작 페이드
        gain.gain.setValueAtTime(0, now);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(1, at + 0.003);
      }
      src.start(at);
    }
    src.connect(gain).connect(trk.cycleGate);
    if (tE > wp.b) src.stop(wp.b + 0.01);
    const rec = { src, gain, at: tS, end: Math.min(tE, wp.b), loop: false, win: wp };
    trk.cycleSrcs.push(rec);
    src.onended = () => { trk.cycleSrcs = trk.cycleSrcs.filter((x) => x !== rec); job.dropWindowBuffer(k); };
    wp.next++;
  }
  if (wp.next >= job.count) trk.winPlays = trk.winPlays.filter((x) => x !== wp);
}

async function getBuffer(ctx, inst, { from = 0 } = {}) {
  const trk = ensureTrack(ctx, inst);
  const key = docKey(inst);
  if (trk.buf.key === key && !trk.buf.pending) return trk.buf.buffer;
  if (trk.buf.pending && trk.buf.pendingKey === key) { trk.buf.chunk?.focus(from); return trk.buf.pending; }
  // a render this one replaces stops, unless a clip is still playing from its windows / 대체되는 렌더는 중단 (창 재생 중이면 유지)
  if (trk.buf.chunk && !trk.winPlays.some((wp) => wp.job === trk.buf.chunk)) trk.buf.chunk.cancel();
  trk.buf.chunk = null;
  const sampleRate = ctx.sampleRate;
  let got = key;
  let partialReady;
  const partial = new Promise((resolve) => { partialReady = resolve; });
  const job = (async () => {
    try {
      const cached = await readTrackCache(key, sampleRate);
      if (cached) return cached;
      // The state may have moved while the cache was read: the render belongs to the key of this moment.
      got = docKey(inst);
      const t0 = performance.now();
      let buffer;
      const cj = chunkable(inst) ? startChunkJob(inst, sampleRate, trk.chunkPrev, from) : null;
      if (cj) {
        cj.key = got;
        if (trk.buf.pending === job) trk.buf.chunk = cj;
        cj.whenReady(from).then((ok) => { if (ok) partialReady(true); });
        try {
          buffer = await cj.promise;
          if (trk.buf.pending === job) keepChunk(trk, cj.keep());
        } catch (err) {
          if (trk.buf.pending !== job) return null; // superseded / 대체됨
          console.warn('[Flexatone] chunked render failed, rendering the whole track:', err);
        }
      }
      if (buffer === undefined) {
        // (not counted as a whole render while it only waits for an envelope: the envelope's windows run freely)
        // 엔벨로프를 기다리는 동안은 통짜 렌더로 세지 않음 (엔벨로프 창이 자유롭게 돌도록)
        const settled = modSettled(inst);
        if (settled) await settled;
        wholeBusy++;
        try { buffer = await renderTrackBuffer(inst, sampleRate); } finally { wholeBusy--; pumpWindows(); }
      }
      renderStats.set(inst.id, { ms: performance.now() - t0, sec: buffer ? buffer.duration : 0, windows: cj ? { rendered: cj.rendered, copied: cj.copied } : null });
      if (buffer && docKey(inst) === got && !awaitsEnvelope(inst)) writeTrackCache(got, sampleRate, buffer);
      return buffer;
    } catch (err) {
      console.error('[Flexatone] manager render failed:', err);
      return null;
    }
  })();
  trk.buf.pending = job;
  trk.buf.pendingKey = key;
  trk.buf.partial = partial;
  notifySoon();
  const buffer = await job;
  if (trk.buf.pending === job) {
    trk.buf = { key: got, buffer, pending: null };
    notifySoon();
  }
  return buffer;
}

/**
 * The buffer of a clip about to play from clip second `from`: resolves when the whole buffer is there, or —
 * a chunked render of a clip that can play from windows — as soon as the audio around `from` is ready.
 * 재생할 클립의 버퍼: 전체가 준비되면, 또는 (창으로 재생 가능한 청크 렌더면) from 주변이 준비되는 대로.
 */
function bufferForPlay(ctx, inst, from) {
  const full = getBuffer(ctx, inst, { from });
  const trk = tracks.get(inst.id);
  if (!trk?.buf.pending || !playsFromWindows(inst)) return full;
  return Promise.race([full, trk.buf.chunk ? trk.buf.chunk.whenReady(from) : trk.buf.partial]);
}

const statusListeners = new Set();
let statusTimer = null;
/**
 * Listen for render progress (a render starts or ends, a window finishes); at most ~8 calls a second.
 * Kept apart from onMixerChange so progress does not redraw the Manager. Returns unsubscribe.
 * 렌더 진행 알림 구독 (초당 8회 이하). 매니저를 다시 그리지 않도록 onMixerChange와 분리.
 */
export function onRenderStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}
function notifySoon() {
  if (statusTimer !== null || !statusListeners.size) return;
  statusTimer = setTimeout(() => {
    statusTimer = null;
    for (const fn of statusListeners) { try { fn(getRenderStatus()); } catch (err) { console.error(err); } }
  }, 120);
}

/**
 * What the mixer is rendering, for a status readout (cheap: no keys are computed; listen with onRenderStatus).
 *   tracks  buffer tracks in the cycle (Warp tracks and live Risset are not rendered)
 *   ready   of those, how many have a buffer and no render in flight
 *   pending how many are rendering now; `rendering` = their ids
 *   idle    how many have no buffer yet (never played)
 *   windows { done, total } windows of the chunked renders in flight; fromWindows = tracks playing from windows
 *   memory  { bufferBytes, keptBytes, keptTracks, droppedBytes, droppedTracks, limits } track buffers, data kept
 *           for edits, and what the limits made a track give up (setChunkKeep), in bytes
 *   cache   disk cache counters { on, hits, misses, writes, failed, bytes, maxBytes }
 *   last    Map-like array [{ id, ms, sec }] = how long each track's last render took
 * 믹서가 렌더 중인 것 (상태 표시용, 키를 계산하지 않아 가벼움).
 */
export function getRenderStatus() {
  let count = 0; // tracks that render to a buffer / 버퍼로 렌더하는 트랙 수
  let ready = 0;
  let idle = 0;
  const rendering = [];
  for (const inst of listInstances()) {
    if (!inst.inCycle || !isBufferClip(inst) || inst.warp?.on) continue;
    count++;
    const trk = tracks.get(inst.id);
    if (trk?.buf.pending) rendering.push(inst.id);
    else if (trk?.buf.buffer) ready++;
    else idle++;
  }
  const windows = { done: 0, total: 0 };
  let fromWindows = 0;
  for (const trk of tracks.values()) {
    if (trk.buf.pending && trk.buf.chunk) { const p = trk.buf.chunk.progress(); windows.done += p.done; windows.total += p.total; }
    if (trk.winPlays.length) fromWindows++;
  }
  // what the tracks hold in memory: their buffers, and what is kept so an edit re-renders only its windows
  // 트랙이 메모리에 쥔 것: 버퍼, 그리고 편집 시 바뀐 창만 다시 렌더하려고 보관하는 것
  const memory = { bufferBytes: 0, keptBytes: 0, keptTracks: 0, droppedBytes: 0, droppedTracks: 0, limits: { ...chunkKeep } };
  for (const trk of tracks.values()) {
    const b = trk.buf.buffer;
    if (b) memory.bufferBytes += b.length * b.numberOfChannels * 4;
    if (trk.chunkPrev) { memory.keptBytes += trk.chunkPrev.extraBytes || 0; memory.keptTracks++; }
    else if (trk.keepWanted > 0) { memory.droppedBytes += trk.keepWanted; memory.droppedTracks++; }
  }
  return { tracks: count, ready, pending: rendering.length, idle, rendering, windows, fromWindows, memory, cache: { ...trackCache }, last: [...renderStats].map(([id, v]) => ({ id, ...v })) };
}

function playSource(ctx, trk, buffer, dest, { at, offset = 0, end = null, loop = false, fade = SWAP_FADE }) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const tape = varispeed(getInstance(trk.id));
  src.playbackRate.value = tape; // tape = varispeed / 테이프 = 속도·음고 동시 변화
  offset *= tape; // offset is in real seconds, the buffer in buffer seconds / 실제 초 → 버퍼 초
  src.loop = !!loop;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(1, at + fade);
  src.connect(gain).connect(dest);
  const off = loop ? offset % buffer.duration : Math.min(offset, buffer.duration);
  src.start(at, off);
  if (end !== null) src.stop(end + 0.01);
  return { src, gain };
}

function stopSource(s, fade = SWAP_FADE) {
  const ctx = getAudioCtx();
  if (!s || !ctx) return;
  const now = ctx.currentTime;
  try {
    s.gain.gain.cancelScheduledValues(now);
    s.gain.gain.setValueAtTime(s.gain.gain.value, now);
    s.gain.gain.linearRampToValueAtTime(0, now + Math.max(0.005, fade));
    s.src.stop(now + Math.max(0.005, fade) + 0.02);
  } catch { /* already stopped */ }
  setTimeout(() => { try { s.src.disconnect(); s.gain.disconnect(); } catch { /* ignore */ } }, (fade + 0.1) * 1000);
}

// --------------------------------------------------------------------------
// Risset engines / 리세 엔진
// --------------------------------------------------------------------------

function ensureRisset(ctx, trk) {
  if (trk.risset) return trk.risset;
  const memo = { doc: undefined, params: null };
  const getParams = () => {
    const inst = getInstance(trk.id);
    const doc = inst ? getInstanceDoc(inst) : memo.doc;
    if (doc !== memo.doc || !memo.params) {
      memo.doc = doc;
      memo.params = resolveRissetDoc(doc);
      memo.shifted = null;
    }
    // Tape: the whole spectrum moves with the (gliding) tape ratio / 테이프: 스펙트럼 전체가 이동
    const semis = Math.round(tapeSemitones(trk.rt.tape) * 1000) / 1000;
    if (!semis) return memo.params;
    if (!memo.shifted || memo.shifted.semis !== semis) memo.shifted = { semis, params: { ...memo.params, baseMidi: memo.params.baseMidi + semis } };
    return memo.shifted.params;
  };
  const bus = ctx.createGain();
  bus.connect(trk.cycleGate);
  bus.connect(trk.freeGate);
  // Shape regions mask Risset voices by pitch at the current cycle time / 사이클 시각 기준 음고 마스크
  // + Warp level / tremolo / brightness (memo cleared by syncMixer) / 곡률 음량·트레몰로·밝기 포함
  const getMask = () => {
    const pos = cycle ? getCyclePosition() : null;
    if (!pos) return null;
    if (trk.gainAt === undefined) { const inst = getInstance(trk.id); trk.gainAt = inst ? makeGainAt(inst, warpOf(inst).mod) : null; }
    const ga = trk.gainAt;
    return ga ? (hz) => ga(pos.pos, hz) : null;
  };
  // Warp tracks bend the Risset voices at the current cycle time (memo cleared by syncMixer) / 곡률 (syncMixer가 메모 초기화)
  const getWarp = () => {
    const pos = cycle ? getCyclePosition() : null;
    if (!pos) return null;
    if (trk.warpFn === undefined) trk.warpFn = warpOf(getInstance(trk.id)).fn;
    const fn = trk.warpFn;
    // tape time density also moves the pitch by r / 테이프 시간 밀도는 음고도 r배
    const r = trk.timeR && trk.timeR.mode === 'tape' ? trk.timeR.r : 1;
    const st = stepOf(getInstance(trk.id)); // the track's discretization (pitch axis), after its Warps / 트랙 이산화 (음고 축)
    if (!fn && r === 1 && !st) return null;
    return (hz) => { let m = freqToMidi(Math.max(1e-3, hz)); if (fn) m = fn(pos.pos, m); if (st) m = st(m); return midiToFreq(m) * r; };
  };
  const engine = createRissetEngine({ getParams, getMask, getWarp, getExtraTremolo: () => getInstance(trk.id)?.tremolo });
  engine.start(ctx, bus);
  trk.risset = { engine, bus };
  startTick();
  return trk.risset;
}

function stopRisset(trk) {
  if (!trk.risset) return;
  const r = trk.risset;
  trk.risset = null;
  r.engine.stop();
  setTimeout(() => { try { r.bus.disconnect(); } catch { /* ignore */ } }, 300);
}

/** Risset engines run only while their track is launched or part of a playing cycle. */
function rissetNeeded(trk) {
  const inst = getInstance(trk.id);
  if (inst && isBufferClip(inst)) return false; // a Risset take plays from a buffer / 리세 테이크는 버퍼 재생
  return !!trk.free || (!!cycle && !!inst?.inCycle);
}

function startTick() {
  if (tickTimer !== null) return;
  lastTick = performance.now();
  // setInterval (not rAF) so engines keep running in a background tab / 백그라운드 탭에서도 동작
  tickTimer = setInterval(() => {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000));
    lastTick = now;
    let any = false;
    for (const trk of tracks.values()) {
      if (!trk.risset) continue;
      any = true;
      const inst = getInstance(trk.id);
      if (inst) {
        // exponential glide in log space (tape machine spool) / 로그 공간 지수 평활
        const tg = trackRates(inst);
        const k = tg.glide > 0 ? 1 - Math.exp(-dt / (tg.glide / 3)) : 1;
        trk.rt.rate *= Math.pow(tg.rate / trk.rt.rate, k);
        trk.rt.tape *= Math.pow(tg.tape / trk.rt.tape, k);
      }
      // Warp time density: the runtime clock runs r(T) times faster during the cycle / 곡률 시간 밀도: 런타임 시계 × r(T)
      let r = 1;
      const pos = cycle ? getCyclePosition() : null;
      if (pos && inst) {
        if (trk.timeFn === undefined) { const tw = timeOf(inst); trk.timeFn = tw ? { ...tw, ref: refPitchOf(inst) } : null; }
        if (trk.timeFn) r = trk.timeFn.rate(pos.pos, trk.timeFn.ref);
        trk.timeR = trk.timeFn ? { r, mode: trk.timeFn.mode } : null;
      }
      // Discretize time axis of the track: the field moves by held time (clip time) / 트랙 이산화 시간 축: 붙잡은 시간만큼 진행
      let hr = 1;
      if (pos && inst && discretizeActive(inst.quant)) {
        const qk = JSON.stringify(inst.quant);
        if (trk.holdKey !== qk) { trk.holdKey = qk; trk.holdFn = pitchHook(inst.quant)?.time || null; }
        if (trk.holdFn && dt > 0) {
          // step by the change of the held time since the last tick (a cycle wrap = no step) / 직전 틱 이후 붙잡은 시간의 변화만큼
          const h = trk.holdFn(pos.pos - (Number(inst.start) || 0));
          hr = Number.isFinite(trk.holdPrev) && h >= trk.holdPrev ? (h - trk.holdPrev) / dt : 0;
          trk.holdPrev = h;
        }
      }
      try { trk.risset.engine.step(dt, trk.rt.rate * r, hr); } catch (err) { console.error(err); }
    }
    if (!any) { clearInterval(tickTimer); tickTimer = null; }
  }, 25);
}

// --------------------------------------------------------------------------
// Gates / 게이트
// --------------------------------------------------------------------------

function rampGate(param, to, sec) {
  const ctx = getAudioCtx();
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(to, now + Math.max(0.01, sec));
}

const REGION_RAMP = 0.012;

/** Silence the given cycle-time spans of one occurrence starting at `at`. / 구간 무음 스케줄 */
function scheduleRegionMask(param, at, spans, begin = -Infinity) {
  for (const [s0, s1] of spans) {
    const a = at + s0;
    const b = at + s1;
    if (b <= begin) continue;
    if (a < begin) { param.setValueAtTime(0, begin); param.setValueAtTime(0, b); param.linearRampToValueAtTime(1, b + REGION_RAMP); continue; }
    param.setValueAtTime(1, a);
    param.linearRampToValueAtTime(0, a + Math.min(REGION_RAMP, (b - a) / 2));
    param.setValueAtTime(0, b);
    param.linearRampToValueAtTime(1, b + REGION_RAMP);
  }
}

function scheduleGate(param, at, end, fadeIn, fadeOut, begin = -Infinity) {
  const len = end - at;
  const fi = clamp(fadeIn, 0.005, len / 2);
  const fo = clamp(fadeOut, 0.005, len / 2);
  if (at < begin) {
    // Entered mid-clip (seek): start from the gate value at `begin` / 클립 중간에서 시작
    const g = begin < at + fi ? (begin - at) / fi : begin < end - fo ? 1 : (end - begin) / fo;
    param.setValueAtTime(0, begin);
    param.linearRampToValueAtTime(clamp(g, 0, 1), begin + 0.01);
    if (begin + 0.01 < at + fi) param.linearRampToValueAtTime(1, at + fi);
    if (begin + 0.01 < end - fo) param.setValueAtTime(1, end - fo);
    param.linearRampToValueAtTime(0, end);
    return;
  }
  param.setValueAtTime(0, at);
  param.linearRampToValueAtTime(1, at + fi);
  param.setValueAtTime(1, end - fo);
  param.linearRampToValueAtTime(0, end);
}

// --------------------------------------------------------------------------
// Launch (free play) / 런치 (단독 반복)
// --------------------------------------------------------------------------

/** Length a Risset stack member is baked for: its clip length, else its own bake length. / 스택 멤버 리세의 굽는 길이 */
export function stackBakedLength(inst, doc = getInstanceDoc(inst)) {
  const own = Number(inst?.length);
  const p = resolveParams(inst, doc);
  return clamp(own > 0 ? own : Number(p.bakeSec) || DEFAULT_RISSET_CLIP, 1, 180);
}
const stackBakeMemo = new Map(); // instance id → { key, buffer } / 구운 버퍼 캐시
async function stackBakedRisset(ctx, inst) {
  const doc = getInstanceDoc(inst);
  const L = stackBakedLength(inst, doc);
  const r = trackRates(inst);
  const params = shiftRissetPitch(resolveParams(inst, doc), r.tape);
  const key = `${ctx.sampleRate}|${L}|${r.rate}|${r.tape}|${JSON.stringify(params)}`;
  const hit = stackBakeMemo.get(inst.id);
  if (hit?.key === key) return hit.buffer;
  const buffer = await renderRissetBuffer({ seconds: L, params, sampleRate: ctx.sampleRate, outputStage: false, timeScale: r.rate });
  stackBakeMemo.set(inst.id, { key, buffer });
  return buffer;
}

export function isLaunched(id) {
  return !!tracks.get(id)?.free;
}

/** Launch / stop one track (loops by itself). Resolves false when it has nothing to play. */
export async function toggleLaunch(id) {
  touchKeys();
  const trk0 = tracks.get(id);
  if (trk0?.free) { stopFree(trk0); notify(); return false; }
  const inst = getInstance(id);
  if (!inst || inst.warp?.on) return false; // a Warp track has nothing to play / 곡률 트랙은 재생할 소리가 없음
  const ctx = await ensureAudioCtx();
  const trk = ensureTrack(ctx, inst);
  if (isStackBaked(inst) && !inst.take?.on) {
    // Risset as a stack member: locked to its baked form — one deterministic offline bake of its length,
    // played as a clip (no live field). / 스택 멤버인 리세: 구운 형태로 잠금 — 길이만큼 한 번 구워 클립으로 재생
    const buffer = await stackBakedRisset(ctx, inst);
    if (!buffer || buffer.duration < 0.02) { notify(); return false; }
    if (trk.free) return true;
    const at = ctx.currentTime + 0.02;
    trk.free = { ...playSource(ctx, trk, buffer, trk.freeGate, { at, loop: true }), t0: at };
  } else if (!isBufferClip(inst)) {
    ensureRisset(ctx, trk);
    trk.free = { risset: true };
  } else {
    const buffer = await getBuffer(ctx, inst);
    if (!buffer || buffer.duration < 0.02) { notify(); return false; }
    if (trk.free) return true; // launched meanwhile / 그 사이 시작됨
    const at = ctx.currentTime + 0.02;
    trk.free = { ...playSource(ctx, trk, buffer, trk.freeGate, { at, loop: true }), t0: at };
  }
  rampGate(trk.freeGate.gain, 1, inst.fadeIn || 0.01);
  notify();
  return true;
}

function stopFree(trk, immediate = false) {
  if (!trk.free) return;
  const inst = getInstance(trk.id);
  const fade = immediate ? 0.02 : Math.max(0.02, inst?.fadeOut || 0.03);
  const f = trk.free;
  trk.free = null;
  if (getAudioCtx()) rampGate(trk.freeGate.gain, 0, fade);
  if (f.src) setTimeout(() => stopSource(f, 0.01), fade * 1000);
  if (!rissetNeeded(trk)) setTimeout(() => { if (!rissetNeeded(trk)) stopRisset(trk); }, fade * 1000 + 30);
}

// --------------------------------------------------------------------------
// Cycle / 사이클
// --------------------------------------------------------------------------

export function isCyclePlaying() {
  return !!cycle;
}

/** { pos, len, index } of the playing cycle, or null. / 재생 중 사이클 위치 */
export function getCyclePosition() {
  const ctx = getAudioCtx();
  if (!cycle || !ctx) return null;
  const now = ctx.currentTime;
  let cur = cycle.occ[0];
  for (const o of cycle.occ) if (o.at <= now) cur = o;
  return { pos: clamp(now - cur.at, 0, cur.len), len: cur.len, index: cur.index };
}

/** Cue = where the cycle starts playing (and where the playhead rests when stopped). / 큐 위치 */
export function getCycleCue() {
  const C = cycleLength();
  return C > 0 && cue < C ? cue : 0;
}

export function setCycleCue(sec) {
  const C = cycleLength();
  cue = clamp(Number(sec) || 0, 0, Math.max(0, C - 0.01));
  notify();
}

/**
 * Move the cycle playhead: sets the cue and, while the cycle plays, jumps there (restart from `sec`).
 * 플레이헤드 이동: 큐를 옮기고, 재생 중이면 그 위치에서 다시 재생.
 */
export async function seekCycle(sec) {
  setCycleCue(sec);
  if (!cycle) return true;
  stopCycle();
  return startCycle();
}

async function prepareBuffers(ctx) {
  // Sidechain / peak sources first. Play does not wait for whole envelopes: one that only feeds level
  // followers is read while it grows, and the renders behind it wait window by window (startChunkJob) or, in
  // one go, for its end (modSettled). Takes, Space tracks and live Risset wait for every envelope, as before.
  // 사이드체인·피크 출처 먼저. 레벨 팔로워만 먹이는 엔벨로프는 자라는 동안 읽고, 렌더가 창 단위로 뒤따름. 테이크·스페이스·라이브 리세는 전부 기다림.
  const envAll = ensureModEnvelopes({ notify: false });
  await ensureModEnvelopes({ notify: false, usable: true });
  const jobs = [];
  const from = getCycleCue();
  for (const inst of listInstances()) {
    if (!inst.inCycle || inst.warp?.on) continue;
    if (!isBufferClip(inst)) { if (modSettled(inst)) jobs.push(envAll); continue; }
    const play = () => bufferForPlay(ctx, inst, Math.max(0, from - (Number(inst.start) || 0)));
    jobs.push(inst.studio === 'space' || inst.take?.on ? envAll.then(play) : play());
  }
  await Promise.all(jobs);
}

/**
 * Schedule one pass of the cycle that starts at ctx time `at`. `begin` (≥ at) is when sound may
 * actually start — after a seek the pass started in the past and clips are entered mid-way.
 * 사이클 1회 스케줄. 탐색 후에는 `at`이 과거이고 `begin`부터 클립 중간에서 시작.
 */
function scheduleOccurrence(ctx, at, begin = at) {
  const instances = listInstances();
  const len = cycleLength(instances);
  const index = cycle.occ.length ? cycle.occ[cycle.occ.length - 1].index + 1 : 0;
  for (const inst of instances) {
    if (!inst.inCycle || inst.warp?.on) continue; // Warp tracks are silent / 곡률 트랙은 무음
    const L = clipLength(inst);
    if (L < 0.02) continue;
    const trk = ensureTrack(ctx, inst);
    const a = at + (Number(inst.start) || 0);
    const b = a + L;
    if (b <= begin + 0.01) continue; // already over (seek) / 이미 지난 클립
    if (!isBufferClip(inst)) {
      ensureRisset(ctx, trk);
    } else {
      // A chunked render still in flight: the clip plays from its windows / 청크 렌더가 진행 중이면 창으로 재생
      const cj = trk.buf.pending && trk.buf.chunk && playsFromWindows(inst) ? trk.buf.chunk : null;
      if (cj) {
        startWindowPlay(ctx, trk, cj, a, b, begin);
        scheduleGate(trk.cycleGate.gain, a, b, inst.fadeIn || 0, inst.fadeOut || 0, begin);
        scheduleRegionMask(trk.regionGate.gain, at, silencedSpans(inst.id, listRegions(), len), begin);
        continue;
      }
      const buffer = trk.buf.buffer;
      if (!buffer || buffer.duration < 0.02) continue;
      const late = a < begin;
      const s = playSource(ctx, trk, buffer, trk.cycleGate, { at: late ? begin : a, offset: late ? begin - a : 0, end: b, loop: !!inst.loop, fade: late ? 0.01 : 0.003 });
      const rec = { ...s, at: a, end: b, loop: !!inst.loop };
      trk.cycleSrcs.push(rec);
      s.src.onended = () => { trk.cycleSrcs = trk.cycleSrcs.filter((x) => x !== rec); };
    }
    scheduleGate(trk.cycleGate.gain, a, b, inst.fadeIn || 0, inst.fadeOut || 0, begin);
    scheduleRegionMask(trk.regionGate.gain, at, silencedSpans(inst.id, listRegions(), len), begin);
  }
  cycle.occ.push({ at, len, index });
  if (cycle.occ.length > 4) cycle.occ.shift();
  cycle.nextAt = at + len;
}

function lookahead() {
  const ctx = getAudioCtx();
  if (!cycle || !ctx) return;
  const now = ctx.currentTime;
  for (const trk of tracks.values()) for (const wp of [...trk.winPlays]) pumpWindowPlay(ctx, trk, wp);
  if (appState.manager?.cycleLoop) {
    if (cycle.nextAt - now < LOOKAHEAD_SEC) scheduleOccurrence(ctx, cycle.nextAt);
  } else if (now > cycle.nextAt + 0.05) {
    stopCycle();
  }
}

/** Play the cycle from the cue (playhead). Resolves false when no clip is in the cycle. / 큐 위치부터 사이클 재생 */
export async function startCycle() {
  if (cycle) return true;
  touchKeys();
  if (!listInstances().some((i) => i.inCycle && clipLength(i) >= 0.02)) return false;
  const ctx = await ensureAudioCtx();
  await prepareBuffers(ctx);
  if (cycle) return true;
  const begin = ctx.currentTime + LEAD_SEC;
  const from = getCycleCue();
  cycle = { t0: begin - from, nextAt: 0, occ: [], timer: null };
  scheduleOccurrence(ctx, cycle.t0, begin);
  cycle.timer = setInterval(lookahead, 50);
  notify();
  return true;
}

export function stopCycle() {
  const c = cycle;
  if (!c) return;
  cycle = null;
  clearInterval(c.timer);
  const ctx = getAudioCtx();
  for (const trk of tracks.values()) {
    if (ctx) {
      rampGate(trk.cycleGate.gain, 0, 0.04);
      trk.regionGate.gain.cancelScheduledValues(ctx.currentTime);
      trk.regionGate.gain.setValueAtTime(1, ctx.currentTime + 0.05);
    }
    trk.cycleSrcs.forEach((s) => stopSource(s, 0.04));
    trk.cycleSrcs = [];
    trk.winPlays = [];
    if (!rissetNeeded(trk)) setTimeout(() => { if (!rissetNeeded(trk)) stopRisset(trk); }, 80);
  }
  notify();
}

export async function toggleCycle() {
  if (cycle) { stopCycle(); return false; }
  return startCycle();
}

/** Stop everything the Manager plays (Esc, project load). / 매니저 전체 정지 */
export function stopAllManager() {
  stopCycle();
  for (const trk of tracks.values()) stopFree(trk, true);
  notify();
}

/** Number of tracks currently sounding (launched or in a playing cycle). */
export function activeTrackCount() {
  let n = 0;
  for (const inst of listInstances()) {
    const trk = tracks.get(inst.id);
    if (inst.warp?.on) continue;
    if (trk?.free || (cycle && inst.inCycle)) n++;
  }
  return n;
}

// --------------------------------------------------------------------------
// State sync / 상태 동기화
// --------------------------------------------------------------------------

/**
 * Apply state to the audio graph: remove deleted tracks, update faders, and (debounced)
 * re-render + hot-swap edited Glissando / Field documents. Call after every state change.
 * 상태 → 오디오 그래프 반영 (삭제·페이더, 편집된 문서는 지연 재렌더링 후 핫스왑).
 */
export function syncMixer() {
  touchKeys();
  viewWarp = undefined;
  viewTime = undefined;
  for (const trk of tracks.values()) { trk.warpFn = undefined; trk.gainAt = undefined; trk.timeFn = undefined; }
  const ctx = getAudioCtx();
  if (!ctx) return;
  const ids = new Set(listInstances().map((i) => i.id));
  for (const trk of [...tracks.values()]) if (!ids.has(trk.id)) disposeTrack(trk);
  for (const inst of listInstances()) {
    const trk = tracks.get(inst.id);
    if (trk) {
      trk.trackGain.gain.setTargetAtTime(trackTarget(inst), ctx.currentTime, 0.01);
      // Tape: glide the sources' playbackRate, no re-render / 테이프: 재생 속도만 미끄러뜨림
      const tg = trackRates(inst);
      const tau = Math.max(0.005, tg.glide / 3);
      const vs = varispeed(inst);
      for (const src of [trk.free?.src, ...trk.cycleSrcs.map((x) => x.src)]) if (src) src.playbackRate.setTargetAtTime(vs, ctx.currentTime, tau);
    }
  }
  clearTimeout(syncTimer);
  syncTimer = setTimeout(refreshBuffers, 250);
}

async function refreshBuffers() {
  const ctx = getAudioCtx();
  if (!ctx) return;
  for (const inst of listInstances()) {
    if (!isBufferClip(inst) || inst.warp?.on) continue;
    const trk = tracks.get(inst.id);
    if (!trk) continue;
    const playing = trk.free || trk.cycleSrcs.length || (cycle && inst.inCycle);
    const key = docKey(inst);
    if (!playing || trk.buf.key === key) continue;
    // this very version is already playing from its windows: nothing to swap / 이 버전이 이미 창으로 재생 중
    if (trk.buf.pending && trk.buf.pendingKey === key && trk.winPlays.some((wp) => wp.job === trk.buf.chunk)) continue;
    const buffer = await getBuffer(ctx, inst);
    if (!buffer) continue;
    hotSwap(ctx, trk, buffer);
  }
}

/** Replace the buffer under playing sources at the same position. / 같은 위치에서 버퍼 교체 */
function hotSwap(ctx, trk, buffer) {
  const now = ctx.currentTime + 0.01;
  if (trk.free?.src) {
    const old = trk.free;
    const pos = now - old.t0;
    const tape = varispeed(getInstance(trk.id));
    trk.free = { ...playSource(ctx, trk, buffer, trk.freeGate, { at: now, offset: pos, loop: true }), t0: now - (pos % (buffer.duration / tape)) };
    stopSource(old);
  }
  const next = [];
  // Clips playing from windows (of the version this buffer replaces) go on as one source of the new buffer
  // 창으로 재생 중이던 클립은 새 버퍼의 소스 하나로 이어감
  for (const wp of trk.winPlays) {
    if (wp.b <= now) continue;
    const a = wp.a0 / ctx.sampleRate;
    const s = a > now ? playSource(ctx, trk, buffer, trk.cycleGate, { at: a, end: wp.b, loop: false, fade: 0.003 }) : playSource(ctx, trk, buffer, trk.cycleGate, { at: now, offset: now - a, end: wp.b, loop: false });
    next.push({ ...s, at: a, end: wp.b, loop: false });
  }
  trk.winPlays = [];
  for (const rec of trk.cycleSrcs) {
    if (rec.win) { stopSource(rec); continue; }
    if (rec.end <= now) continue;
    if (rec.at > now) {
      // not started yet: restart at the same time with the new buffer / 아직 시작 전: 새 버퍼로 교체
      stopSource(rec, 0.002);
      const s = playSource(ctx, trk, buffer, trk.cycleGate, { at: rec.at, end: rec.end, loop: rec.loop, fade: 0.003 });
      next.push({ ...s, at: rec.at, end: rec.end, loop: rec.loop });
      continue;
    }
    const pos = now - rec.at;
    if (!rec.loop && pos >= buffer.duration) { next.push(rec); continue; }
    const s = playSource(ctx, trk, buffer, trk.cycleGate, { at: now, offset: pos, end: rec.end, loop: rec.loop });
    stopSource(rec);
    next.push({ ...s, at: rec.at, end: rec.end, loop: rec.loop });
  }
  trk.cycleSrcs = next;
}

// --------------------------------------------------------------------------
// Meters / 미터
// --------------------------------------------------------------------------

/** Peak level of a track in dBFS (−Infinity when silent or not created). / 트랙 피크 */
export function trackPeakDb(id) {
  const trk = tracks.get(id);
  if (!trk) return -Infinity;
  trk.analyser.getFloatTimeDomainData(trk.scope);
  let peak = 0;
  for (let i = 0; i < trk.scope.length; i++) { const a = Math.abs(trk.scope[i]); if (a > peak) peak = a; }
  return peak > 1e-6 ? 20 * Math.log10(peak) : -Infinity;
}

/**
 * Live Risset state of a track for the Master View: { params, runtime } while its engine runs,
 * else null. / 실행 중인 리세 엔진의 파라미터·런타임 (마스터 뷰용)
 */
export function getRissetLive(id) {
  const trk = tracks.get(id);
  if (!trk?.risset) return null;
  const inst = getInstance(id);
  return { params: resolveParams(inst), runtime: trk.risset.engine.runtime };
}

/** Is a track sounding right now (launched, or its clip is under the cycle playhead)? */
export function isTrackActive(id) {
  const trk = tracks.get(id);
  if (!trk) return false;
  if (trk.free) return true;
  const inst = getInstance(id);
  const pos = getCyclePosition();
  if (!pos || !inst?.inCycle) return false;
  const a = Number(inst.start) || 0;
  return pos.pos >= a && pos.pos < a + clipLength(inst);
}

// --------------------------------------------------------------------------
// Offline cycle export / 사이클 오프라인 내보내기
// --------------------------------------------------------------------------

/**
 * Render one cycle (every audible instance in the cycle, with faders and fades) through the
 * output stage at 48 kHz and download it. / 사이클 1회를 48 kHz로 렌더링해 다운로드
 */
export async function exportCycleWav({ download = true, only = null, outputStage = true } = {}) {
  // only: ids of the tracks to render (track export: one track at a time, same cycle length so the files line up)
  // outputStage false: straight to the destination (no output fader / limiter) / only = 렌더할 트랙 id (트랙 따로 내보내기)
  touchKeys();
  const keep = only ? new Set(only) : null;
  const instances = listInstances().filter((i) => i.inCycle && isInstanceAudible(i) && clipLength(i) >= 0.02 && (!keep || keep.has(i.id)));
  if (!instances.length) return { ok: false, message: t('toast.noAudio') };
  const sr = EXPORT_SAMPLE_RATE;
  // Tracks render side by side (each OfflineAudioContext renders on its own thread). Only the tracks whose
  // sound may depend on a Modulation envelope wait for the envelopes; the others start at once, while the
  // envelopes render. / 트랙을 병렬 렌더. 엔벨로프에 의존할 수 있는 트랙만 엔벨로프를 기다리고, 나머지는 바로 시작.
  const envJob = instances.some(waitsForEnvelopes) ? ensureModEnvelopes({ notify: false }) : null;
  const C = cycleLength(listInstances());
  const slot = exportSlots();
  const jobs = instances.map((inst) => (envJob && waitsForEnvelopes(inst) ? envJob.then(() => slot(() => renderExportPart(inst, sr))) : slot(() => renderExportPart(inst, sr))));
  const parts = (await Promise.all(jobs)).filter(Boolean);
  if (!parts.length) return { ok: false, message: t('toast.noAudio') };
  return mixExportParts(parts, C, sr, { download, outputStage });
}

/** At most `n` export renders at a time: slot(fn) runs fn when one is free. / 동시 렌더 수 제한 */
function exportSlots(n = Math.max(2, Math.min(6, (globalThis.navigator?.hardwareConcurrency || 4) - 2))) {
  let free = n;
  const waiting = [];
  return async (fn) => {
    while (free <= 0) await new Promise((r) => waiting.push(r));
    free--;
    try { return await fn(); } finally { free++; waiting.shift()?.(); }
  };
}

/** One track of the cycle export: { inst, buffer, L, tape } or null. / 사이클 내보내기의 트랙 하나 */
async function renderExportPart(inst, sr) {
  const L = clipLength(inst);
  const doc = getInstanceDoc(inst);
  let buffer = null;
  const ampMask = renderGain(inst);
  const pitchWarp = renderWarp(inst);
  const { rate, tape } = trackRates(inst);
  if (isBufferClip(inst)) buffer = (await trackBufferCached(inst, sr)).buffer; // the playing buffer or the disk cache when they match / 재생 중 버퍼·디스크 캐시 재사용
  else {
    const tw = timeOf(inst);
    if (!tw) buffer = await renderRissetBuffer({ seconds: Math.min(180, Math.max(1, Math.ceil(L))), params: shiftRissetPitch(resolveParams(inst, doc), tape), sampleRate: sr, outputStage: false, ampMask, pitchWarp, timeScale: rate, extraTremolo: inst.tremolo?.on ? inst.tremolo : null });
    else {
      // Warp time density: render the content the clip reaches, then re-time it / 곡률 시간 밀도: 닿는 내용만큼 렌더 후 재시간
      const map = trackMap(inst, tw, doc);
      const start = Number(inst.start) || 0;
      const content = await renderRissetBuffer({ seconds: Math.min(180, Math.max(1, Math.ceil(map.toContent(L) + 0.1))), params: shiftRissetPitch(resolveParams(inst, doc), tape), sampleRate: sr, outputStage: false, ampMask: renderGain(inst, start, map.toReal), pitchWarp: renderWarp(inst, start, map.toReal), timeScale: rate, extraTremolo: inst.tremolo?.on ? inst.tremolo : null });
      const outLen = Math.ceil(L * sr);
      const arr = retimeArrays(Array.from({ length: content.numberOfChannels }, (_, c) => content.getChannelData(c)), map, 1, outLen, sr, tw.mode);
      buffer = new AudioBuffer({ length: outLen, numberOfChannels: arr.length, sampleRate: sr });
      arr.forEach((x, c) => buffer.getChannelData(c).set(x));
    }
  }
  return buffer ? { inst, buffer, L, tape: isBufferClip(inst) ? varispeed(inst) : 1 } : null;
}

/** Mix the rendered tracks of one cycle (gates, faders, ranges, Space Master) and encode. / 렌더된 트랙 믹스 */
async function mixExportParts(parts, C, sr, { download, outputStage }) {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(2, Math.ceil(C * sr), sr);
  const out = outputStage ? createOfflineOutput(ctx) : ctx.destination;
  for (const { inst, buffer, L, tape } of parts) {
    const a = Number(inst.start) || 0;
    const b = a + L;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = tape; // tape mode / varispeed / 테이프 모드
    src.loop = isBufferClip(inst) && !!inst.loop;
    const g = ctx.createGain();
    g.gain.value = 0;
    scheduleGate(g.gain, a, b, inst.fadeIn || 0, inst.fadeOut || 0);
    const fader = ctx.createGain();
    fader.gain.value = dbToAmp(inst.gainDb || 0);
    const mask = ctx.createGain();
    mask.gain.value = 1;
    scheduleRegionMask(mask.gain, 0, silencedSpans(inst.id, listRegions(), C));
    src.connect(g).connect(mask).connect(fader);
    if (!offlineTrackRouter || !offlineTrackRouter(ctx, inst.id, fader, out, C)) fader.connect(out); // Space Master in the export / 내보내기의 스페이스 마스터
    src.start(a);
    src.stop(b);
  }
  const rendered = await ctx.startRendering();
  const wav = encodeWav(rendered);
  const filename = `Flexatone_Cycle_${parts.length}ch_T${C.toFixed(2)}s.wav`;
  if (download) triggerDownload(new Blob([wav], { type: 'audio/wav' }), filename);
  return { ok: true, filename, bytes: wav.byteLength, buffer: rendered, message: t('toast.wavDone', filename) };
}

// --------------------------------------------------------------------------
// Track output router (audio/space-master.js): a module may take the output of a track (after its
// fader and meter) instead of the output bus. `router(ctx, id, node)` returns true when it connected
// the node itself; it is called with (null, id, null) when a track is disposed. With no router, or a
// router that answers false, the graph is exactly as before.
// 트랙 출력 라우터: 다른 모듈이 트랙 출력(페이더·미터 뒤)을 출력 버스 대신 받을 수 있음. 라우터가 없거나 false면 그래프는 이전과 동일.
// --------------------------------------------------------------------------
let trackRouter = null;
let offlineTrackRouter = null;
export function setTrackRouter(fn, offlineFn = null) {
  trackRouter = fn;
  offlineTrackRouter = offlineFn;
  rerouteTracks();
}
/** Connect every existing track again (the router's answer may have changed). / 모든 트랙 다시 연결 */
export function rerouteTracks() {
  for (const trk of tracks.values()) {
    const ctx = trk.analyser.context;
    try { trk.analyser.disconnect(); } catch { /* not connected */ }
    if (!trackRouter || !trackRouter(ctx, trk.id, trk.analyser)) trk.analyser.connect(getOutputBus(ctx));
  }
}

/**
 * Internals other audio modules may call (audio/instance-render.js renders an instance as its track
 * sounds for studios that import it as a source). / 다른 오디오 모듈용 내부 함수 (인스턴스를 음원으로 쓰는 스튜디오용)
 */
export const instanceRenderApi = { renderHeard, docKey, renderTrackBuffer, startChunkJob, chunkable };

// The code stamp of the disk cache is worked out shortly after load, off the path of the first Play. / 코드 스탬프는 로드 직후 미리 계산
if (typeof fetch === 'function' && typeof setTimeout === 'function') setTimeout(() => { if (trackCache.on) codeStamp(); }, 2500);

// Modulation matrix sources read the mixer through these hooks (no circular import). / 모듈레이션 출처용 훅
configureModSources({
  clipLength,
  plainLength,
  soundKey: (inst) => sourceSoundKey(inst, getInstanceDoc(inst)),
  heardKey: (inst) => docKey(inst),
  renderHeard: (inst, sampleRate, L) => renderHeard(inst, getInstanceDoc(inst), sampleRate, L),
  // disk name of a Modulation envelope: follows the track cache switch and the code stamp / 엔벨로프의 디스크 이름
  envCacheName: async (key) => {
    if (!trackCache.on) return null;
    const stamp = await codeStamp();
    return stamp === 'x' ? null : `${await sha256Hex(`env|${stamp}|${key}`)}.f32`;
  },
  onReady: () => { syncMixer(); notify(); },
  heardWindows: (inst, sampleRate, L) => heardWindows(inst, sampleRate, L),
  onEnvProgress: () => { pumpWindows(); for (const fn of [...envWatchers]) fn(); },
});

// --------------------------------------------------------------------------
// Self-checks / 자가진단
// --------------------------------------------------------------------------

/** An instance-shaped Glissando track that lives outside the project (its document rides along as ctxDoc). */
function checkTrack(voices, over = {}) {
  return { id: '\u0000render-check', studio: 'glissando', name: 'check', start: 0, length: null, loop: false, inCycle: true, gainDb: 0, fadeIn: 0, fadeOut: 0, tempo: null, tremolo: null, warp: null, take: null, ctxDoc: { voices, activeVoiceId: null, params: null }, ...over };
}

function checkVoices() {
  // joined pairs, a glide, overlaps, starts on and off the frame grid, one chain longer than two windows
  // 이어진 쌍·글라이드·겹침·프레임 격자 위/밖의 시작·창 둘보다 긴 체인
  const v = (i, startTime, duration, f0Midi, f1Midi, over = {}) => createDefaultVoice(i, { id: `v_chk${i}`, startTime, duration, f0Midi, f1Midi, f0Hz: midiToFreq(f0Midi), f1Hz: midiToFreq(f1Midi), baseGain: 0.5, ...over });
  return [
    v(0, 0.1, 0.9, 57, 64),
    v(1, 1.0, 0.75, 64, 60),
    v(2, 1.75, 1.3, 60, 60, { timbre: { sine: 0.4, tri: 0.3, saw: 0.3, sqr: 0, rich: 0.1 } }),
    v(3, 0.6180339, 2.7182818, 69, 81, { baseGain: 0.3 }),
    v(4, 2.5, 3.2, 45, 52, { baseGain: 0.4 }),
    v(5, 4.001, 0.5, 72, 72),
    v(6, 4.501, 1.2, 72, 76),
    v(7, 5.95, 0.04, 84, 84),
  ];
}

function measureAbs(buf) {
  let m = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) { const x = buf.getChannelData(c); for (let i = 0; i < x.length; i++) { const e = Math.abs(x[i]); if (e > m) m = e; } }
  return m;
}

function maxDiff(a, b) {
  if (!a || !b || a.length !== b.length || a.numberOfChannels !== b.numberOfChannels) return Infinity;
  let m = 0;
  for (let c = 0; c < a.numberOfChannels; c++) {
    const x = a.getChannelData(c);
    const y = b.getChannelData(c);
    for (let i = 0; i < x.length; i++) { const e = Math.abs(x[i] - y[i]); if (e > m) m = e; }
  }
  return m;
}

registerSelfCheck('Render keys: short, stable across loads (morph-node ids), a sound edit changes the key, memo follows dispatch', (a) => {
  const voices = checkVoices();
  const k0 = docKey(checkTrack(voices), { voices });
  a.ok(typeof k0 === 'string' && k0.length < 40, `key is a short hash (${k0.length} chars)`);
  a.equal(docKey(checkTrack(voices), { voices: JSON.parse(JSON.stringify(voices)) }), k0, 'same content → same key');
  const reId = JSON.parse(JSON.stringify(voices));
  for (const x of reId) for (const n of x.morphNodes || []) n.id = `mn_${Math.random().toString(36).slice(2, 8)}`;
  a.equal(docKey(checkTrack(voices), { voices: reId }), k0, 'new morph-node ids (a reload) → same key');
  const edited = JSON.parse(JSON.stringify(voices));
  edited[3].f1Hz *= 1.06;
  a.ok(docKey(checkTrack(voices), { voices: edited }) !== k0, 'a pitch edit changes the key');
  a.ok(docKey(checkTrack(voices), { voices, params: { voiceMod: { on: true, depth: 0.2 } } }) !== k0, 'per-voice modulation is part of the key');
  a.ok(docKey(checkTrack(voices, { tremolo: { on: true, rate: 5, depth: 0.5 } }), { voices }) !== k0, 'track tremolo is part of the key');
  a.ok(hashKey('a') !== hashKey('b') && hashKey('ab') === hashKey('ab'), 'hashKey');
  // memo: a real instance's key is reused inside one run and dropped when the state is dispatched to
  withIsolatedState(() => {
    const inst = listInstances().find((i) => i.studio === 'glissando' && !i.take?.on);
    if (!inst) { a.ok(true, 'no Glissando track — memo not checked'); return; }
    touchKeys();
    const k1 = docKey(inst);
    a.ok(keyMemo.size > 0 && docKey(inst) === k1, 'memoized within a run');
    const before = keyEpoch;
    touchKeys();
    a.ok(keyEpoch > before && keyMemo.size === 0, 'entry points drop the memo');
    a.equal(docKey(inst), k1, 'unchanged state → same key after the memo is dropped');
  });
}, { group: 'audio' });

registerSelfCheck('Track cache: buffer ↔ bytes is exact (silence trimmed), wrong format / sample rate is refused, disk round trip', async (a) => {
  if (typeof globalThis.AudioBuffer !== 'function') { a.ok(true, 'Web Audio unavailable — skipped'); return; }
  const sr = 24000;
  const buf = new AudioBuffer({ length: 3000, numberOfChannels: 2, sampleRate: sr });
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 400 + 50 * c; i < 2100; i++) d[i] = Math.sin(i * 0.013 * (c + 1)) * 0.7; }
  const bytes = packTrackBuffer(buf);
  a.ok(bytes.byteLength < 32 + 4 * 2 * 3000, `leading / trailing silence is not stored (${bytes.byteLength} bytes)`);
  const back = unpackTrackBuffer(bytes, sr);
  a.ok(back && maxDiff(buf, back) === 0, 'round trip is sample-exact');
  a.equal(unpackTrackBuffer(bytes, 48000), null, 'another sample rate is refused');
  a.equal(unpackTrackBuffer(bytes.slice(0, bytes.byteLength - 4), sr), null, 'a truncated file is refused');
  a.equal(unpackTrackBuffer(new ArrayBuffer(64), sr), null, 'foreign bytes are refused');
  const empty = unpackTrackBuffer(packTrackBuffer(new AudioBuffer({ length: 100, numberOfChannels: 1, sampleRate: sr })), sr);
  a.ok(empty && empty.length === 100, 'a silent buffer keeps its length');
  // disk (skipped where the browser has no private file system) / 디스크 (OPFS 없는 환경은 건너뜀)
  const name = `${TRACK_CACHE_DIR}/selfcheck.f32`;
  if (!(await cacheWrite(name, bytes))) { a.ok(true, 'no OPFS here — disk round trip skipped'); return; }
  const read = await cacheRead(name);
  a.ok(read && maxDiff(buf, unpackTrackBuffer(read, sr)) === 0, 'disk round trip is sample-exact');
  a.ok(await cacheRemove(name), 'removed');
  a.equal(await cacheRead(name), null, 'a missing file reads as "not cached"');
}, { group: 'audio' });

registerSelfCheck('Chunked render = whole-track render (window seams, long-chain layer, tremolo); an edit re-renders only the windows it touches', async (a) => {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline || typeof globalThis.AudioBuffer !== 'function') { a.ok(true, 'Web Audio unavailable — skipped'); return; }
  const sr = 24000;
  // float rounding; where the browser's reading of the bus curve is not the one audio-engine.js knows
  // (busCurveReader: not Chromium), its own rounding of that curve is added
  const TOL = (await busCurveReader()).exact ? 2e-6 : 5e-3;
  const was = { ...chunking };
  chunking.on = true;
  try {
    for (const [label, over] of [['plain', {}], ['track tremolo', { tremolo: { on: true, rate: 6, depth: 0.6 } }]]) {
      const voices = checkVoices();
      const inst = checkTrack(voices, over);
      if (!chunkable(inst)) { a.ok(true, `${label}: a Warp aimed at every track bends time here — skipped`); continue; }
      const whole = await renderTrackBuffer(inst, sr);
      const job = startChunkJob(inst, sr, null, 0, 1);
      a.ok(job && job.count === 6, `${label}: 6 windows of 1 s (${job?.count})`);
      const chunked = await job.promise;
      const d = maxDiff(whole, chunked);
      a.ok(d <= TOL, `${label}: chunked = whole within ${TOL} (max difference ${d.toExponential(2)})`);
      a.equal(job.rendered, 6, `${label}: every window rendered once`);
      // seams: the samples on both sides of every window boundary / 창 경계 양쪽 샘플
      let seam = 0;
      for (let k = 1; k < job.count; k++) for (let i = k * job.Wf - 2; i < k * job.Wf + 2; i++) seam = Math.max(seam, Math.abs(whole.getChannelData(0)[i] - chunked.getChannelData(0)[i]));
      a.ok(seam <= TOL, `${label}: window seams equal (${seam.toExponential(2)})`);
      // a finished window as its own buffer = the same samples / 창 버퍼 = 같은 샘플
      const wb = job.windowBuffer(2);
      let wd = 0;
      for (let i = 0; i < wb.length; i++) wd = Math.max(wd, Math.abs(wb.getChannelData(1)[i] - chunked.getChannelData(1)[2 * job.Wf + i]));
      a.equal(wd, 0, `${label}: window buffer = its slice of the track`);
      // edit one short voice near the end: only the windows it reaches render again / 끝쪽 보이스 편집 → 닿는 창만 다시 렌더
      const edited = JSON.parse(JSON.stringify(voices));
      edited[6].f1Hz = midiToFreq(79);
      const inst2 = checkTrack(edited, over);
      const whole2 = await renderTrackBuffer(inst2, sr);
      const job2 = startChunkJob(inst2, sr, job.keep(), 0, 1);
      const chunked2 = await job2.promise;
      const d2 = maxDiff(whole2, chunked2);
      a.ok(d2 <= TOL, `${label}: after an edit, chunked = whole (max difference ${d2.toExponential(2)})`);
      a.ok(job2.rendered >= 1 && job2.rendered <= 3 && job2.rendered + job2.copied === 6, `${label}: ${job2.rendered} windows rendered, ${job2.copied} copied`);
      a.ok(maxDiff(whole, whole2) > 1e-3, `${label}: the edit is audible in the whole render`);
    }
    // windows played one source each, on the frame grid, add up to the track / 창마다 소스 하나로 재생한 합 = 트랙
    const inst = checkTrack(checkVoices());
    if (chunkable(inst)) {
      const job = startChunkJob(inst, sr, null, 0, 1);
      const track = await job.promise;
      const lead = 12345; // the clip starts this many frames into the context / 클립 시작 프레임
      const ctx = new Offline(2, lead + job.total, sr);
      for (let k = 0; k < job.count; k++) { const src = ctx.createBufferSource(); src.buffer = job.windowBuffer(k); src.connect(ctx.destination); src.start(frameTime(lead + k * job.Wf, sr)); }
      const out = await ctx.startRendering();
      let d = 0;
      for (let c = 0; c < 2; c++) { const x = out.getChannelData(c); const y = track.getChannelData(c); for (let i = 0; i < job.total; i++) d = Math.max(d, Math.abs(x[lead + i] - y[i])); }
      a.ok(d <= 1e-7, `window sources meet sample to sample (max difference ${d.toExponential(2)})`);
    }
  } finally {
    Object.assign(chunking, was);
  }
}, { group: 'audio' });

/** A Draw document for the checks: short strokes across 7 s (one starting on a frame and on a quantum), one long. */
function checkDrawDoc() {
  const line = (t0, dur, p0, p1, w = 0.6) => Array.from({ length: 41 }, (_, i) => ({ t: t0 + (dur * i) / 40, p: p0 + ((p1 - p0) * i) / 40 + 0.6 * Math.sin(i / 3), w }));
  const p = createDefaultDrawParams();
  p.strokes = [
    createStroke(0, line(0.2, 1.1, 57, 64), null, 'ds_chk0'),
    createStroke(1, line(1.25, 0.9, 69, 62), null, 'ds_chk1'),
    createStroke(2, line(2.048, 1.6, 52, 55), null, 'ds_chk2'),
    createStroke(3, line(3.7, 0.5, 76, 79), null, 'ds_chk3'),
    createStroke(4, line(4.9, 1.9, 60, 72), null, 'ds_chk4'),
    createStroke(5, line(0.6, 6.2, 45, 47, 0.4), null, 'ds_chk5'), // longer than two windows / 창 둘보다 김
    createStroke(6, line(1.1, 4.4, 64, 61, 0.4), null, 'ds_chk6'), // a second long one: the long layer renders in two groups / 긴 층이 두 묶음으로
  ];
  for (const st of p.strokes) st.baseGain = 0.3;
  p.activeStrokeId = p.strokes[0].id;
  p.selectedIds = [];
  return p;
}

registerSelfCheck('Chunked render of a Draw track = whole render (pieces across window seams, long-piece layer, time-warped); an edit re-renders only the windows it touches', async (a) => {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) return; // non-browser env
  const sr = 24000;
  const TOL = 2e-6;
  const was = { ...chunking };
  chunking.on = true;
  try {
    const mk = (doc, over = {}) => ({ ...checkTrack([], over), studio: 'draw', ctxDoc: doc });
    const doc = checkDrawDoc();
    const inst = mk(doc);
    if (!chunkable(inst)) { a.ok(true, 'a Warp aimed at every track bends time on the voice clock here — skipped'); return; }
    const whole = await renderTrackBuffer(inst, sr);
    const job = startChunkJob(inst, sr, null, 0, 1);
    a.ok(job && job.count >= 6, `windows of 1 s (${job?.count})`);
    const chunked = await job.promise;
    const d = maxDiff(whole, chunked);
    a.ok(d <= TOL, `chunked = whole within ${TOL} (max difference ${d.toExponential(2)})`);
    a.ok(measureAbs(whole) > 0.02, `the document sounds (peak ${measureAbs(whole).toFixed(3)})`);
    // edit one short stroke near the end / 끝쪽의 짧은 획 하나 편집
    const doc2 = JSON.parse(JSON.stringify(doc));
    doc2.strokes[3].baseGain = 0.15;
    const inst2 = mk(doc2);
    const whole2 = await renderTrackBuffer(inst2, sr);
    const job2 = startChunkJob(inst2, sr, job.keep(), 0, 1);
    const chunked2 = await job2.promise;
    const d2 = maxDiff(whole2, chunked2);
    a.ok(d2 <= TOL, `after an edit, chunked = whole (max difference ${d2.toExponential(2)})`);
    a.ok(job2.rendered >= 1 && job2.rendered <= 3 && job2.copied >= 3, `${job2.rendered} windows rendered, ${job2.copied} copied`);
    a.ok(maxDiff(whole, whole2) > 1e-3, 'the edit is audible in the whole render');
    // the document's own output tremolo runs from the context start: such a track renders whole / 스튜디오 출력 트레몰로 → 통째로
    a.ok(startChunkJob(mk({ ...doc, tremolo: { on: true, rate: 5, depth: 0.5 } }), sr, null, 0, 1) === null, 'a document with its output tremolo is not rendered in windows');
    // time bent by a Warp (tape and keep) / 곡률로 시간이 휘는 경우
    for (const mode of ['tape', 'keep']) {
      const tw = { rate: (T) => 1 + 0.3 * Math.sin(T * 1.1), mode, clock: 'track', end: 8, key: `\u0000check-draw-${mode}` };
      const wholeT = await renderTimeWarped(inst, sr, doc, tw);
      const jobT = startRetimedJob(inst, sr, null, 0, 1, tw);
      const dT = maxDiff(wholeT, await jobT.promise);
      a.ok(dT <= TOL, `time-warped (${mode}): chunked = whole (max difference ${dT.toExponential(2)})`);
    }
  } finally {
    Object.assign(chunking, was);
  }
}, { group: 'audio' });

registerSelfCheck('Long layer behind a growing envelope: a first stretch rendered early = the whole bundle (hooks that read nothing past the envelope)', async (a) => {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) return; // non-browser env
  const sr = 24000;
  const was = { ...chunking };
  chunking.on = true;
  try {
    const tick = () => new Promise((r) => { const mc = new MessageChannel(); mc.port1.onmessage = () => { mc.port1.close(); r(); }; mc.port2.postMessage(0); });
    for (const [name, inst] of [['Glissando', checkTrack(checkVoices())], ['Draw', { ...checkTrack([]), studio: 'draw', ctxDoc: checkDrawDoc() }]]) {
      if (!chunkable(inst) || timeOf(inst)) { a.ok(true, `${name}: a Warp aimed at every track bends time here — skipped`); continue; }
      // a level and a pitch that follow an "envelope": whole for the reference, known only up to h for the test
      // 엔벨로프를 따르는 레벨·음고: 기준은 전부 아는 상태, 시험은 h까지만 아는 상태
      const env = (sec) => 0.55 + 0.4 * Math.sin(sec * 2.3) * Math.cos(sec * 0.7);
      let h = -1;
      const upTo = (sec) => (sec < h ? env(sec) : 0);
      const hooks = (e) => ({ ampMask: (sec) => 0.3 + e(sec), pitchWarp: (sec, hz) => hz * (1 + 0.05 * e(sec)) });
      const ref = await startChunkJob(inst, sr, null, 0, 1, null, { horizon: null, hooks: hooks(env) }).promise;
      const plain = await startChunkJob(inst, sr, null, 0, 1, null, { horizon: null, hooks: hooks(() => 0) }).promise;
      a.ok(maxDiff(ref, plain) > 1e-2, `${name}: the envelope is audible in the reference`);
      const job = startChunkJob(inst, sr, null, 0, 1, null, { horizon: () => h, hooks: hooks(upTo), stretchSec: 1.5 });
      let done = false;
      job.promise.then(() => { done = true; }, () => { done = true; });
      let firstAt = -1; // h when a window the long layer reaches first settled / 긴 층이 닿는 창이 처음 완료된 때의 h
      const longEnd = job.count; // (windows are 1 s) / 창 길이 1초
      job.onWindow = () => { if (firstAt < 0 && job.prefixed > 0) firstAt = h; };
      for (let i = 0; i < 400000 && !done; i++) { await tick(); if (i % 8 === 0) { h += 0.125; pumpWindows(); } }
      const got = await job.promise;
      a.ok(job.prefixed >= 1, `${name}: a first stretch of the long layer was rendered (${job.prefixed})`);
      a.ok(firstAt >= 0 && firstAt < longEnd - 1, `${name}: its windows were ready while the envelope stood at ${firstAt.toFixed(2)} s of ${longEnd}`);
      const d = maxDiff(ref, got);
      a.ok(d <= 2e-6, `${name}: same buffer as the render that knew the whole envelope (max difference ${d.toExponential(2)})`);
      // the readiness rule: a stretch does not make Play ready while the envelope is too slow to bring the bundle
      // 준비 판정: 엔벨로프가 너무 느리면 앞부분만으로는 재생 준비가 되지 않음
      h = -1;
      const job2 = startChunkJob(inst, sr, null, 0, 1, null, { horizon: () => h, hooks: hooks(upTo), stretchSec: 1.5 });
      a.ok(job2.gateReady(0) === false, `${name}: not ready while the envelope has not moved`);
      h = 1e9;
      pumpWindows();
      a.ok(job2.gateReady(0) === true, `${name}: ready once the envelope is past the bundle`);
      await job2.promise;
    }
  } finally {
    Object.assign(chunking, was);
  }
}, { group: 'audio' });

registerSelfCheck('Data kept for edits: within the total limit the oldest renders give up first, the latest last', (a) => {
  const mk = (bytes, seq) => ({ bytes, seq });
  const items = [mk(300, 3), mk(200, 1), mk(400, 2), mk(100, 4)];
  const latest = items[3];
  a.ok(keepDrops(items, latest, 1000).length === 0, 'everything fits: nothing is dropped');
  const d1 = keepDrops(items, latest, 800);
  a.ok(d1.length === 1 && d1[0] === items[1], 'over by a little: the oldest render gives up');
  const d2 = keepDrops(items, latest, 350);
  a.ok(d2.length === 3 && !d2.includes(latest), 'the latest render is kept while the others can make room');
  a.ok(keepDrops(items, latest, 50).length === 4, 'a limit below the latest alone drops it too');
  a.ok(keepDrops(items, items[1], 800)[0] === items[2], 'the latest is skipped even when it is the oldest by number');
  a.ok(chunkKeep.trackBytes >= 2 * 480 * 48000 * 2 * 4 && chunkKeep.totalBytes >= 0.5e9, `limits cover two copies of an 8-minute stereo track (${(chunkKeep.trackBytes / 1e6).toFixed(0)} MB per track, ${(chunkKeep.totalBytes / 1e9).toFixed(1)} GB in all)`);
}, { group: 'audio' });

registerSelfCheck('Render behind a growing Modulation envelope: windows wait for the envelope and give the same buffer; heard windows = the heard buffer', async (a) => {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) return; // non-browser env
  const sr = 24000;
  const was = { ...chunking };
  chunking.on = true;
  try {
    for (const [name, inst] of [['Glissando', checkTrack(checkVoices())], ['Draw', { ...checkTrack([]), studio: 'draw', ctxDoc: checkDrawDoc() }]]) {
      if (!chunkable(inst) || timeOf(inst)) { a.ok(true, `${name}: a Warp aimed at every track bends time here — skipped`); continue; }
      const ref = await startChunkJob(inst, sr, null, 0, 1).promise;
      // an envelope that is final up to `h` and moves on in steps / h까지 확정되고 조금씩 나아가는 엔벨로프
      let h = -1;
      const job = startChunkJob(inst, sr, null, 0, 1, null, { horizon: () => h });
      // (no timers here: a page in the background gets its timers slowed) / 타이머 미사용 (백그라운드 페이지는 타이머가 느려짐)
      const tick = () => new Promise((r) => { const mc = new MessageChannel(); mc.port1.onmessage = () => { mc.port1.close(); r(); }; mc.port2.postMessage(0); });
      const early = [];
      // a window waits for the envelope to pass its end (the last one may be shorter than a window) / 창 끝 + 여유 (마지막 창은 짧을 수 있음)
      job.onWindow = (k) => { const end = Math.min((k + 1) * job.Wf, job.total) / job.sampleRate; if (h < end + CHUNK_ENV_MARGIN) early.push(`${k} at ${h} s (end ${end.toFixed(2)} s)`); };
      pumpWindows();
      for (let i = 0; i < 20; i++) await tick();
      a.ok(job.started === 0 && job.progress().done === 0, `${name}: nothing renders before the envelope has begun (${job.started} renders started)`);
      h = 1.9; // window 0 ends at 1 s; whatever it schedules may end later / 창 0은 1초에 끝남
      pumpWindows();
      for (let i = 0; i < 20; i++) await tick();
      a.ok(job.started <= 1 && !Array.from(job.done).slice(1).some(Boolean), `${name}: with the envelope final to 1.9 s at most the first window renders (${job.started} started of ${job.count})`);
      let settledJob = false;
      job.promise.then(() => { settledJob = true; }, () => { settledJob = true; });
      for (let i = 0; i < 200000 && !settledJob; i++) { await tick(); if (i % 8 === 0) { h += 0.25; pumpWindows(); } }
      const got = await job.promise;
      a.ok(early.length === 0, `${name}: no window finished ahead of the envelope (${early.length}${early.length ? `: ${early.join('; ')}` : ''})`);
      const d = maxDiff(ref, got);
      a.ok(d <= 2e-6, `${name}: same buffer as the render that did not wait (max difference ${d.toExponential(2)})`);
      // the clip as heard, window by window, against the heard buffer / 창 단위로 도착하는 들리는 소리 = 들리는 버퍼
      for (const mode of ['tape', 'keep']) {
        const tw = { rate: (T) => 1 + 0.3 * Math.sin(T * 1.1), mode, clock: 'track', end: 8, key: `\u0000check-env-${mode}` };
        const jobT = startRetimedJob(inst, sr, null, 0, 1, tw);
        let calls = 0;
        let ordered = true;
        jobT.onWindow = () => { calls++; let c = 0; while (c < jobT.count && jobT.done[c]) c++; if (c < jobT.count && c * jobT.Wf > jobT.total) ordered = false; };
        const bufT = await jobT.promise;
        let dT = 0;
        for (let c = 0; c < bufT.numberOfChannels; c++) { const x = bufT.getChannelData(c); const y = jobT.final[c]; for (let i = 0; i < x.length; i++) dT = Math.max(dT, Math.abs(x[i] - y[i])); }
        a.ok(calls > 0 && ordered && dT === 0 && jobT.channels === bufT.numberOfChannels, `${name}: time-warped (${mode}) output is readable as its windows arrive (${calls} steps, difference ${dT})`);
      }
      for (const L of [ref.duration + 0.31, ref.duration - 1.234]) {
        const hw = heardWindows(inst, sr, L, 1);
        a.ok(!!hw, `${name}: the clip can be heard window by window`);
        if (!hw) continue;
        let steps = 0;
        hw.onProgress(() => { steps++; });
        const ok = await hw.done;
        const heard = await renderHeard(inst, getInstanceDoc(inst), sr, L);
        // (the heard buffer is rendered whole here, the windows are 1 s: equal within float rounding; past the
        // clip's end both are exactly silent) / 들리는 버퍼는 통째, 창은 1초 → 부동소수 오차 내 동일, 끝 뒤는 둘 다 무음
        a.ok(heard.length === hw.length && ok && hw.upto() >= hw.length, `${name}: ${L.toFixed(2)} s arrives whole (${hw.upto()} of ${hw.length} samples, ${steps} steps)`);
        let d1 = 0;
        let tail = 0;
        for (let c = 0; c < 2; c++) {
          const x = heard.getChannelData(c);
          const y = hw.chans[c];
          for (let i = 0; i < x.length; i++) {
            if (i < y.length) d1 = Math.max(d1, Math.abs(x[i] - y[i]));
            else if (x[i] !== 0) tail++;
          }
        }
        a.ok(d1 <= 2e-6 && tail === 0, `${name}: ${L.toFixed(2)} s heard in windows = the heard buffer (max difference ${d1.toExponential(2)}, ${tail} samples past the end)`);
      }
    }
  } finally {
    Object.assign(chunking, was);
  }
}, { group: 'audio' });

registerSelfCheck('Chunked render of a time-warped clip = whole render (tape by windows, keep by grains in order); an edit re-renders only what it touches', async (a) => {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) return; // non-browser env
  const sr = 24000;
  const TOL = (await busCurveReader()).exact ? 2e-6 : 5e-3;
  for (const mode of ['tape', 'keep']) {
    // a time drive of its own (no Warp track needed): faster, then slower than the document / 자체 시간 구동
    const tw = { rate: (T) => 1 + 0.35 * Math.sin(T * 1.3), mode, clock: 'track', end: 7, key: `\u0000check-${mode}` };
    const voices = checkVoices();
    const inst = checkTrack(voices);
    const whole = await renderTimeWarped(inst, sr, inst.ctxDoc, tw);
    const job = startRetimedJob(inst, sr, null, 0, 1, tw);
    a.ok(job && job.count >= 5, `${mode}: windows of 1 s (${job?.count})`);
    const chunked = await job.promise;
    const d = maxDiff(whole, chunked);
    a.ok(d <= TOL, `${mode}: chunked = whole within ${TOL} (max difference ${d.toExponential(2)})`);
    a.ok(measureAbs(whole) > 0.05, `${mode}: the clip sounds`);
    const wb = job.windowBuffer(2);
    let wd = 0;
    for (let i = 0; i < wb.length; i++) wd = Math.max(wd, Math.abs(wb.getChannelData(0)[i] - chunked.getChannelData(0)[2 * job.Wf + i]));
    a.equal(wd, 0, `${mode}: window buffer = its slice of the clip`);
    // edit one short voice near the end / 끝쪽 보이스 하나 편집
    const edited = JSON.parse(JSON.stringify(voices));
    edited[6].f1Hz = midiToFreq(79);
    const inst2 = checkTrack(edited);
    const whole2 = await renderTimeWarped(inst2, sr, inst2.ctxDoc, tw);
    const job2 = startRetimedJob(inst2, sr, job.keep(), 0, 1, tw);
    const chunked2 = await job2.promise;
    const d2 = maxDiff(whole2, chunked2);
    a.ok(d2 <= TOL, `${mode}: after an edit, chunked = whole (max difference ${d2.toExponential(2)})`);
    a.ok(job2.rendered >= 1 && job2.rendered <= 3 && job2.copied >= 3, `${mode}: ${job2.rendered} content windows rendered, ${job2.copied} copied`);
    if (mode === 'tape') a.ok(job2.reused >= 2, `tape: ${job2.reused} output windows copied`);
    else a.ok(job2.searched < job.searched * 0.7, `keep: ${job2.searched} grains searched after the edit (${job.searched} the first time)`);
    a.ok(maxDiff(whole, whole2) > 1e-3, `${mode}: the edit is audible in the whole render`);
  }
}, { group: 'audio' });
