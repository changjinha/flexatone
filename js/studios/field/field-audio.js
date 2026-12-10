/**
 * Flexatone — studios/field/field-audio.js
 * Field Studio audio tier: plays and renders BAKED particle trajectories only.
 * 필드 스튜디오 오디오: 베이킹된 입자 궤적만 재생·렌더링.
 *
 * Layer note / 계층 메모: this file lives in the studio folder (as requested) but belongs to the
 * audio tier — it may import audio/*, and only ui/studio-host.js (and main.js) import it. The
 * pure plugin files (field-studio.js, vector-field-engine.js) never import it.
 * 요청된 경로에 있지만 오디오 계층 파일 — ui/studio-host.js만 import함.
 *
 * Graph per particle / 입자별 그래프
 *   Oscillator(PeriodicWave = 5-wave mix + Curvature→Bright boost, frequency curve)
 *     → BiquadFilter lowpass (cutoff = f·(1.5 + 8·bright·curv))  → Gain (baseGain · Speed→Gain)
 *     → master (0.35 live / 0.42 offline) → transport fade → destination
 * No field math at playback: every curve comes from lookupBakedSample() over the cached array.
 * 재생 중 벡터장 연산 없음: 모든 곡선은 캐시된 배열 조회로 생성.
 */

import { focusedPitchHook, eachBranch, vibratoFirst, vibThenDiscretize } from '../../modules/discretize.js';
import { clipWindow } from '../../core/line-clip.js';
import { applyAdsrToCurve } from '../../core/adsr.js';
import { timbreSpecAdsr } from '../../modules/timbre-spec.js';
import { clamp } from '../../core/math-utils.js';
import { midiToFreq } from '../../core/units.js';
import { t } from '../../core/i18n.js';
import { createTimbreWave, studioLiveOutput, connectStudioOutput } from '../../audio/studio-fx.js';
import { timbreSampleSpec } from '../../modules/sample-source.js';
import { createToneSource, skipSampleRead } from '../../audio/sample-voice.js';
import { legatoOf, buildChains, chainReader, blendHz, blendLin, registerLegatoSource } from '../../core/legato.js';
import { createVoiceModEvaluator, voiceModFreqCurve, voiceModGainCurve, voiceModIndex } from '../../core/voice-mod.js';
import { getOutputBus, createOfflineOutput } from '../../audio/output-bus.js';
import { encodeWav, triggerDownload, EXPORT_SAMPLE_RATE, createBrightShelf } from '../../audio/audio-engine.js';
import { createLiveTransport, soundKey } from '../../audio/live-transport.js';
import { createVoiceTremoloEvaluator, tremoloCurveRate } from '../../modules/tremolo.js';
import { lookupBakedSample, lookupBakedSampleExt } from './vector-field-engine.js';
import { getFieldParams, getBakedMap, getActiveParticle, isParticleAudible } from '../field-studio.js';

export { lookupBakedSample };

const LIVE_MASTER = 0.35;
const OFFLINE_MASTER = 0.42;
const START_LEAD_SEC = 0.03;

/** PeriodicWave from the shared 5-wave mixer, with the Curvature→Bright boost. / 음색 파형 */
export function buildFieldWave(ctx, timbre, brightBoost = 0) {
  // ƒ(x) mode plays the function wave as written; the Bright boost shapes the 5-wave Mix only.
  // ƒ(x) 모드는 함수 파형 그대로, 밝기 부스트는 5파형 믹스에만 적용
  if (timbre?.mode === 'func') return createTimbreWave(ctx, timbre);
  const w = { ...timbre, saw: (timbre?.saw || 0) + brightBoost * 0.45, rich: (timbre?.rich || 0) + brightBoost * 0.45 };
  return createTimbreWave(ctx, w);
}

/**
 * Schedule one particle from `cueSec` onto ctx at context time `nowTime`.
 * 입자 하나를 cueSec부터 ctx의 nowTime에 스케줄.
 * @returns {boolean} true when something was scheduled
 */
