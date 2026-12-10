/**
 * Flexatone — ui/stage-racks.js
 * Layer 4 (ui): EXTRA sound-stage toolboxes — a second (third …) Discretize or Vibrato placed in a studio's Signal
 * flow. Each is a toolbox of ② Process (`data-rack="stage:sN"`) whose settings live in the studio's flow record
 * (core/signal-flow.js normalizeStages: `_signalFlow[studio].stages = [{ id:'s1', kind:'disc'|'vib', name, spec }]`),
 * so it is saved with the project and undoable. The renderers play it where the patch puts it (modules/discretize.js
 * vibratoFirst → ops), and the Result monitors show it.
 *   - Discretize box: its own pitch grid (equal steps / scale), Curve ↔ Steps, a time unit. Per studio, not per track.
 *   - Vibrato box: its own rate / depth (cents) / spread, on every voice of the studio.
 * 계층 4 (ui): 추가 소리 단계 툴박스 — 시그널 플로우에 두 번째(세 번째…) 이산화 또는 비브라토를 배치. ② 처리 툴박스이고
 * 설정은 스튜디오의 플로우 기록에 저장 (프로젝트·실행 취소). 렌더러가 패치의 자리에서 연주하고 Result 모니터가 보여 줌.
 * Imports: core/* (i18n, state, signal-flow, voice-mod), studios/registry.js, modules/discretize.js + pitch-grid.js, ui/signal-flow.js, ui/option-inspector.js.
 */

import { I18N, t } from '../core/i18n.js';
import { appState } from '../core/state.js';
import { StudioRegistry } from '../studios/registry.js';
import { STAGE_MAX, extraKey, SRC, DST } from '../core/signal-flow.js';
import { normalizeVoiceMod, VMOD_CENTS_MAX } from '../core/voice-mod.js';
import { sanitizeDiscretize, createDefaultDiscretize } from '../modules/discretize.js';
import { sanitizePitchGrid, SCALES } from '../modules/pitch-grid.js';
import { getFlow, setFlow } from './signal-flow.js';
import { HELP_DB } from './option-inspector.js';

Object.assign(I18N.en, {
  'st.disc': 'Discretize',
  'st.vib': 'Vibrato',
  'st.add.disc': '+ Discretize',
  'st.add.vib': '+ Vibrato',
  'st.addTip': 'Place another one of this toolbox in the chain (its own settings, for the whole studio). It goes in just before the output; move it with ▲ / ▼ or patch it with cords.',
  'st.sub.disc': 'extra box · its own grid, for every line of the studio',
  'st.sub.vib': 'extra box · its own rate and depth, on every voice',
  'st.on': 'On',
  'st.remove': 'Remove this box from the chain (its cords are joined around it)',
  'st.name': 'Name',
  'st.grid': 'Grid',
  'st.equal': 'Equal steps',
  'st.step': 'Step (semitones)',
  'st.root': 'Root (MIDI)',
  'st.mix': 'Curve ↔ Steps',
  'st.time': 'Hold every (s, 0 = off)',
  'st.rate': 'Rate (Hz)',
  'st.cents': 'Depth (¢)',
  'st.spread': 'Spread',
  'st.full': (n) => `At most ${n} extra boxes per studio`,
});
Object.assign(I18N.ko, {
  'st.disc': '이산화',
  'st.vib': '비브라토',
  'st.add.disc': '+ 이산화',
  'st.add.vib': '+ 비브라토',
  'st.addTip': '이 툴박스를 체인에 하나 더 배치 (자기 설정, 스튜디오 전체에). 출력 바로 앞에 들어가며, ▲ / ▼ 또는 선으로 자리를 옮깁니다.',
  'st.sub.disc': '추가 상자 · 자기 격자, 스튜디오의 모든 선에',
  'st.sub.vib': '추가 상자 · 자기 빠르기와 깊이, 모든 보이스에',
  'st.on': '켜기',
  'st.remove': '이 상자를 체인에서 빼기 (앞뒤 선은 이어짐)',
  'st.name': '이름',
  'st.grid': '격자',
  'st.equal': '등간격',
  'st.step': '간격 (반음)',
  'st.root': '기준음 (MIDI)',
  'st.mix': '곡선 ↔ 계단',
  'st.time': '붙잡기 간격 (초, 0 = 끔)',
  'st.rate': '빠르기 (Hz)',
  'st.cents': '깊이 (¢)',
  'st.spread': '퍼짐',
  'st.full': (n) => `스튜디오마다 추가 상자는 최대 ${n}개`,
});
HELP_DB['app.stageBox'] = {
  en: { title: 'Extra stage box', summary: 'Another Discretize or Vibrato in the Signal flow, with its own settings. Place it anywhere in the chain or in a parallel branch.', detail: 'Added from the Signal flow toolbox (+ Discretize / + Vibrato). It is a toolbox of ② Process like the main one, but its settings belong to the studio (every line / voice), not to one track, and are saved with the project. The patch decides where it plays: before or after the main boxes, or in a branch of its own. × removes it and joins its cords around it.', formula: '' },
  ko: { title: '추가 단계 상자', summary: '자기 설정을 가진 또 하나의 이산화 / 비브라토. 체인의 어디에나, 병렬 가지에도 둘 수 있습니다.', detail: '시그널 플로우 툴박스에서 추가합니다 (+ 이산화 / + 비브라토). 기본 상자처럼 ② 처리 툴박스이지만 설정은 트랙 하나가 아니라 스튜디오(모든 선 / 보이스)에 속하고 프로젝트와 함께 저장됩니다. 패치가 연주 자리를 정합니다: 기본 상자의 앞이나 뒤, 또는 자기만의 가지. ×는 상자를 빼고 앞뒤 선을 이어 줍니다.', formula: '' },
};

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const FIELD = 'bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-slate-200';

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

