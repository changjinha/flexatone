/**
 * Flexatone — ui/result-monitors.js
 * Layer 4 (ui): **Result monitors** — monitors the user adds to a studio (the Signal flow toolbox, "+ Result"), each
 * showing the studio's lines at ONE point of its Signal flow: as generated (the monitors), after a stage toolbox
 * (Discretize, the vibrato of Voice tremolo · vibrato) or as heard (the output). Several can stand side by side, so
 * every step of the chain can be watched while it is edited. Same in every studio.
 * 계층 4 (ui): Result 모니터 — 스튜디오에 추가하는 모니터(시그널 플로우 툴박스의 "+ Result"). 각각 시그널 플로우의
 * 한 지점에서 본 선을 보여 줌: 만든 그대로 / 단계 툴박스 뒤 / 들리는 그대로. 여러 개를 나란히 둘 수 있음.
 *
 *   Data: the studio's Signal flow record (core/signal-flow.js normalizeResults → appState.studioParams._signalFlow),
 *         so they are saved with the project and undone like a cord edit. Monitor order / size = rack layout.
 *   Lines: the shared monitors' lines (ui/studio-monitors.js studioLines = trajectory-link listSourceLines), through
 *          modules/result-tap.js (the same Discretize / vibrato steps as the renderers, in the playing order).
 * Mounted by renderResultMonitors() once per render frame (js/main.js). Read-only: nothing here edits a document
 * except the Result monitor's own record (point, name, remove).
 */

import { I18N, t } from '../core/i18n.js';
import { appState } from '../core/state.js';
import { getFocusedInstance } from '../core/manager-state.js';
import { midiToNoteName } from '../core/units.js';
import { SRC, DST, PITCH_STAGES, isStageKey, stageRank, pitchProgram } from '../core/signal-flow.js';
import { StudioRegistry } from '../studios/registry.js';
import { tapLines } from '../modules/result-tap.js';
import { HELP_DB } from './option-inspector.js';
import { getResults, setResult, removeResult, resultName, onFlowChange, getFlow as getFlowRec } from './signal-flow.js';
import { getToolChain } from './rack-layout.js';
import { gridOn } from './monitor-grid.js';
import { studioLines } from './studio-monitors.js';