export function scheduleBakedVoice(ctx, dest, v, pts, nowTime, cueSec, nodeList, ampMask = null, pitchWarp = null, brightWarp = null, voiceMod = null) {
  if (v.duration <= 0.02) return false;
  // Play range (core/line-clip.js): only [s0, s1] of the trajectory sounds / 재생 구간만 소리
  const win = clipWindow(v.clip, v.startTime, v.duration);
  const vStart = win.s0;
  const vEnd = win.s1;
  if (vEnd <= cueSec + 1e-4 || vEnd - vStart <= 0.02) return false;
  const delay = Math.max(0, vStart - cueSec);
  const trim = Math.max(0, cueSec - vStart);
  const playDur = vEnd - Math.max(vStart, cueSec);
  if (playDur <= 0.01) return false;

  // Per-particle Sampler (tape) / 입자별 샘플러 (테이프)
  const smp = timbreSampleSpec(v.timbre);
  const osc = createToneSource(ctx, { sample: smp, wave: smp ? null : buildFieldWave(ctx, v.timbre, (v.curvToBright || 0) * 0.5) });
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const gainNode = ctx.createGain();

  // Tremolo (per particle, null when off): needs a denser curve than the trajectory alone.
  // 파티클별 트레몰로 (꺼짐 = null): 궤적만 있을 때보다 촘촘한 곡선 필요
  const trem = createVoiceTremoloEvaluator(v);
  const samples = trem
    ? Math.max(24, Math.min(16384, Math.ceil(playDur * Math.max(100, tremoloCurveRate([v])))))
    : Math.max(24, Math.min(1024, Math.ceil(playDur * 100)));
  const freqCurve = new Float32Array(samples);
  const gainCurve = new Float32Array(samples);
  const filtCurve = new Float32Array(samples);
  const f0 = midiToFreq(v.f0Midi);
  const f1 = midiToFreq(v.f1Midi);
  const fade = Math.min(0.008, playDur * 0.1);
  // Per-voice tremolo / vibrato (core/voice-mod.js); Signal flow vibrato → Discretize: the curve is built without
  // the discretization and finished by vibThenDiscretize / 시그널 플로우 비브라토 → 이산화
  const vm = createVoiceModEvaluator(voiceMod, voiceModIndex(v.id), (v.f0Midi + v.f1Midi) / 2);
  const vf = vibratoFirst('field', pitchWarp, vm);
  if (vf) pitchWarp = vf.base;

  for (let i = 0; i < samples; i++) {
    const frac = (vStart - v.startTime + trim + (i / (samples - 1)) * playDur) / v.duration;
    const samp = lookupBakedSampleExt(v, pts, frac);
    const locSec = (i / (samples - 1)) * playDur;
    // Discretize time axis: the pitch is read at the held time, the level stays on its own time / 이산화 시간 축: 음고만 붙잡은 시각에서
    let yRead = samp.y;
    if (pitchWarp?.time) {
      const base = Math.max(v.startTime, cueSec);
      const loc = clamp(pitchWarp.time(base + locSec) - base, 0, playDur);
      yRead = lookupBakedSampleExt(v, pts, (vStart - v.startTime + trim + loc) / v.duration).y;
    }
    const hz0 = f0 * Math.pow(f1 / f0, yRead);
    const hz = clamp(pitchWarp ? pitchWarp(Math.max(v.startTime, cueSec) + locSec, hz0) : hz0, 20, 18000); // Manager Warp / 매니저 곡률
    freqCurve[i] = hz;
    let g = v.baseGain * samp.gainMod;
    if (locSec < fade) g *= locSec / fade;
    if (playDur - locSec < fade) g *= (playDur - locSec) / fade;
    if (trem) g *= trem.gainAtSec(Math.max(v.startTime, cueSec) + locSec);
    if (ampMask) g *= ampMask(Math.max(v.startTime, cueSec) + locSec, hz);
    gainCurve[i] = Math.max(0, g);
    // A sample is not a band-limited wave: its low-pass opens 16× wider so the file keeps its colour
    // 샘플은 대역 제한 파형이 아니므로 로우패스를 16배 넓게 열어 원래 음색 유지
    filtCurve[i] = clamp(hz * (smp ? 16 : 1) * (1.5 + (v.curvToBright || 0) * 8.0 * samp.curv), 180, 18000);
  }
  if (smp) skipSampleRead(osc, (sec) => {
    const s = lookupBakedSampleExt(v, pts, (sec - v.startTime) / v.duration);
    return f0 * Math.pow(f1 / f0, s.y);
  }, vStart, Math.max(vStart, cueSec));

  const t0 = nowTime + delay;
  // Per-voice tremolo / vibrato (core/voice-mod.js), in voice time / 보이스별 트레몰로·비브라토
  osc.frequency.setValueCurveAtTime(vf
    ? vibThenDiscretize(freqCurve, vm, { vt0: trim, vdur: playDur, real0: Math.max(v.startTime, cueSec), realDur: playDur, disc: vf.disc })
    : voiceModFreqCurve(vm, freqCurve, trim, playDur), t0, playDur);
  filter.frequency.setValueCurveAtTime(filtCurve, t0, playDur);
  gainNode.gain.setValueAtTime(0, nowTime);
  applyAdsrToCurve(timbreSpecAdsr(v.timbre), gainCurve, trim, playDur, vEnd - vStart); // timbre ADSR over the particle / 음색 ADSR
  gainNode.gain.setValueCurveAtTime(voiceModGainCurve(vm, gainCurve, trim, playDur), t0, playDur);
  let tail = osc.connect(filter);
  if (brightWarp) { // Manager Warp brightness / 매니저 곡률 밝기
    const sh = createBrightShelf(ctx, freqCurve, (i) => Math.max(v.startTime, cueSec) + (i / (samples - 1)) * playDur, brightWarp, t0, playDur);
    tail = tail.connect(sh);
    if (nodeList) nodeList.push(sh);
  }
  tail.connect(gainNode).connect(dest);
  osc.start(t0);
  osc.stop(t0 + playDur + 0.01);
  if (nodeList) nodeList.push(osc, filter, gainNode);
  return true;
}

