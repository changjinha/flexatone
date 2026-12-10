/**
 * ui/glissando-tools.js
 * The "Voices together" block of the Glissando Studio: transforms of the selected voices, voices filled in
 * between two, bindings between voices, and the analysis shown on the monitor.
 * It also keeps the bindings true: a moment after any edit, bound voices follow their sources (no undo step).
 * 글리산도 스튜디오의 “보이스 함께” 블록: 선택한 보이스의 변환, 두 보이스 사이 채우기, 보이스 묶기, 모니터 위의 분석 표시.
 * 묶기도 유지한다: 편집 직후 묶인 보이스가 원본을 따라감 (실행 취소 단계 없음).
 */

import { deepClone } from '../core/math-utils.js';
import { I18N, t } from '../core/i18n.js';
import { appState, dispatch, subscribe, getVoiceById, getVoiceMidi, VOICE_COLORS } from '../core/state.js';
import { StudioRegistry } from '../studios/registry.js';
import { parseChord } from '../studios/glissando-layouts.js';
import { retrograde, invert, scaleTime, scaleInterval, alignVoices, snapToChord, interpolate, applyBindings, voiceMidiAtSec, ALIGN_MODES } from '../studios/glissando-transforms.js';
import { el } from './panels.js';
import { HELP_DB } from './option-inspector.js';

Object.assign(I18N.en, {
  'gtools.title': 'Voices together',
  'gtools.selected': (n) => `${n} selected`,
  'gtools.transform': 'Transform',
  'gtools.retro': 'Retrograde',
  'gtools.invert': 'Invert',
  'gtools.retroInvert': 'Retrograde + invert',
  'gtools.timeX': 'Time ×',
  'gtools.pitchX': 'Intervals ×',
  'gtools.apply': 'Apply',
  'gtools.fill': 'Fill between',
  'gtools.fillN': 'voices',
  'gtools.fillBtn': 'Fill',
  'gtools.align': 'Align to the active voice',
  'gtools.align.start': 'Starts',
  'gtools.align.end': 'Ends',
  'gtools.align.startPitch': 'Start pitch',
  'gtools.align.endPitch': 'End pitch',
  'gtools.snap': 'Snap to chord',
  'gtools.snap.f0': 'Start',
  'gtools.snap.f1': 'End',
  'gtools.snap.both': 'Both',
  'gtools.bind': 'Bind the active voice to the other',
  'gtools.bind.parallel': 'Parallel',
  'gtools.bind.chain': 'Follows on',
  'gtools.bind.meet': 'Meet at the cue',
  'gtools.bind.off': 'Unbind',
  'gtools.bound.parallel': (a, b, iv) => `${a} = ${b} ${iv >= 0 ? '+' : '−'}${Math.abs(iv).toFixed(1)} st`,
  'gtools.bound.chain': (a, b) => `${a} follows on ${b}`,
  'gtools.bound.meet': (a, b, at) => `${a} meets ${b} at ${at.toFixed(2)} s`,
  'gtools.show': 'Show on the monitor',
  'gtools.show.interval': 'Interval',
  'gtools.show.beats': 'Beats',
  'gtools.show.density': 'Density',
  'gtools.need2': 'Select exactly two voices.',
  'gtools.need1': 'Select at least one voice.',
  'gtools.needChord': 'Type the chord first, e.g. C3 E3 G3.',
  'gtools.noMeet': 'The two voices do not both sound at the cue.',
  'gtools.done': (what, n) => `${what}: ${n} voice${n === 1 ? '' : 's'}`,
  'gtools.filled': (n) => `${n} voice${n === 1 ? '' : 's'} filled in`,
});
Object.assign(I18N.ko, {
  'gtools.title': '보이스 함께',
  'gtools.selected': (n) => `${n}개 선택`,
  'gtools.transform': '변환',
  'gtools.retro': '역행',
  'gtools.invert': '반행',
  'gtools.retroInvert': '역행 + 반행',
  'gtools.timeX': '시간 ×',
  'gtools.pitchX': '음정 ×',
  'gtools.apply': '적용',
  'gtools.fill': '사이 채우기',
  'gtools.fillN': '개',
  'gtools.fillBtn': '채우기',
  'gtools.align': '활성 보이스에 맞춤',
  'gtools.align.start': '시작',
  'gtools.align.end': '끝',
  'gtools.align.startPitch': '시작음',
  'gtools.align.endPitch': '도착음',
  'gtools.snap': '화음에 맞춤',
  'gtools.snap.f0': '시작음',
  'gtools.snap.f1': '도착음',
  'gtools.snap.both': '둘 다',
  'gtools.bind': '활성 보이스를 다른 보이스에 묶기',
  'gtools.bind.parallel': '평행',
  'gtools.bind.chain': '이어받기',
  'gtools.bind.meet': '큐에서 만남',
  'gtools.bind.off': '풀기',
  'gtools.bound.parallel': (a, b, iv) => `${a} = ${b} ${iv >= 0 ? '+' : '−'}${Math.abs(iv).toFixed(1)}반음`,
  'gtools.bound.chain': (a, b) => `${a}가 ${b}를 이어받음`,
  'gtools.bound.meet': (a, b, at) => `${a}가 ${at.toFixed(2)}초에 ${b}와 만남`,
  'gtools.show': '모니터에 표시',
  'gtools.show.interval': '음정',
  'gtools.show.beats': '맥놀이',
  'gtools.show.density': '밀도',
  'gtools.need2': '보이스를 정확히 두 개 선택하세요.',
  'gtools.need1': '보이스를 하나 이상 선택하세요.',
  'gtools.needChord': '먼저 화음을 적으세요, 예 C3 E3 G3.',
  'gtools.noMeet': '두 보이스가 큐 시각에 함께 울리지 않습니다.',
  'gtools.done': (what, n) => `${what}: 보이스 ${n}개`,
  'gtools.filled': (n) => `보이스 ${n}개를 채웠습니다`,
});

