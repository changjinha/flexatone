/**
 * Flexatone — studios/cloud/cloud-canvases.js
 * Cloud Studio UI tier: event scatter (time × pitch), side histogram vs theoretical PDF, and the
 * time-curve strip editor (density / center / width / collapse).
 * 클라우드 스튜디오 UI: 이벤트 산점도, 옆 히스토그램(이론 PDF 비교), 시간 곡선 편집 스트립.
 *
 * Layer note / 계층 메모: UI-tier file inside the studio folder; only cloud-panels.js imports it.
 * Performance: all events are drawn ONCE into an offscreen layer (batched by gain bucket) keyed by
 * signature + view + size; each frame only blits it and highlights the events under the playhead.
 * 모든 이벤트는 오프스크린에 한 번만 그리고(게인 구간별 일괄), 프레임마다 블릿 + 재생 중 이벤트만 강조.
 * Interaction: drag = pan · wheel = time zoom (Shift = pitch) · double-click = cue.
 * Strip: Custom engine → drag points, click empty space to add, Alt/right-click a point to delete.
 */

import { drawPitchGridMarks } from '../../ui/pitch-ruler.js';
import { gridOn, bindGridCanvas, gridEpoch } from '../../ui/monitor-grid.js';
import { clamp, roundTo } from '../../core/math-utils.js';
import { midiToFreq, midiToNoteName } from '../../core/units.js';
import { t } from '../../core/i18n.js';
import { appState, endHistoryGesture } from '../../core/state.js';
import { eventMidiU, eventSpaceU, eventPosU, eventBent, cloudBandAt, isShapeKey, buildPdfSampler, MASK_KEYS } from './cloud-engine.js';
import { lowerBound, eventMidiAt, curveTable, getCurve, evalCloudCurve, distributionPdf, pitchHistogram, buildSieveSet, CURVE_RANGES } from './cloud-engine.js';
import { editCloud } from '../cloud-studio.js';
import { drawCueLine, drawPlayheadLine } from '../../ui/transport-lines.js';
import { playheadDots } from '../../ui/playhead-dots.js';
import { wheelNavigate, scheduleFollow, followView } from '../../ui/view-nav.js';
import { sizeCanvas } from '../../ui/canvas-size.js';
import { cueOrAudition } from '../../ui/locate-tool.js';

const PAD = { left: 52, right: 12, top: 14, bottom: 22 };
const BLACK = new Set([1, 3, 6, 8, 10]);
const BUCKETS = 6;


function metrics(canvas, view, pad = PAD) {
  const { dpr, w, h } = sizeCanvas(canvas, 60, 40);
  const m = { dpr, w, h, plotW: Math.max(10, w - pad.left - pad.right), plotH: Math.max(10, h - pad.top - pad.bottom) };
  const tSpan = Math.max(0.1, view.tMax - view.tMin);
  const mSpan = Math.max(1, view.midiMax - view.midiMin);
  m.timeToX = (sec) => pad.left + ((sec - view.tMin) / tSpan) * m.plotW;
  m.xToTime = (px) => view.tMin + ((px - pad.left) / m.plotW) * tSpan;
  m.midiToY = (midi) => pad.top + (1 - (midi - view.midiMin) / mSpan) * m.plotH;
  m.yToMidi = (py) => view.midiMin + (1 - (py - pad.top) / m.plotH) * mSpan;
  return m;
}

const pos = (canvas, e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

function drawPianoGrid(ctx, m, view) {
  const gKeys = gridOn(ctx, 'keys'); // ⊞ grids of this monitor (ui/monitor-grid.js) / 모니터 격자 켜기·끄기
  const gOct = gridOn(ctx, 'octave');
  for (let midi = Math.floor(view.midiMin); midi <= Math.ceil(view.midiMax); midi++) {
    const pc = ((midi % 12) + 12) % 12;
    const yTop = m.midiToY(midi + 0.5);
    const yBot = m.midiToY(midi - 0.5);
    if (gKeys) {
      ctx.fillStyle = BLACK.has(pc) ? 'rgba(18, 21, 27, 0.85)' : 'rgba(30, 35, 43, 0.3)';
      ctx.fillRect(PAD.left, yTop, m.plotW, Math.max(1, yBot - yTop));
    }
    if (pc === 0 && gOct) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD.left, m.midiToY(midi));
      ctx.lineTo(PAD.left + m.plotW, m.midiToY(midi));
      ctx.stroke();
    }
  }
  drawPitchGridMarks(ctx, { x0: PAD.left, x1: PAD.left + m.plotW, midiMin: view.midiMin, midiMax: view.midiMax, midiToY: m.midiToY, studio: 'cloud' }); // the track's pitch grid (ui/pitch-ruler.js) / 트랙의 음고 격자
}

