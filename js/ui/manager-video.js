/**
 * Flexatone — ui/manager-video.js
 * Layer 4 (ui): "Export video" for the Manager's Master View. Renders the same scene as the live
 * Master View (ui/manager-panel.js drawScene) into an off-screen canvas at a chosen size, plays the
 * exported cycle mix (the same audio as "Export cycle WAV") into it, and records both with
 * MediaRecorder (MP4 where the browser can, else WebM). Layers — grid, axes, curves / graphics,
 * ranges & shapes, cycle markers, playhead, legend, spectrum — can each be left out.
 * Recording runs in real time (one cycle takes one cycle length).
 * Background: dark / black / white or any colour. Time window: the Master View's as set while working — zoomed in,
 * the video shows the same span and follows the playhead as set in Settings; the playhead's dots follow
 * Settings → Playback too. Only the playhead is drawn (no cue).
 * 계층 4 (ui): 매니저 마스터 뷰 "동영상 내보내기". 실시간 마스터 뷰와 같은 장면을 지정 크기로 그리고,
 * 사이클 WAV와 같은 믹스를 함께 MediaRecorder로 녹화 (가능하면 MP4, 아니면 WebM). 격자·축·그래픽·구간·
 * 사이클 표시·플레이헤드·범례·스펙트럼을 각각 끄고 켤 수 있음. 실시간 녹화 (사이클 길이만큼 걸림).
 */

import { t } from '../core/i18n.js';
import { clamp } from '../core/math-utils.js';
import { listInstances, getInstanceDoc, isInstanceAudible, trackRates } from '../core/manager-state.js';
import { tapeSemitones } from '../core/tempo.js';
import { runtimeStepScale } from '../modules/tempo-manager.js';
import { createRissetRuntime, stepRuntime, phaseToMidi, voiceAmplitude } from '../studios/risset/risset-core.js';
import { resolveRissetDoc } from '../studios/risset/risset-audio.js';
import * as mixer from '../audio/manager-mixer.js';
import { ensureAudioCtx, triggerDownload } from '../audio/audio-engine.js';
import { drawScene, viewMapDims, masterGeometry, masterCurvedView, masterWindow, customSceneTheme } from './manager-panel.js';
import { followTimeWindow } from './view-nav.js';
import { isLightColor, shadeColor } from './monitor-bg.js';
import { showVideoProgress, hideVideoProgress } from './studio-video.js';
import { renderVideoOffline, offlineVideoAvailable, pickSaveTarget, saveBlob, soundForVideo, videoSoundKey, confirmVideoStop, videoSizeOf, videoSizeOptions } from './video-encode.js';
import { getProjectFileName } from './file-name-chip.js';
import { restoreOpts, persistOpts } from './persist-opts.js';


const FORMATS = [
  { id: 'mp4', ext: 'mp4', label: 'MP4 (H.264 / AAC)', mimes: ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4'] },
  { id: 'webm', ext: 'webm', label: 'WebM (VP9 / Opus)', mimes: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] },
];

/** Layer checkboxes (id → i18n key). Spectrum is drawn here, the rest by drawScene. / 레이어 */
const LAYERS = [
  ['grid', 'mgrVid.grid'],
  ['axes', 'mgrVid.axes'],
  ['graphics', 'mgrVid.graphics'],
  ['regions', 'mgrVid.regions'],
  ['markers', 'mgrVid.markers'],
  ['playhead', 'mgrVid.playhead'],
  ['legend', 'mgrVid.legend'],
  ['spectrum', 'mgrVid.spectrum'],
];

// Settings persist across reloads (localStorage — ui/persist-opts.js) / 새로고침 후에도 유지되는 설정
const opts = {
  layers: { grid: true, axes: true, graphics: true, regions: true, markers: true, playhead: true, legend: false, spectrum: false },
  theme: 'dark',
  bgColor: '#1e293b', // the 'custom' theme's colour / 직접 고른 배경색
  size: '1080p',
  fps: 30,
  format: null,
  cycles: 1,
  audio: true,
  monitor: true,
  lineScale: 1,
  view: null, // 'cartesian' | 'curved'; null = follow the Master View when the dialog opens / 보기 (처음엔 마스터 뷰를 따름)
};
restoreOpts('managerVideo', opts);
const saveOpts = persistOpts('managerVideo', () => opts);