/**
 * Legato Join (core/legato.js): particles that meet back to back with the same sound (timbre and
 * Curvature → Bright) play as ONE oscillator — no fade at the joins, the phase runs on; pitch, level
 * and the low-pass glide across each join. Particles of different timbres get one oscillator each on
 * the same frequency curve, crossfaded over the glide (≥ 6 ms): the timbre interpolates. A chain of
 * one particle is played by scheduleBakedVoice. Sampler particles never join (they keep their fades).
 * 레가토 연결: 같은 소리로 맞닿은 입자들을 오실레이터 하나로 (접점 페이드 없음, 위상 연속). 샘플러 입자는 잇지 않음.
 */
export function scheduleFieldChain(ctx, dest, chain, baked, nowTime, cueSec, nodeList, { ampMask = null, pitchWarp = null, brightWarp = null, voiceMod = null, glideSec = 0 } = {}) {
  if (chain.length < 2) return scheduleBakedVoice(ctx, dest, chain[0], baked.get(chain[0].id), nowTime, cueSec, nodeList, ampMask, pitchWarp, brightWarp, voiceMod);
  const spanOf = (v) => { const w = clipWindow(v.clip, v.startTime, v.duration); return [w.s0, w.s1]; };
  const rd = chainReader(chain, spanOf, glideSec, { groupOf: fieldTimbreKey });
  if (rd.s1 <= cueSec + 1e-4 || rd.s1 - rd.s0 <= 0.02) return false;
  const from = Math.max(rd.s0, cueSec);
  const playDur = rd.s1 - from;
  if (playDur <= 0.01) return false;
  const trim = from - rd.s0;
  const v0 = chain[0];
  // one oscillator per timbre group (its first particle's timbre) / 음색 그룹마다 오실레이터 하나
  const G = rd.groups.length;
  const oscs = rd.groups.map((_, g) => { const v = chain[rd.groupIdx.indexOf(g)]; return createToneSource(ctx, { wave: buildFieldWave(ctx, v.timbre, (v.curvToBright || 0) * 0.5) }); });
  const shares = G > 1 ? rd.groups.map(() => new Float32Array(Math.max(24, 1))) : null;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const gainNode = ctx.createGain();
  const trems = chain.map((v) => createVoiceTremoloEvaluator(v));
  const tremRate = trems.some(Boolean) ? Math.max(100, tremoloCurveRate(chain.filter((v, k) => trems[k]))) : 100;
  const samples = Math.max(24, Math.min(trems.some(Boolean) ? 16384 : 4096, Math.ceil(playDur * tremRate)));
  const freqCurve = new Float32Array(samples);
  const gainCurve = new Float32Array(samples);
  const filtCurve = new Float32Array(samples);
  if (shares) for (let g = 0; g < G; g++) shares[g] = new Float32Array(samples);
  const fade = Math.min(0.008, playDur * 0.1);
  const vm = createVoiceModEvaluator(voiceMod, voiceModIndex(v0.id), (v0.f0Midi + v0.f1Midi) / 2);
  const vf = vibratoFirst('field', pitchWarp, vm);
  if (vf) pitchWarp = vf.base;
  const look = (p) => { const v = chain[p.k]; return lookupBakedSampleExt(v, baked.get(v.id), (p.sec - v.startTime) / v.duration); };
  const hzOf = (p, s = look(p)) => { const v = chain[p.k]; const f0 = midiToFreq(v.f0Midi); return f0 * Math.pow(midiToFreq(v.f1Midi) / f0, s.y); };
  for (let i = 0; i < samples; i++) {
    const locSec = (i / (samples - 1)) * playDur;
    const sec = from + locSec;
    const parts = rd.partsAt(sec);
    const looks = parts.map(look);
    // Discretize time axis: the pitch is read at the held time / 이산화 시간 축: 음고만 붙잡은 시각에서
    const hz0 = pitchWarp?.time
      ? blendHz(rd.partsAt(clamp(pitchWarp.time(sec), from, rd.s1)), (p) => hzOf(p))
      : blendHz(parts, (p) => hzOf(p, looks[parts.indexOf(p)]));
    const hz = clamp(pitchWarp ? pitchWarp(sec, hz0) : hz0, 20, 18000); // Manager Warp / 매니저 곡률
    freqCurve[i] = hz;
    let g = blendLin(parts, (p) => {
      const v = chain[p.k];
      const tr = trems[p.k];
      return v.baseGain * looks[parts.indexOf(p)].gainMod * (tr ? tr.gainAtSec(p.sec) : 1);
    });
    if (locSec < fade) g *= locSec / fade;
    if (playDur - locSec < fade) g *= (playDur - locSec) / fade;
    if (ampMask) g *= ampMask(sec, hz);
    gainCurve[i] = Math.max(0, g);
    if (shares) { const w = rd.groupWeights(parts); for (let g = 0; g < G; g++) shares[g][i] = w[g]; }
    const curv = blendLin(parts, (p) => (chain[p.k].curvToBright || 0) * looks[parts.indexOf(p)].curv);
    filtCurve[i] = clamp(hz * (1.5 + 8.0 * curv), 180, 18000);
  }
  const t0 = nowTime + Math.max(0, rd.s0 - cueSec);
  const fcOut = vf
    ? vibThenDiscretize(freqCurve, vm, { vt0: trim, vdur: playDur, real0: from, realDur: playDur, disc: vf.disc })
    : voiceModFreqCurve(vm, freqCurve, trim, playDur);
  for (const o of oscs) o.frequency.setValueCurveAtTime(fcOut, t0, playDur); // phase-locked / 위상 고정
  filter.frequency.setValueCurveAtTime(filtCurve, t0, playDur);
  gainNode.gain.setValueAtTime(0, nowTime);
  applyAdsrToCurve(timbreSpecAdsr(v0.timbre), gainCurve, trim, playDur, rd.s1 - rd.s0); // one ADSR over the joined line / 이은 선 전체에 ADSR 하나
  gainNode.gain.setValueCurveAtTime(voiceModGainCurve(vm, gainCurve, trim, playDur), t0, playDur);
  // each timbre's share (equal gain, sums to 1) → the shared low-pass / 음색별 몫 (등이득, 합 1) → 공용 로우패스
  oscs.forEach((o, g) => {
    if (!shares) { o.connect(filter); return; }
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0, nowTime);
    sg.gain.setValueCurveAtTime(shares[g], t0, playDur);
    o.connect(sg).connect(filter);
    if (nodeList) nodeList.push(sg);
  });
  let tail = filter;
  if (brightWarp) {
    const sh = createBrightShelf(ctx, freqCurve, (i) => from + (i / (samples - 1)) * playDur, brightWarp, t0, playDur);
    tail = tail.connect(sh);
    if (nodeList) nodeList.push(sh);
  }
  tail.connect(gainNode).connect(dest);
  for (const o of oscs) { o.start(t0); o.stop(t0 + playDur + 0.01); }
  if (nodeList) nodeList.push(...oscs, filter, gainNode);
  return true;
}