function drawAxes(ctx, m, view, length) {
  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#939ba8';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const step = view.midiMax - view.midiMin > 48 ? 12 : 6;
  for (let midi = Math.ceil(view.midiMin / step) * step; midi <= view.midiMax; midi += step) ctx.fillText(midiToNoteName(midi), PAD.left - 6, m.midiToY(midi));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const span = view.tMax - view.tMin;
  const ts = span > 60 ? 10 : span > 20 ? 5 : span > 8 ? 2 : span > 3 ? 1 : 0.5;
  const gTime = gridOn(ctx, 'time');
  for (let s = Math.ceil(view.tMin / ts) * ts; s <= view.tMax + 1e-6; s += ts) {
    const x = m.timeToX(s);
    ctx.fillText(`${roundTo(s, 1)}s`, x, PAD.top + m.plotH + 5);
    if (!gTime) continue;
    ctx.strokeStyle = 'rgba(47, 54, 65, 0.35)';
    ctx.beginPath();
    ctx.moveTo(x, PAD.top);
    ctx.lineTo(x, PAD.top + m.plotH);
    ctx.stroke();
  }
  // document end / 문서 끝
  const ex = m.timeToX(length);
  if (ex > PAD.left && ex < PAD.left + m.plotW) {
    ctx.fillStyle = 'rgba(11, 13, 17, 0.55)';
    ctx.fillRect(ex, PAD.top, PAD.left + m.plotW - ex, m.plotH);
  }
}

/**
 * @param {{ main: HTMLCanvasElement, hist: HTMLCanvasElement, strip: HTMLCanvasElement, hud: object }} els
 * @param {{ requestRender: Function, onHover?: Function }} opts
 */
/**
 * opts.edit = the edit function (the workspace passes the module-scoped one), opts.overlay(ctx, m, params)
 * draws on top of the main view (module bands), opts.pointer = { down, move, up } gets the main view's
 * pointer first (Locate on the bands) — down returns true when it took the gesture.
 * opts.edit = 편집 함수(모듈 범위), overlay = 메인 뷰 위 그리기(모듈 띠), pointer = 메인 뷰 포인터 우선 처리(Locate).
 */
const SP = { gain: 1, pan: 0 }; // scratch for eventSpaceU / 임시 객체
const POS = { x: 0, y: 0, d: 0 };
let planR = 0; // scale of the top view (m) / 평면도 축척

