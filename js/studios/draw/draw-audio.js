/**
 * Flexatone — studios/draw/draw-audio.js
 * Draw Studio audio tier: plays and renders the PROCESSED (cached) stroke splines only.
 * 드로잉 스튜디오 오디오: 처리·캐시된 획 스플라인만 재생·렌더링.
 *
 * Layer note / 계층 메모: lives in the studio folder but belongs to the audio tier — only
 * ui/workspaces.js (and draw-panels.js) import it. The pure files never import it.
 *
 * Graph per stroke piece / 조각별 그래프
 *   Oscillator (PeriodicWave = 5-wave mix, frequency = setValueCurveAtTime of the fitted spline)
 *     → Gain (baseGain · width→gain, 0 width = silence) → master → output bus (never destination)
 * The frequency curve is sampled from the same customPoints the Bake writes, so the Glissando
 * voices sound like the Draw Studio. No pipeline work at playback: cache lookups only.
 * 주파수 곡선은 베이킹과 같은 customPoints에서 샘플링 — 재생 시 캐시 조회만.
 */

import { focusedPitchHook, eachBranch, vibratoFirst, vibThenDiscretize } from '../../modules/discretize.js';
import { applyAdsrToCurve } from '../../core/adsr.js';
import { timbreSpecAdsr } from '../../modules/timbre-spec.js';
import { clamp } from '../../core/math-utils.js';
import { midiToFreq } from '../../core/units.js';
import { t } from '../../core/i18n.js';
import { createTimbreWave } from '../../audio/studio-fx.js';
import { timbreSampleSpec } from '../../modules/sample-source.js';
import { createToneSource, skipSampleRead } from '../../audio/sample-voice.js';
import { createVoiceModEvaluator, voiceModFreqCurve, voiceModGainCurve, voiceModIndex } from '../../core/voice-mod.js';
import { studioLiveOutput, connectStudioOutput } from '../../audio/studio-fx.js';
import { getOutputBus, createOfflineOutput } from '../../audio/output-bus.js';
import { ensureAudioCtx, getAudioCtx, encodeWav, triggerDownload, EXPORT_SAMPLE_RATE, createBrightShelf, frameTime, quantumTime, windowPreFrames } from '../../audio/audio-engine.js';
import { isTremoloOn } from '../../core/tremolo-config.js';
import { createLiveTransport, fadeOutPass, soundKey } from '../../audio/live-transport.js';
import { piecePitchAt, pieceGainAt } from './draw-engine.js';
import { legatoOf, buildChains, chainReader, blendLin, registerLegatoSource } from '../../core/legato.js';
import { getDrawParams, getProcessedMap, isStrokeAudible } from '../draw-studio.js';

/** Same master gain live and offline → Export WAV = what you hear. / 실시간·오프라인 동일 */
export const DRAW_MASTER = 0.32;
const START_LEAD_SEC = 0.03;
const F_MIN = 20;
const F_MAX = 20000;

/**
 * Schedule one piece from `cueSec` at context time `nowTime`. `timeScale` = Tempo Manager rate
 * (pitch kept): document second s sounds at s / timeScale; masks and warps are read in that real time.
 * 조각 하나 스케줄. timeScale = 템포 배속 (음고 유지): 문서 s초 → 실제 s/timeScale초, 마스크·곡률은 실제 시간.
 */
