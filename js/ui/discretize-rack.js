/**
 * Flexatone — ui/discretize-rack.js
 * Layer 4 (ui): the "Discretize" toolbox, the same in every studio. It edits the discretization spec of the
 * track on screen (the focused instance of the studio, `instance.quant`) — modules/discretize.js is the
 * operator, modules/pitch-grid.js the grid definitions. The spec changes what the track SOUNDS like in the
 * Manager (cycle playback, export); the lines of the document are untouched.
 * 계층 4 (ui): 모든 스튜디오에 같은 "이산화" 툴박스. 화면의 트랙(그 스튜디오의 포커스 인스턴스)의 이산화 사양
 * (instance.quant)을 편집. 사양은 매니저에서 들리는 소리(사이클 재생·내보내기)만 바꾸고 문서의 선은 그대로.
 *
 *   Pitch axis: grid (semitone steps · scale · harmonic series · ratio lattice · own ratios), strength, transition.
 *   Time axis:  unit, offset, strength, transition — stored with the track; see the note in the toolbox for
 *               which renderers read it.
 *   음고 축: 격자(반음 간격·음계·배음렬·비율 격자·직접 지정), 세기, 전이.  시간 축: 단위, 오프셋, 세기, 전이.
 *
 * Mounted by renderDiscretizeRack() once per render frame (js/main.js), like the shared monitors.
 * Imports: core/*, modules/discretize.js, modules/pitch-grid.js, studios/registry.js, ui/option-inspector.js.
 */

import { I18N, t } from '../core/i18n.js';
import { getFocusedInstance, setInstance } from '../core/manager-state.js';
import { StudioRegistry } from '../studios/registry.js';
import { createDefaultDiscretize, sanitizeDiscretize, discretizeActive, discretizePoints, discretizeViewOf } from '../modules/discretize.js';
import { listSourceLines, MEAN_LINE } from '../studios/trajectory-link.js';
import { addLineStrokes } from '../studios/draw-studio.js';
import { sanitizePitchGrid, pitchGridClasses, SCALES, sanitizeEdo, EDO_MIN, EDO_MAX } from '../modules/pitch-grid.js';
import { HELP_DB } from './option-inspector.js';