export function createCloudCanvases(els, { requestRender, edit = editCloud, overlay = null, pointer = null }) {
  const layer = document.createElement('canvas');
  let layerKey = '';
  let cur = { params: null, ev: null };
  let hoverSec = null;
  let drag = null;
  let stripDrag = null;
  let pointerOwned = false;

  // ------------------------------------------------------------------ main layer
  function buildLayer(m, params, ev) {
    layer.width = Math.floor(m.w * m.dpr);
    layer.height = Math.floor(m.h * m.dpr);
    const ctx = layer.getContext('2d');
    ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
    ctx.clearRect(0, 0, m.w, m.h);
    const view = params.view;
    drawPianoGrid(ctx, m, view);
    // sieve lines / 체 음고선
    if (params.pitch.sieve.enabled) {
      const set = buildSieveSet(params.pitch.sieve, Math.max(params.pitch.min, view.midiMin), Math.min(params.pitch.max, view.midiMax));
      if (set.length < 400) {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.2)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        for (const p of set) { const y = m.midiToY(p); ctx.moveTo(PAD.left, y); ctx.lineTo(PAD.left + m.plotW, y); }
        ctx.stroke();
      }
    }
    // center ± effective width band / 중심 ± 유효 폭 띠
    // (with the tendency mask: the two boundary lines, squeezed towards their middle by collapse) / 경향 마스크면 두 경계선
    const L = params.length;
    const cT = new Float64Array(256);
    const wT = new Float64Array(256);
    const kT = new Float64Array(256); // collapse is already inside the width here / 수렴은 폭에 이미 반영
    for (let i = 0; i < 256; i++) { const bd = cloudBandAt(params, i / 255); cT[i] = bd.c; wT[i] = bd.w; }
    ctx.beginPath();
    for (let i = 0; i < 256; i++) { const s = (i / 255) * L; const y = m.midiToY(cT[i] + wT[i] * (1 - kT[i])); i ? ctx.lineTo(m.timeToX(s), y) : ctx.moveTo(m.timeToX(s), y); }
    for (let i = 255; i >= 0; i--) { const s = (i / 255) * L; ctx.lineTo(m.timeToX(s), m.midiToY(cT[i] - wT[i] * (1 - kT[i]))); }
    ctx.closePath();
    ctx.fillStyle = 'rgba(167, 139, 250, 0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    for (let i = 0; i < 256; i++) { const s = (i / 255) * L; const y = m.midiToY(cT[i]); i ? ctx.lineTo(m.timeToX(s), y) : ctx.moveTo(m.timeToX(s), y); }
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // events, batched by gain bucket / 게인 구간별 일괄 그리기
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD.left, PAD.top, m.plotW, m.plotH);
    ctx.clip();
    const a = lowerBound(ev.t0, ev.n, view.tMin - ev.maxDur);
    const b = lowerBound(ev.t0, ev.n, view.tMax);
    // Third axis: 3 colour classes per gain bucket — timbre: dark / studio / bright; space, 3-D: left / centre / right.
    // Without a third axis in use every grain is in the middle class (the blue of before).
    // 세 번째 축: 게인 구간마다 색 3종 — 음색: 어두움 / 기본 / 밝음, 공간·3D: 왼쪽 / 가운데 / 오른쪽
    const side = (i) => {
      if (ev.spatial) { const p = eventSpaceU(ev, i, 0.5, SP).pan; return p < -0.2 ? 0 : p > 0.2 ? 2 : 1; }
      if (!ev.z) return 1;
      return ev.z[i] < 0.4 ? 0 : ev.z[i] > 0.6 ? 2 : 1;
    };
    const hue = ev.spatial ? ['244, 163, 92', '56, 189, 248', '95, 208, 168'] : ['129, 140, 248', '56, 189, 248', '253, 224, 71'];
    for (let k = 0; k < BUCKETS; k++) {
      const g = (k + 0.5) / BUCKETS;
      for (let c = 0; c < 3; c++) {
        ctx.strokeStyle = `rgba(${hue[c]}, ${(0.22 + 0.7 * g).toFixed(3)})`;
        ctx.lineWidth = 0.6 + 2 * g;
        ctx.beginPath();
        let any = false;
        for (let i = a; i < b; i++) {
          if (Math.min(BUCKETS - 1, Math.floor(ev.gain[i] * BUCKETS)) !== k || side(i) !== c) continue;
          any = true;
          const bent = eventBent(ev, i);
          const Q = ev.shapeIx && ev.shapeIx[i] ? 16 : 6; // a drawn grain path gets more segments / 그린 궤적은 더 잘게
          ctx.moveTo(m.timeToX(ev.t0[i]), m.midiToY(bent ? eventMidiU(ev, i, 0) : ev.p0[i]));
          if (bent) for (let q = 1; q <= Q; q++) ctx.lineTo(m.timeToX(ev.t0[i] + (ev.dur[i] * q) / Q), m.midiToY(eventMidiU(ev, i, q / Q))); // Doppler or a drawn path bends the line / 도플러·그린 궤적으로 휜 선
          else ctx.lineTo(m.timeToX(ev.t0[i] + ev.dur[i]), m.midiToY(ev.p1[i]));
        }
        if (any) ctx.stroke();
      }
    }
    ctx.restore();
    drawAxes(ctx, m, view, L);
  }

  /**
   * Top view of the grains that sound now (space / 3-D cloud): listener in the middle, front = up, one dot per
   * grain (size = level), a tail where it came from. Drawn in the top-right corner of the plot.
   * 지금 울리는 그레인을 위에서 본 모습 (공간·3D 구름): 가운데가 청취자, 위가 앞, 점 크기 = 레벨, 꼬리 = 지나온 길
   */
  function drawPlan(ctx, m, ev, ph, a, b) {
    const S = Math.min(132, Math.floor(Math.min(m.plotW, m.plotH) * 0.42));
    if (S < 60) return;
    const x0 = PAD.left + m.plotW - S - 8;
    const y0 = PAD.top + 8;
    let R = 2;
    for (let i = a; i < b; i++) { if (ev.t0[i] + ev.dur[i] < ph) continue; const p = eventPosU(ev, i, clamp((ph - ev.t0[i]) / ev.dur[i], 0, 1), POS); R = Math.max(R, Math.abs(p.x), Math.abs(p.y)); }
    planR = planR > R && planR < R * 3 ? planR : Math.ceil(R * 1.25); // steady scale / 축척을 급히 바꾸지 않음
    const k = (S / 2 - 6) / planR;
    const cx = x0 + S / 2;
    const cy = y0 + S / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(10, 12, 16, 0.82)';
    ctx.strokeStyle = 'rgba(147, 155, 168, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.rect(x0 + 0.5, y0 + 0.5, S, S); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.rect(x0, y0, S, S); ctx.clip();
    ctx.strokeStyle = 'rgba(147, 155, 168, 0.18)';
    ctx.beginPath(); ctx.moveTo(cx, y0); ctx.lineTo(cx, y0 + S); ctx.moveTo(x0, cy); ctx.lineTo(x0 + S, cy); ctx.stroke();
    ctx.fillStyle = '#e8eaee';
    ctx.beginPath(); ctx.moveTo(cx, cy - 5); ctx.lineTo(cx + 4, cy + 4); ctx.lineTo(cx - 4, cy + 4); ctx.closePath(); ctx.fill(); // listener, facing up / 청취자 (위가 앞)
    for (let i = a; i < b; i++) {
      if (ev.t0[i] + ev.dur[i] < ph) continue;
      const u = clamp((ph - ev.t0[i]) / ev.dur[i], 0, 1);
      const p = eventPosU(ev, i, u, POS);
      const px = cx + p.x * k;
      const py = cy - p.y * k;
      const lev = eventSpaceU(ev, i, u, SP).gain * ev.gain[i];
      if (ev.vx[i] || ev.vy[i]) {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.4)';
        ctx.beginPath(); ctx.moveTo(cx + ev.x0[i] * k, cy - ev.y0[i] * k); ctx.lineTo(px, py); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(253, 230, 138, 0.95)';
      ctx.beginPath(); ctx.arc(px, py, 1.5 + 4 * Math.sqrt(clamp(lev, 0, 1)), 0, 2 * Math.PI); ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(147, 155, 168, 0.9)';
    ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${t('cloud.third.plan')} · ±${planR} m`, x0 + 4, y0 + S + 3);
  }

  function renderMain(params, ev) {
    const canvas = els.main;
    const m = metrics(canvas, params.view);
    bindGridCanvas(layer, canvas); // ⊞ the layer follows this monitor's grids / 레이어가 모니터 격자 설정을 따름
    const key = [ev.sig, JSON.stringify(params.view), m.w, m.h, m.dpr, params.pitch.sieve.enabled, gridEpoch()].join('|');
    if (key !== layerKey) { buildLayer(m, params, ev); layerKey = key; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(layer, 0, 0);
    ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
    const tr = appState.transport;
    // Shared cue / playhead look (ui/transport-lines.js) / 공용 큐·플레이헤드 모양
    overlay?.(ctx, m, params, PAD);
    drawCueLine(ctx, m.timeToX(tr.cueSec), PAD.top, PAD.top + m.plotH);
    // Follow the playhead when it leaves the window (Settings) / 플레이헤드가 창을 벗어나면 따라감 (설정)
    scheduleFollow(`cloud-${edit === editCloud ? 'main' : 'ws'}`, params.view.tMin, params.view.tMax, tr.playing ? tr.playheadSec : null, () => edit((d) => { followView(d.view, appState.transport.playing ? appState.transport.playheadSec : null); }, { history: false }));
    if (tr.playing && tr.playheadSec >= 0) {
      const ph = tr.playheadSec;
      const x = m.timeToX(ph);
      drawPlayheadLine(ctx, x, PAD.top, PAD.top + m.plotH);
      // highlight sounding events / 울리는 이벤트 강조
      const a = lowerBound(ev.t0, ev.n, ph - ev.maxDur);
      const b = lowerBound(ev.t0, ev.n, ph);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)';
      ctx.fillStyle = '#fde68a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      let lit = 0;
      // Playhead meets the line: a dot on each sounding grain (ui/playhead-dots.js) / 플레이헤드와 선이 만나는 점
      const dots = playheadDots(x, { top: PAD.top, bottom: PAD.top + m.plotH });
      for (let i = a; i < b; i++) {
        if (ev.t0[i] + ev.dur[i] < ph) continue;
        const y = m.midiToY(eventMidiAt(ev, i, ph));
        ctx.moveTo(m.timeToX(ev.t0[i]), m.midiToY(eventMidiAt(ev, i, ev.t0[i])));
        if (eventBent(ev, i)) for (let q = 1; q < 8; q++) { const sq = ev.t0[i] + ((ph - ev.t0[i]) * q) / 8; ctx.lineTo(m.timeToX(sq), m.midiToY(eventMidiAt(ev, i, sq))); }
        ctx.lineTo(x, y);
        dots.add(y, '#fbbf24'); // the sounding grains are drawn amber / 울리는 알갱이는 호박색
        lit++;
      }
      ctx.stroke();
      dots.draw(ctx);
      if (ev.spatial) drawPlan(ctx, m, ev, ph, a, b);
      els.hud.active.textContent = String(lit);
    } else els.hud.active.textContent = '0';
    return m;
  }

  // ------------------------------------------------------------------ histogram (pitch axis aligned)
  function histCenterSec(params) {
    const tr = appState.transport;
    if (tr.playing && tr.playheadSec >= 0) return tr.playheadSec;
    if (hoverSec !== null) return hoverSec;
    return clamp(tr.cueSec || params.length / 2, 0, params.length);
  }

  function renderHist(params, ev) {
    const canvas = els.hist;
    const view = params.view;
    const m = metrics(canvas, view, { left: 4, right: 4, top: PAD.top, bottom: PAD.bottom });
    const ctx = canvas.getContext('2d');
    ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
    ctx.clearRect(0, 0, m.w, m.h);
    ctx.fillStyle = 'rgba(18, 21, 27, 0.9)';
    ctx.fillRect(4, PAD.top, m.plotW, m.plotH);
    const win = clamp(Number(view.histWin) || 4, 0.5, 60);
    const tc = histCenterSec(params);
    const tA = Math.max(0, tc - win / 2);
    const tB = Math.min(params.length, tc + win / 2);
    const binW = view.midiMax - view.midiMin > 60 ? 1 : 0.5;
    const h = pitchHistogram(ev, tA, tB, view.midiMin, view.midiMax, binW);
    let peak = 1;
    for (const c of h.counts) peak = Math.max(peak, c);
    // theory at the window centre (pre-sieve, before range clipping) / 이론 PDF (체·범위 적용 전)
    const tn = clamp(tc / params.length, 0, 1);
    const bd = cloudBandAt(params, tn);
    const c = bd.c;
    const dist = params.pitch.dist;
    // under the mask a law without ends uses half the half-height (as the generator does) / 마스크 아래 끝이 없는 법칙은 반폭의 절반
    const w = bd.mask && (dist === 'gauss' || dist === 'cauchy' || dist === 'logistic' || dist === 'levy') ? 0.5 * bd.w : bd.w;
    const theory = [];
    // drawn distribution: its own density (the start shape; with the morph on, the mix at this time) / 그린 분포: 자체 밀도
    let extra = params.pitch.levyAlpha;
    if (dist === 'custom') {
      const A = buildPdfSampler(params.pitch.pdf);
      const B = params.pitch.pdfMorph ? buildPdfSampler(params.pitch.pdfEnd) : null;
      extra = { pdf: (x) => (B ? (1 - tn) * A.pdf(x) + tn * B.pdf(x) : A.pdf(x)) };
    }
    if (dist !== 'brownian' && dist !== 'markov' && dist !== 'ising' && dist !== 'pink' && dist !== 'ou' && h.total > 0) {
      for (let k = 0; k <= 200; k++) {
        const midi = view.midiMin + ((view.midiMax - view.midiMin) * k) / 200;
        const pdf = distributionPdf(dist, midi, c, w, extra);
        theory.push([midi, pdf * h.total * binW]);
        if (dist !== 'uniform') peak = Math.max(peak, pdf * h.total * binW);
      }
    }
    const xOf = (count) => 4 + (count / peak) * m.plotW;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
    for (let b = 0; b < h.bins; b++) {
      if (!h.counts[b]) continue;
      const y0 = m.midiToY(view.midiMin + (b + 1) * binW);
      const y1 = m.midiToY(view.midiMin + b * binW);
      ctx.fillRect(4, y0, xOf(h.counts[b]) - 4, Math.max(1, y1 - y0 - 0.5));
    }
    if (theory.length) {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.4;
      if (params.pitch.sieve.enabled) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      theory.forEach(([midi, v], i) => { const x = Math.min(4 + m.plotW, xOf(v)); const y = m.midiToY(midi); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
      ctx.setLineDash([]);
    }
    els.hud.hist.textContent = t('cloud.histLegend', h.total, roundTo(tA, 1), roundTo(tB, 1));
  }

  // ------------------------------------------------------------------ curve strip
  const STRIP_PAD = { left: PAD.left, right: PAD.right, top: 10, bottom: 18 };
  function stripRange(params, key) {
    const curve = getCurve(params, key);
    const r = CURVE_RANGES[key];
    if (key === 'collapse') return [0, 1];
    if (key === 'center' || MASK_KEYS.includes(key)) return [params.view.midiMin, params.view.midiMax];
    if (key === 'grain') return [-0.25, 1.25]; // room for a path that overshoots / 넘치는 궤적을 위한 여유
    if (isShapeKey(key) || r.max <= 1) return [0, Math.max(r.max, 1e-3)];
    const top = Math.max(1, Number(curve.lo) || 0, Number(curve.hi) || 0) * 1.2;
    return [0, Math.min(r.max * 1.05, top)];
  }

  function stripMetrics(params, key) {
    const m = metrics(els.strip, params.view, STRIP_PAD);
    const [ymin, ymax] = stripRange(params, key);
    m.ymin = ymin;
    m.ymax = ymax;
    m.valToY = (v) => STRIP_PAD.top + (1 - (v - ymin) / Math.max(1e-9, ymax - ymin)) * m.plotH;
    m.yToVal = (py) => ymin + (1 - (py - STRIP_PAD.top) / m.plotH) * (ymax - ymin);
    // x ↔ the curve's own 0 … 1: the time of the piece (follows the view), or — for a shape — the whole width
    // x ↔ 곡선의 0 … 1: 곡의 시간 (보기를 따름), 모양이면 가로 전체
    const shape = isShapeKey(key);
    const L = params.length;
    m.shape = shape;
    m.nToX = shape ? (u) => STRIP_PAD.left + u * m.plotW : (u) => m.timeToX(u * L);
    m.xToN = shape ? (px) => (px - STRIP_PAD.left) / m.plotW : (px) => m.xToTime(px) / L;
    return m;
  }

  function renderStrip(params) {
    const key = params.view.curveTab;
    const curve = getCurve(params, key);
    const m = stripMetrics(params, key);
    const ctx = els.strip.getContext('2d');
    ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
    ctx.clearRect(0, 0, m.w, m.h);
    ctx.fillStyle = 'rgba(18, 21, 27, 0.9)';
    ctx.fillRect(STRIP_PAD.left, STRIP_PAD.top, m.plotW, m.plotH);
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = '#939ba8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const fmt = (v) => (key === 'center' || MASK_KEYS.includes(key) ? midiToNoteName(Math.round(v)) : String(roundTo(v, m.ymax - m.ymin <= 2 ? 2 : 1)));
    const color = { density: '#38bdf8', center: '#a78bfa', width: '#34d399', collapse: '#f472b6', third: '#34d399', thirdW: '#fb923c', maskLo: '#a78bfa', maskHi: '#a78bfa', pdf: '#fbbf24', pdfEnd: '#fb923c', grain: '#5fd0a8', env: '#f472b6' }[key] || '#38bdf8';
    ctx.fillText(fmt(m.ymax), STRIP_PAD.left - 6, STRIP_PAD.top + 4);
    ctx.fillText(fmt(m.ymin), STRIP_PAD.left - 6, STRIP_PAD.top + m.plotH - 2);
    const L = params.length;
    const x0 = Math.max(STRIP_PAD.left, m.nToX(0));
    const x1 = Math.min(STRIP_PAD.left + m.plotW, m.nToX(1));
    if (m.shape) {
      // what the width stands for / 가로축이 뜻하는 것
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillText(t(key === 'pdf' || key === 'pdfEnd' ? 'cloud.axis.bandLo' : 'cloud.axis.grainStart'), STRIP_PAD.left, m.h - 4);
      ctx.textAlign = 'right';
      ctx.fillText(t(key === 'pdf' || key === 'pdfEnd' ? 'cloud.axis.bandHi' : 'cloud.axis.grainEnd'), STRIP_PAD.left + m.plotW, m.h - 4);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(STRIP_PAD.left, 0, m.plotW, m.h);
    ctx.clip();
    ctx.beginPath();
    const steps = 300;
    for (let i = 0; i <= steps; i++) {
      const px = x0 + ((x1 - x0) * i) / steps;
      const v = evalCloudCurve(curve, clamp(m.xToN(px), 0, 1), key);
      const y = m.valToY(v);
      i ? ctx.lineTo(px, y) : ctx.moveTo(px, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    if (key === 'pdf' || key === 'pdfEnd' || key === 'env') { // an area: how much, where / 면적으로
      ctx.lineTo(x1, m.valToY(0));
      ctx.lineTo(x0, m.valToY(0));
      ctx.closePath();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (curve.engine === 'custom') {
      for (const p of curve.customPoints) {
        const px = m.nToX(p.x);
        const py = m.valToY(curve.lo + p.y * (curve.hi - curve.lo));
        ctx.fillStyle = '#f5f6f8';
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const tr = appState.transport;
    const sec = tr.playing && tr.playheadSec >= 0 ? tr.playheadSec : tr.cueSec;
    if (m.shape) { ctx.restore(); els.hud.curveVal.textContent = '—'; return; } // a shape has no playhead / 모양에는 플레이헤드가 없음
    ctx.strokeStyle = tr.playing ? '#f5f6f8' : '#fbbf24'; // playhead white / cue amber (shared look)
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(m.timeToX(sec), STRIP_PAD.top);
    ctx.lineTo(m.timeToX(sec), STRIP_PAD.top + m.plotH);
    ctx.stroke();
    if (tr.playing && tr.playheadSec >= 0) { // playhead meets the curve / 플레이헤드와 곡선이 만나는 점
      playheadDots(m.timeToX(sec), { top: STRIP_PAD.top, bottom: STRIP_PAD.top + m.plotH })
        .add(m.valToY(evalCloudCurve(curve, clamp(sec / L, 0, 1), key)), color).draw(ctx);
    }
    ctx.restore();
    els.hud.curveVal.textContent = `${fmt(evalCloudCurve(curve, clamp(sec / L, 0, 1), key))}${CURVE_RANGES[key].unit ? ` ${CURVE_RANGES[key].unit}` : ''}`;
  }

  /** Make a custom curve editable when lo = hi (keeps the drawn value). / lo=hi일 때 편집 가능하게 */
  function ensureEditableRange(curve, m) {
    if (Math.abs(curve.hi - curve.lo) > 1e-9) return;
    const v = curve.lo;
    curve.lo = roundTo(m.ymin, 3);
    curve.hi = roundTo(m.ymax, 3);
    const y = (v - curve.lo) / (curve.hi - curve.lo);
    for (const p of curve.customPoints) p.y = roundTo(y, 5);
  }

  function stripHit(params, p) {
    const key = params.view.curveTab;
    const curve = getCurve(params, key);
    if (curve.engine !== 'custom') return { key, m: stripMetrics(params, key), idx: -1 };
    const m = stripMetrics(params, key);
    let idx = -1;
    let best = 9;
    curve.customPoints.forEach((q, i) => {
      const d = Math.hypot(m.nToX(q.x) - p.x, m.valToY(curve.lo + q.y * (curve.hi - curve.lo)) - p.y);
      if (d < best) { best = d; idx = i; }
    });
    return { key, m, idx };
  }

  function onStripDown(e) {
    const params = cur.params;
    if (!params) return;
    const p = pos(els.strip, e);
    const { key, m, idx } = stripHit(params, p);
    if (getCurve(params, key).engine !== 'custom') return;
    const toPoint = (pp, curve) => ({
      x: clamp(m.xToN(pp.x), 0, 1),
      y: clamp((clamp(m.yToVal(pp.y), CURVE_RANGES[key].min, CURVE_RANGES[key].max) - curve.lo) / Math.max(1e-9, curve.hi - curve.lo), -0.5, 1.5),
    });
    if (idx >= 0 && (e.altKey || e.button === 2)) {
      e.preventDefault();
      edit((d) => { const c = getCurve(d, key); if (idx > 0 && idx < c.customPoints.length - 1) c.customPoints.splice(idx, 1); });
      endHistoryGesture();
      return;
    }
    let target = idx;
    if (target < 0) {
      edit((d) => {
        const c = getCurve(d, key);
        ensureEditableRange(c, m);
        const q = toPoint(p, c);
        const pts = c.customPoints;
        let at = pts.findIndex((x) => x.x > q.x);
        if (at <= 0) at = pts.length - 1;
        pts.splice(at, 0, { x: roundTo(q.x, 4), y: roundTo(clamp(q.y, 0, 1), 4), handles: [] });
        target = at;
      }, { coalesceKey: `cloud:strip:${key}` });
    }
    stripDrag = { key, idx: target, m };
    try { els.strip.setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer */ }
  }

  function onStripMove(e) {
    if (!stripDrag || !cur.params) return;
    const p = pos(els.strip, e);
    const { key, idx, m } = stripDrag;
    edit((d) => {
      const c = getCurve(d, key);
      ensureEditableRange(c, m);
      const pts = c.customPoints;
      const q = pts[idx];
      if (!q) return;
      const v = clamp(m.yToVal(p.y), CURVE_RANGES[key].min, CURVE_RANGES[key].max);
      q.y = roundTo(clamp((v - c.lo) / Math.max(1e-9, c.hi - c.lo), 0, 1), 4);
      if (idx > 0 && idx < pts.length - 1) q.x = roundTo(clamp(m.xToN(p.x), pts[idx - 1].x + 0.002, pts[idx + 1].x - 0.002), 4);
    }, { coalesceKey: `cloud:strip:${key}` });
  }

  function onStripUp(e) {
    if (!stripDrag) return;
    stripDrag = null;
    try { els.strip.releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
    endHistoryGesture();
  }

  // ------------------------------------------------------------------ main interaction
  function onDown(e) {
    if (!cur.params) return;
    if (pointer?.down(e, metrics(els.main, cur.params.view), pos(els.main, e))) { pointerOwned = true; try { els.main.setPointerCapture?.(e.pointerId); } catch { /* synthetic */ } return; }
    drag = { p: pos(els.main, e), view: { ...cur.params.view } };
    try { els.main.setPointerCapture?.(e.pointerId); } catch { /* synthetic */ }
  }
  function onMove(e) {
    if (!cur.params) return;
    const p = pos(els.main, e);
    const m = metrics(els.main, cur.params.view);
    if (pointer?.move(e, m, p, pointerOwned)) return;
    const sec = m.xToTime(p.x);
    const midi = m.yToMidi(p.y);
    els.hud.time.textContent = `${roundTo(sec, 2).toFixed(2)}s`;
    els.hud.note.textContent = midiToNoteName(Math.round(midi));
    els.hud.hz.textContent = `${midiToFreq(midi).toFixed(1)} Hz`;
    hoverSec = sec >= 0 && sec <= cur.params.length ? sec : null;
    if (drag) {
      const v0 = drag.view;
      const dt = ((p.x - drag.p.x) / m.plotW) * (v0.tMax - v0.tMin);
      const dm = ((p.y - drag.p.y) / m.plotH) * (v0.midiMax - v0.midiMin);
      edit((d) => { Object.assign(d.view, { tMin: v0.tMin - dt, tMax: v0.tMax - dt, midiMin: v0.midiMin + dm, midiMax: v0.midiMax + dm }); }, { history: false });
    } else requestRender(['studio']);
  }
  function onUp(e) {
    if (pointerOwned) { pointerOwned = false; pointer?.up(e); }
    drag = null;
    try { els.main.releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
  }
  function onLeave() { hoverSec = null; requestRender(['studio']); }
  function onDbl(e) {
    if (!cur.params) return;
    const m = metrics(els.main, cur.params.view);
    cueOrAudition(e, clamp(Number(m.xToTime(pos(els.main, e).x).toFixed(2)), 0, cur.params.length));
  }
  function onWheel(e) {
    if (!cur.params) return;
    e.preventDefault();
    const m = metrics(els.main, cur.params.view);
    const p = pos(els.main, e);
    // Shared wheel grammar (ui/view-nav.js): wheel = pitch, Shift = time, Ctrl/⌘ = zoom at the pointer.
    // 공용 휠 문법: 휠 = 음고, Shift = 시간, Ctrl/⌘ = 포인터 기준 줌
    edit((d) => wheelNavigate(e, d.view, m, p), { history: false });
  }

  const on = (node, ev, fn, o) => { node.addEventListener(ev, fn, o); return () => node.removeEventListener(ev, fn, o); };
  const offs = [
    on(els.main, 'pointerdown', onDown), on(els.main, 'pointermove', onMove), on(els.main, 'pointerup', onUp),
    on(els.main, 'pointercancel', onUp), on(els.main, 'pointerleave', onLeave), on(els.main, 'dblclick', onDbl),
    on(els.main, 'wheel', onWheel, { passive: false }),
    on(els.strip, 'pointerdown', onStripDown), on(els.strip, 'pointermove', onStripMove), on(els.strip, 'pointerup', onStripUp),
    on(els.strip, 'pointercancel', onStripUp), on(els.strip, 'contextmenu', (e) => e.preventDefault()),
  ];
  const ro = globalThis.ResizeObserver ? new ResizeObserver(() => requestRender(['studio'])) : null;
  ro?.observe(els.main);
  ro?.observe(els.strip);

  return {
    render(params, ev) {
      cur = { params, ev };
      renderMain(params, ev);
      renderHist(params, ev);
      renderStrip(params);
    },
    destroy() {
      offs.forEach((f) => f());
      ro?.disconnect();
    },
  };
}