Object.assign(I18N.en, {
  'rm.at': 'Shows',
  'rm.at.src': 'As generated (monitors)',
  'rm.at.after': (name) => `After ${name}`,
  'rm.at.dst': 'As heard (output)',
  'rm.remove': 'Remove this Result monitor',
  'rm.rename': 'Name of this Result monitor',
  'rm.ghost': 'Line before',
  'rm.ghostTip': 'Draw the lines as generated faintly behind',
  'rm.none': 'No lines in this studio yet.',
  'rm.same': 'Nothing changes the lines before this point (Discretize / vibrato off).',
  'rm.vib': 'Vibrato (voice)',
  'rm.silent': 'No cord reaches this point: silent.',
  'rm.branches': (n) => `${n} parallel branches, each drawn (and heard at 1/${n} level).`,
  'rm.play': 'Play what this monitor shows (the chain up to its point), not the final output',
  'rm.stop': 'Stop',
});
Object.assign(I18N.ko, {
  'rm.at': '보여 줄 지점',
  'rm.at.src': '만든 그대로 (모니터)',
  'rm.at.after': (name) => `${name} 뒤`,
  'rm.at.dst': '들리는 그대로 (출력)',
  'rm.remove': '이 Result 모니터 삭제',
  'rm.rename': '이 Result 모니터의 이름',
  'rm.ghost': '이전 선',
  'rm.ghostTip': '만든 그대로의 선을 뒤에 흐리게 그림',
  'rm.none': '이 스튜디오에는 아직 선이 없습니다.',
  'rm.same': '이 지점까지 선을 바꾸는 것이 없습니다 (이산화 / 비브라토 꺼짐).',
  'rm.vib': '비브라토 (보이스)',
  'rm.silent': '이 지점까지 이어진 선이 없습니다: 무음.',
  'rm.branches': (n) => `병렬 가지 ${n}개, 각각 그림 (소리는 1/${n} 크기로 합쳐짐).`,
  'rm.play': '이 모니터에 보이는 것(그 지점까지의 체인)을 재생 — 최종 출력이 아님',
  'rm.stop': '정지',
});
HELP_DB['app.resultMonitor'] = {
  en: { title: 'Result monitor', summary: 'Shows the lines of this studio at one point of its Signal flow: as generated, after a toolbox whose order changes the sound (Discretize, vibrato), or as heard.', detail: 'Add one with “+ Result” in the Signal flow toolbox; add several to watch each step side by side. Choose the point in the header, or drag a cord to the Result box in the patcher. The order of the stages follows the patch (Discretize → vibrato or vibrato → Discretize). Saved with the project. The other toolboxes (timbre, levels, tremolo) do not move the lines, so they are not points of their own. Vibrato phases are drawn per line from its key, so the wiggle may be offset from the one you hear.', formula: '' },
  ko: { title: 'Result 모니터', summary: '이 스튜디오의 선을 시그널 플로우의 한 지점에서 보여 줍니다: 만든 그대로, 순서가 소리를 바꾸는 툴박스(이산화·비브라토) 뒤, 또는 들리는 그대로.', detail: '시그널 플로우 툴박스의 “+ Result”로 추가하며, 여러 개를 두면 단계마다 나란히 볼 수 있습니다. 지점은 머리줄에서 고르거나 패처에서 선을 Result 상자로 끌어 정합니다. 단계 순서는 패치를 따릅니다(이산화 → 비브라토 또는 비브라토 → 이산화). 프로젝트에 저장됩니다. 다른 툴박스(음색·레벨·트레몰로)는 선을 움직이지 않으므로 따로 지점이 없습니다. 비브라토 위상은 선의 키로 정해 그리므로 들리는 흔들림과 어긋날 수 있습니다.', formula: '' },
};

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const FIELD = 'bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200';
const nodes = new Map(); // `${studio}:${id}` → section
const cache = new Map(); // id → { sig, lines, stages }
let ghost = true;

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/** Points a Result monitor can show, in chain order. / 고를 수 있는 지점 (체인 순서) */
export function resultPoints(studio) {
  const ch = getToolChain();
  const own = ch.studio === studio ? [...(ch.stages || []), ...(ch.off || [])] : [];
  const seen = new Set();
  const stages = own.filter((n) => isStageKey(n.key) && !seen.has(n.key) && seen.add(n.key));
  // the order the patch plays them (first appearance along its branches), the rest after / 패치가 연주하는 순서
  const order = [];
  for (const br of pitchProgram(studio).branches) for (const k of br.keys) if (!order.includes(k)) order.push(k);
  const rank = (k) => { const i = order.indexOf(k); return i >= 0 ? i : 1000 + stageRank(k); };
  stages.sort((a, b) => rank(a.key) - rank(b.key));
  const title = (n) => (PITCH_STAGES[n.key] === 'vib' ? t('rm.vib') : n.title);
  return [{ key: SRC, label: t('rm.at.src') }, ...stages.map((n) => ({ key: n.key, label: t('rm.at.after', title(n)) })), { key: DST, label: t('rm.at.dst') }];
}

function build(studio, r) {
  const s = mk('section', SECTION);
  Object.assign(s.dataset, { window: '1', monitor: 'result', sharedMonitor: 'result', rack: `result-${r.id}`, help: 'app.resultMonitor', resultId: r.id });
  const row = mk('div', 'flex flex-wrap items-center gap-2');
  const name = mk('input', 'bg-transparent border-0 p-0 text-xs font-bold uppercase tracking-wider text-fuchsia-300 w-28 min-w-0');
  name.type = 'text';
  name.dataset.rmName = '1';
  name.title = t('rm.rename');
  name.addEventListener('change', () => setResult(studio, r.id, { name: name.value.trim() }));
  const sel = mk('select', FIELD);
  sel.dataset.rmAt = '1';
  sel.title = t('rm.at');
  sel.addEventListener('change', () => setResult(studio, r.id, { at: sel.value }));
  const gl = mk('label', 'flex items-center gap-1 text-[10.5px] text-slate-400 cursor-pointer');
  const gc = mk('input');
  gc.type = 'checkbox';
  gc.dataset.rmGhost = '1';
  gc.addEventListener('change', () => { ghost = gc.checked; for (const n of document.querySelectorAll('[data-rm-ghost]')) n.checked = ghost; });
  gl.title = t('rm.ghostTip');
  gl.append(gc, mk('span', '', t('rm.ghost')));
  const del = mk('button', 'fx-tray-btn', '×');
  del.type = 'button';
  del.title = t('rm.remove');
  del.addEventListener('click', () => removeResult(studio, r.id));
  row.append(name, sel, mk('span', 'flex-1'), gl, del);
  const host = mk('div', 'relative w-full rounded-lg overflow-hidden border border-slate-800 bg-slate-950');
  host.style.height = '180px';
  const cv = mk('canvas', 'w-full h-full block');
  host.append(cv);
  const note = mk('div', 'text-[10.5px] text-slate-500');
  note.dataset.rmNote = '1';
  s.append(row, host, note);
  return s;
}