Object.assign(I18N.en, {
  'dz.title': 'Discretize',
  'dz.sub': 'steps instead of a continuous line',
  'dz.on': 'On',
  'dz.showResult': 'Show in Result',
  'dz.mix': 'Curve ↔ Steps',
  'dz.mixTip': '0 % = the continuous curve, 100 % = the full staircase. Scales the strength of both axes (pitch and time).',
  'dz.showTip': 'Draws the stepped lines in the Result monitor (the continuous line stays faintly behind). View only: the sound does not change.',
  'dz.noTrack': 'This studio has no track in the Manager yet. Send it to the Manager (Launch / Add studio) to discretize what it plays there.',
  'dz.pitch': 'Pitch axis',
  'dz.time': 'Time axis',
  'dz.grid': 'Grid',
  'dz.kind.equal': 'Equal steps',
  'dz.kind.scale': 'Scale',
  'dz.kind.harmonic': 'Harmonic series',
  'dz.kind.ratio': 'Ratio lattice',
  'dz.kind.custom': 'Own ratios',
  'dz.root': 'Root (MIDI)',
  'dz.step': 'Step (semitones)',
  'dz.edo': 'Steps per octave (N-TET)',
  'dz.scale': 'Scale',
  'dz.partials': 'Partials',
  'dz.gens': 'Ratios',
  'dz.steps': 'Steps each way',
  'dz.ratios': 'Ratios',
  'dz.strength': 'Strength',
  'dz.transition': 'Transition',
  'dz.unit': 'Unit (s)',
  'dz.offset': 'Offset (s)',
  'dz.points': (n) => `${n} pitch${n === 1 ? '' : 'es'} per octave`,
  'dz.pointsH': (n) => `${n} partials`,
  'dz.heard': 'Heard in the Manager (cycle playback and export) and with the studio\'s own Play. The lines of the studio stay as drawn.',
  'dz.timeNote': 'The pitch is read at the held time; levels and envelopes keep their own time. Wave (spectrum) holds the whole spectrum, Risset holds the whole field.',
  'dz.bake': 'Bake → Draw strokes',
  'dz.bakeTip': 'Writes the stepped lines of this track (pitch and time axis) into the Draw Studio as editable strokes. This track is not changed.',
  'dz.baked': (n) => `${n} stroke${n === 1 ? '' : 's'} added to the Draw Studio.`,
  'dz.bakeNone': 'This studio has no pitch lines to bake.',
  'dz.scale.chromatic': 'Chromatic', 'dz.scale.major': 'Major', 'dz.scale.minor': 'Minor', 'dz.scale.pentatonic': 'Pentatonic',
  'dz.scale.wholeTone': 'Whole tone', 'dz.scale.octatonic': 'Octatonic', 'dz.scale.fifths': 'Root + fifth', 'dz.scale.octaves': 'Octaves',
});
Object.assign(I18N.ko, {
  'dz.title': '이산화',
  'dz.sub': '연속 선 대신 계단',
  'dz.on': '켜기',
  'dz.showResult': 'Result에 표시',
  'dz.mix': '곡선 ↔ 계단',
  'dz.mixTip': '0 % = 연속 곡선, 100 % = 완전한 계단. 두 축(음고·시간)의 세기에 곱해집니다.',
  'dz.showTip': 'Result 모니터에 계단형 선을 그립니다 (연속 선은 뒤에 흐리게 남음). 보기 전용: 소리는 바뀌지 않습니다.',
  'dz.noTrack': '이 스튜디오는 아직 매니저에 트랙이 없습니다. 매니저로 보내면(실행 / 스튜디오 추가) 거기서 재생되는 소리를 이산화할 수 있습니다.',
  'dz.pitch': '음고 축',
  'dz.time': '시간 축',
  'dz.grid': '격자',
  'dz.kind.equal': '같은 간격',
  'dz.kind.scale': '음계',
  'dz.kind.harmonic': '배음렬',
  'dz.kind.ratio': '비율 격자',
  'dz.kind.custom': '직접 지정',
  'dz.root': '기준음 (MIDI)',
  'dz.step': '간격 (반음)',
  'dz.edo': '옥타브당 음 수 (N평균율)',
  'dz.scale': '음계',
  'dz.partials': '배음',
  'dz.gens': '비율',
  'dz.steps': '방향별 걸음 수',
  'dz.ratios': '비율',
  'dz.strength': '세기',
  'dz.transition': '전이',
  'dz.unit': '단위 (초)',
  'dz.offset': '오프셋 (초)',
  'dz.points': (n) => `옥타브당 ${n}음`,
  'dz.pointsH': (n) => `배음 ${n}개`,
  'dz.heard': '매니저(사이클 재생·내보내기)와 스튜디오 자체 Play에서 들립니다. 스튜디오의 선은 그린 그대로입니다.',
  'dz.timeNote': '음고는 붙잡은 시각에서 읽고, 음량·엔벨로프는 원래 시간대로입니다. 웨이브(스펙트럼)는 스펙트럼 전체를, 리세는 음장 전체를 붙잡습니다.',
  'dz.bake': '굽기 → 드로잉 획',
  'dz.bakeTip': '이 트랙의 계단형 선(음고·시간 축)을 드로잉 스튜디오에 편집 가능한 획으로 씁니다. 이 트랙은 바뀌지 않습니다.',
  'dz.baked': (n) => `드로잉 스튜디오에 획 ${n}개를 추가했습니다.`,
  'dz.bakeNone': '이 스튜디오에는 구울 음고 선이 없습니다.',
  'dz.scale.chromatic': '반음계', 'dz.scale.major': '장음계', 'dz.scale.minor': '단음계', 'dz.scale.pentatonic': '5음 음계',
  'dz.scale.wholeTone': '온음 음계', 'dz.scale.octatonic': '8음 음계', 'dz.scale.fifths': '기준음 + 5도', 'dz.scale.octaves': '옥타브',
});

