/**
 * Flexatone — studios/chaos/chaos-audio.js
 * Chaos Studio audio tier: plays and renders the BAKED ensemble only (no integration here).
 * 카오스 스튜디오 오디오: 베이킹된 앙상블만 재생·렌더링 (여기서 적분하지 않음).
 *
 * Layer note / 계층 메모: lives in the studio folder but belongs to the audio tier — it may import
 * audio/*, and only ui/workspaces.js + chaos-panels.js import it. / 오디오 계층 파일.
 *
 * Graph per voice / 보이스별 그래프
 *   Oscillator(PeriodicWave = 5-wave mix, frequency from the baked pitch curve)
 *     | Sampler (timbre.mode = 'sample'): the shared sample, or the voice's own (chaosVoiceSample)
 *     → BiquadFilter lowpass (cutoff = f · (1.5 + 10 · brightAmt · bright);
 *                             sampler: open at bright = 1, closing towards 1.5 f by brightAmt · (1 − bright))
 *     → Gain (baseGain · gain / √N) → StereoPanner (width · spread across voices)
 *     → master (live 0.5 / offline 0.5) → getOutputBus(ctx) | createOfflineOutput(ctx)
 *   Flows: setValueCurveAtTime straight from the baked arrays (BAKE_RATE samples / s).
 *   Maps : frequency per note — hold = setValueAtTime + 5 ms linear slew, glide = linearRamp.
 * Live and offline share scheduleChaos(), so Export WAV = what you hear (incl. output fader).
 */

import { focusedPitchHook, eachBranch, vibratoFirst, vibThenDiscretize } from '../../modules/discretize.js';
import { applyAdsrToCurve } from '../../core/adsr.js';
import { timbreSpecAdsr, timbreSpecMode } from '../../modules/timbre-spec.js';
import { lineMixGain } from '../../core/line-mix.js';
import { clamp } from '../../core/math-utils.js';
import { midiToFreq } from '../../core/units.js';
import { t } from '../../core/i18n.js';
import { createTimbreWave } from '../../audio/studio-fx.js';
import { studioLiveOutput, connectStudioOutput } from '../../audio/studio-fx.js';
import { createVoiceModEvaluator, voiceModCentsCurve, voiceModGainCurve } from '../../core/voice-mod.js';
import { getOutputBus, createOfflineOutput } from '../../audio/output-bus.js';
import { encodeWav, triggerDownload, EXPORT_SAMPLE_RATE, createBrightShelf } from '../../audio/audio-engine.js';
import { createLiveTransport } from '../../audio/live-transport.js';
import { BAKE_RATE, getChaosSystem } from './chaos-engine.js';
import { getChaosParams, getChaosBake, chaosVoiceSample, normalizeChaosDoc } from '../chaos-studio.js';
import { createToneSource, skipSampleRead } from '../../audio/sample-voice.js'; // the shared voice-source seam (D-1) / 공용 음원 이식점
import { registerSelfCheck } from '../../core/state.js';
import { addSample, _forgetSample } from '../../core/sample-library.js';

const MASTER = 0.5;
const START_LEAD_SEC = 0.03;
const HOLD_SLEW_SEC = 0.005;
const EDGE_FADE_SEC = 0.01;

/** Stereo position of voice i (−1…1). / 보이스 i의 팬 */
export const voicePan = (i, N, width) => (N > 1 ? clamp(width, 0, 1) * ((2 * i) / (N - 1) - 1) : 0);

/**
 * Low-pass cutoff of a Sampler voice: the sample is heard as it is at bright = 1 (or brightAmt = 0) and
 * closes towards 1.5 × its pitch as the Bright channel falls. (The oscillator formula would muffle a
 * recorded sound all the time.) / 샘플러 보이스의 저역 통과: 밝기 1(또는 양 0)에서 원음 그대로, 밝기가 내려가면 1.5 f 쪽으로 닫힘
 */
