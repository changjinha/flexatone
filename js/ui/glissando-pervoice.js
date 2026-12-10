/**
 * ui/glissando-pervoice.js
 * "Advanced · per voice" block of the Glissando generator: a setting that is one number for every voice (stagger,
 * pitch gap, length, level, detune) gets its own value per voice or per gap — typed as a list, drawn as an envelope,
 * or given by a curve-engine function (the shared curve slot). Data and maths: studios/glissando-pervoice.js.
 * 글리산도 생성기의 “고급 · 보이스별” 블록: 모든 보이스에 하나였던 값(시차 · 음 간격 · 길이 · 레벨 · 디튠)을
 * 보이스별 · 간격별로 — 목록으로 적거나, 엔벨로프로 그리거나, 곡선 엔진 함수로.
 */

import { deepClone, roundTo } from '../core/math-utils.js';
import { I18N, t } from '../core/i18n.js';
import { StudioRegistry } from '../studios/registry.js';
import { resolveGlissandoParams, PER_VOICE_USES } from '../studios/glissando-studio.js';
import { perVoicePlan } from '../studios/glissando-layouts.js';
import { PER_VOICE_TARGETS, PER_VOICE_KEYS, seedLane, resolvePerVoice } from '../studios/glissando-pervoice.js';
import { el } from './panels.js';
import { HELP_DB } from './option-inspector.js';
import { createPerVoiceLanes } from './pervoice-lanes.js';

Object.assign(I18N.en, {
  'gpv.title': 'Advanced · per voice',
  'gpv.target.stagger': 'Stagger',
  'gpv.target.interval': 'Pitch gap',
  'gpv.target.duration': 'Length',
  'gpv.target.level': 'Level',
  'gpv.target.detune': 'Detune',
  'gpv.uniform': (v) => `Every place gets the generator's value (${v}).`,
  'gpv.list.reset': 'From the slider',
  'gpv.unused': 'The chosen layout does not read this setting.',
});
Object.assign(I18N.ko, {
  'gpv.title': '고급 · 보이스별',
  'gpv.target.stagger': '시차',
  'gpv.target.interval': '음 간격',
  'gpv.target.duration': '길이',
  'gpv.target.level': '레벨',
  'gpv.target.detune': '디튠',
  'gpv.uniform': (v) => `모든 자리에 생성기 값(${v})이 적용됩니다.`,
  'gpv.list.reset': '슬라이더 값으로',
  'gpv.unused': '지금 배치는 이 설정을 읽지 않습니다.',
});

const H = (en, ko) => ({ en: { title: en[0], summary: en[1], detail: en[2] }, ko: { title: ko[0], summary: ko[1], detail: ko[2] } });
Object.assign(HELP_DB, {
  'gen.glissando.perVoice': H(
    ['Advanced · per voice', 'Give a generator setting its own value for each voice, or for each gap between neighbouring voices.',
      'Stagger and Pitch gap are set per gap: A→B, B→C, … (time between entries, semitones between neighbours — their sum replaces Spread). Length, Level (dB) and Detune (cents) are set per voice. Uniform = the generator slider for all (as before). List: type the values, e.g. 0.5 0.4 0.3; the last one repeats. Envelope: draw how the value changes from the first place to the last. Curve engine: any engine of the shared list with its operators, from the first place (x = 0) to the last (x = 1), scaled into the range. Every mode keeps its own data. Applied when you press Replace or Append.'],
    ['고급 · 보이스별', '생성기 설정에 보이스마다, 또는 이웃 보이스 사이 간격마다 다른 값을 줍니다.',
      '시차와 음 간격은 간격별: A→B, B→C, … (진입 사이의 시간, 이웃 사이의 반음 — 그 합이 퍼짐을 대신합니다). 길이 · 레벨(dB) · 디튠(센트)은 보이스별. 균등 = 모두 생성기 슬라이더 값 (이전과 같음). 목록: 값을 적습니다, 예 0.5 0.4 0.3 — 마지막 값이 반복. 엔벨로프: 첫 자리에서 마지막 자리까지 값이 변하는 모양을 그립니다. 곡선 엔진: 공용 목록의 어떤 엔진이든 연산자와 함께, 첫 자리(x = 0)에서 마지막 자리(x = 1)까지, 범위 안으로. 모드마다 자료를 따로 보관합니다. 바꾸기 · 추가를 누를 때 적용됩니다.'],
  ),
});

const fmtVal = (v, unit) => `${roundTo(v, unit === 'dB' || unit === 'ct' ? 1 : 3)} ${unit}`;

/**
 * @param {{ id: string, commit: () => void, push: (fn: () => void) => void, toast?: (text: string, kind?: string) => void }} o
 * @returns {HTMLElement}
 */
export function buildGlissandoPerVoice({ id = 'glissando', commit, push, toast }) {
  const params = () => StudioRegistry.getParams(id) || {};
  const plan = () => { const r = resolveGlissandoParams(params()); return { r, p: perVoicePlan(r) }; };
  const countOf = (key, p) => (PER_VOICE_TARGETS[key].per === 'gap' ? Math.max(0, (key === 'stagger' ? p.entries : p.slots) - 1) : p.voices);
  const lane = (key) => params().perVoice?.[key] || null;
  /** Edit one lane (made from the slider value first if it does not exist yet). / 레인 하나 편집 (없으면 슬라이더 값으로 생성) */
  const editLane = (key, fn, ck = null) => {
    const all = deepClone(params().perVoice || {});
    if (!all[key]) { const { p } = plan(); all[key] = seedLane(key, p.uniform[key], countOf(key, p)); }
    fn(all[key]);
    StudioRegistry.setParams(id, { perVoice: all }, { coalesceKey: ck });
  };
  // the shared lane editor (ui/pervoice-lanes.js) with the generator's targets / 공용 레인 편집기 + 생성기의 대상
  const lanes = createPerVoiceLanes({
    keys: PER_VOICE_KEYS, def: (key) => PER_VOICE_TARGETS[key], label: (key) => t(`gpv.target.${key}`),
    lane, editLane, commit, toast, help: 'gen.glissando.perVoice', slot: 'glissando.perVoice', id: 'gpv',
    count: (key) => countOf(key, plan().p),
    values: (key) => { const { p } = plan(); return resolvePerVoice(key, lane(key), countOf(key, p), p.uniform[key]); },
    uniformText: (key) => t('gpv.uniform', fmtVal(plan().p.uniform[key], PER_VOICE_TARGETS[key].unit)),
    listSeed: (key) => { const { p } = plan(); return Array.from({ length: Math.max(1, countOf(key, p)) }, () => roundTo(p.uniform[key], 3)).join(' '); },
    listSeedLabel: t('gpv.list.reset'),
    note: (key) => (PER_VOICE_USES[key].includes(plan().r.preset) ? null : t('gpv.unused')),
  });
  push(lanes.sync);
  const root = el('details', { class: 'group pt-3', dataset: { help: 'gen.glissando.perVoice' } }, [
    el('summary', { class: 'cursor-pointer select-none text-[11px] font-semibold text-fuchsia-200', text: t('gpv.title') }),
    el('div', { class: 'flex flex-col gap-1.5 pt-2 min-w-0' }, [lanes.root]),
  ]);
  lanes.sync();
  return root;
}