const H = (en, ko) => ({ en: { title: en[0], summary: en[1], detail: en[2] }, ko: { title: ko[0], summary: ko[1], detail: ko[2] } });
Object.assign(HELP_DB, {
  'gtools.transform': H(
    ['Transform the selected voices', 'The classic operations of counterpoint, applied to every selected voice at once.', 'Retrograde: the group played backwards — each line runs from its end to its start, and the order of the entries is turned round. Invert: every pitch mirrored around the middle of the group’s range. Time ×: starts and lengths stretched from the first start (2 = twice as slow). Intervals ×: pitches moved away from the middle (2 = twice as wide, 0.5 = half, negative = also inverted). Local regions, gain shapes and tremolo are not turned round by Retrograde.'],
    ['선택한 보이스 변환', '대위법의 고전적 연산을 선택한 모든 보이스에 한 번에 적용합니다.', '역행: 묶음을 거꾸로 — 각 선이 끝에서 시작으로 가고 진입 순서도 뒤집힙니다. 반행: 모든 음고를 묶음 음역의 가운데를 축으로 뒤집습니다. 시간 ×: 첫 시작을 기준으로 시작과 길이를 늘입니다 (2 = 두 배 느리게). 음정 ×: 음고를 가운데에서 멀어지게 (2 = 두 배 넓게, 0.5 = 절반, 음수 = 뒤집기 포함). 역행은 로컬 구간 · 게인 모양 · 트레몰로를 뒤집지 않습니다.'],
  ),
  'gtools.fill': H(
    ['Fill between two voices', 'Draw the top line and the bottom line; this makes the lines in between.', 'With exactly two voices selected, N new voices are added whose start, length, both pitches and gain go in equal steps from one to the other. If both use the same curve, its settings go in steps too; if not, each new voice takes the curve of the nearer one. Fans, wedges, clusters and ruled surfaces can all be made this way from two lines.'],
    ['두 보이스 사이 채우기', '위 선과 아래 선을 그리면 그 사이의 선들을 만들어 줍니다.', '보이스를 정확히 두 개 선택하면 시작 · 길이 · 두 음고 · 게인이 한쪽에서 다른 쪽으로 같은 걸음으로 변하는 새 보이스 N개가 추가됩니다. 둘이 같은 곡선을 쓰면 그 설정도 걸음마다 변하고, 다르면 가까운 쪽의 곡선을 받습니다. 부채꼴 · 쐐기 · 클러스터 · 선직면을 모두 두 선에서 이렇게 만들 수 있습니다.'],
  ),
  'gtools.align': H(
    ['Align / snap', 'Bring the selected voices into line with the active one, or onto the notes of a chord.', 'Starts / Ends: the same start or end time as the active voice (lengths are kept). Start pitch / End pitch: the same first or last pitch. Snap to chord: type note names; each start and / or end pitch moves to the nearest chord tone in any octave — the glide in between is untouched.'],
    ['맞춤', '선택한 보이스를 활성 보이스에, 또는 화음의 음에 맞춥니다.', '시작 / 끝: 활성 보이스와 같은 시작 또는 끝 시각 (길이는 유지). 시작음 / 도착음: 같은 첫 음 또는 끝 음. 화음에 맞춤: 음이름을 적으면 각 시작음 · 도착음이 어느 옥타브든 가장 가까운 화음 구성음으로 옮겨집니다 — 그 사이의 글라이드는 그대로입니다.'],
  ),
  'gtools.bind': H(
    ['Bind voices', 'A relation between two voices that stays true when you edit the other one.', 'Select two voices; the active one is bound to the other. Parallel: it becomes a copy of the other at the interval they have now — same shape, same time — and follows every edit. Follows on: it starts where and when the other ends, keeping its own interval. Meet at the cue: its end pitch is set so that the two pass through the same pitch at the cue time. Unbind removes the relation and leaves the voice as it is. A bound voice is rewritten a moment after each edit; what you change on it by hand in the bound properties is taken back.'],
    ['보이스 묶기', '다른 보이스를 고쳐도 유지되는 두 보이스 사이의 관계.', '보이스 둘을 선택하면 활성 보이스가 다른 보이스에 묶입니다. 평행: 지금의 음정만큼 떨어진 사본이 되어 — 같은 모양, 같은 시간 — 모든 편집을 따라갑니다. 이어받기: 상대가 끝나는 곳과 시각에서 시작하며 자신의 음정은 유지합니다. 큐에서 만남: 큐 시각에 둘이 같은 음고를 지나도록 도착음이 정해집니다. 풀기는 관계를 없애고 보이스를 그대로 둡니다. 묶인 보이스는 편집 직후에 다시 쓰이므로, 묶인 속성을 손으로 고치면 되돌아갑니다.'],
  ),
  'gtools.show': H(
    ['Show on the monitor', 'Analysis drawn over the lines (piano-roll view).', 'Interval: with two voices selected, their distance in semitones along the time they sound together, with a ring wherever they pass a unison, a fifth or an octave. Beats: while the two are within a whole tone, how fast they beat against each other (Hz). Density: a soft yellow map of where two or more lines pass the same pitch region at the same time.'],
    ['모니터에 표시', '선 위에 그리는 분석 (피아노롤 보기).', '음정: 보이스 둘을 선택하면 함께 울리는 동안의 거리(반음)와, 유니즌 · 5도 · 옥타브를 지나는 곳의 고리. 맥놀이: 둘이 온음 이내일 때 서로 부딪는 빠르기 (Hz). 밀도: 둘 이상의 선이 같은 시각에 같은 음역을 지나는 곳을 옅은 노란색으로.'],
  ),
});