export function sampleCutoffHz(hz, brightAmt, bright) {
  const lo = clamp(hz * 1.5, 120, SAMPLE_CUT_OPEN);
  const d = clamp(brightAmt, 0, 1) * (1 - clamp(bright, 0, 1));
  return SAMPLE_CUT_OPEN * Math.pow(lo / SAMPLE_CUT_OPEN, d);
}
const SAMPLE_CUT_OPEN = 18000;

function buildWave(ctx, timbre) {
  return createTimbreWave(ctx, timbre); // Mix or ƒ(x) (shared timbre synthesis) / 믹스 또는 ƒ(x)
}

/**
 * Schedule the whole ensemble from `cueSec` at context time `nowTime`.
 * 앙상블 전체를 cueSec부터 nowTime에 스케줄.
 * @returns {number} scheduled voice count
 */
/** scheduleChaos once per branch of the Signal flow (modules/discretize.js eachBranch: parallel patches are heard). / 시그널 플로우 가지마다 */
export function scheduleChaos(ctx, dest, opts) {
  return eachBranch('chaos', ctx, dest, (d) => scheduleChaosBranch(ctx, d, opts), opts?.nodeList);
}

function scheduleChaosBranch(ctx, dest, { doc = getChaosParams(), B = getChaosBake(doc), nowTime, cueSec = 0, nodeList = null, ampMask = null, pitchWarp = null, brightWarp = null, timeScale = 1 }) {
  const A = B.A;
  const endSec = A.duration;
  if (cueSec >= endSec - 0.02) return 0;
  // Tempo Manager (pitch kept): document second s sounds at s / ts; masks / warps read real time
  // 템포 배속 (음고 유지): 문서 s초 → 실제 s/ts초, 마스크·곡률은 실제 시간
  const ts = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const k0 = clamp(Math.floor(cueSec * BAKE_RATE), 0, B.M - 2);
  const docDur = (B.M - 1 - k0) / BAKE_RATE;
  const playDur = docDur / ts;
  if (playDur <= 0.02) return 0;
  const tm = doc.timbre;
  const sampler = timbreSpecMode(tm) === 'sample'; // every voice plays a sample (shared or its own) / 모든 보이스가 샘플 재생
  const wave = sampler ? null : buildWave(ctx, tm);
  // Timbre morph (timbre.morph): two waves, the timbre at Bright = 0 and at Bright = 1, mixed linearly by Bright.
  // Both oscillators get the same frequency schedule, so they stay in phase and the mix is the in-between wave.
  // 음색 보간: 밝기 0과 1의 두 파형을 밝기로 선형 혼합. 두 오실레이터는 같은 주파수 스케줄 → 위상이 맞아 중간 파형이 됨.
  const morph = !sampler && tm.morph?.on ? { lo: buildWave(ctx, tm.morph.lo), hi: buildWave(ctx, tm.morph.hi) } : null;
  const scale = clamp(Number(tm.baseGain) || 0, 0, 1.5) / Math.sqrt(A.N);
  const brightAmt = clamp(Number(tm.brightAmt) || 0, 0, 1);
  const isMap = A.kind === 'map';
  const n = B.M - k0;
  const fade = Math.min(EDGE_FADE_SEC, playDur * 0.1);
  let count = 0;
  B.voices.forEach((v, i) => {
    const mix = lineMixGain(doc, `c${i}`); // S / M / gain of this line (core/line-mix.js) / 선별 S·M·게인
    if (!(mix > 0)) return;
    // Per-voice tremolo / vibrato (core/voice-mod.js); Signal flow vibrato → Discretize: the curve is built without the
    // discretization and the vibrato goes into it (not on detune) / 비브라토 → 이산화: 이산화 없이 만들고 비브라토를 곡선에
    const vm = createVoiceModEvaluator(doc.voiceMod, i, v.pitch[k0] ?? 60);
    const vf = vibratoFirst('chaos', pitchWarp, vm);
    const warp = vf ? vf.base : pitchWarp;
    const hold = B.M >= 2 ? warp?.time : null;
    // Sampler: the shared sample or the voice's own; a missing file stays silent / 샘플러: 공용 또는 보이스 자신의 샘플
    const smp = sampler ? chaosVoiceSample(doc, i) : null;
    const osc = createToneSource(ctx, { sample: smp, wave: morph ? morph.lo : wave });
    const osc2 = morph ? createToneSource(ctx, { wave: morph.hi }) : null; // the Bright = 1 end / 밝기 1 쪽
    const oscs = osc2 ? [osc, osc2] : [osc];
    // started in the middle (cue): skip what the voice would already have read, in real time / 중간 시작: 이미 읽었을 만큼 건너뜀
    if (smp && k0 > 0) {
      skipSampleRead(osc, (sec) => {
        const hz0 = midiToFreq(v.pitch[clamp(Math.round(sec * ts * BAKE_RATE), 0, B.M - 1)]);
        return clamp(warp ? warp(sec, hz0) : hz0, 20, 18000);
      }, 0, k0 / BAKE_RATE / ts);
    }
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.7;
    const g = ctx.createGain();
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const freq = new Float32Array(n);
    const gain = new Float32Array(n);
    const cut = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      // Discretize time axis: the baked pitch is read at the held time / 이산화 시간 축: 붙잡은 시각의 베이킹 음고
      let mj = v.pitch[k0 + j];
      if (hold) { const x = clamp(hold((k0 + j) / BAKE_RATE / ts) * ts * BAKE_RATE, 0, B.M - 1); const a = Math.min(B.M - 2, Math.floor(x)); mj = v.pitch[a] + (v.pitch[a + 1] - v.pitch[a]) * (x - a); }
      const hz0 = midiToFreq(mj);
      const hz = clamp(warp ? warp((k0 + j) / BAKE_RATE / ts, hz0) : hz0, 20, 18000); // Manager Warp / 매니저 곡률
      freq[j] = hz;
      let a = scale * mix * v.gain[k0 + j];
      const loc = j / BAKE_RATE / ts;
      if (loc < fade) a *= loc / fade;
      if (playDur - loc < fade) a *= Math.max(0, (playDur - loc) / fade);
      if (ampMask) {
        // Manager shape mask at the sounding pitch (map mode: the held note) / 매니저 모양 마스크 (맵 모드는 현재 음)
        const sec = (k0 + j) / BAKE_RATE;
        const mHz = isMap && !pitchWarp ? midiToFreq(v.notes.pitch[clamp(Math.floor(sec * A.rate + 1e-9), 0, v.notes.pitch.length - 1)]) : hz;
        a *= ampMask(sec / ts, mHz);
      }
      gain[j] = Math.max(0, a);
      cut[j] = smp ? sampleCutoffHz(hz, brightAmt, v.bright[k0 + j]) : clamp(hz * (1.5 + 10 * brightAmt * v.bright[k0 + j]), 120, 18000);
    }
    const t0 = nowTime;
    if (isMap && !pitchWarp) { // warped maps play the (warped) baked curve / 곡률이 있으면 베이킹 곡선으로 재생
      // Per-note frequency events (hold = step + 5 ms slew, glide = linear ramp) / 음 단위 이벤트
      const notes = v.notes.pitch;
      const hold = B.mapping.discrete.mode === 'hold';
      const ramp = hold ? HOLD_SLEW_SEC : B.ramp / ts; // a glide is part of the rhythm / 글라이드는 리듬의 일부
      const n0 = clamp(Math.floor(cueSec * A.rate + 1e-9), 0, notes.length - 1);
      for (const o of oscs) o.frequency.setValueAtTime(freq[0], t0);
      for (let k = n0 + 1; k < notes.length; k++) {
        const at = t0 + (k / A.rate - cueSec) / ts;
        if (at <= t0) continue;
        const hz = clamp(midiToFreq(notes[k]), 20, 18000);
        const prev = clamp(midiToFreq(notes[k - 1]), 20, 18000);
        for (const o of oscs) {
          o.frequency.setValueAtTime(prev, at);
          o.frequency.linearRampToValueAtTime(hz, at + ramp);
        }
      }
    } else if (vf) {
      const fc = vibThenDiscretize(freq, vm, { vt0: k0 / BAKE_RATE, vdur: docDur, real0: k0 / BAKE_RATE / ts, realDur: playDur, disc: vf.disc });
      for (const o of oscs) o.frequency.setValueCurveAtTime(fc, t0, playDur);
    } else {
      for (const o of oscs) o.frequency.setValueCurveAtTime(freq, t0, playDur);
    }
    // Vibrato on detune (usual order), so map-mode note events stay as they are / 비브라토는 detune으로 (맵 모드 음 이벤트 유지)
    const vib = vf ? null : voiceModCentsCurve(vm, new Float32Array(2), k0 / BAKE_RATE, docDur); // document time, like Fractal / 문서 시간
    if (vib && vib.length > 2) for (const o of oscs) o.detune.setValueCurveAtTime(vib, t0, playDur);
    filter.frequency.setValueCurveAtTime(cut, t0, playDur);
    g.gain.setValueAtTime(0, Math.max(0, nowTime - 0.001));
    applyAdsrToCurve(timbreSpecAdsr(tm), gain, k0 / BAKE_RATE, docDur, (B.M - 1) / BAKE_RATE); // timbre ADSR over the line / 음색 ADSR
    g.gain.setValueCurveAtTime(voiceModGainCurve(vm, gain, k0 / BAKE_RATE, docDur), t0, playDur);
    if (pan) pan.pan.value = voicePan(i, A.N, Number(tm.width) || 0);
    // morph: each wave through its own gain (1 − bright, bright) into the filter / 보간: 파형마다 게인 (1 − 밝기, 밝기)
    if (osc2) {
      const wLo = new Float32Array(n);
      const wHi = new Float32Array(n);
      for (let j = 0; j < n; j++) { const b = clamp(v.bright[k0 + j], 0, 1); wHi[j] = b; wLo[j] = 1 - b; }
      const gLo = ctx.createGain();
      const gHi = ctx.createGain();
      gLo.gain.setValueCurveAtTime(wLo, t0, playDur);
      gHi.gain.setValueCurveAtTime(wHi, t0, playDur);
      osc.connect(gLo).connect(filter);
      osc2.connect(gHi).connect(filter);
      if (nodeList) nodeList.push(osc2, gLo, gHi);
    } else osc.connect(filter);
    if (brightWarp) { // Manager Warp brightness / 매니저 곡률 밝기
      const sh = createBrightShelf(ctx, freq, (j) => (k0 + j) / BAKE_RATE / ts, brightWarp, t0, playDur);
      filter.connect(sh).connect(g);
      if (nodeList) nodeList.push(sh);
    } else filter.connect(g);
    if (pan) g.connect(pan).connect(dest);
    else g.connect(dest);
    for (const o of oscs) { o.start(t0); o.stop(t0 + playDur + 0.02); }
    if (nodeList) nodeList.push(osc, filter, g, ...(pan ? [pan] : []));
    count++;
  });
  return count;
}