export function schedulePiece(ctx, dest, stroke, piece, nowTime, cueSec, nodeList, waveCache, ampMask = null, pitchWarp = null, brightWarp = null, voiceMod = null, timeScale = 1, win = null) {
  const k = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const end = piece.t0 + piece.dur;
  if (end <= cueSec + 1e-4) return false;
  const from = Math.max(piece.t0, cueSec);
  const playDur = end - from;
  if (playDur <= 0.01) return false;
  const delay = Math.max(0, piece.t0 - cueSec);
  const waveOf = (timbre) => {
    const key = JSON.stringify(timbre);
    let wave = waveCache.get(key);
    if (!wave) {
      wave = createTimbreWave(ctx, timbre); // Mix or ƒ(x) (shared timbre synthesis) / 믹스 또는 ƒ(x)
      waveCache.set(key, wave);
    }
    return wave;
  };
  const wave = waveOf(stroke.timbre);
  // A joined piece of several timbres: one more oscillator per timbre, same frequency curve, crossfaded shares
  // 여러 음색을 이은 조각: 음색마다 오실레이터 하나 더 (같은 주파수 곡선, 교차하는 몫)
  const LG = piece.legato?.groups?.length > 1 ? piece.legato : null;
  // A joined piece (Legato Join) reads its strokes' pieces through the chain / 이은 조각은 체인으로 읽음
  const pitchAt = (sec) => itemPitchAt(piece, sec);
  const gainAt = (sec) => itemGainAt(stroke, piece, sec);
  // Per-stroke Sampler: the stroke plays its sound-file region along its line (tape)
  // 획별 샘플러: 획이 선을 따라 사운드 파일 구간을 재생 (테이프)
  const osc = createToneSource(ctx, { sample: timbreSampleSpec(stroke.timbre), wave });
  skipSampleRead(osc, (sec) => midiToFreq(pitchAt(sec * k)), piece.t0 / k, from / k); // real time / 실제 시간
  const g = ctx.createGain();
  const n = Math.max(24, Math.min(4096, Math.ceil(playDur * 200)));
  const fc = new Float32Array(n);
  const shares = LG ? LG.groups.map(() => new Float32Array(n)) : null;
  const gc = new Float32Array(n);
  const realDur = playDur / k;
  const fade = Math.min(0.008, realDur * 0.1);
  // Per-voice tremolo / vibrato on document time, so the pieces of one stroke stay continuous / 보이스별 변조 (문서 시간)
  // Signal flow vibrato → Discretize: the curve is built without the discretization / 비브라토 → 이산화
  const vm = createVoiceModEvaluator(voiceMod, voiceModIndex(stroke.id), pitchAt(piece.t0));
  const vf = vibratoFirst('draw', pitchWarp, vm);
  const warp = vf ? vf.base : pitchWarp;
  for (let i = 0; i < n; i++) {
    const loc = (i / (n - 1)) * playDur;
    const sec = from + loc;
    const real = sec / k;
    const rloc = loc / k;
    // Discretize time axis: the pitch is read at the held time (piecePitchAt holds inside the piece) / 이산화 시간 축: 붙잡은 시각의 음고
    const hz = midiToFreq(pitchAt(warp?.time ? warp.time(real) * k : sec));
    fc[i] = clamp(warp ? warp(real, hz) : hz, F_MIN, F_MAX); // Manager Warp / 매니저 곡률
    let gain = gainAt(sec);
    if (shares) { const w = LG.sharesAt(sec); for (let q = 0; q < shares.length; q++) shares[q][i] = w[q]; }
    if (rloc < fade) gain *= rloc / fade;
    if (realDur - rloc < fade) gain *= (realDur - rloc) / fade;
    if (ampMask) gain *= ampMask(real, fc[i]); // Manager shape mask (real sec, Hz) / 매니저 모양 마스크
    gc[i] = Math.max(0, gain);
  }
  const t0 = nowTime + delay / k;
  // `win` (renderDrawWindow): the context starts inside the timeline — event times are moved in frames
  // (tx; txK for the Sampler's k-rate playback rate), as audio-engine.js does for its windows
  // win: 창 렌더 — 컨텍스트가 타임라인 중간에서 시작하므로 이벤트 시각을 프레임 단위로 옮김
  const tA = win ? win.tx(t0) : t0;
  const tF = win && osc.isSample && !osc.pitchOnly ? win.txK(t0) : tA;
  const fOut = vf
    ? vibThenDiscretize(fc, vm, { vt0: from, vdur: playDur, real0: from / k, realDur, disc: vf.disc })
    : voiceModFreqCurve(vm, fc, from, playDur);
  osc.frequency.setValueCurveAtTime(fOut, tF, realDur);
  const oscs = [osc, ...(LG ? LG.groups.slice(1).map((tm) => createToneSource(ctx, { wave: waveOf(tm) })) : [])];
  for (let q = 1; q < oscs.length; q++) oscs[q].frequency.setValueCurveAtTime(fOut, tA, realDur); // phase-locked / 위상 고정
  g.gain.setValueAtTime(0, nowTime);
  applyAdsrToCurve(timbreSpecAdsr(stroke.timbre), gc, from - piece.t0, playDur, piece.dur); // timbre ADSR over the piece / 음색 ADSR
  g.gain.setValueCurveAtTime(voiceModGainCurve(vm, gc, from, playDur), tA, realDur);
  let into = g;
  if (brightWarp) { // Manager Warp brightness / 매니저 곡률 밝기
    const sh = createBrightShelf(ctx, fc, (i) => (from + (i / (n - 1)) * playDur) / k, brightWarp, tA, realDur);
    sh.connect(g);
    into = sh;
    if (nodeList) nodeList.push(sh);
  }
  g.connect(dest);
  oscs.forEach((o, q) => {
    if (!shares) { o.connect(into); return; }
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0, nowTime);
    sg.gain.setValueCurveAtTime(shares[q], tA, realDur);
    o.connect(sg).connect(into);
    if (nodeList) nodeList.push(sg);
  });
  for (const o of oscs) { o.start(tA); o.stop(win ? win.tx(t0 + realDur + 0.01) : t0 + realDur + 0.01); }
  if (nodeList) nodeList.push(...oscs, g);
  return true;
}