const BTN = 'px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 transition';
const INPUT = 'px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 font-mono text-[11px] text-sky-200';

const selectedIds = () => (appState.selectedVoiceIds?.length ? appState.selectedVoiceIds : [appState.activeVoiceId]).filter((id) => getVoiceById(id));
const selected = () => selectedIds().map(getVoiceById);
const SCOPE = ['canvas', 'gain', 'panels', 'matrix'];

/** Run a transform on the selected voices as one undo step. / 선택한 보이스에 변환을 한 실행 취소 단계로 */
function act(type, fn) {
  return dispatch({ type: `gliss/${type}`, history: true, scope: 'all', mutate: () => { const vs = selected(); fn(vs); applyBindings(appState.voices); return vs.length; } });
}

// ==========================================================================
// Bindings stay true / 묶기 유지
// ==========================================================================

let syncing = false;
let timer = 0;

/** One pass: rewrite the bound voices that are out of step. No undo step. → ids written. / 어긋난 묶인 보이스를 다시 씀 */
export function syncVoiceBindings() {
  if (syncing || !appState.voices.some((v) => v.bind)) return [];
  const probe = applyBindings(deepClone(appState.voices));
  if (!probe.length) return [];
  syncing = true;
  try {
    dispatch({ type: 'gliss/bind-sync', history: false, scope: SCOPE, mutate: () => applyBindings(appState.voices) });
  } finally {
    syncing = false;
  }
  return probe;
}

let started = false;
export function startVoiceBindings() {
  if (started) return;
  started = true;
  subscribe((e) => {
    if (syncing) return;
    const scope = e?.scope;
    if (scope && scope.size === 1 && (scope.has('transport') || scope.has('view') || scope.has('lang'))) return;
    clearTimeout(timer);
    timer = setTimeout(syncVoiceBindings, 40);
  });
}
startVoiceBindings();