// --------------------------------------------------------------------------
// Live transport (drives appState.transport so the shared header works)
// 실시간 트랜스포트 (appState.transport 갱신 → 공용 헤더와 연동)
// --------------------------------------------------------------------------

let refreshTimer = null;

const transport = createLiveTransport({
  leadSec: START_LEAD_SEC,
  endSec: () => getChaosBake().A.duration,
  plan: () => { const doc = getChaosParams(); const B = getChaosBake(doc); return { doc, B, endSec: B.A.duration }; }, // memoised: no integration unless the signature changed / 캐시
  masterGain: () => MASTER,
  output: (ctx) => studioLiveOutput(ctx, 'chaos', () => getChaosParams().tremolo, getOutputBus(ctx)), // → studio output tremolo → bus / 스튜디오 출력 트레몰로 경유
  schedule: (ctx, master, { doc, B }, { when, fromSec, nodes }) => {
    scheduleChaos(ctx, master, { doc, B, nowTime: when, cueSec: fromSec, nodeList: nodes, pitchWarp: focusedPitchHook('chaos') });
    return { B };
  },
  onClear: () => { if (refreshTimer !== null) clearTimeout(refreshTimer); refreshTimer = null; },
});

export const isChaosPlaying = transport.isPlaying;
export const getChaosPlayheadSec = transport.playheadSec;
/**
 * Play from the shared cue, or from `fromSec` without moving the cue (Locate drop audition).
 * 큐부터 재생, 또는 큐를 옮기지 않고 fromSec부터 재생 (이동 도구로 놓았을 때).
 */