let dlg = null;
let job = null; // running recording / 진행 중 녹화

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function supportedFormats() {
  const MR = globalThis.MediaRecorder;
  if (!MR) return [];
  const out = [];
  for (const f of FORMATS) {
    const mime = f.mimes.find((m) => { try { return MR.isTypeSupported(m); } catch { return false; } });
    if (mime) out.push({ ...f, mime });
  }
  return out;
}

/** Open the Export video dialog. / 동영상 내보내기 대화상자 열기 */
export function openMasterVideoDialog({ hooks } = {}) {
  if (dlg) { dlg.focus(); return; }
  const formats = supportedFormats();
  if (!formats.length || !HTMLCanvasElement.prototype.captureStream) {
    hooks?.showToast?.(t('mgrVid.unsupported'), 'error');
    return;
  }
  if (!opts.format || !formats.some((f) => f.id === opts.format)) opts.format = formats[0].id;
  if (opts.view === null) opts.view = masterCurvedView() ? 'curved' : 'cartesian';
  dlg = document.createElement('div');
  dlg.className = 'mgr-vid-backdrop';
  dlg.tabIndex = -1;
  const C = mixer.cycleLength();
  dlg.innerHTML = `
    <div class="mgr-vid" role="dialog" aria-label="${esc(t('mgrVid.title'))}">
      <div class="mgr-vid-head"><b>${esc(t('mgrVid.title'))}</b><span class="mgr-muted">${esc(t('mgrVid.sub'))}</span><span style="flex:1"></span><button class="mgr-btn" data-v="close">✕</button></div>
      <div class="mgr-vid-body">
        <div class="mgr-vid-preview"><canvas id="mgrVidCanvas"></canvas></div>
        <div class="mgr-vid-opts">
          <fieldset><legend>${esc(t('mgrVid.layers'))}</legend>
            ${LAYERS.map(([id, key]) => `<label><input type="checkbox" data-layer="${id}" ${opts.layers[id] ? 'checked' : ''}> ${esc(t(key))}</label>`).join('')}
            <div class="mgr-vid-row"><button class="mgr-btn tiny" data-v="all">${esc(t('mgrVid.all'))}</button><button class="mgr-btn tiny" data-v="clean">${esc(t('mgrVid.curvesOnly'))}</button></div>
          </fieldset>
          <fieldset><legend>${esc(t('mgrVid.look'))}</legend>
            <label>${esc(t('mgrVid.background'))} <select data-o="theme">${['dark', 'black', 'white', 'custom'].map((k) => `<option value="${k}" ${opts.theme === k ? 'selected' : ''}>${esc(t(`mgrVid.bg.${k}`))}</option>`).join('')}</select> <input type="color" value="${esc(opts.bgColor)}" data-o="bgColor" style="width:40px;height:22px;padding:0;vertical-align:middle" ${opts.theme === 'custom' ? '' : 'hidden'}></label>
            <label title="${esc(t(mixer.getMasterViewWarp() ? 'mgrVid.viewTip' : 'mgr.warpGridNone'))}">${esc(t('mgrVid.view'))} <select data-o="view">${['cartesian', 'curved'].map((k) => `<option value="${k}" ${opts.view === k ? 'selected' : ''}>${esc(t(`mgrVid.view.${k}`))}</option>`).join('')}</select></label>
            <label>${esc(t('mgrVid.lineWidth'))} <select data-o="lineScale">${[1, 1.5, 2, 3].map((k) => `<option value="${k}" ${opts.lineScale === k ? 'selected' : ''}>${k}×</option>`).join('')}</select></label>
          </fieldset>
          <fieldset><legend>${esc(t('mgrVid.output'))}</legend>
            <label>${esc(t('mgrVid.size'))} <select data-o="size">${videoSizeOptions(opts.size)}</select></label>
            <label>${esc(t('mgrVid.fps'))} <select data-o="fps">${[24, 30, 60].map((k) => `<option value="${k}" ${opts.fps === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
            <label>${esc(t('mgrVid.format'))} <select data-o="format">${formats.map((f) => `<option value="${f.id}" ${opts.format === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select></label>
            <label>${esc(t('mgrVid.cycles'))} <input type="number" min="1" max="32" step="1" value="${opts.cycles}" data-o="cycles" style="width:56px"></label>
            <label><input type="checkbox" data-o="audio" ${opts.audio ? 'checked' : ''}> ${esc(t('mgrVid.audio'))}</label>
            <label><input type="checkbox" data-o="monitor" ${opts.monitor ? 'checked' : ''}> ${esc(t('mgrVid.monitor'))}</label>
          </fieldset>
          <div class="mgr-muted mgr-vid-note" id="mgrVidNote"></div>
        </div>
      </div>
      <div class="mgr-vid-foot">
        <div class="mgr-vid-progress"><span id="mgrVidBar"></span></div>
        <span class="mgr-mono mgr-muted" id="mgrVidStatus"></span>
        <span style="flex:1"></span>
        <button class="mgr-btn" data-v="cancel">${esc(t('mgr.cancel'))}</button>
        <button class="mgr-btn play" data-v="record">● ${esc(t('mgrVid.record'))}</button>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('change', onChange);
  dlg.addEventListener('input', (e) => { if (e.target.dataset.o === 'bgColor') { opts.bgColor = e.target.value; drawPreview(); } });
  dlg.addEventListener('click', (e) => onClick(e, hooks));
  dlg.addEventListener('keydown', async (e) => { if (e.key === 'Escape') { e.stopPropagation(); if (!job || await confirmVideoStop()) close(); } });
  dlg.focus();
  updateNote(C);
  drawPreview();
}

function close() {
  saveOpts();
  if (job) cancelJob();
  dlg?.remove();
  dlg = null;
}

function onChange(e) {
  const el = e.target;
  if (el.dataset.layer) opts.layers[el.dataset.layer] = el.checked;
  const k = el.dataset.o;
  if (k === 'audio' || k === 'monitor') opts[k] = el.checked;
  else if (k === 'fps' || k === 'lineScale') opts[k] = Number(el.value);
  else if (k === 'cycles') opts.cycles = clamp(Math.round(Number(el.value) || 1), 1, 32);
  else if (k) opts[k] = el.value;
  if (k === 'theme') { const c = dlg.querySelector('input[data-o="bgColor"]'); if (c) c.hidden = opts.theme !== 'custom'; }
  updateNote(mixer.cycleLength());
  drawPreview();
}

function setLayers(on) {
  for (const id of Object.keys(opts.layers)) opts.layers[id] = on.includes(id);
  for (const el of dlg.querySelectorAll('[data-layer]')) el.checked = !!opts.layers[el.dataset.layer];
  drawPreview();
}

async function onClick(e, hooks) {
  const el = e.target.closest('[data-v]');
  if (!el && e.target === dlg && !job) { close(); return; }
  if (!el) return;
  switch (el.dataset.v) {
    case 'close': if (!job || await confirmVideoStop()) close(); break;
    case 'cancel': if (job) askCancel(); else close(); break;
    case 'all': setLayers(LAYERS.map(([id]) => id)); break;
    case 'clean': setLayers(['graphics']); break;
    case 'record': if (!job) await record(hooks); break;
    default: break;
  }
}

function updateNote(C) {
  const note = dlg?.querySelector('#mgrVidNote');
  if (!note) return;
  const sec = C * opts.cycles;
  note.textContent = t('mgrVid.note', sec.toFixed(1));
}

// --------------------------------------------------------------------------
// Frame drawing / 프레임 그리기
// --------------------------------------------------------------------------

function sizeOf() {
  return videoSizeOf(opts.size);
}

/**
 * Draw one video frame: Master View scene (+ spectrum strip). / 동영상 한 프레임
 * @param {CanvasRenderingContext2D} ctx @param {number} W @param {number} H
 */
function drawFrame(ctx, W, H, { pos, risset = [], analyser = null }) {
  const g = masterGeometry();
  const scale = Math.max(1, Math.min(W, H) / 360); // label size relative to the frame / 프레임 대비 글자 크기
  const specH = opts.layers.spectrum ? Math.round(H * 0.18) : 0;
  const win = frameWindow(pos);
  const v = viewMapDims(W, H - specH, scale, g, { axes: opts.layers.axes, viewLen: win.span, t0: win.t0, lineScale: opts.lineScale });
  // Curved view: notes as written, grid bent (as with ⌇ Curved grid on) / 곡률 보기: 쓰인 음, 휜 격자
  drawScene(ctx, v, g, { pos, cue: null, risset, layers: opts.layers, theme: opts.theme, themeColors: opts.theme === 'custom' ? customSceneTheme(bgHex()) : null, export: true, viewWarp: mixer.getMasterViewWarp(), warpGrid: opts.view === 'curved' });
  if (specH) drawSpectrumStrip(ctx, 0, H - specH, W, specH, scale, analyser);
}

const bgHex = () => (/^#[0-9a-f]{6}$/i.test(opts.bgColor || '') ? opts.bgColor.toLowerCase() : '#0b0d11');

// The time window of the video: the whole cycle, or — when the Master View is zoomed in — its span, moved
// along with the playhead as Settings → Follow playhead says. Reset at the start of each recording.
// 동영상 시간 창: 사이클 전체, 또는 (마스터 뷰를 확대한 경우) 같은 폭으로 플레이헤드를 따라감 (설정대로)
let vidWin = null;
function resetFrameWindow() { vidWin = null; }
function frameWindow(pos) {
  const mw = masterWindow();
  if (!mw.zoomed) return { t0: 0, span: viewLenFor() };
  if (!vidWin) vidWin = { t0: mw.t0, span: mw.span };
  const end = Math.max(viewLenFor(), mw.viewLen);
  const f = followTimeWindow(vidWin.t0, vidWin.t0 + vidWin.span, pos, { ceil: end });
  if (f) vidWin.t0 = f[0];
  return vidWin;
}

/** The video shows the cycle (plus a little air), not the panel's rounded view length. / 사이클 길이 기준 */
function viewLenFor() {
  const C = mixer.cycleLength();
  return Math.max(0.5, C * 1.02);
}

const SPEC_THEME = {
  dark: { bg: '#0b0d11', grid: '#12151b', text: '#2f3641', line: 'rgba(248,250,252,.45)' },
  black: { bg: '#000000', grid: '#141414', text: '#404040', line: 'rgba(255,255,255,.45)' },
  white: { bg: '#f5f6f8', grid: '#d6dae1', text: '#939ba8', line: 'rgba(18,21,27,.45)' },
};

function specCustom(bg) {
  const light = isLightColor(bg);
  return { bg, grid: shadeColor(bg, light ? -0.1 : 0.08), text: light ? '#6b7482' : '#6b7482', line: light ? 'rgba(18,21,27,.45)' : 'rgba(248,250,252,.45)' };
}

let specBuf = null;
function drawSpectrumStrip(ctx, x0, y0, w, h, dpr, analyser) {
  const th = opts.theme === 'custom' ? specCustom(bgHex()) : SPEC_THEME[opts.theme] || SPEC_THEME.dark;
  ctx.save();
  ctx.translate(x0, y0);
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, w, h);
  const fx = (hz) => (Math.log(hz / 20) / Math.log(1000)) * w;
  ctx.font = `${9 * dpr}px JetBrains Mono, monospace`;
  for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    if (opts.layers.grid) {
      ctx.strokeStyle = th.grid;
      ctx.lineWidth = dpr;
      ctx.beginPath(); ctx.moveTo(fx(hz), 0); ctx.lineTo(fx(hz), h); ctx.stroke();
    }
    if (opts.layers.axes) { ctx.fillStyle = th.text; ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : `${hz}`, fx(hz) + 2 * dpr, h - 3 * dpr); }
  }
  if (analyser) {
    if (!specBuf || specBuf.length !== analyser.frequencyBinCount) specBuf = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(specBuf);
    const sr = analyser.context.sampleRate;
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(56,189,248,.8)');
    grad.addColorStop(0.5, 'rgba(167,139,250,.8)');
    grad.addColorStop(1, 'rgba(52,211,153,.8)');
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 1; i < specBuf.length; i++) {
      const hz = (i * sr) / (2 * specBuf.length);
      if (hz < 20 || hz > 20000) continue;
      ctx.lineTo(fx(hz), h - clamp((specBuf[i] + 100) / 100, 0, 1) * (h - 4 * dpr));
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.2 * dpr;
    ctx.stroke();
  }
  ctx.restore();
}

function drawPreview() {
  const c = dlg?.querySelector('#mgrVidCanvas');
  if (!c || job) return;
  const { w, h } = sizeOf();
  // Preview at reduced resolution, same proportions / 같은 비율, 낮은 해상도 미리보기
  const k = Math.min(1, 960 / Math.max(w, h));
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const ctx = c.getContext('2d');
  ctx.save();
  ctx.scale(k, k);
  resetFrameWindow();
  drawFrame(ctx, w, h, { pos: mixer.getCycleCue() });
  ctx.restore();
}

// --------------------------------------------------------------------------
// Risset voices for the video (headless runtime, same clock as the recording)
// 동영상용 리세 보이스 (헤드리스 런타임, 녹화와 같은 시계)
// --------------------------------------------------------------------------

function createRissetSims() {
  const sims = [];
  for (const inst of listInstances()) {
    if (inst.studio !== 'risset' || !inst.inCycle || !isInstanceAudible(inst)) continue;
    const params = resolveRissetDoc(getInstanceDoc(inst));
    sims.push({ inst, params, rt: null, last: null, trail: [], semis: tapeSemitones(trackRates(inst).tape) });
  }
  return sims;
}

function stepRissetSims(sims, pos) {
  const out = [];
  for (const s of sims) {
    const a = Number(s.inst.start) || 0;
    const L = mixer.clipLength(s.inst);
    if (pos < a || pos >= a + L) { s.rt = null; s.last = null; s.trail = []; continue; }
    if (!s.rt || s.last === null || pos < s.last) { s.rt = createRissetRuntime(s.params); s.last = a; s.trail = []; }
    let dt = pos - s.last;
    const rate = trackRates(s.inst).rate;
    while (dt > 1e-6) { const d = Math.min(0.025, dt); stepRuntime(s.params, s.rt, runtimeStepScale(d, rate), { running: true }); dt -= d; }
    s.last = pos;
    const N = s.params.voiceCount;
    const ms = new Float32Array(N);
    const as = new Float32Array(N);
    for (let i = 0; i < N; i++) { ms[i] = phaseToMidi(s.params, s.rt.phases[i]) + s.semis; as[i] = voiceAmplitude(s.params, s.rt, i); }
    s.trail.push({ t: pos, ms, as });
    if (s.trail.length > 900) s.trail.splice(0, s.trail.length - 900);
    out.push({ inst: s.inst, tc: pos, ms, as, trail: s.trail, wf: s.inst.warp?.on ? mixer.getTrackChain(s.inst.id) : mixer.getTrackWarp(s.inst.id), audible: true });
  }
  return out;
}

// --------------------------------------------------------------------------
// Recording / 녹화
// --------------------------------------------------------------------------

function setBusy(on) {
  if (!dlg) return;
  for (const el of dlg.querySelectorAll('.mgr-vid-opts input, .mgr-vid-opts select, .mgr-vid-opts button, [data-v="record"]')) el.disabled = on;
  dlg.classList.toggle('busy', on);
}

let lastFrac = 0;
/** Status line + progress: bar, whole % and the floating badge (ui/studio-video.js) while a video is made. / 진행률 표시 */
function status(text, frac = null, { badge = !!job || busyRender } = {}) {
  if (frac !== null) lastFrac = clamp(frac, 0, 1);
  const pct = Math.floor(lastFrac * 100);
  const st = dlg?.querySelector('#mgrVidStatus');
  if (st) st.textContent = badge || frac === 1 ? `${pct}% · ${text}` : text;
  const bar = dlg?.querySelector('#mgrVidBar');
  if (bar && frac !== null) bar.style.width = `${lastFrac * 100}%`;
  if (badge) showVideoProgress({ label: t('mgrVid.title'), frac: lastFrac, text, onStop: job ? () => askCancel() : null });
}
let busyRender = false;

async function record(hooks) {
  const C = mixer.cycleLength();
  if (!(C > 0.05)) { hooks?.showToast?.(t('mgr.nothingToPlay'), 'error'); return; }
  if (offlineVideoAvailable()) { await recordOffline(hooks, C); return; } // frame-exact render (default) / 프레임 단위 렌더
  const fmt = supportedFormats().find((f) => f.id === opts.format) || supportedFormats()[0];
  const { w: W, h: H } = sizeOf();
  const total = C * opts.cycles;
  setBusy(true);
  busyRender = true;
  status(t('mgr.exporting'), 0);
  mixer.stopAllManager();
  const actx = await ensureAudioCtx();
  let buffer = null;
  if (opts.audio || opts.layers.spectrum) {
    const res = await mixer.exportCycleWav({ download: false });
    if (res.ok) buffer = res.buffer;
    else if (opts.audio) hooks?.showToast?.(t('mgrVid.silent'), 'info');
  }
  busyRender = false;
  if (!dlg) { hideVideoProgress(); return; } // closed while rendering / 렌더링 중 닫힘

  // Video: the dialog preview canvas becomes the recording surface / 미리보기 캔버스 = 녹화 화면
  const canvas = dlg.querySelector('#mgrVidCanvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const vStream = canvas.captureStream(opts.fps);
  const tracks = [...vStream.getVideoTracks()];

  // Audio: exported mix → (analyser) → recorder (and speakers when monitoring) / 오디오 경로
  const nodes = [];
  let src = null;
  let analyser = null;
  if (buffer) {
    src = actx.createBufferSource();
    src.buffer = buffer;
    src.loop = opts.cycles > 1;
    analyser = actx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.6;
    src.connect(analyser);
    nodes.push(src, analyser);
    if (opts.audio) {
      const dest = actx.createMediaStreamDestination();
      analyser.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
      nodes.push(dest);
    }
    if (opts.monitor) analyser.connect(actx.destination);
  }

  const stream = new MediaStream(tracks);
  const px = W * H * opts.fps;
  const rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: Math.round(clamp(px * 0.12, 2e6, 60e6)), audioBitsPerSecond: 256000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };

  const sims = createRissetSims();
  resetFrameWindow();
  const lead = 0.25;
  job = { rec, src, nodes, raf: null, cancelled: false, tracks };
  drawFrame(ctx, W, H, { pos: 0, risset: stepRissetSims(sims, 0), analyser });
  rec.start(1000);
  const t0 = actx.currentTime + lead;
  if (src) { src.start(t0); src.stop(t0 + total); }

  const done = new Promise((resolve) => { rec.onstop = resolve; });
  const tick = () => {
    if (!job) return;
    const el = actx.currentTime - t0;
    const p = clamp(el, 0, total);
    const pos = p >= total ? C : p % C;
    drawFrame(ctx, W, H, { pos, risset: stepRissetSims(sims, pos), analyser });
    status(t('mgrVid.recording', p.toFixed(1), total.toFixed(1)), p / total);
    if (el >= total + 0.15) { finish(); return; }
    job.raf = requestAnimationFrame(tick);
  };
  const finish = () => { if (rec.state !== 'inactive') rec.stop(); };
  job.finish = finish;
  job.raf = requestAnimationFrame(tick);
  await done;

  const j = job;
  job = null;
  cleanup(j);
  setBusy(false);
  if (j.cancelled) { status(t('mgrVid.cancelled'), 0, { badge: false }); hideVideoProgress(); drawPreview(); return; }
  const blob = new Blob(chunks, { type: fmt.mime.split(';')[0] });
  const filename = `Flexatone_Master_${W}x${H}_T${total.toFixed(2)}s.${fmt.ext}`;
  triggerDownload(blob, filename);
  status(t('mgrVid.done', filename, (blob.size / 1048576).toFixed(1)), 1, { badge: true });
  hideVideoProgress(4000);
  hooks?.showToast?.(t('mgrVid.done', filename, (blob.size / 1048576).toFixed(1)));
  drawPreview();
}

function cleanup(j) {
  if (!j) return;
  cancelAnimationFrame(j.raf);
  try { j.src?.stop(); } catch { /* not started / already stopped */ }
  for (const n of j.nodes) { try { n.disconnect(); } catch { /* ignore */ } }
  for (const tr of j.tracks) { try { tr.stop(); } catch { /* ignore */ } }
}

/** Stop asked from a button: every stop here throws the video away, so ask first. / 정지는 버림이므로 먼저 확인 */
async function askCancel() {
  if (!job || job.cancelled) return;
  if (await confirmVideoStop()) cancelJob();
}

function cancelJob() {
  if (!job) return;
  job.cancelled = true;
  if (job.rec.state !== 'inactive') job.rec.stop();
}

// --------------------------------------------------------------------------
// Offline render (ui/video-encode.js): every frame drawn for its own cycle time, H.264 + AAC MP4. Works in a
// background tab and is never short of frames. The spectrum strip has no live analyser here (drawn empty).
// 오프라인 렌더: 프레임마다 사이클 시각을 그려 H.264 + AAC MP4로. 백그라운드 탭에서도 동작. 스펙트럼은 비어 있음.
// --------------------------------------------------------------------------

async function recordOffline(hooks, C) {
  const { w: W, h: H } = sizeOf();
  const total = C * opts.cycles;
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const file = (getProjectFileName() || '').replace(/\.json$/i, '');
  const base = `${file ? `${file}_` : 'Flexatone_'}Master_${W}x${H}_${stamp}`;
  const handle = await pickSaveTarget(`${base}.mp4`); // inside the click / 클릭 안에서
  if (handle === 'cancel') return;
  setBusy(true);
  busyRender = true;
  job = { cancelled: false, offline: true, rec: { state: 'inactive', stop() {} }, nodes: [], tracks: [] };
  status(t('mgr.exporting'), 0);
  mixer.stopAllManager();
  try {
    let audio = null;
    if (opts.audio) {
      // Sound first, saved as a WAV and kept for the next render of the same document / 소리 먼저 — WAV로 저장, 다음 렌더에 재사용
      const key = await videoSoundKey({ cycle: true });
      const got = await soundForVideo({
        key,
        wavName: `${base}.wav`,
        render: async () => { const r = await mixer.exportCycleWav({ download: false }); return r.ok ? r.buffer : null; },
        onStatus: (s) => status(s, 0.03),
      });
      const res = { ok: !!got.buffer, buffer: got.buffer };
      if (res.ok) {
        const b = res.buffer;
        const n = Math.round(total * b.sampleRate);
        audio = new AudioBuffer({ length: n, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate });
        for (let c = 0; c < b.numberOfChannels; c++) { const src = b.getChannelData(c); const dst = audio.getChannelData(c); for (let o = 0; o < n; o += src.length) dst.set(src.subarray(0, Math.min(src.length, n - o)), o); }
      } else hooks?.showToast?.(t('mgrVid.silent'), 'info');
    }
    busyRender = false;
    if (!dlg || job.cancelled) throw new Error('cancelled');
    const canvas = dlg.querySelector('#mgrVidCanvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const sims = createRissetSims();
    resetFrameWindow();
    const frames = Math.max(1, Math.round(total * opts.fps));
    const res = await renderVideoOffline({
      W, H, fps: opts.fps, duration: total, canvas, audio,
      cancelled: () => !job || job.cancelled,
      draw: (i, tt) => { const pos = tt >= total ? C : tt % C; drawFrame(ctx, W, H, { pos, risset: stepRissetSims(sims, pos), analyser: null }); },
      onProgress: (f, phase) => status(phase === 'mux' ? t('mgrVid.rMux') : t('mgrVid.rFrames', Math.round(f * frames), frames), phase === 'mux' ? 0.99 : 0.05 + f * 0.93),
    });
    if (!res) throw new Error('cancelled');
    const name = `${base}.${res.ext}`;
    const where = await saveBlob(res.blob, name, res.ext === 'mp4' ? handle : null);
    const mb = (res.blob.size / 1048576).toFixed(1);
    status(t('mgrVid.done', where, mb), 1, { badge: true });
    hooks?.showToast?.(t('mgrVid.done', where, mb));
    hideVideoProgress(5000);
  } catch (err) {
    if (String(err?.message) === 'cancelled') { status(t('mgrVid.cancelled'), 0, { badge: false }); hideVideoProgress(); }
    else { console.error('[Flexatone] master video render:', err); status(String(err?.message || err), 0, { badge: false }); hooks?.showToast?.(String(err?.message || err), 'error'); hideVideoProgress(); }
  } finally {
    busyRender = false;
    job = null;
    setBusy(false);
    drawPreview();
  }
}