/** Pitch (MIDI) of a piece — or of a joined piece (Legato Join) — at a document second. / 조각의 음고 */
export const itemPitchAt = (piece, sec) => (piece.legato ? piece.legato.pitchAt(sec) : piecePitchAt(piece, sec));
/** Level of a piece with its stroke's base gain. / 획 기본 게인을 곱한 조각 레벨 */
export const itemGainAt = (stroke, piece, sec) => (piece.legato ? piece.legato.gainAt(sec) : stroke.baseGain * pieceGainAt(piece, stroke, sec));

/**
 * Legato Join (core/legato.js, `params.legato`): pieces that meet back to back with the same sound
 * (stroke timbre) become one joined piece — one oscillator, no fade at the joins; pitch (in log
 * frequency) and level glide across each join. Sampler strokes never join.
 * 레가토 연결: 같은 음색으로 맞닿은 조각들을 이은 조각 하나로 (오실레이터 하나, 접점 페이드 없음). 샘플러 획은 잇지 않음.
 */
function joinDrawPieces(params, items) {
  const cfg = legatoOf(params);
  if (!cfg) return items;
  const fns = drawLegatoFns();
  return buildChains(items, cfg, fns).map((ch) => {
    if (ch.length < 2) return ch[0];
    const rd = chainReader(ch, fns.spanOf, cfg.glideSec, { groupOf: ({ stroke }) => JSON.stringify(stroke.timbre) });
    // MIDI is a log frequency: a linear blend of MIDI = a log-frequency glide / MIDI 선형 혼합 = 로그 주파수 글라이드
    const pitchAt = (sec) => blendLin(rd.partsAt(sec), (p) => piecePitchAt(ch[p.k].piece, p.sec));
    const gainAt = (sec) => blendLin(rd.partsAt(sec), (p) => ch[p.k].stroke.baseGain * pieceGainAt(ch[p.k].piece, ch[p.k].stroke, p.sec));
    const groups = rd.groups.map((_, g) => ch[rd.groupIdx.indexOf(g)].stroke.timbre);
    const sharesAt = (sec) => rd.groupWeights(rd.partsAt(sec));
    return { stroke: { ...ch[0].stroke, baseGain: 1 }, piece: { t0: rd.s0, dur: rd.s1 - rd.s0, legato: { pitchAt, gainAt, groups, sharesAt }, joined: ch.length, id: ch.map((x) => x.id).join('+') } };
  });
}

/** Legato piece functions (core/legato.js): id = "<stroke id>:<piece index>"; Sampler strokes never join. / 레가토 조각 함수 */
function drawLegatoFns() {
  return {
    idOf: (it) => it.id,
    spanOf: ({ piece }) => [piece.t0, piece.t0 + piece.dur],
    keyOf: ({ stroke }) => (timbreSampleSpec(stroke.timbre) ? null : 'piece'),
    pitchOf: ({ piece }, end) => piecePitchAt(piece, end ? piece.t0 + piece.dur : piece.t0),
  };
}