// --------------------------------------------------------------------------
// Store (the studio's flow record) / 저장 (스튜디오의 플로우 기록)
// --------------------------------------------------------------------------

/** Default settings of a new box. / 새 상자의 기본 설정 */
export function defaultStageSpec(kind) {
  if (kind === 'disc') {
    const d = createDefaultDiscretize();
    d.on = true;
    d.pitch.grid = sanitizePitchGrid({ kind: 'equal', root: 60, step: 2 }); // whole tones: visibly not the main grid / 온음
    return d;
  }
  const v = normalizeVoiceMod({ vib: { on: true, rate: 3, cents: 40 } });
  v.trem.on = false;
  return v;
}

/** A stage's spec, always complete. / 단계 사양 (항상 완전) */
export function stageSpec(st) {
  return st.kind === 'disc' ? sanitizeDiscretize(st.spec || defaultStageSpec('disc')) : normalizeVoiceMod(st.spec || defaultStageSpec('vib'));
}

/**
 * Add an extra box (the patch gets it just before the output). Returns its key or null when full.
 * 추가 상자 (패치에서는 출력 바로 앞). 가득 차면 null
 */
export function addStage(studio, kind) {
  const f = getFlow(studio);
  if (f.stages.length >= STAGE_MAX) return null;
  let n = 1;
  while (f.stages.some((s) => s.id === `s${n}`)) n++;
  const id = `s${n}`;
  const k = extraKey(id);
  const stages = [...f.stages, { id, kind, name: '', spec: defaultStageSpec(kind) }];
  let edges = f.edges;
  if (f.custom) { // a patch of the user's: in front of the output / 사용자 패치: 출력 앞에
    const into = edges.filter((e) => e[1] === DST);
    edges = [...edges.filter((e) => e[1] !== DST), ...(into.length ? into.map((e) => [e[0], k]) : [[SRC, k]]), [k, DST]];
  }
  setFlow(studio, { ...f, stages, edges });
  return k;
}