/** Timbre group of a particle (its wave depends on the timbre and Curvature → Bright). / 입자의 음색 그룹 */
const fieldTimbreKey = (v) => `${JSON.stringify(v.timbre)}|${v.curvToBright || 0}`;

/** The audible particles as legato pieces (core/legato.js); Sampler particles never join. / 레가토 조각 */
export function fieldLegatoSource(params = getFieldParams(), audible = getFieldTimeline(params).audible, baked = getBakedMap(params)) {
  const spanOf = (v) => { const w = clipWindow(v.clip, v.startTime, v.duration); return [w.s0, w.s1]; };
  const pitchAt = (v, sec) => { const y = lookupBakedSampleExt(v, baked.get(v.id), (sec - v.startTime) / v.duration).y; return v.f0Midi + (v.f1Midi - v.f0Midi) * y; };
  const fns = {
    idOf: (v) => v.id,
    spanOf,
    keyOf: (v) => (timbreSampleSpec(v.timbre) ? null : 'particle'),
    pitchOf: (v, end) => { const [s0, s1] = spanOf(v); return pitchAt(v, end ? s1 : s0); },
  };
  return { items: audible, fns, pitchAt };
}
registerLegatoSource('field', (p) => fieldLegatoSource(p));

/** Legato chains of the audible particles (one chain per particle when Legato Join is off). / 레가토 체인 */
export function fieldChains(params, audible = getFieldTimeline(params).audible, baked = getBakedMap(params)) {
  const src = fieldLegatoSource(params, audible, baked);
  return buildChains(src.items, legatoOf(params), src.fns);
}