HELP_DB['app.discretize'] = {
  en: {
    title: 'Discretize',
    summary: 'Turns the continuous lines of the track into steps — by an amount you set, along the pitch axis, the time axis, or both.',
    detail: 'Pitch axis: every pitch is drawn to the nearest point of a grid. The grid need not be uniform: equal steps (a semitone, a quarter tone, a whole tone … — or set as N steps per octave, N-TET, 1–72), a scale, the harmonic series of a fundamental, a lattice of frequency ratios (pure fifths 3:2, thirds 5:4, sevenths 7:4 …) or your own list of ratios. Strength 0 % leaves the line as it is, 100 % puts it on the grid. Curve ↔ Steps scales both axes at once: 0 % = the continuous curve, 100 % = the full staircase. Transition 0 % is a hard step; higher values glide between two grid points. Time axis: the line is read at held times, so it moves once per unit. The operator works on what is heard in the Manager; the lines of the studio are not changed.',
    formula: "m' = m + (Curve ↔ Steps) · strength · (Q(m) − m)",
  },
  ko: {
    title: '이산화',
    summary: '트랙의 연속 선을 계단으로 바꿉니다 — 정한 만큼, 음고 축이나 시간 축 또는 둘 다를 따라.',
    detail: '음고 축: 모든 음고를 격자의 가장 가까운 점으로 끌어당깁니다. 격자는 균일할 필요가 없습니다: 같은 간격(반음·4분음·온음 … — 옥타브당 음 수 N평균율 1–72로도 지정), 음계, 기음의 배음렬, 주파수 비율 격자(순정 5도 3:2, 3도 5:4, 7도 7:4 …), 직접 쓴 비율 목록. 세기 0 %는 선을 그대로 두고 100 %는 격자에 붙입니다. 곡선 ↔ 계단은 두 축을 한꺼번에 조절합니다: 0 % = 연속 곡선, 100 % = 완전한 계단. 전이 0 %는 딱딱한 계단, 높일수록 두 격자점 사이를 미끄러집니다. 시간 축: 선을 붙잡은 시각에서 읽어 단위마다 한 번 움직입니다. 매니저에서 들리는 소리에 작용하며 스튜디오의 선은 바뀌지 않습니다.',
    formula: "m' = m + (곡선 ↔ 계단) · 세기 · (Q(m) − m)",
  },
};

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const FIELD = 'bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-slate-200';
const GENERATORS = [['3:2', 3 / 2], ['5:4', 5 / 4], ['7:4', 7 / 4], ['11:8', 11 / 8]];
const STEPS = [2, 1, 0.5, 0.25];

let node = null;
let lastSig = '';
let bakeMsg = '';

/** The stepped lines of the track on screen → strokes of the Draw Studio. / 화면 트랙의 계단형 선 → 드로잉 획 */
function bake() {
  const inst = instNow();
  if (!inst) return;
  const spec = { ...specOf(inst), on: true };
  const lines = listSourceLines(inst.studio, inst.id).filter((l) => l.key !== MEAN_LINE);
  const out = [];
  for (const ln of lines) {
    const pts = ln.pts.filter((q) => Number.isFinite(q.t) && Number.isFinite(q.m));
    if (pts.length < 2) continue;
    let k = 0;
    const midiAt = (sec) => { // linear between the points of the line; calls come with rising or held time / 점 사이 선형
      if (sec <= pts[0].t) return pts[0].m;
      if (k > 0 && pts[k].t > sec) k = 0;
      while (k < pts.length - 2 && pts[k + 1].t < sec) k++;
      const a = pts[k];
      const b = pts[k + 1];
      return b.t > a.t ? a.m + ((b.m - a.m) * Math.min(1, (sec - a.t) / (b.t - a.t))) : b.m;
    };
    const dense = discretizePoints(midiAt, spec, { from: pts[0].t, to: pts[pts.length - 1].t, rate: 200 });
    // keep the corners only / 꺾이는 점만 남김
    const keep = [dense[0]];
    for (let i = 1; i < dense.length - 1; i++) {
      const a = keep[keep.length - 1];
      const b = dense[i];
      const c = dense[i + 1];
      const s1 = (b.m - a.m) / Math.max(1e-9, b.t - a.t);
      const s2 = (c.m - b.m) / Math.max(1e-9, c.t - b.t);
      if (Math.abs(s1 - s2) > 1e-4) keep.push(b);
    }
    keep.push(dense[dense.length - 1]);
    out.push({ name: `${inst.name} · ${ln.name || ln.key}`, pts: keep });
  }
  const n = out.length ? addLineStrokes(out) : 0;
  bakeMsg = n ? t('dz.baked', n) : t('dz.bakeNone');
  lastSig = '';
  renderDiscretizeRack();
}

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