/** Audible pieces and the end of the timeline. / 발음 조각과 타임라인 끝 */
export function getDrawTimeline(params = getDrawParams(), map = getProcessedMap(params)) {
  const items = [];
  let endSec = 0;
  for (const s of params.strokes) {
    if (!isStrokeAudible(s, params)) continue;
    for (const [pi, piece] of (map.get(s.id)?.pieces || []).entries()) {
      items.push({ stroke: s, piece, id: `${s.id}:${pi}` });
      endSec = Math.max(endSec, piece.t0 + piece.dur);
    }
  }
  return { items: joinDrawPieces(params, items), endSec, raw: items };
}
registerLegatoSource('draw', (params) => ({ items: getDrawTimeline(params).raw, fns: drawLegatoFns(), pitchAt: ({ piece }, sec) => piecePitchAt(piece, sec) }));

/**
 * Master gain with a static headroom guard: the worst-case in-phase sum of every audible piece's
 * amplitude (baseGain · width gain, sampled over the timeline) stays ≤ 0.98 before the output
 * stage. Same value live and offline. / 최악의 동위상 합이 0.98 이하가 되도록 마스터를 낮춤 (실시간·오프라인 동일).
 */
export function drawMasterGain(params = getDrawParams()) {
  const { items, endSec } = getDrawTimeline(params);
  if (!items.length) return DRAW_MASTER;
  const N = 256;
  let peak = 0;
  for (let i = 0; i <= N; i++) {
    const sec = (i / N) * endSec;
    let sum = 0;
    for (const { stroke, piece } of items) if (sec >= piece.t0 && sec <= piece.t0 + piece.dur) sum += Math.abs(itemGainAt(stroke, piece, sec));
    if (sum > peak) peak = sum;
  }
  return peak * DRAW_MASTER > 0.98 ? 0.98 / peak : DRAW_MASTER;
}

/** scheduleDraw once per branch of the Signal flow (modules/discretize.js eachBranch: parallel patches are heard). / 시그널 플로우 가지마다 */
export function scheduleDraw(ctx, dest, opts) {
  return eachBranch('draw', ctx, dest, (d) => scheduleDrawBranch(ctx, d, opts), opts?.nodeList);
}

function scheduleDrawBranch(ctx, dest, { params = getDrawParams(), nowTime, cueSec, nodeList, ampMask = null, pitchWarp = null, brightWarp = null, timeScale = 1 }) {
  const waveCache = new Map();
  let n = 0;
  for (const { stroke, piece } of getDrawTimeline(params).items) if (schedulePiece(ctx, dest, stroke, piece, nowTime, cueSec, nodeList, waveCache, ampMask, pitchWarp, brightWarp, params.voiceMod, timeScale)) n++;
  return n;
}

// --------------------------------------------------------------------------
// Live transport / 실시간 트랜스포트
// --------------------------------------------------------------------------

const transport = createLiveTransport({
  leadSec: START_LEAD_SEC,
  editKey: () => soundKey(getDrawParams()), // edits while playing are heard from the playhead / 재생 중 편집을 플레이헤드부터 반영
  endSec: () => { const { endSec } = getDrawTimeline(); return endSec > 0.02 ? endSec : null; },
  plan: () => { const params = getDrawParams(); return { params, endSec: getDrawTimeline(params).endSec }; },
  masterGain: ({ params }) => drawMasterGain(params),
  output: (ctx) => studioLiveOutput(ctx, 'draw', () => getDrawParams().tremolo, getOutputBus(ctx)), // → studio output tremolo → bus / 스튜디오 출력 트레몰로 경유
  schedule: (ctx, master, { params }, { when, fromSec, nodes }) => { scheduleDraw(ctx, master, { params, nowTime: when, cueSec: fromSec, nodeList: nodes, pitchWarp: focusedPitchHook('draw') }); },
});

export const isDrawPlaying = transport.isPlaying;
export const getDrawPlayheadSec = transport.playheadSec;
/**
 * Play from the shared cue, or from `fromSec` without moving the cue (Locate drop audition).
 * 큐부터 재생, 또는 큐를 옮기지 않고 fromSec부터 재생 (이동 도구로 놓았을 때).
 */
export const startDrawAudio = (...a) => { stopAudition(); return transport.start(...a); }; // full playback cuts any stroke audition / 전체 재생 시 획 미리듣기 중단
/** Stop with a short fade; the playhead is cleared. / 짧은 페이드로 정지 */
export const stopDrawAudio = transport.stop;
export const toggleDrawPause = (...a) => { stopAudition(); return transport.togglePause(...a); };
export const toggleDrawPlay = (...a) => { stopAudition(); return transport.togglePlay(...a); };