/** Audible particles and the end of the field timeline. / 발음 입자와 타임라인 끝 */
export function getFieldTimeline(params = getFieldParams()) {
  const audible = params.voices.filter((v) => isParticleAudible(v, params));
  const endSec = audible.reduce((m, v) => Math.max(m, clipWindow(v.clip, v.startTime, v.duration).s1), 0);
  return { audible, endSec };
}

/** Schedule every audible particle (live or offline). / 모든 발음 입자 스케줄 */
/** scheduleField once per branch of the Signal flow (modules/discretize.js eachBranch: parallel patches are heard). / 시그널 플로우 가지마다 */
export function scheduleField(ctx, dest, opts) {
  return eachBranch('field', ctx, dest, (d) => scheduleFieldBranch(ctx, d, opts), opts?.nodeList);
}

function scheduleFieldBranch(ctx, dest, { params = getFieldParams(), nowTime, cueSec, nodeList, ampMask = null, pitchWarp = null, brightWarp = null }) {
  const baked = getBakedMap(params); // memoised: no integration unless physics changed / 캐시 사용
  const glideSec = legatoOf(params)?.glideSec ?? 0;
  let n = 0;
  for (const chain of fieldChains(params, getFieldTimeline(params).audible, baked)) {
    if (scheduleFieldChain(ctx, dest, chain, baked, nowTime, cueSec, nodeList, { ampMask, pitchWarp, brightWarp, voiceMod: params.voiceMod, glideSec })) n++;
  }
  return n;
}

// --------------------------------------------------------------------------
// Live transport (drives appState.transport so the shared header works)
// 실시간 트랜스포트 (appState.transport를 갱신해 공용 헤더와 연동)
// --------------------------------------------------------------------------