export const startChaosAudio = transport.start;
/** Stop with a short fade; the playhead is cleared. / 짧은 페이드로 정지 */
export const stopChaosAudio = transport.stop;
export const toggleChaosPause = transport.togglePause;
export const toggleChaosPlay = transport.togglePlay;
/** Re-schedule from the playhead now (an edit the bake does not see, e.g. line S / M). / 플레이헤드부터 재스케줄 */
export function restartChaosAudio() {
  if (transport.pass()) setTimeout(() => { if (transport.pass()) transport.restart(transport.playheadSec()); }, 120);
}

/** Baked result currently sounding (null when stopped). / 현재 재생 중인 베이킹 결과 */
export function getLiveBake() {
  return transport.pass()?.B || null;
}

/**
 * The document changed while playing: once edits settle (debounced), re-schedule from the
 * playhead with the new bake (cross-fade). Never integrates by itself — it reads the cache the
 * edit already filled. / 재생 중 편집: 디바운스 후 플레이헤드부터 새 베이킹으로 재스케줄.
 */
export function refreshChaosLive(B) {
  const live = transport.pass();
  if (!live || live.B === B) return;
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    const pass = transport.pass();
    if (!pass || pass.B === getChaosBake()) return;
    const sec = transport.playheadSec();
    if (sec < pass.endSec - 0.05) transport.restart(sec);
  }, 140);
}