// ==========================================================================
// The block / 블록
// ==========================================================================

/**
 * @param {{ toast: (text: string, kind?: string) => void, fitAll?: () => void, push: (fn: () => void) => void }} o
 * @returns {HTMLElement}
 */
export function buildGlissandoTools({ toast, push }) {
  const say = (text, kind) => toast?.(text, kind);
  const need = (n) => {
    const vs = selected();
    if (n === 2 && vs.length !== 2) { say(t('gtools.need2'), 'error'); return null; }
    if (!vs.length) { say(t('gtools.need1'), 'error'); return null; }
    return vs;
  };
  const btn = (key, help, fn) => el('button', { class: BTN, text: t(key), dataset: { help }, on: { click: fn } });
  const numBox = (value, help, w = 'w-14') => { const i = el('input', { type: 'number', step: 'any', value, class: `${INPUT} ${w} text-right`, dataset: { help } }); i.addEventListener('keydown', (e) => e.stopPropagation()); return i; };
  const label = (key) => el('span', { class: 'text-[11px] text-slate-400 shrink-0', text: t(key) });
  const row = (help, kids) => el('div', { class: 'flex flex-wrap items-center gap-1.5', dataset: { help } }, kids);

  // --- transform / 변환
  const run = (key, fn) => () => { if (!need(1)) return; const n = act(key, fn).result; say(t('gtools.done', t(`gtools.${key}`), n)); };
  const timeK = numBox(2, 'gtools.transform');
  const pitchK = numBox(2, 'gtools.transform');
  const transform = row('gtools.transform', [
    label('gtools.transform'),
    btn('gtools.retro', 'gtools.transform', run('retro', (vs) => retrograde(vs))),
    btn('gtools.invert', 'gtools.transform', run('invert', (vs) => invert(vs))),
    btn('gtools.retroInvert', 'gtools.transform', run('retroInvert', (vs) => { retrograde(vs); invert(vs); })),
    label('gtools.timeX'), timeK,
    btn('gtools.apply', 'gtools.transform', () => { if (!need(1)) return; const k = Number(timeK.value); if (!(k > 0)) return; say(t('gtools.done', t('gtools.timeX'), act('timeX', (vs) => scaleTime(vs, k)).result)); }),
    label('gtools.pitchX'), pitchK,
    btn('gtools.apply', 'gtools.transform', () => { if (!need(1)) return; const k = Number(pitchK.value); if (!Number.isFinite(k)) return; say(t('gtools.done', t('gtools.pitchX'), act('pitchX', (vs) => scaleInterval(vs, k)).result)); }),
  ]);

  // --- fill between / 사이 채우기
  const fillN = numBox(3, 'gtools.fill', 'w-12');
  const fill = row('gtools.fill', [
    label('gtools.fill'), fillN, label('gtools.fillN'),
    btn('gtools.fillBtn', 'gtools.fill', () => {
      const vs = need(2);
      if (!vs) return;
      const made = dispatch({ type: 'gliss/fill', history: true, scope: 'all', mutate: (s) => {
        const [a, b] = vs;
        const news = interpolate(a, b, Number(fillN.value) || 1);
        const used = new Set(s.voices.map((v) => v.color));
        for (const v of news) { v.color = VOICE_COLORS.find((c) => !used.has(c)) || VOICE_COLORS[s.voices.length % VOICE_COLORS.length]; used.add(v.color); }
        const at = Math.max(s.voices.indexOf(a), s.voices.indexOf(b));
        s.voices.splice(at, 0, ...news); // between the two in the list / 목록에서 둘 사이에
        s.selectedVoiceIds = [a.id, ...news.map((v) => v.id), b.id];
        return news.length;
      } }).result;
      say(t('gtools.filled', made));
    }),
  ]);

  // --- align & snap / 맞춤
  const alignTo = (mode) => () => { if (!need(1)) return; const ref = getVoiceById(appState.activeVoiceId); if (!ref) return; say(t('gtools.done', t(`gtools.align.${mode}`), act(`align.${mode}`, (vs) => alignVoices(vs, ref, mode)).result)); };
  const chord = el('input', { type: 'text', spellcheck: false, placeholder: 'C3 E3 G3', class: `${INPUT} w-32`, dataset: { help: 'gtools.align' } });
  chord.addEventListener('keydown', (e) => e.stopPropagation());
  const snap = (sides, key) => () => {
    if (!need(1)) return;
    const tones = parseChord(chord.value);
    if (!tones.length) { say(t('gtools.needChord'), 'error'); chord.focus(); return; }
    say(t('gtools.done', t('gtools.snap'), act(key, (vs) => snapToChord(vs, tones, sides)).result));
  };
  const align = row('gtools.align', [
    label('gtools.align'),
    ...ALIGN_MODES.map((mode) => btn(`gtools.align.${mode}`, 'gtools.align', alignTo(mode))),
    label('gtools.snap'), chord,
    btn('gtools.snap.f0', 'gtools.align', snap(['f0'], 'snap.f0')),
    btn('gtools.snap.f1', 'gtools.align', snap(['f1'], 'snap.f1')),
    btn('gtools.snap.both', 'gtools.align', snap(['f0', 'f1'], 'snap.both')),
  ]);

  // --- bind / 묶기
  const pair = () => {
    const vs = need(2);
    if (!vs) return null;
    const me = vs.find((v) => v.id === appState.activeVoiceId) || vs[1];
    return { me, other: vs.find((v) => v !== me) };
  };
  const bindAs = (make) => () => {
    const p = pair();
    if (!p) return;
    const b = make(p.me, p.other);
    if (!b) return;
    dispatch({ type: 'gliss/bind', history: true, scope: 'all', mutate: () => { p.me.bind = b; applyBindings(appState.voices); } });
  };
  const boundList = el('div', { class: 'flex flex-col gap-0.5 text-[10px] font-mono text-slate-400' });
  push(() => {
    const lines = appState.voices.filter((v) => v.bind).map((v) => {
      const src = getVoiceById(v.bind.to);
      if (!src) return null;
      if (v.bind.type === 'parallel') return t('gtools.bound.parallel', v.name, src.name, Number(v.bind.interval) || 0);
      if (v.bind.type === 'chain') return t('gtools.bound.chain', v.name, src.name);
      return t('gtools.bound.meet', v.name, src.name, Number(v.bind.at) || 0);
    }).filter(Boolean);
    const text = lines.join('\n');
    if (boundList.dataset.text !== text) { boundList.dataset.text = text; boundList.replaceChildren(...lines.map((s) => el('span', { text: s }))); }
  });
  const bind = el('div', { class: 'flex flex-col gap-1', dataset: { help: 'gtools.bind' } }, [
    row('gtools.bind', [
      label('gtools.bind'),
      btn('gtools.bind.parallel', 'gtools.bind', bindAs((me, other) => ({ type: 'parallel', to: other.id, interval: getVoiceMidi(me, 'f0') - getVoiceMidi(other, 'f0') }))),
      btn('gtools.bind.chain', 'gtools.bind', bindAs((me, other) => ({ type: 'chain', to: other.id }))),
      btn('gtools.bind.meet', 'gtools.bind', bindAs((me, other) => {
        const at = Number(appState.transport?.cueSec) || 0;
        if (voiceMidiAtSec(me, at) === null || voiceMidiAtSec(other, at) === null || at <= me.startTime) { say(t('gtools.noMeet'), 'error'); return null; }
        return { type: 'meet', to: other.id, at };
      })),
      btn('gtools.bind.off', 'gtools.bind', () => { if (!need(1)) return; dispatch({ type: 'gliss/unbind', history: true, scope: 'all', mutate: () => { for (const v of selected()) delete v.bind; } }); }),
    ]),
    boundList,
  ]);

  // --- show / 표시
  const showOf = () => StudioRegistry.getParams('glissando').show || {};
  const check = (key) => {
    const box = el('input', { type: 'checkbox', class: 'accent-fuchsia-500', on: { change: () => { StudioRegistry.setParams('glissando', { show: { ...showOf(), [key]: box.checked } }, { history: false }); } } });
    push(() => { box.checked = !!showOf()[key]; });
    return el('label', { class: 'flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer select-none', dataset: { help: 'gtools.show', show: key } }, [box, t(`gtools.show.${key}`)]);
  };
  const show = row('gtools.show', [label('gtools.show'), check('interval'), check('beats'), check('density')]);

  const count = el('span', { class: 'text-[10px] font-mono text-slate-500' });
  push(() => { count.textContent = t('gtools.selected', selectedIds().length); });
  return el('div', { class: 'flex flex-col gap-2 pt-3 mt-3 border-t border-slate-800', dataset: { glissTools: '1' } }, [
    el('div', { class: 'flex items-center gap-2' }, [el('span', { class: 'text-[11px] font-semibold text-fuchsia-200', text: t('gtools.title') }), count]),
    transform, fill, align, bind, show,
  ]);
}