const studioNow = () => StudioRegistry.resolveStudioId();
const instNow = () => getFocusedInstance(studioNow()) || null;
const specOf = (inst) => sanitizeDiscretize(inst?.quant || createDefaultDiscretize());

function patch(fn) {
  const inst = instNow();
  if (!inst) return;
  const s = specOf(inst);
  fn(s);
  setInstance(inst.id, { quant: sanitizeDiscretize(s) });
}

/** "1, 9/8, 5/4" → [1, 1.125, 1.25]. / 비율 목록 읽기 */
function parseRatios(text) {
  return String(text).split(/[\s,;]+/).map((tok) => {
    const m = tok.match(/^(\d+(?:\.\d+)?)(?:[/:](\d+(?:\.\d+)?))?$/);
    if (!m) return NaN;
    return m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
  }).filter((r) => Number.isFinite(r) && r > 0);
}

function labelled(key, control, lvlN = 0) {
  const l = mk('label', 'flex items-center justify-between gap-2 text-[11px] text-slate-400');
  l.append(mk('span', '', t(key)), control);
  if (lvlN) l.dataset.lvl = String(lvlN);
  return l;
}

function numField(value, { min, max, step }, onCommit) {
  const i = mk('input', `${FIELD} w-20 font-mono text-right`);
  Object.assign(i, { type: 'number', min, max, step, value: String(value) });
  i.addEventListener('change', () => { if (i.value !== '' && Number.isFinite(Number(i.value))) onCommit(Number(i.value)); });
  return i;
}

function slider(key, value01, onInput, lvlN = 0) {
  const wrap = mk('label', 'flex items-center gap-2 text-[11px] text-slate-400');
  const r = mk('input', 'flex-1 accent-sky-400');
  Object.assign(r, { type: 'range', min: 0, max: 100, step: 1, value: String(Math.round(value01 * 100)) });
  const out = mk('span', 'font-mono text-slate-300 w-10 text-right', `${Math.round(value01 * 100)}%`);
  r.addEventListener('input', () => { out.textContent = `${r.value}%`; });
  r.addEventListener('change', () => onInput(Number(r.value) / 100));
  wrap.append(mk('span', 'w-16', t(key)), r, out);
  if (lvlN) wrap.dataset.lvl = String(lvlN);
  return wrap;
}

function check(key, on, onToggle) {
  const l = mk('label', 'flex items-center gap-1.5 text-[11px] font-semibold text-slate-200 cursor-pointer');
  const c = mk('input');
  Object.assign(c, { type: 'checkbox', checked: !!on });
  c.addEventListener('change', () => onToggle(c.checked));
  l.append(c, mk('span', '', t(key)));
  return l;
}

function select(options, value, onPick) {
  const s = mk('select', FIELD);
  for (const [v, label] of options) { const o = mk('option', '', label); o.value = String(v); s.append(o); }
  s.value = String(value);
  s.addEventListener('change', () => onPick(s.value));
  return s;
}