// --------------------------------------------------------------------------
// Offline render, WAV and baked JSON / 오프라인 렌더링, WAV, 베이킹 JSON
// --------------------------------------------------------------------------

/** Offline render. timeScale = Tempo Manager rate (pitch kept; masks / warps in real time). / 오프라인 렌더 (timeScale = 음고 유지 배속) */
export async function renderChaosBuffer({ doc = getChaosParams(), sampleRate = EXPORT_SAMPLE_RATE, channels = 2, outputStage = true, ampMask = null, pitchWarp = null, brightWarp = null, timeScale = 1 } = {}) {
  const B = getChaosBake(doc);
  const ts = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const endSec = B.A.duration / ts;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(channels, Math.ceil((endSec + 0.05) * sampleRate), sampleRate);
  const master = ctx.createGain();
  master.gain.value = MASTER;
  connectStudioOutput(ctx, master, outputStage ? createOfflineOutput(ctx) : ctx.destination, doc.tremolo); // same tremolo as live / 실시간과 같은 트레몰로
  scheduleChaos(ctx, master, { doc, B, nowTime: 0, cueSec: 0, ampMask, pitchWarp, brightWarp, timeScale: ts });
  return ctx.startRendering();
}

/** Render at 48 kHz / 16-bit and download. / 48 kHz WAV 내보내기 */
export async function exportChaosWav({ download = true } = {}) {
  const doc = getChaosParams();
  const buf = await renderChaosBuffer({ doc });
  if (!buf) return { ok: false, message: t('toast.noAudio') };
  const wav = encodeWav(buf);
  const filename = `Chaos_${getChaosSystem(doc.system).id}_N${doc.voices}_T${(buf.length / buf.sampleRate).toFixed(2)}s.wav`;
  const blob = new Blob([wav], { type: 'audio/wav' });
  if (download) triggerDownload(blob, filename);
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i])); }
  return { ok: true, filename, bytes: wav.byteLength, peak, message: t('toast.wavDone', filename) };
}