// --------------------------------------------------------------------------
// One-shot preview of a single stroke (after drawing) / 획 하나 미리듣기
// --------------------------------------------------------------------------

let preview = null;
/** Audition one stroke right after it is drawn (skipped while the transport plays). / 그린 직후 미리듣기 */
export async function auditionStroke(stroke, result) {
  if (transport.isPlaying() || !result?.pieces?.length) return;
  await ensureAudioCtx();
  if (transport.isPlaying()) return;
  const ctx = getAudioCtx();
  if (preview) fadeOutPass(preview, ctx.currentTime);
  const master = ctx.createGain();
  master.gain.value = Math.min(DRAW_MASTER, 0.98 / Math.max(1e-9, Math.abs(stroke.baseGain)));
  master.connect(studioLiveOutput(ctx, 'draw', () => getDrawParams().tremolo, getOutputBus(ctx))); // → studio output tremolo → bus / 스튜디오 출력 트레몰로 경유
  const nodes = [];
  const t0 = Math.min(...result.pieces.map((p) => p.t0));
  const when = ctx.currentTime + START_LEAD_SEC;
  const wc = new Map();
  for (const piece of result.pieces) schedulePiece(ctx, master, stroke, piece, when, t0, nodes, wc, null, null, null, getDrawParams().voiceMod);
  preview = { nodes, master };
  const dur = Math.max(...result.pieces.map((p) => p.t0 + p.dur)) - t0;
  const mine = preview;
  setTimeout(() => { if (preview === mine) { fadeOutPass(mine, 0); preview = null; } }, (dur + 0.3) * 1000);
}

export function stopAudition() {
  if (preview) fadeOutPass(preview, getAudioCtx()?.currentTime ?? 0);
  preview = null;
}

// --------------------------------------------------------------------------
// Offline render, WAV, JSON / 오프라인 렌더, WAV, JSON
// --------------------------------------------------------------------------

/** Offline render. timeScale = Tempo Manager rate (pitch kept; masks / warps in real time). / 오프라인 렌더 (timeScale = 음고 유지 배속) */
export async function renderDrawBuffer({ params = getDrawParams(), sampleRate = EXPORT_SAMPLE_RATE, channels = 2, outputStage = true, ampMask = null, pitchWarp = null, brightWarp = null, timeScale = 1 } = {}) {
  const { endSec } = getDrawTimeline(params);
  if (endSec <= 0.02) return null;
  const k = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(channels, Math.ceil((endSec / k + 0.05) * sampleRate), sampleRate);
  const master = ctx.createGain();
  master.gain.value = drawMasterGain(params);
  connectStudioOutput(ctx, master, outputStage ? createOfflineOutput(ctx) : ctx.destination, params.tremolo); // same tremolo as live / 실시간과 같은 트레몰로
  scheduleDraw(ctx, master, { params, nowTime: 0, cueSec: 0, ampMask, pitchWarp, brightWarp, timeScale: k });
  return ctx.startRendering();
}

// --------------------------------------------------------------------------
// Windowed offline render / 창 단위 오프라인 렌더
// The same sound as renderDrawBuffer (outputStage off), produced one frame window at a time (see the windowed
// render of audio-engine.js). A piece is one oscillator with its own curves and nothing carries from piece to
// piece, so a window schedules whole the pieces that reach it, in a context that starts a whole number of
// 128-frame quanta into the timeline, and keeps its own frames. A long piece is rendered once per window it
// reaches: render those apart, whole (`only`), and add. Not for documents with the studio output tremolo (its
// LFO runs from the context's start): createDrawWindowPlan returns null there.
// renderDrawBuffer와 같은 소리를 창 단위로. 조각은 서로 독립이므로 창에 걸친 조각만 통째로 스케줄. 스튜디오 출력
// 트레몰로가 켜진 문서는 대상 아님 (null).
// --------------------------------------------------------------------------