function fill(s, studio, r) {
  const name = s.querySelector('[data-rm-name]');
  if (document.activeElement !== name) name.value = resultName(r);
  const sel = s.querySelector('[data-rm-at]');
  const pts = resultPoints(studio);
  if (!pts.some((p) => p.key === r.at)) pts.splice(pts.length - 1, 0, { key: r.at, label: t('rm.at.after', r.at) });
  const sig = pts.map((p) => `${p.key}:${p.label}`).join('|');
  if (sel.dataset.sig !== sig) {
    sel.replaceChildren(...pts.map((p) => { const o = mk('option', '', p.label); o.value = p.key; return o; }));
    sel.dataset.sig = sig;
  }
  sel.value = r.at;
  s.dataset.resultAt = r.at; // its ▶ plays this point (ui/rack-layout.js) / ▶가 재생할 지점
  s.querySelector('[data-rm-ghost]').checked = ghost;
}

function draw(s, studio, r) {
  const cv = s.querySelector('canvas');
  const host = cv.parentElement;
  const rect = host.getBoundingClientRect();
  if (!rect.width) return;
  const zoom = Math.max(0.1, (Number(appState.uiZoom) || 100) / 100);
  const W = Math.max(60, Math.round(rect.width / zoom));
  const H = Math.max(50, Math.round(rect.height / zoom));
  const raw = studioLines(studio);
  const quant = getFocusedInstance(studio)?.quant || null;
  const voiceMod = appState.studioParams?.[studio]?.voiceMod || null;
  const prog = pitchProgram(studio);
  const tr = appState.transport || {};
  const csig = `${W}|${r.at}|${prog.key}|${JSON.stringify(getFlowRec(studio))}|${JSON.stringify(quant)}|${JSON.stringify(voiceMod)}`;
  const ck = `${studio}:${r.id}`;
  let c = cache.get(ck);
  if (!c || c.raw !== raw || c.csig !== csig) {
    const out = tapLines(raw, { studio, at: r.at, quant, voiceMod, rate: Math.max(60, W / Math.max(0.5, Math.max(1, ...raw.map((l) => l.t1)))) * 1.5 });
    c = { raw, csig, ...out };
    cache.set(ck, c);
  }
  // what is on this canvas now (kept on the canvas: a new canvas always draws) / 이 캔버스에 그려진 것
  const dsig = `${csig}|${H}|${ghost}|${tr.playheadSec}|${tr.cueSec}|${c.lines.length}`;
  if (cv._dsig === dsig && cv._lines === c.lines) return;
  cv._dsig = dsig;
  cv._lines = c.lines;
  const dpr = globalThis.devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = '10px ui-monospace, monospace';
  const note = s.querySelector('[data-rm-note]');
  if (!raw.length) { g.fillStyle = '#6b7482'; g.fillText(t('rm.none'), 8, H / 2); note.textContent = ''; return; }
  const changed = c.lines.some((l) => !raw.some((x) => x.pts === l.pts));
  note.textContent = !c.lines.length && raw.length ? t('rm.silent') : c.branches > 1 ? t('rm.branches', c.branches) : r.at !== SRC && !changed ? t('rm.same') : '';
  let m0 = Infinity;
  let m1 = -Infinity;
  for (const l of c.lines) for (const p of l.pts) if (Number.isFinite(p.m)) { m0 = Math.min(m0, p.m); m1 = Math.max(m1, p.m); }
  if (!Number.isFinite(m0)) { m0 = 48; m1 = 72; }
  m0 = Math.floor(m0 - 1);
  m1 = Math.ceil(m1 + 1);
  const T = Math.max(1, ...raw.map((l) => l.t1));
  const padL = 30;
  const padR = 6;
  const top = 6;
  const bot = 14;
  const X = (sec) => padL + (sec / T) * (W - padL - padR);
  const Y = (m) => top + (1 - (m - m0) / Math.max(1, m1 - m0)) * (H - top - bot);
  // pitch rows (semitones when they fit) and time ticks / 음고 줄과 시간 눈금
  const semi = (H - top - bot) / Math.max(1, m1 - m0);
  const mStep = semi >= 9 ? 1 : semi >= 3 ? 3 : 12;
  g.lineWidth = 1;
  const gOct = gridOn(g, 'octave'); // ⊞ grids of this monitor (ui/monitor-grid.js) / 모니터 격자 켜기·끄기
  const gSemi = mStep < 12 && gridOn(g, 'semi');
  const gTime = gridOn(g, 'time');
  for (let m = Math.ceil(m0 / mStep) * mStep; m <= m1; m += mStep) {
    const y = Math.round(Y(m)) + 0.5;
    g.strokeStyle = m % 12 === 0 ? '#2a303a' : '#181c23';
    if (m % 12 === 0 ? gOct : gSemi) { g.beginPath(); g.moveTo(padL, y); g.lineTo(W - padR, y); g.stroke(); }
    if (m % 12 === 0 || mStep >= 3 || semi >= 14) { g.fillStyle = '#6b7482'; g.fillText(midiToNoteName(m), 2, y + 3); }
  }
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s2) => (W - padL - padR) / (T / s2) >= 48) || 600;
  for (let sec = 0; sec <= T + 1e-9; sec += step) {
    const x = Math.round(X(sec)) + 0.5;
    g.strokeStyle = '#1e232b';
    if (gTime) { g.beginPath(); g.moveTo(x, top); g.lineTo(x, H - bot); g.stroke(); }
    g.fillStyle = '#6b7482';
    g.fillText(`${+sec.toFixed(2)}s`, x + 2, H - 3);
  }
  const path = (pts, color, width, alpha) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.globalAlpha = alpha;
    g.lineJoin = 'round';
    g.beginPath();
    let pen = false;
    for (const p of pts) {
      if (!Number.isFinite(p.m)) { pen = false; continue; }
      if (pen) g.lineTo(X(p.t), Y(p.m)); else g.moveTo(X(p.t), Y(p.m));
      pen = true;
    }
    g.stroke();
    g.globalAlpha = 1;
  };
  g.save();
  g.beginPath(); g.rect(padL, top, W - padL - padR, H - top - bot); g.clip();
  if (ghost && changed) raw.forEach((l) => path(l.pts, l.color, 1, 0.28));
  c.lines.forEach((l) => path(l.pts, l.color, 1.8, 1));
  g.restore();
  if (Number.isFinite(tr.cueSec) && tr.cueSec > 0 && tr.cueSec <= T) {
    g.strokeStyle = 'rgba(251, 191, 36, .7)';
    g.setLineDash([3, 3]);
    g.beginPath(); g.moveTo(X(tr.cueSec) + 0.5, top); g.lineTo(X(tr.cueSec) + 0.5, H - bot); g.stroke();
    g.setLineDash([]);
  }
  if (Number.isFinite(tr.playheadSec) && tr.playheadSec >= 0) {
    const x = X(Math.min(T, tr.playheadSec)) + 0.5;
    g.strokeStyle = '#f43f5e';
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x, top); g.lineTo(x, H - bot); g.stroke();
  }
}