/** Export the baked curves + analysis as JSON. / 베이킹 곡선·분석 JSON 내보내기 */
export function exportChaosJson({ download = true } = {}) {
  const doc = getChaosParams();
  const B = getChaosBake(doc);
  const A = B.A;
  const stride = 4; // 50 pts / s / 초당 50점
  const r = (x, d = 4) => Number(x.toFixed(d));
  const payload = {
    plugin: 'FlexatoneChaosStudio',
    version: '0.1',
    document: { ...doc, view: undefined },
    analysis: { lyapunov: A.lyapunov, fitSlope: A.fitSlope, divergeSec: A.divergeSec, divergeSim: A.divergeSim, attractorDiameter: A.ref.diam, dt: A.dt, steps: A.steps },
    sampleRate: BAKE_RATE / stride,
    voices: B.voices.map((v, i) => {
      const pick = (arr) => Array.from({ length: Math.ceil(arr.length / stride) }, (_, k) => r(arr[k * stride]));
      return { index: i, pan: voicePan(i, A.N, Number(doc.timbre.width) || 0), pitchMidi: pick(v.pitch), gain: pick(v.gain), bright: pick(v.bright), diverged: A.voices[i].diverged };
    }),
  };
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  if (download) triggerDownload(blob, `Chaos_${A.sysId}_Baked.json`);
  return payload;
}

registerSelfCheck('Chaos audio: Sampler — shared sample sounds in every voice, own sample replaces it, missing file is silent', async (a) => {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline || typeof globalThis.AudioBuffer !== 'function') { a.ok(true, 'Web Audio unavailable — skipped'); return; }
  const sr = 48000;
  const tone = (hz) => Float32Array.from({ length: sr }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sr) * 0.8);
  const e1 = addSample({ name: 'check-chaos-shared', sampleRate: sr, data: tone(220) });
  const e2 = addSample({ name: 'check-chaos-own', sampleRate: sr, data: tone(330) });
  try {
    const base = { voices: 2, duration: 1, simTime: 5, transient: 2, tremolo: undefined };
    const render = async (timbre) => {
      const buf = await renderChaosBuffer({ doc: normalizeChaosDoc({ ...base, timbre: { baseGain: 0.8, width: 1, brightAmt: 0, ...timbre } }), sampleRate: sr, outputStage: false });
      const rms = (c) => { const d = buf.getChannelData(c); let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i]; return Math.sqrt(s / d.length); };
      return [rms(0), rms(1)];
    };
    const shared = { id: e1.id, root: 60, loop: 'loop' };
    const [l, r] = await render({ mode: 'sample', sample: shared });
    a.ok(l > 1e-3 && r > 1e-3, `shared sample sounds left ${l.toFixed(4)} and right ${r.toFixed(4)}`);
    const [l2, r2] = await render({ mode: 'sample', sample: shared, voiceSamples: { 1: { id: 'no-such-file', root: 60 } } });
    a.ok(l2 > 1e-3 && r2 < 1e-5, `voice 2 with a missing file of its own is silent (right ${r2.toExponential(1)})`);
    const [l3, r3] = await render({ mode: 'sample', sample: { id: 'no-such-file' }, voiceSamples: { 1: { id: e2.id, root: 60, loop: 'loop' } } });
    a.ok(l3 < 1e-5 && r3 > 1e-3, `only the voice with its own sample sounds (left ${l3.toExponential(1)}, right ${r3.toFixed(4)})`);
    a.near(sampleCutoffHz(440, 0, 0), 18000, 1e-6, 'amount 0 → open');
    a.near(sampleCutoffHz(440, 1, 1), 18000, 1e-6, 'bright 1 → open');
    a.near(sampleCutoffHz(440, 1, 0), 660, 1e-6, 'amount 1, bright 0 → 1.5 f');
  } finally { _forgetSample(e1.id); _forgetSample(e2.id); }
}, { group: 'studio' });