const transport = createLiveTransport({
  leadSec: START_LEAD_SEC,
  editKey: () => soundKey(getFieldParams()), // edits while playing are heard from the playhead / 재생 중 편집을 플레이헤드부터 반영
  endSec: () => { const { endSec } = getFieldTimeline(); return endSec > 0.02 ? endSec : null; },
  plan: () => { const params = getFieldParams(); return { params, endSec: getFieldTimeline(params).endSec }; },
  masterGain: () => LIVE_MASTER,
  output: (ctx) => studioLiveOutput(ctx, 'field', () => getFieldParams().tremolo, getOutputBus(ctx)), // → studio output tremolo → bus / 스튜디오 출력 트레몰로 경유
  schedule: (ctx, master, { params }, { when, fromSec, nodes }) => { scheduleField(ctx, master, { params, nowTime: when, cueSec: fromSec, nodeList: nodes, pitchWarp: focusedPitchHook('field') }); },
});

export const isFieldPlaying = transport.isPlaying;
export const getFieldPlayheadSec = transport.playheadSec;
/**
 * Play from the shared cue, or from `fromSec` without moving the cue (Locate drop audition).
 * 큐부터 재생, 또는 큐를 옮기지 않고 fromSec부터 재생 (이동 도구로 놓았을 때).
 */
export const startFieldAudio = transport.start;
/** Stop with a short fade; the playhead is cleared. / 짧은 페이드로 정지 */
export const stopFieldAudio = transport.stop;
/** Pause: stop and pin the cue at the playhead. / 플레이헤드에 큐 고정 후 정지 */
export const pauseFieldAtPlayhead = transport.pauseAtPlayhead;
export const toggleFieldPause = transport.togglePause;
export const toggleFieldPlay = transport.togglePlay;

// --------------------------------------------------------------------------
// Offline render, WAV and baked JSON / 오프라인 렌더링, WAV, 베이킹 JSON
// --------------------------------------------------------------------------

export async function renderFieldBuffer({ params = getFieldParams(), sampleRate = EXPORT_SAMPLE_RATE, channels = 2, outputStage = true, ampMask = null, pitchWarp = null, brightWarp = null } = {}) {
  const { endSec } = getFieldTimeline(params);
  if (endSec <= 0.02) return null;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(channels, Math.ceil((endSec + 0.05) * sampleRate), sampleRate);
  const master = ctx.createGain();
  master.gain.value = OFFLINE_MASTER;
  connectStudioOutput(ctx, master, outputStage ? createOfflineOutput(ctx) : ctx.destination, params.tremolo); // same tremolo as live / 실시간과 같은 트레몰로
  scheduleField(ctx, master, { params, nowTime: 0, cueSec: 0, ampMask, pitchWarp, brightWarp });
  return ctx.startRendering();
}

/** Render the baked field at 48 kHz / 16-bit and download it. / 48 kHz WAV 내보내기 */
export async function exportFieldWav({ download = true } = {}) {
  const buf = await renderFieldBuffer();
  if (!buf) return { ok: false, message: t('toast.noAudio') };
  const wav = encodeWav(buf);
  const active = getActiveParticle();
  const safe = String(active?.name || 'Field').replace(/[^A-Za-z0-9_-]+/g, '-');
  const filename = `Field_${safe}_T${(buf.length / buf.sampleRate).toFixed(2)}s.wav`;
  const blob = new Blob([wav], { type: 'audio/wav' });
  if (download) triggerDownload(blob, filename);
  return { ok: true, filename, bytes: wav.byteLength, message: t('toast.wavDone', filename) };
}

/** Export the baked trajectories as plugin JSON (prototype format). / 베이킹 JSON 내보내기 */
export function exportBakedJson({ download = true } = {}) {
  const params = getFieldParams();
  const baked = getBakedMap(params);
  const { voices, view, activeVoiceId, cueSec, ...field } = params;
  const payload = {
    plugin: 'VectorFieldGlissandoPlugin',
    version: '1.1',
    field,
    guiding: params.guiding,
    voices: voices.map((v) => ({
      name: v.name, f0Midi: v.f0Midi, f1Midi: v.f1Midi, startTime: v.startTime, duration: v.duration, baseGain: v.baseGain,
      bakedPoints: (baked.get(v.id) || []).map((p) => ({ x: Number(p.t.toFixed(4)), y: Number(p.y.toFixed(4)), gain: Number(p.normSpeed.toFixed(3)) })),
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  if (download) triggerDownload(blob, 'VectorField_Baked_PluginData.json');
  return payload;
}