function gridControls(g) {
  const rows = [];
  const setGrid = (fn) => patch((s) => { const next = { ...s.pitch.grid }; fn(next); s.pitch.grid = sanitizePitchGrid(next); });
  rows.push(labelled('dz.grid', select(['equal', 'scale', 'harmonic', 'ratio', 'custom'].map((k) => [k, t(`dz.kind.${k}`)]), g.kind,
    (v) => patch((s) => { s.pitch.grid = sanitizePitchGrid({ kind: v, root: s.pitch.grid.root }); }))));
  if (g.kind === 'equal') {
    const known = STEPS.includes(g.step);
    rows.push(labelled('dz.step', known
      ? select([...STEPS.map((v) => [v, String(v)]), ['other', '…']], g.step, (v) => setGrid((n) => { n.step = v === 'other' ? 1.5 : Number(v); }))
      : numField(Math.round(g.step * 1e4) / 1e4, { min: 0.05, max: 24, step: 'any' }, (v) => setGrid((n) => { n.step = v; }))));
    // the same grid as N equal steps per octave (12 = semitones, 24 = quarter tones … 72) / 같은 격자를 옥타브 N등분으로
    const perOct = 12 / g.step;
    rows.push(labelled('dz.edo', numField(Math.abs(perOct - Math.round(perOct)) < 1e-6 ? Math.round(perOct) : Math.round(perOct * 100) / 100,
      { min: EDO_MIN, max: EDO_MAX, step: 1 }, (v) => setGrid((n) => { n.step = 12 / sanitizeEdo(v); }))));
  } else if (g.kind === 'scale') {
    const name = Object.keys(SCALES).find((k) => SCALES[k].join() === g.degrees.join()) || 'major';
    rows.push(labelled('dz.scale', select(Object.keys(SCALES).map((k) => [k, t(`dz.scale.${k}`)]), name, (v) => setGrid((n) => { n.degrees = SCALES[v].slice(); }))));
  } else if (g.kind === 'harmonic') {
    const box = mk('span', 'flex items-center gap-1');
    box.append(numField(g.from, { min: 1, max: 256, step: 1 }, (v) => setGrid((n) => { n.from = v; })), mk('span', 'text-slate-500', '–'), numField(g.to, { min: 1, max: 256, step: 1 }, (v) => setGrid((n) => { n.to = v; })));
    rows.push(labelled('dz.partials', box));
  } else if (g.kind === 'ratio') {
    const box = mk('span', 'flex flex-wrap items-center gap-1');
    for (const [label, r] of GENERATORS) {
      const on = g.generators.some((x) => Math.abs(x - r) < 1e-9);
      const b = mk('button', `fx-toggle px-2 py-0.5 rounded border border-slate-700 text-[11px] font-mono ${on ? 'is-active' : 'text-slate-400'}`, label);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', () => setGrid((n) => {
        const cur = n.generators.filter((x) => Math.abs(x - r) >= 1e-9);
        n.generators = on ? (cur.length ? cur : n.generators) : [...n.generators, r];
      }));
      box.append(b);
    }
    rows.push(labelled('dz.gens', box));
    rows.push(labelled('dz.steps', numField(g.steps, { min: 1, max: 6, step: 1 }, (v) => setGrid((n) => { n.steps = v; }))));
  } else {
    const i = mk('input', `${FIELD} flex-1 font-mono min-w-0`);
    i.type = 'text';
    i.value = g.ratios.map((r) => +r.toFixed(5)).join(', ');
    i.placeholder = '1, 9/8, 5/4, 3/2';
    i.addEventListener('change', () => { const r = parseRatios(i.value); if (r.length) setGrid((n) => { n.ratios = r; }); });
    rows.push(labelled('dz.ratios', i));
  }
  rows.push(labelled('dz.root', numField(g.root, { min: -24, max: 144, step: 1 }, (v) => setGrid((n) => { n.root = v; })), 2));
  const cls = pitchGridClasses(g);
  rows.push(mk('p', 'text-[10.5px] text-slate-500 font-mono', cls ? (g.kind === 'equal' ? t('dz.points', Math.round((12 / cls.period) * 100) / 100) : t('dz.points', Math.round(cls.classes.length * (12 / cls.period) * 100) / 100)) : t('dz.pointsH', g.to - g.from + 1)));
  return rows;
}

function build() {
  const s = mk('section', SECTION);
  Object.assign(s.dataset, { rack: 'discretize', toolCat: 'proc', help: 'app.discretize' });
  return s;
}