/** Change a box's name / settings. / 이름·설정 바꾸기 */
export function setStage(studio, id, patch) {
  const f = getFlow(studio);
  setFlow(studio, { ...f, stages: f.stages.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
}

/** Remove a box: its cords are joined around it, Result monitors on it move to its input. / 상자 빼기 */
export function removeStage(studio, id) {
  const f = getFlow(studio);
  const k = extraKey(id);
  let edges = f.edges;
  if (f.custom) {
    const ins = edges.filter((e) => e[1] === k).map((e) => e[0]);
    const outs = edges.filter((e) => e[0] === k).map((e) => e[1]);
    edges = edges.filter((e) => e[0] !== k && e[1] !== k);
    for (const a of ins) for (const b of outs) if (!edges.some((e) => e[0] === a && e[1] === b)) edges.push([a, b]);
  }
  const ports = { ...f.ports };
  delete ports[k];
  const back = edges.find((e) => e[1] === k)?.[0] || SRC;
  const results = f.results.map((r) => (r.at === k ? { ...r, at: back } : r));
  setFlow(studio, { ...f, stages: f.stages.filter((s) => s.id !== id), edges, ports, results });
}

export const stageTitle = (st) => st.name || `${t(`st.${st.kind}`)} ${st.id.slice(1)}`;

// --------------------------------------------------------------------------
// Toolboxes / 툴박스
// --------------------------------------------------------------------------

const nodes = new Map(); // `${studio}:${id}` → section

function numIn(value, { min, max, step, w = 'w-16' }, onCommit) {
  const i = mk('input', `${FIELD} ${w} font-mono text-right`);
  Object.assign(i, { type: 'number', min, max, step, value: String(value) });
  i.addEventListener('change', () => { if (i.value !== '' && Number.isFinite(Number(i.value))) onCommit(Math.min(max, Math.max(min, Number(i.value)))); });
  return i;
}
function row(key, control) {
  const l = mk('label', 'flex items-center justify-between gap-2 text-[11px] text-slate-400');
  l.append(mk('span', '', t(key)), control);
  return l;
}
function range(key, v, { min, max, step, fmt }, onCommit) {
  const wrap = mk('label', 'flex items-center gap-2 text-[11px] text-slate-400');
  const r = mk('input', 'flex-1 accent-violet-400');
  Object.assign(r, { type: 'range', min, max, step, value: String(v) });
  const out = mk('span', 'font-mono text-slate-300 w-12 text-right', fmt(v));
  r.addEventListener('input', () => { out.textContent = fmt(Number(r.value)); });
  r.addEventListener('change', () => onCommit(Number(r.value)));
  wrap.append(mk('span', 'w-24', t(key)), r, out);
  return wrap;
}

function fill(s, studio, st) {
  const spec = stageSpec(st);
  const set = (fn) => { const next = stageSpec(st); fn(next); setStage(studio, st.id, { spec: next }); };
  const head = mk('div', 'flex flex-wrap items-center gap-2');
  const title = mk('span', `text-xs font-bold uppercase tracking-wider ${st.kind === 'disc' ? 'text-sky-400' : 'text-violet-300'}`, stageTitle(st));
  title.dataset.help = 'app.stageBox';
  const on = mk('label', 'flex items-center gap-1.5 text-[11px] font-semibold text-slate-200 cursor-pointer');
  const c = mk('input');
  const isOn = st.kind === 'disc' ? spec.on : spec.vib.on;
  Object.assign(c, { type: 'checkbox', checked: isOn });
  c.addEventListener('change', () => set((x) => { if (st.kind === 'disc') x.on = c.checked; else x.vib.on = c.checked; }));
  on.append(c, mk('span', '', t('st.on')));
  const x = mk('button', 'px-1.5 rounded text-[12px] text-slate-400 hover:text-rose-300 hover:bg-slate-800', '×');
  x.type = 'button';
  x.title = t('st.remove');
  x.addEventListener('click', () => removeStage(studio, st.id));
  head.append(title, mk('span', 'text-[10.5px] text-slate-500', t(`st.sub.${st.kind}`)), mk('span', 'flex-1'), on, x);
  const body = mk('div', `flex flex-col gap-1.5${isOn ? '' : ' opacity-60'}`);
  const name = mk('input', `${FIELD} w-32`);
  Object.assign(name, { type: 'text', value: st.name, placeholder: stageTitle({ ...st, name: '' }), maxLength: 40 });
  name.addEventListener('change', () => setStage(studio, st.id, { name: name.value.trim() }));
  body.append(row('st.name', name));
  if (st.kind === 'disc') {
    const g = spec.pitch.grid;
    const scales = Object.keys(SCALES);
    const sel = mk('select', FIELD);
    for (const [v, label] of [['equal', t('st.equal')], ...scales.map((k) => [`scale:${k}`, t(`dz.scale.${k}`)])]) { const o = mk('option', '', label); o.value = v; sel.append(o); }
    const curScale = g.kind === 'scale' ? scales.find((k) => SCALES[k].join() === g.degrees.join()) : null;
    sel.value = curScale ? `scale:${curScale}` : 'equal';
    sel.addEventListener('change', () => set((y) => {
      y.pitch.grid = sel.value === 'equal' ? sanitizePitchGrid({ kind: 'equal', root: y.pitch.grid.root, step: 1 }) : sanitizePitchGrid({ kind: 'scale', root: y.pitch.grid.root, degrees: SCALES[sel.value.slice(6)].slice() });
    }));
    body.append(row('st.grid', sel));
    if (g.kind === 'equal') body.append(row('st.step', numIn(g.step, { min: 0.05, max: 24, step: 0.05 }, (v) => set((y) => { y.pitch.grid = sanitizePitchGrid({ ...y.pitch.grid, step: v }); }))));
    body.append(row('st.root', numIn(g.root, { min: -24, max: 144, step: 1 }, (v) => set((y) => { y.pitch.grid = sanitizePitchGrid({ ...y.pitch.grid, root: v }); }))));
    body.append(range('st.mix', spec.mix, { min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` }, (v) => set((y) => { y.mix = v; })));
    body.append(row('st.time', numIn(spec.time.on ? spec.time.unit : 0, { min: 0, max: 60, step: 0.01 }, (v) => set((y) => { y.time.on = v > 0; if (v > 0) y.time.unit = v; }))));
  } else {
    const v = spec.vib;
    body.append(range('st.rate', v.rate, { min: 0.1, max: 20, step: 0.05, fmt: (n) => `${n.toFixed(2)}` }, (n) => set((y) => { y.vib.rate = n; })),
      range('st.cents', v.cents, { min: 0, max: VMOD_CENTS_MAX, step: 1, fmt: (n) => `${Math.round(n)}¢` }, (n) => set((y) => { y.vib.cents = n; })),
      range('st.spread', v.spread, { min: 0, max: 1, step: 0.01, fmt: (n) => `${Math.round(n * 100)}%` }, (n) => set((y) => { y.vib.spread = n; })));
  }
  s.replaceChildren(head, body);
}

/** Called once per render frame (js/main.js): one toolbox per extra box of the studio on screen. / 렌더마다 호출 */
export function renderStageRacks() {
  const studio = StudioRegistry.resolveStudioId();
  const ws = document.getElementById('studioWorkspace');
  const gliss = !ws || ws.classList.contains('hidden');
  const host = gliss ? document.getElementById('rightControlCol') : ws;
  const list = host ? getFlow(studio).stages : [];
  const want = new Set(list.map((st) => `${studio}:${st.id}`));
  let moved = false;
  for (const [k, n] of nodes) if (!want.has(k)) { n.remove(); nodes.delete(k); moved = true; }
  for (const st of list) {
    const k = `${studio}:${st.id}`;
    let s = nodes.get(k);
    if (!s) {
      s = mk('section', SECTION);
      Object.assign(s.dataset, { rack: extraKey(st.id), toolCat: 'proc', help: 'app.stageBox', stageId: st.id });
      nodes.set(k, s);
    }
    if (s.parentElement !== host) {
      s.classList.remove('fx-win', 'fx-tg-hidden');
      for (const p of ['left', 'top', 'width', 'order']) s.style[p] = '';
      host.append(s);
      moved = true;
    }
    const sig = `${appState.lang}|${JSON.stringify(st)}`;
    if (s.dataset.sig === sig) continue;
    if (s.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'checkbox' && document.activeElement.type !== 'range') continue; // typing / 입력 중
    s.dataset.sig = sig;
    fill(s, studio, st);
  }
  if (moved) globalThis.dispatchEvent(new Event('resize'));
}