/** What the windows of one Draw document share (options of renderDrawBuffer), or null. / 창들이 공유하는 계획 */
export function createDrawWindowPlan({ params = getDrawParams(), sampleRate = EXPORT_SAMPLE_RATE, channels = 2, ampMask = null, pitchWarp = null, brightWarp = null, timeScale = 1 } = {}) {
  const { items, endSec } = getDrawTimeline(params);
  if (endSec <= 0.02 || !items.length || isTremoloOn(params.tremolo)) return null;
  if (!(globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext)) return null;
  const k = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  return { params, sampleRate, channels, items, endSec, k, totalFrames: Math.ceil((endSec / k + 0.05) * sampleRate), master: drawMasterGain(params), ampMask, pitchWarp, brightWarp };
}

/** [start, end] real seconds of a piece of the plan. / 조각의 실제 시작·끝 */
export function drawItemSpan(plan, item) {
  return [item.piece.t0 / plan.k, (item.piece.t0 + item.piece.dur) / plan.k];
}

/** Frames [f0, f1) of the document, one Float32Array per channel. `only(item)` limits the pieces. / 문서의 [f0, f1) 프레임 */
export async function renderDrawWindow(plan, f0, f1, { only = null } = {}) {
  const sr = plan.sampleRate;
  const n = Math.max(0, f1 - f0);
  const silent = () => Array.from({ length: plan.channels }, () => new Float32Array(n));
  if (!n) return silent();
  const t0 = f0 / sr;
  const t1 = f1 / sr;
  const sel = plan.items.filter((it) => { const [a, b] = drawItemSpan(plan, it); return b + 0.05 > t0 && a < t1 && (!only || only(it)); });
  if (!sel.length) return silent();
  let pre = t0;
  const onFrame = [];
  for (const it of sel) {
    const a = it.piece.t0 / plan.k;
    pre = Math.min(pre, a);
    if (Number.isInteger(a * sr) && timbreSampleSpec(it.stroke.timbre)) onFrame.push(a * sr);
  }
  const preFrames = windowPreFrames(pre, sr, onFrame);
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(plan.channels, f1 - preFrames, sr);
  const master = ctx.createGain();
  master.gain.value = plan.master;
  master.connect(ctx.destination);
  const win = { tx: (sec) => frameTime(sec * sr - preFrames, sr), txK: (sec) => quantumTime(sec, sr, preFrames) };
  const waveCache = new Map();
  eachBranch('draw', ctx, master, (d) => { for (const { stroke, piece } of sel) schedulePiece(ctx, d, stroke, piece, 0, 0, null, waveCache, plan.ampMask, plan.pitchWarp, plan.brightWarp, plan.params.voiceMod, plan.k, win); }); // per branch / 가지마다
  const buf = await ctx.startRendering();
  return Array.from({ length: plan.channels }, (_, c) => buf.getChannelData(c).slice(f0 - preFrames, f1 - preFrames));
}

export async function exportDrawWav({ download = true } = {}) {
  const buf = await renderDrawBuffer();
  if (!buf) return { ok: false, message: t('toast.noAudio') };
  const wav = encodeWav(buf);
  const filename = `Draw_${getDrawParams().strokes.length}strokes_T${(buf.length / buf.sampleRate).toFixed(2)}s.wav`;
  const blob = new Blob([wav], { type: 'audio/wav' });
  if (download) triggerDownload(blob, filename);
  return { ok: true, filename, bytes: wav.byteLength, buffer: buf, message: t('toast.wavDone', filename) };
}

/** Export the processed strokes as JSON (raw + fitted spline per piece). / JSON 내보내기 */
export function exportDrawJson({ download = true } = {}) {
  const params = getDrawParams();
  const map = getProcessedMap(params);
  const payload = {
    plugin: 'FlexatoneDrawStudio',
    version: 1,
    strokes: params.strokes.map((s) => ({
      name: s.name,
      raw: s.raw,
      settings: { reversal: s.reversal, smooth: s.smooth, pitchSnap: s.pitchSnap, scaleId: s.scaleId, snapStrength: s.snapStrength, transform: s.transform, direct: s.direct },
      pieces: (map.get(s.id)?.pieces || []).map((p) => ({ startTime: +p.t0.toFixed(4), duration: +p.dur.toFixed(4), f0Midi: +p.pA.toFixed(4), f1Midi: +p.pB.toFixed(4), customPoints: p.customPoints })),
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  if (download) triggerDownload(blob, 'Draw_Strokes.json');
  return payload;
}