function fill(s) {
  const inst = instNow();
  const spec = specOf(inst);
  const head = mk('div', 'flex flex-wrap items-center gap-2');
  const title = mk('span', 'text-xs font-bold uppercase tracking-wider text-sky-400', t('dz.title'));
  title.dataset.help = 'app.discretize';
  head.append(title, mk('span', 'text-[10.5px] text-slate-500', inst ? `${inst.name} · ${t('dz.sub')}` : t('dz.sub')), mk('span', 'flex-1'));
  if (inst) head.append(check('dz.on', spec.on, (on) => patch((x) => { x.on = on; })));
  const body = mk('div', `flex flex-col gap-2${inst && !spec.on ? ' opacity-60' : ''}`);
  if (!inst) body.append(mk('p', 'text-[11px] text-slate-400', t('dz.noTrack')));
  else {
    const mix = slider('dz.mix', spec.mix, (v) => patch((x) => { x.mix = v; if (v > 0) x.on = true; }));
    mix.title = t('dz.mixTip');
    mix.querySelector('span').className = 'w-24 font-semibold text-slate-200';
    const p = mk('div', 'flex flex-col gap-1.5 pt-2 border-t border-slate-800');
    p.append(check('dz.pitch', spec.pitch.on, (on) => patch((x) => { x.pitch.on = on; if (on) x.on = true; })), ...gridControls(spec.pitch.grid),
      slider('dz.strength', spec.pitch.strength, (v) => patch((x) => { x.pitch.strength = v; })),
      slider('dz.transition', spec.pitch.transition, (v) => patch((x) => { x.pitch.transition = v; }), 2));
    const tm = mk('div', 'flex flex-col gap-1.5 pt-2 border-t border-slate-800');
    tm.dataset.lvl = '2';
    tm.append(check('dz.time', spec.time.on, (on) => patch((x) => { x.time.on = on; if (on) x.on = true; })),
      labelled('dz.unit', numField(spec.time.unit, { min: 0.01, max: 60, step: 0.01 }, (v) => patch((x) => { x.time.unit = v; }))),
      labelled('dz.offset', numField(spec.time.offset, { min: -60, max: 60, step: 0.01 }, (v) => patch((x) => { x.time.offset = v; })), 3),
      slider('dz.strength', spec.time.strength, (v) => patch((x) => { x.time.strength = v; })),
      slider('dz.transition', spec.time.transition, (v) => patch((x) => { x.time.transition = v; }), 3),
      mk('p', 'text-[10.5px] text-slate-500', t('dz.timeNote')));
    const bakeBtn = mk('button', 'px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-700 text-slate-200 hover:bg-slate-800', t('dz.bake'));
    bakeBtn.type = 'button';
    bakeBtn.title = t('dz.bakeTip');
    bakeBtn.addEventListener('click', bake);
    const foot = mk('div', 'flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800');
    foot.append(bakeBtn, mk('span', 'text-[10.5px] text-slate-400', bakeMsg));
    const view = discretizeViewOf(studioNow());
    if (view) {
      const v = check(view.label, view.get(), (on) => { view.set(on); lastSig = ''; });
      v.title = t('dz.showTip');
      v.classList.replace('font-semibold', 'font-normal');
      body.append(mix, p, tm, mk('p', 'text-[10.5px] text-slate-500', t('dz.heard')), v, foot);
    } else body.append(mix, p, tm, mk('p', 'text-[10.5px] text-slate-500', t('dz.heard')), foot);
  }
  s.replaceChildren(head, body);
}

/** Called once per render frame (js/main.js): keeps one Discretize toolbox in the studio on screen. / 렌더마다 호출 */
export function renderDiscretizeRack() {
  const ws = document.getElementById('studioWorkspace');
  const gliss = !ws || ws.classList.contains('hidden');
  const host = gliss ? document.getElementById('rightControlCol') : ws;
  if (!host) return;
  if (!node) node = build();
  if (node.parentElement !== host) {
    node.classList.remove('fx-win', 'fx-tg-hidden');
    for (const p of ['left', 'top', 'width', 'order']) node.style[p] = '';
    host.append(node);
    lastSig = '';
  }
  const inst = instNow();
  const sig = `${t('dz.title')}|${discretizeViewOf(studioNow())?.get() ? 1 : 0}|${studioNow()}|${inst?.id || ''}|${inst?.name || ''}|${JSON.stringify(inst?.quant || null)}`;
  if (sig === lastSig) return;
  if (lastSig && !lastSig.endsWith(`|${inst?.id || ''}|${inst?.name || ''}|${JSON.stringify(inst?.quant || null)}`)) bakeMsg = '';
  if (node.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'checkbox' && document.activeElement.type !== 'range') return; // typing / 입력 중
  lastSig = sig;
  fill(node);
}

/** For the tray chip and other readers: is the track on screen discretized? / 화면의 트랙이 이산화 중인지 */
export function discretizeOnScreen() {
  return discretizeActive(instNow()?.quant);
}