/** Called once per render frame (js/main.js): keeps the Result monitors of the studio on screen. / 렌더마다 호출 */
export function renderResultMonitors() {
  const studio = StudioRegistry.resolveStudioId();
  const ws = document.getElementById('studioWorkspace');
  const gliss = !ws || ws.classList.contains('hidden');
  const host = gliss ? document.getElementById('leftCanvasCol') : ws;
  const list = host ? getResults(studio) : [];
  const want = new Set(list.map((r) => `${studio}:${r.id}`));
  for (const [k, n] of nodes) if (!want.has(k)) { n.remove(); nodes.delete(k); cache.delete(k); }
  for (const r of list) {
    const k = `${studio}:${r.id}`;
    let s = nodes.get(k);
    if (!s || s.dataset.lang !== appState.lang) { s?.remove(); s = build(studio, r); s.dataset.lang = appState.lang; nodes.set(k, s); }
    if (s.parentElement !== host) {
      s.classList.remove('fx-win', 'fx-tg-hidden');
      for (const p of ['left', 'top', 'width', 'order']) s.style[p] = '';
      host.append(s);
      globalThis.dispatchEvent(new Event('resize'));
    }
    fill(s, studio, r);
    try { draw(s, studio, r); } catch (err) { console.error('[Flexatone] result monitor:', err); }
  }
}

/** Redraw between app renders (lines arrive late, the playhead moves). / 앱 렌더 사이의 다시 그리기 */
export function initResultMonitors() {
  const tick = () => { if (!document.hidden && nodes.size) renderResultMonitors(); };
  onFlowChange(() => requestAnimationFrame(tick));
  setInterval(tick, 200);
}
