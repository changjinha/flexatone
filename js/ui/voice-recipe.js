/**
 * Flexatone — ui/voice-recipe.js
 * Layer 4 (ui): "Export settings" — the settings of chosen Glissando voices as plain text, written with the
 * panel's own labels, so that following it line by line rebuilds the same voice. Information only: no
 * header, no comments, no explanation. Only what decides the sound is listed — the parameters of the engine
 * that is in use (not of the others), operators, gain envelope, timbre, tremolo, ADSR, play range, bindings
 * and regions; a section that is off is one line.
 *   voiceRecipeText(voices) → string (pure; the language is the UI language)
 *   openVoiceRecipeDialog({ hooks }) → pick voices, preview, Copy / Save .txt
 * 계층 4 (ui): "설정 내보내기" — 고른 글리산도 보이스의 설정을 패널 라벨 그대로 텍스트로. 그대로 따라 하면 같은
 * 보이스가 됨. 정보만 (머리말·설명 없음). 쓰는 엔진의 파라미터만, 꺼진 항목은 한 줄.
 */

import { t, I18N, pickLocalized } from '../core/i18n.js';
import { appState, getVoiceById, registerSelfCheck, createDefaultVoice, createDefaultRegion, ENGINE_IDS } from '../core/state.js';
import { normalizeVoiceMod } from '../core/voice-mod.js';
import { AUTOMATION_KEY } from '../core/automation.js';
import { StudioRegistry } from '../studios/registry.js';
import { RECIPE_LABELS, RECIPE_VALUE_LABELS } from './recipe-labels.js';
import { chaosSymOf } from '../studios/chaos/chaos-formula.js';
import { RECIPE_LABELS_MANUAL, RECIPE_VALUES_MANUAL, RECIPE_DERIVED } from './recipe-labels-manual.js';
import { listInstances, getInstance, getFocusedId, withInstanceInEditor } from '../core/manager-state.js';
import { midiToNoteName } from '../core/units.js';
import { PARAM_SCHEMAS, schemaVisible, getEngineLabel, getEngineDef } from '../modules/curve-engine.js';
import { OP_SCHEMAS } from '../core/curve-ops.js';
import { clipOf, isClipped } from '../core/line-clip.js';
import { triggerDownload } from '../audio/audio-engine.js';
import { safeName } from '../core/zip-store.js';
import { getProjectFileName } from './file-name-chip.js';
import { HELP_DB, getHelp } from './option-inspector.js';

HELP_DB['app.voiceRecipe'] = {
  en: { title: 'Export settings', summary: 'The settings of a studio and the voices you tick, as text written with the panel labels — follow it line by line to build the same sound. Every studio.', detail: 'Glissando: pitch & timing, play range, bindings, the engine in use with its parameters (not the other engines), operators, gain envelope, timbre, ADSR, tremolo and regions. Other studios: their document with the panel labels (view, tool and selection left out); voices / strokes / sources / modules can be picked. Every studio: voice tremolo · vibrato and the automation lanes. A section that is off is one line.' },
  ko: { title: '설정 내보내기', summary: '스튜디오와 체크한 보이스의 설정을 패널 라벨 그대로 텍스트로 냅니다 — 한 줄씩 따라 하면 같은 소리가 됩니다. 모든 스튜디오.', detail: '글리산도: 음고·타이밍, 재생 구간, 묶기, 쓰는 엔진과 파라미터(다른 엔진 제외), 연산자, 게인 엔벨로프, 음색, ADSR, 트레몰로, 구간. 다른 스튜디오: 문서를 패널 라벨로(보기·도구·선택 제외), 보이스·획·음원·모듈을 고를 수 있음. 모든 스튜디오: 보이스 트레몰로·비브라토와 오토메이션 레인. 꺼진 항목은 한 줄.' },
};

Object.assign(I18N.en, {
  'vrx.button': '📝 Export settings',
  'vrx.buttonTip': 'The settings of this studio and its chosen voices as text — following it rebuilds the same sound',
  'vrx.title': 'Export settings',
  'vrx.sub': 'text · panel labels · information only',
  'vrx.voices': 'Voices',
  'vrx.all': 'All',
  'vrx.none': 'None',
  'vrx.preview': 'Preview',
  'vrx.copy': 'Copy',
  'vrx.save': 'Save .txt',
  'vrx.close': 'Close',
  'vrx.copied': (n) => `Copied the settings of ${n} voice${n === 1 ? '' : 's'}.`,
  'vrx.saved': (n) => `Saved the settings of ${n} voice${n === 1 ? '' : 's'}.`,
  'vrx.nothing': 'Tick at least one voice.',
  'vrx.copyManual': 'The browser blocked the clipboard — the text is selected: press ⌘C / Ctrl+C.',
  'vrx.on': 'On',
  'vrx.off': 'Off',
  'vrx.name': 'Name',
  'vrx.mute': 'Mute',
  'vrx.solo': 'Solo',
  'vrx.scale': 'Pitch scale',
  'vrx.audio': 'Sound from',
  'vrx.points': 'Points (x, y)',
  'vrx.handles': 'handles (u, y)',
  'vrx.vars': 'Variables (name = value [min … max])',
  'vrx.node': (i) => `Node ${i}`,
  'vrx.gainUnit': 'Envelope unit',
  'vrx.range': 'Play range',
  'vrx.rangeVal': (a, b) => `${a} → ${b} of the curve`,
  'vrx.bind': 'Bound to',
  'vrx.bindInterval': 'interval (st)',
  'vrx.bindAt': 'at (s)',
  'vrx.link': 'Linked pieces',
  'vrx.samples': (n) => `L(t), ${n} samples`,
  'vrx.sampleFile': 'Sample',
  'vrx.regions': 'Regions',
  'vrx.studio': 'Studio',
  'vrx.whole': 'This studio is one sound — it is exported as a whole.',
  'vrx.lane': 'Automation',
  'vrx.laneRange': 'range',
  'vrx.laneStep': 'step',
  'vrx.laneNodes': 'Nodes (t s, value, curvature)',
});
Object.assign(I18N.ko, {
  'vrx.button': '📝 설정 내보내기',
  'vrx.buttonTip': '이 스튜디오와 고른 보이스의 설정을 텍스트로 — 그대로 따라 하면 같은 소리가 됩니다',
  'vrx.title': '설정 내보내기',
  'vrx.sub': '텍스트 · 패널 라벨 · 정보만',
  'vrx.voices': '보이스',
  'vrx.all': '전체',
  'vrx.none': '없음',
  'vrx.preview': '미리보기',
  'vrx.copy': '복사',
  'vrx.save': '.txt 저장',
  'vrx.close': '닫기',
  'vrx.copied': (n) => `보이스 ${n}개의 설정을 복사했습니다.`,
  'vrx.saved': (n) => `보이스 ${n}개의 설정을 저장했습니다.`,
  'vrx.nothing': '보이스를 하나 이상 고르세요.',
  'vrx.copyManual': '브라우저가 클립보드를 막았습니다 — 텍스트를 선택해 두었으니 ⌘C / Ctrl+C를 누르세요.',
  'vrx.on': '켜짐',
  'vrx.off': '꺼짐',
  'vrx.name': '이름',
  'vrx.mute': '뮤트',
  'vrx.solo': '솔로',
  'vrx.scale': '음고 눈금',
  'vrx.audio': '소리 원천',
  'vrx.points': '포인트 (x, y)',
  'vrx.handles': '핸들 (u, y)',
  'vrx.vars': '변수 (이름 = 값 [최소 … 최대])',
  'vrx.node': (i) => `노드 ${i}`,
  'vrx.gainUnit': '엔벨로프 단위',
  'vrx.range': '재생 구간',
  'vrx.rangeVal': (a, b) => `곡선의 ${a} → ${b}`,
  'vrx.bind': '묶기',
  'vrx.bindInterval': '음정 (반음)',
  'vrx.bindAt': '시점 (초)',
  'vrx.link': '연결된 조각',
  'vrx.samples': (n) => `L(t) 표본 ${n}개`,
  'vrx.sampleFile': '샘플',
  'vrx.regions': '구간',
  'vrx.studio': '스튜디오',
  'vrx.whole': '이 스튜디오는 소리 하나라 전체를 내보냅니다.',
  'vrx.lane': '오토메이션',
  'vrx.laneRange': '범위',
  'vrx.laneStep': '단위',
  'vrx.laneNodes': '노드 (t 초, 값, 곡률)',
});

// ==========================================================================
// Text / 텍스트
// ==========================================================================

/** Number as it should be typed back: up to 6 decimals, no trailing zeros. / 다시 입력할 수 있는 숫자 */
export function recipeNum(x, d = 6) {
  const n = Number(x);
  if (!Number.isFinite(n)) return String(x);
  const s = n.toFixed(d).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

const N = recipeNum;
const onOff = (b) => t(b ? 'vrx.on' : 'vrx.off');
const lbl = (key) => String(t(key)).replace(/\s*[:：]\s*$/, '');
const pt = (p) => `(${N(p.x)}, ${N(p.y)})`;

function pointsLines(pts, ind) {
  const out = [`${ind}${t('vrx.points')}: ${(pts || []).length}`];
  for (const p of pts || []) {
    const h = Array.isArray(p.handles) && p.handles.length ? ` · ${t('vrx.handles')}: ${p.handles.map((q) => `(${N(q.u)}, ${N(q.y)})`).join(' ')}` : '';
    out.push(`${ind}  ${pt(p)}${h}`);
  }
  return out;
}

/** Lines of one parameter schema entry. / 스키마 항목 하나의 줄 */
function paramLines(s, obj, ind) {
  const v = obj[s.key];
  switch (s.type) {
    case 'range': return [`${ind}${lbl(s.labelKey)}: ${N(v ?? s.default)}`];
    case 'toggle': {
      const on = v === undefined ? !!s.default : !!v;
      return s.offLabelKey ? [`${ind}${on ? lbl(s.labelKey) : lbl(s.offLabelKey)}`] : [`${ind}${lbl(s.labelKey)}: ${onOff(on)}`];
    }
    case 'select': {
      const o = s.options.find((x) => x.value === (v ?? s.default));
      return [`${ind}${lbl(s.labelKey)}: ${o ? t(o.labelKey) : String(v)}`];
    }
    case 'formula': {
      const L = lbl(s.labelKey);
      const out = [`${ind}${L}${/=\s*$/.test(L) ? ' ' : ': '}${obj.formulaExpr ?? ''}`];
      const vars = Array.isArray(obj.formulaVars) ? obj.formulaVars : [];
      if (vars.length) {
        out.push(`${ind}${t('vrx.vars')}`);
        for (const x of vars) out.push(`${ind}  ${x.name} = ${N(x.value)} [${N(x.min)} … ${N(x.max)}]`);
      }
      return out;
    }
    case 'points': return pointsLines(obj.polyPoints, ind);
    case 'spline': return pointsLines(obj.customPoints, ind);
    case 'nodes': {
      const out = [];
      (obj.morphNodes || []).forEach((n, i) => {
        const op = n.op ? t(`morph.${n.op}`) : t(`morph.${obj.morphMode || 'blend'}`);
        const flags = [n.solo ? t('morph.soloShort') : '', n.bypass ? t('morph.bypass') : ''].filter(Boolean).join(' · ');
        out.push(`${ind}${t('vrx.node', i + 1)}: ${engineTitle(n.engine)} · ${lbl('param.morphWeight')} ${N(n.weight)} · ${lbl('morph.op')} ${op}${flags ? ` · ${flags}` : ''}`);
        out.push(...engineParamLines(n, `${ind}  `));
      });
      return out;
    }
    case 'line': {
      const r = obj.lineRef;
      const src = r ? [r.studio, r.name ?? r.line].filter((x) => x !== undefined && x !== null && x !== '').join(' · ') : '—';
      const out = [`${ind}${lbl(s.labelKey)}: ${src}`];
      if (Array.isArray(obj.lineY) && obj.lineY.length) out.push(`${ind}${t('vrx.samples', obj.lineY.length)}: ${obj.lineY.map((y) => N(y, 5)).join(' ')}`);
      return out;
    }
    default: return [`${ind}${lbl(s.labelKey)}: ${JSON.stringify(v)}`];
  }
}

function engineTitle(id) {
  const def = getEngineDef(id);
  return def ? `${def.num}. ${getEngineLabel(id)}` : String(id);
}

function engineParamLines(obj, ind) {
  const out = [];
  for (const s of PARAM_SCHEMAS[obj.engine] || []) if (schemaVisible(s, obj)) out.push(...paramLines(s, obj, ind));
  return out;
}

/** A curve object (voice, gain engine, region curve): engine, its parameters, flags, operators. / 곡선 객체 */
export function curveRecipeLines(obj, ind = '') {
  const out = [`${ind}${lbl('engine.title')}: ${engineTitle(obj.engine)}`];
  out.push(...engineParamLines(obj, `${ind}  `));
  out.push(`${ind}  ${lbl('engine.reverse')}: ${onOff(obj.reverse)} · ${lbl('engine.inverse')}: ${onOff(obj.inverse)}`);
  const ops = Array.isArray(obj.ops) ? obj.ops : [];
  if (ops.length) {
    out.push(`${ind}  ${lbl('slot.ops')}`);
    ops.forEach((op, i) => {
      const parts = (OP_SCHEMAS[op.type] || []).map((s) => {
        if (s.type === 'select') { const o = s.options.find((x) => x.value === op[s.key]); return `${lbl(s.labelKey)} ${o ? t(o.labelKey) : op[s.key]}`; }
        return `${lbl(s.labelKey)} ${N(op[s.key])}`;
      });
      out.push(`${ind}    ${i + 1}. ${t(`curveOp.type.${op.type}`)}${op.on === false ? ` (${t('vrx.off')})` : ''} — ${parts.join(' · ')}`);
    });
  }
  return out;
}

function tremoloLines(tr, ind = '') {
  if (!tr || !tr.on) return [`${ind}${lbl('trem.title')}: ${t('vrx.off')}`];
  const out = [`${ind}${lbl('trem.title')}: ${t('vrx.on')}`];
  const i2 = `${ind}  `;
  out.push(`${i2}${lbl('trem.shape')}: ${t(`trem.shape.${tr.shape}`)}`);
  if (tr.shape === 'formula') out.push(`${i2}f(x) = ${tr.formula}`);
  if (tr.shape === 'random') out.push(`${i2}${lbl('trem.seed')}: ${N(tr.seed)}`);
  if (tr.shape === 'square' || tr.shape === 'saw' || tr.shape === 'random') out.push(`${i2}${lbl('trem.smooth')}: ${N(tr.smooth)}`);
  const beat = tr.rateUnit === 'beat';
  out.push(`${i2}${lbl('trem.rateUnit')}: ${t(`trem.rateUnit.${beat ? 'beat' : 'hz'}`)}`);
  if (beat) out.push(`${i2}${lbl('trem.bpm')}: ${N(tr.bpm)}`);
  out.push(`${i2}${lbl(beat ? 'trem.rateBeat' : 'trem.rate')}: ${N(tr.rate)}`);
  out.push(`${i2}${lbl(beat ? 'trem.rateEndBeat' : 'trem.rateEnd')}: ${N(tr.rateEnd)}`);
  if (tr.rateEnv?.on) out.push(`${i2}${lbl('trem.rateEnv')}: ${N(tr.rateEnv.min)} … ${N(tr.rateEnv.max)}`);
  else if (Number(tr.rate) !== Number(tr.rateEnd)) {
    const ease = I18N.en[`trem.ease.${tr.rateEngine}`] !== undefined ? t(`trem.ease.${tr.rateEngine}`) : getEngineLabel(tr.rateEngine);
    out.push(`${i2}${lbl('trem.rateEngine')}: ${ease}`);
  }
  const db = tr.depthUnit === 'db';
  out.push(`${i2}${lbl(db ? 'trem.depthDb' : 'trem.depthAmp')}: ${N(db ? tr.depthDb : tr.depth)}`);
  if (tr.depthEnv?.on) out.push(`${i2}${lbl('trem.depthEnv')}: ${N(tr.depthEnv.min)} … ${N(tr.depthEnv.max)}`);
  out.push(`${i2}${lbl('trem.fadeIn')}: ${N(tr.fadeIn)}`);
  out.push(`${i2}${lbl('trem.phase')}: ${N(tr.phase)}`);
  out.push(`${i2}${lbl('trem.sync')}: ${t(`trem.sync.${tr.sync === 'global' ? 'global' : 'voice'}`)}`);
  return out;
}

function pitchLine(v, side) {
  return `  ${lbl(`pitch.${side}`)}: ${midiToNoteName(v[`${side}Midi`])} · ${N(v[`${side}Hz`], 4)} Hz · ${lbl('pitch.fine')} ${N(v[`${side}Fine`])}`;
}

function nameOf(id) {
  const v = getVoiceById(id);
  return v ? v.name : String(id);
}

/** Every line of one voice. / 보이스 하나의 모든 줄 */
export function voiceRecipeLines(v) {
  const out = [`■ ${v.name}`];
  if (v.muted || v.solo) out.push([v.muted ? t('vrx.mute') : '', v.solo ? t('vrx.solo') : ''].filter(Boolean).join(' · '));

  out.push(lbl('pitch.title'));
  out.push(pitchLine(v, 'f0'), pitchLine(v, 'f1'));
  out.push(`  ${t('vrx.scale')}: ${t(v.logScale ? 'pitch.log' : 'pitch.lin')}`);
  out.push(`  ${lbl('timing.start')}: ${N(v.startTime)}`);
  out.push(`  ${lbl('timing.duration')}: ${N(v.duration)}`);
  out.push(`  ${lbl('timing.baseGain')}: ${N(v.baseGain)}`);
  out.push(`  ${t('vrx.audio')}: ${v.audioTarget === 'vel' ? 'f′(t)' : 'f(t)'}`);
  if (isClipped(v) || v.clip?.ext === 'tangent') {
    const c = clipOf(v);
    out.push(`  ${t('vrx.range')}: ${t('vrx.rangeVal', N(c.u0), N(c.u1))} · ${lbl('clip.ext')} ${t(`clip.ext.${c.ext}`)}`);
  }
  if (v.link?.id && v.link.on !== false) {
    const others = appState.voices.filter((x) => x !== v && x.link?.id === v.link.id).map((x) => x.name);
    if (others.length) out.push(`  ${t('vrx.link')}: ${others.join(', ')}`);
  }
  if (v.bind?.type) {
    const extra = [v.bind.interval !== undefined ? `${t('vrx.bindInterval')} ${N(v.bind.interval)}` : '', v.bind.at !== undefined ? `${t('vrx.bindAt')} ${N(v.bind.at)}` : ''].filter(Boolean).join(' · ');
    out.push(`  ${t('vrx.bind')}: ${t(`gtools.bind.${v.bind.type}`)} → ${nameOf(v.bind.to)}${extra ? ` · ${extra}` : ''}`);
  }

  out.push(...curveRecipeLines(v));

  const unit = v.gainUnit || 'amp';
  out.push(`${lbl('gain.title')}: ${t(v.gainMode === 'engine' ? 'gain.engine' : 'gain.points')}`);
  out.push(`  ${t('vrx.gainUnit')}: ${t(`gain.unit.${unit}`)}${unit === 'db' ? ` · ${lbl('gain.taper')} ${v.dbTaper === 'daw' ? 'B' : 'A'} · ${lbl('gain.dbMin')} ${N(v.dbMin)}` : ''}`);
  if (v.gainMode === 'engine') {
    const g = v.gainEngineObj || {};
    out.push(`  ${lbl('engine.ampMin')}: ${N(g.ampMin)} · ${lbl('engine.ampMax')}: ${N(g.ampMax)} · ${lbl('engine.autoFit')}: ${onOff(g.autoFit)}`);
    out.push(...curveRecipeLines(g, '  '));
  } else {
    out.push(...pointsLines(v.gainPoints, '  '));
  }

  if (v.timbreMode === 'func') {
    const f = v.timbreFunc || {};
    out.push(`${lbl('timbre.title')}: f(x)`);
    out.push(`  ${lbl('timbre.source')}: ${f.source === 'voice' ? `${t('timbre.srcVoice')} → ${nameOf(f.voiceId)}` : `${t('timbre.srcFormula')} → ${f.expr}`}`);
  } else if (v.timbreMode === 'sample' && v.timbreSample) {
    const s = v.timbreSample;
    out.push(`${lbl('timbre.title')}: ${t('timbre.sample')}`);
    out.push(`  ${Object.entries(s).map(([k, x]) => `${k} ${x === null ? '—' : typeof x === 'number' ? N(x) : String(x)}`).join(' · ')}`);
  } else {
    const tb = v.timbre || {};
    out.push(`${lbl('timbre.title')}: ${t('timbre.mix')}`);
    out.push(`  ${['sine', 'tri', 'saw', 'sqr', 'rich'].map((w) => `${t(`timbre.${w}`)} ${N(tb[w])}`).join(' · ')}`);
  }

  const a = v.adsr || {};
  out.push(a.on
    ? `${lbl('adsr.title')}: ${t('vrx.on')} — ${lbl('adsr.a')} ${N(a.a)} · ${lbl('adsr.d')} ${N(a.d)} · ${lbl('adsr.s')} ${N(a.s)} · ${lbl('adsr.r')} ${N(a.r)} · ${lbl('adsr.retrig')} ${onOff(a.retrig)}`
    : `${lbl('adsr.title')}: ${t('vrx.off')}`);

  out.push(...tremoloLines(v.tremolo));

  const regs = Array.isArray(v.regions) ? v.regions : [];
  if (regs.length) {
    out.push(`${t('vrx.regions')}: ${regs.length}`);
    regs.forEach((r, i) => {
      const s0 = v.startTime + r.t0 * v.duration;
      const s1 = v.startTime + r.t1 * v.duration;
      out.push(`  ${lbl('region.title')} ${i + 1}: ${lbl('region.start')} ${N(s0, 4)} · ${lbl('region.end')} ${N(s1, 4)}`);
      const flags = [r.mute ? lbl('region.mute') : '', r.solo ? lbl('region.solo') : ''].filter(Boolean);
      if (flags.length) out.push(`    ${flags.join(' · ')}`);
      out.push(`    ${lbl('region.gainDb')}: ${N(r.gainDb)} · ${lbl('region.mix')}: ${N(r.mix)}`);
      out.push(`    ${lbl('region.timeMode')}: ${t(r.timeMode === 'local' ? 'region.local' : 'region.global')} · ${lbl('region.ramp')}: ${t(`region.ramp${r.ramp === 'on' ? 'On' : r.ramp === 'off' ? 'Off' : 'Auto'}`)} · ${lbl('region.rampMs')}: ${N(r.rampSec * 1000, 3)}`);
      out.push(...curveRecipeLines(r.curve || {}, '    '));
      out.push(...tremoloLines(r.tremolo, '    '));
    });
  }
  return out;
}

/** Text of several Glissando voices, separated by one empty line. / 여러 보이스의 텍스트 */
export function voiceRecipeText(voices) {
  return voices.map((v) => voiceRecipeLines(v).join('\n')).join('\n\n') + '\n';
}

// ==========================================================================
// Voice tremolo · vibrato, automation / 보이스 트레몰로·비브라토, 오토메이션
// ==========================================================================

/** The studio's per-voice tremolo · vibrato (doc.voiceMod). / 보이스 트레몰로·비브라토 */
export function voiceModLines(raw, ind = '') {
  const m = normalizeVoiceMod(raw);
  if (!m.trem.on && !m.vib.on) return [`${ind}${lbl('vmod.title')}: ${t('vrx.off')}`];
  const out = [`${ind}${lbl('vmod.title')}`];
  out.push(`${ind}  ${lbl('vmod.seed')}: ${N(m.seed)} · ${lbl('vmod.adv')}: ${onOff(m.adv)}`);
  for (const key of ['trem', 'vib']) {
    const L = m[key];
    if (!L.on) { out.push(`${ind}  ${lbl(`vmod.${key}`)}: ${t('vrx.off')}`); continue; }
    const depth = key === 'vib' ? `${lbl('vmod.cents')} ${N(L.cents)} ¢` : `${lbl('vmod.depth')} ${N(L.depth)}`;
    const parts = [`${lbl('vmod.rate')} ${N(L.rate)} Hz`, depth];
    if (m.adv) {
      parts.push(`${lbl('vmod.rateSpread')} ${N(L.rateSpread)} oct`, `${lbl('vmod.depthSpread')} ${N(L.depthSpread)}`, `${lbl('vmod.phaseSpread')} ${N(L.phaseSpread)}`, `${lbl('vmod.dist')} ${t(`vmod.dist.${L.dist}`)}`, `${lbl('vmod.drift')} ${N(L.drift)}`);
    } else {
      parts.push(`${lbl('vmod.spread')} ${N(L.spread)}`, `${lbl('vmod.track')} ${N(L.track)} oct`);
    }
    out.push(`${ind}  ${lbl(`vmod.${key}`)}: ${t('vrx.on')} — ${parts.join(' · ')}`);
    if (m.adv && Array.isArray(L.env) && L.env.length) out.push(`${ind}    ${lbl('vmod.env')}: ${L.env.map(pt).join(' ')}`);
  }
  return out;
}

/** Automation lanes of a studio (studioParams._automation). / 스튜디오의 오토메이션 레인 */
export function automationLanes(studio) {
  const lanes = appState.studioParams?.[AUTOMATION_KEY]?.[studio]?.lanes;
  return Array.isArray(lanes) ? lanes.filter((l) => l && l.tool && l.pid) : [];
}

function laneLines(lanes, ind = '', modName = null) {
  const out = [];
  for (const l of lanes) {
    const where = [modName ? modName(l.mod) : '', l.toolTitle || l.tool, l.label || l.pid].filter(Boolean).join(' › ');
    const nodes = (l.nodes || []).map((n) => `(${N(n.t, 4)}, ${N(n.v)}, ${N(n.c, 4)})`).join(' ');
    out.push(`${ind}${t('vrx.lane')} · ${where}: ${onOff(l.on !== false)} · ${t('vrx.laneRange')} ${N(l.min)} … ${N(l.max)}${l.step ? ` · ${t('vrx.laneStep')} ${N(l.step)}` : ''}`);
    out.push(`${ind}  ${t('vrx.laneNodes')}: ${nodes || '—'}`);
  }
  return out;
}

// ==========================================================================
// Any studio: its document as text, labelled with the studio's own panel labels
// 모든 스튜디오: 문서를 그 스튜디오의 패널 라벨로
// ==========================================================================

/** Items a studio is made of (what the picker lists); null = the studio is one sound. / 스튜디오의 항목 */
const ITEM_FIELDS = Object.freeze({ field: 'voices', draw: 'strokes', tempo: 'voices', space: 'sources', cloud: 'modules' });
/** Keys that only hold the view, the tool or the selection (not the sound). / 보기·도구·선택만 담는 키 */
const UI_KEYS = new Set(['view', 'view3d', 'tool', 'cueSec', 'selectedIds', 'version', 'activeModule', 'show', 'tools', 'axes', 'importScale', 'drawWidth', 'lastNonZeroRate', 'collapsed', 'expanded', 'open', 'ui']);
const isUiKey = (k) => UI_KEYS.has(k) || k.startsWith('_') || /^active[A-Z]/.test(k) || /^(selected|hover)/.test(k);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const isPlain = (x) => x && typeof x === 'object' && !Array.isArray(x);

function found(key) {
  const v = t(key);
  if (v !== key && typeof v === 'string' && v.length <= 60 && !/\{0\}/.test(v)) return lbl(key);
  const h = getHelp(key); // the help inspector's title is the control's label / 도움말 제목 = 컨트롤 라벨
  return h?.title && h.title.length <= 60 ? String(h.title).replace(/\s*[:：]\s*$/, '') : null;
}

/** Distinct document paths per last key (set while a studio is written) — a one-segment table entry may only
 *  label a nested key that is the only one of its name. / 마지막 키별 서로 다른 경로 수 */
let leafPaths = new Map();
function indexPaths(obj, keys = []) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (isUiKey(k)) continue;
    const ks = [...keys, k];
    const set = leafPaths.get(k) || new Set();
    set.add(ks.join('.'));
    leafPaths.set(k, set);
    if (Array.isArray(v)) v.forEach((x) => { if (isPlain(x)) indexPaths(x, ks); });
    else if (isPlain(v)) indexPaths(v, ks);
  }
}

/** Entry of a hand-written table: the exact path first, then a pattern where "*" stands for one key. / 수동 표 항목 */
function manualEntry(tab, keys) {
  if (!tab) return null;
  const full = keys.join('.');
  if (tab[full]) return tab[full];
  for (const [pat, v] of Object.entries(tab)) {
    if (!pat.includes('*')) continue;
    const ps = pat.split('.');
    if (ps.length === keys.length && ps.every((x, i) => x === '*' || x === keys[i])) return v;
  }
  return null;
}

/** Entry of a generated table for a path: exact, else the longest matching tail, else a one-key entry when that key
 *  occurs at one path only. / 생성 표에서 경로 찾기 */
function pathMatch(tab, keys) {
  if (!tab) return null;
  const full = keys.join('.');
  if (tab[full]) return tab[full];
  const tail = Object.keys(tab).filter((q) => q.includes('.') && full.endsWith(`.${q}`)).sort((a, b) => b.length - a.length)[0];
  if (tail) return tab[tail];
  const k = keys[keys.length - 1];
  return tab[k] && (keys.length === 1 || (leafPaths.get(k)?.size || 0) === 1) ? tab[k] : null;
}

/** Label from the table read out of the studio's panel code (tools/recipe_labels.py). / 패널 코드에서 읽은 표 */
function tableLabel(studio, keys) {
  const tab = RECIPE_LABELS[studio];
  if (!tab) return null;
  const full = keys.join('.');
  if (tab[full]) { const v = found(tab[full]); if (v) return v; }
  const k = keys[keys.length - 1];
  const entries = Object.entries(tab).filter(([q]) => q.includes('.') && full.endsWith(`.${q}`)).sort((a, b) => b[0].length - a[0].length);
  for (const [, lk] of entries) { const v = found(lk); if (v) return v; }
  if (tab[k] && keys.length > 1 && (leafPaths.get(k)?.size || 0) === 1) return found(tab[k]);
  return null;
}

/** Panel label of a document path, else the key itself. / 문서 경로의 패널 라벨 (없으면 키) */
function labelOf(studio, path) {
  const keys = path.filter((x) => typeof x === 'string');
  const k = keys[keys.length - 1];
  const p = keys[keys.length - 2];
  const man = manualEntry(RECIPE_LABELS_MANUAL[studio], keys);
  if (man) { const v = typeof man === 'string' ? found(man) || (man.includes('.') ? null : man) : pickLocalized(man); if (v) return v; }
  // Chaos: a system parameter is shown by its symbol (σ, ρ, β …), as on the panel / 카오스 계 파라미터 = 기호
  if (studio === 'chaos' && p === 'params' && keys.length === 2) return chaosSymOf(k);
  const fromTable = tableLabel(studio, keys);
  if (fromTable) return fromTable;
  const cands = [`${studio}.${keys.join('.')}`];
  if (p) cands.push(`${studio}.${p}.${k}`, `${studio}.${p}${cap(k)}`, `${studio}.${p}_${k}`);
  cands.push(`${studio}.${k}`, `${studio}.param.${k}`, `${studio}.p.${k}`, `${studio}.${k}Title`, `${studio}.ownKey.${k}`, `${studio}.mod.ownKey.${k}`, `param.${k}`, `vmod.${k}`, `trem.${k}`);
  if (p === 'timbre') cands.push(`timbre.${k}`);
  for (const c of cands) { const v = found(c); if (v) return v; }
  gaps?.add(keys.join('.'));
  return k;
}

let gaps = null;
/** Document paths of a studio that still have no label (for the label table and its self-check). / 라벨 없는 경로 */
export function recipeLabelGaps(studio) {
  gaps = new Set();
  try { studioRecipeText(studio); } finally { /* keep */ }
  const out = [...gaps].sort();
  gaps = null;
  return out;
}

function valueOf(studio, path, v) {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return onOff(v);
  if (typeof v === 'number') return N(v);
  const keys = path.filter((x) => typeof x === 'string');
  const k = keys[keys.length - 1];
  const p = keys[keys.length - 2];
  if (studio === 'chaos' && keys.join('.') === 'sweep.param') return chaosSymOf(v);
  if (k === 'studio' && StudioRegistry.has?.(v)) return studioTitle(v);
  const pre = manualEntry(RECIPE_VALUES_MANUAL[studio], keys) || pathMatch(RECIPE_VALUE_LABELS[studio], keys);
  if (pre) { const r = typeof pre === 'object' ? (pre[v] ? found(pre[v]) : null) : found(`${pre}.${v}`); if (r) return r; }
  const cands = [`${studio}.${k}.${v}`];
  if (p) cands.push(`${studio}.${p}.${k}.${v}`, `${studio}.${p}.${v}`);
  cands.push(`${studio}.${k}${cap(String(v))}`);
  for (const c of cands) { const r = found(c); if (r) return r; }
  return String(v);
}

const isCurveObj = (o) => isPlain(o) && ENGINE_IDS.includes(o.engine) && ['reverse', 'morphNodes', 'alpha', 'customPoints', 'polyPoints', 'formulaExpr'].some((k) => k in o);
const isTremoloObj = (o) => isPlain(o) && 'rateUnit' in o && 'depthUnit' in o && 'shape' in o;
const isVoiceModObj = (o) => isPlain(o) && isPlain(o.trem) && isPlain(o.vib) && 'seed' in o;
/** Same-key objects of numbers only → one inline row. / 숫자만 가진 같은 모양 객체 → 한 줄 */
function tupleKeys(arr) {
  if (!arr.length || !arr.every(isPlain)) return null;
  const ks = Object.keys(arr[0]);
  if (!ks.length || ks.length > 6) return null;
  for (const o of arr) {
    const ok = Object.keys(o);
    if (ok.length !== ks.length || !ok.every((x, i) => x === ks[i]) || !ok.every((x) => typeof o[x] === 'number')) return null;
  }
  return ks;
}

/** Lines of a document subtree. / 문서 하위 트리의 줄 */
function treeLines(studio, obj, path, ind) {
  const out = [];
  for (const [k, v] of Object.entries(obj || {})) {
    if (isUiKey(k) || k === 'id' || k === 'color' || typeof v === 'function') continue;
    if ((k === 'muted' || k === 'solo') && typeof v === 'boolean') { if (v) out.push(`${ind}${t(k === 'muted' ? 'vrx.mute' : 'vrx.solo')}`); continue; }
    if (k === 'name' && path.length && typeof path[path.length - 1] !== 'string') continue;
    const p = [...path, k];
    if (RECIPE_DERIVED[studio]?.includes(p.filter((x) => typeof x === 'string').join('.'))) continue;
    if (isTremoloObj(v)) { out.push(...tremoloLines(v, ind).map((line, i) => (i === 0 && k !== 'tremolo' ? line.replace(lbl('trem.title'), labelOf(studio, p)) : line))); continue; }
    if (isVoiceModObj(v)) { out.push(...voiceModLines(v, ind)); continue; }
    const L = labelOf(studio, p);
    if (isCurveObj(v)) { out.push(`${ind}${L}`, ...curveRecipeLines(v, `${ind}  `)); continue; }
    if (Array.isArray(v)) {
      if (!v.length) { out.push(`${ind}${L}: —`); continue; }
      if (v.every((x) => typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean' || x === null)) { out.push(`${ind}${L}: ${v.map((x) => valueOf(studio, p, x)).join(' ')}`); continue; }
      const tk = tupleKeys(v);
      if (tk) { out.push(`${ind}${L} (${tk.join(', ')}): ${v.map((o) => `(${tk.map((x) => N(o[x])).join(', ')})`).join(' ')}`); continue; }
      out.push(`${ind}${L}: ${v.length}`);
      v.forEach((x, i) => {
        if (isPlain(x)) {
          const nm = x.name || x.label || '';
          out.push(`${ind}  ${i + 1}.${nm ? ` ${nm}` : ''}`);
          out.push(...treeLines(studio, x, [...p, i], `${ind}    `));
        } else out.push(`${ind}  ${i + 1}. ${valueOf(studio, p, x)}`);
      });
      continue;
    }
    if (isPlain(v)) {
      const sub = treeLines(studio, v, p, `${ind}  `);
      if (sub.length) out.push(`${ind}${L}`, ...sub);
      continue;
    }
    out.push(`${ind}${L}: ${valueOf(studio, p, v)}`);
  }
  return out;
}

const studioTitle = (id) => {
  const k = `studio.${id}`;
  const v = t(k);
  if (v !== k) return v;
  return pickLocalized(StudioRegistry.get?.(id)?.name) || id;
};

/** What a studio offers to the picker: items (or none) and the document. / 선택 창에 줄 항목과 문서 */
export function recipeSource(studio) {
  if (studio === 'glissando') {
    return { studio, doc: StudioRegistry.getParams('glissando') || {}, items: appState.voices.map((v) => ({ key: v.id, name: v.name, color: v.color, sub: engineTitle(v.engine), obj: v })) };
  }
  const doc = StudioRegistry.getParams(studio) || appState.studioParams?.[studio] || {};
  const field = ITEM_FIELDS[studio];
  const arr = field && Array.isArray(doc[field]) ? doc[field] : null;
  const items = arr ? arr.map((x, i) => ({ key: String(x?.id ?? i), name: x?.name || x?.label || `${i + 1}`, color: x?.color || '#64748b', sub: '', obj: x })) : null;
  return { studio, doc, field, items };
}

/** Text of a studio: its shared settings, then the chosen items, then their automation. / 스튜디오 텍스트 */
export function studioRecipeText(studio, keys = null) {
  const src = recipeSource(studio);
  const lanes = automationLanes(studio);
  const pick = src.items ? src.items.filter((it) => !keys || keys.has(it.key)) : [];
  const itemKeys = new Set((src.items || []).map((it) => it.key));
  const names = new Map((src.items || []).map((it) => [it.key, it.name]));
  const modName = (m) => names.get(m) || String(m ?? '');
  const blocks = [];
  leafPaths = new Map();
  indexPaths(src.doc);

  // studio-wide settings / 스튜디오 공통 설정
  const head = [`[${studioTitle(studio)}]`];
  if (studio === 'glissando') head.push(...voiceModLines(src.doc.voiceMod));
  else {
    const shared = { ...src.doc };
    if (src.items) delete shared[src.field];
    head.push(...treeLines(studio, shared, [], ''));
  }
  const loose = lanes.filter((l) => !itemKeys.has(String(l.mod)));
  if (loose.length) head.push(...laneLines(loose, '', modName));
  blocks.push(head.join('\n'));

  for (const it of pick) {
    const own = lanes.filter((l) => String(l.mod) === it.key);
    let lines;
    if (studio === 'glissando') lines = voiceRecipeLines(it.obj);
    else lines = [`■ ${it.name}`, ...treeLines(studio, it.obj, [src.field, 0], '')];
    if (own.length) lines.push(...laneLines(own, ''));
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n') + '\n';
}

// ==========================================================================
// Dialog / 대화상자
// ==========================================================================

let dlg = null;
let sel = new Set();
let cur = 'glissando';
let curInst = null;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Read the chosen instance as if it were in its studio's editor (nothing is written). / 고른 인스턴스로 읽기 */
const inInst = (fn) => (curInst && getInstance(curInst) ? withInstanceInEditor(curInst, fn) : fn());

/** Instances of the project (the Manager's list), else the studio on screen. / 프로젝트의 인스턴스 */
function sourcesAvailable() {
  const list = (listInstances?.() || []).filter((i) => i && i.studio && StudioRegistry.has?.(i.studio) !== false);
  if (!list.length) return [{ id: null, studio: cur, label: studioTitle(cur) }];
  const per = new Map();
  for (const i of list) per.set(i.studio, (per.get(i.studio) || 0) + 1);
  return list.map((i) => ({ id: i.id, studio: i.studio, label: per.get(i.studio) > 1 && i.name ? `${studioTitle(i.studio)} · ${i.name}` : studioTitle(i.studio) }));
}

function defaultSel(studio) {
  return inInst(() => {
    const src = recipeSource(studio);
    if (!src.items) return new Set();
    if (studio === 'glissando') {
      const picked = (appState.selectedVoiceIds || []).filter((id) => getVoiceById(id));
      return new Set(picked.length ? picked : [appState.activeVoiceId].filter(Boolean));
    }
    const act = Object.entries(src.doc).find(([k, v]) => /^active[A-Z]\w*Id$/.test(k) && src.items.some((it) => it.key === String(v)));
    return new Set(act ? [String(act[1])] : src.items.map((it) => it.key));
  });
}

function choose(instId, studio) {
  curInst = instId;
  cur = studio;
  sel = defaultSel(cur);
}

/** Open the picker; it starts on the studio on screen (its instance in the editor). Any studio. / 선택 창 */
export function openVoiceRecipeDialog({ hooks, studio = null } = {}) {
  if (dlg) { dlg.focus(); return; }
  const st = studio || StudioRegistry.resolveStudioId() || 'glissando';
  choose(getFocusedId?.(st) || null, st);
  dlg = document.createElement('div');
  dlg.className = 'mgr-vid-backdrop fx-trx-backdrop';
  dlg.tabIndex = -1;
  dlg.innerHTML = `
    <div class="mgr-vid fx-trx fx-vrx" role="dialog" aria-label="${esc(t('vrx.title'))}">
      <div class="mgr-vid-head"><b>📝 ${esc(t('vrx.title'))}</b><span class="mgr-muted">${esc(t('vrx.sub'))}</span><span style="flex:1"></span><button class="mgr-btn" data-v="close">✕</button></div>
      <div class="mgr-vid-body"><div class="mgr-vid-opts" id="vrxOpts"></div></div>
      <div class="mgr-vid-foot">
        <span class="mgr-mono mgr-muted" id="vrxStatus"></span>
        <span style="flex:1"></span>
        <button class="mgr-btn" data-v="cancel">${esc(t('vrx.close'))}</button>
        <button class="mgr-btn" data-v="copy">⧉ ${esc(t('vrx.copy'))}</button>
        <button class="mgr-btn play" data-v="save">⬇ ${esc(t('vrx.save'))}</button>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('change', (e) => {
    if (e.target.dataset?.o === 'studio') {
      const src = sourcesAvailable()[Number(e.target.value)];
      if (src) choose(src.id, src.studio);
      render();
      return;
    }
    const id = e.target.dataset?.vrx;
    if (!id) return;
    if (e.target.checked) sel.add(id); else sel.delete(id);
    render();
  });
  dlg.addEventListener('click', (e) => onClick(e, hooks));
  dlg.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  render();
  dlg.focus();
}

function close() {
  dlg?.remove();
  dlg = null;
}

const currentText = () => inInst(() => studioRecipeText(cur, sel));
const itemsNow = () => inInst(() => recipeSource(cur).items);
const readyCount = () => { const items = itemsNow(); return items ? items.filter((it) => sel.has(it.key)).length : 1; };

function render() {
  const box = dlg?.querySelector('#vrxOpts');
  if (!box) return;
  const items = itemsNow();
  const n = readyCount();
  const sources = sourcesAvailable();
  const at = Math.max(0, sources.findIndex((x) => x.id === curInst && x.studio === cur));
  box.innerHTML = `
    <fieldset><legend>${esc(t('vrx.studio'))}</legend>
      <select data-o="studio">${sources.map((x, i) => `<option value="${i}" ${i === at ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
    </fieldset>
    ${items ? `<fieldset><legend>${esc(t('vrx.voices'))} · ${n} / ${items.length}</legend>
      <div class="mgr-vid-row"><button class="mgr-btn tiny" data-v="all">${esc(t('vrx.all'))}</button><button class="mgr-btn tiny" data-v="none">${esc(t('vrx.none'))}</button></div>
      <div class="fx-trx-list">${items.map((v, i) => `<label class="fx-trx-item"><input type="checkbox" data-vrx="${esc(v.key)}" ${sel.has(v.key) ? 'checked' : ''}><span class="fx-trx-dot" style="background:${esc(v.color)}"></span><span class="mgr-mono mgr-muted">${String(i + 1).padStart(2, '0')}</span><span class="fx-trx-name">${esc(v.name)}</span><span class="mgr-muted">${esc(v.sub || '')}</span></label>`).join('') || `<div class="mgr-muted">—</div>`}</div>
    </fieldset>` : `<fieldset><legend>${esc(t('vrx.voices'))}</legend><div class="mgr-muted">${esc(t('vrx.whole'))}</div></fieldset>`}
    <fieldset><legend>${esc(t('vrx.preview'))}</legend>
      <pre class="fx-vrx-pre">${esc(currentText())}</pre>
    </fieldset>`;
}

/** Clipboard API, else the old copy command on a hidden text area. / 클립보드 API, 안 되면 숨은 입력칸 복사 */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* permission denied → fallback */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  (dlg || document.body).appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

function selectPreview() {
  const pre = dlg?.querySelector('.fx-vrx-pre');
  if (!pre) return;
  const r = document.createRange();
  r.selectNodeContents(pre);
  const sel2 = window.getSelection();
  sel2.removeAllRanges();
  sel2.addRange(r);
}

async function onClick(e, hooks) {
  const el = e.target.closest('[data-v]');
  if (!el && e.target === dlg) { close(); return; }
  if (!el) return;
  const items = itemsNow();
  const n = readyCount();
  switch (el.dataset.v) {
    case 'close': case 'cancel': close(); break;
    case 'all': sel = new Set((items || []).map((v) => v.key)); render(); break;
    case 'none': sel = new Set(); render(); break;
    case 'copy': {
      if (await copyText(currentText())) hooks?.showToast?.(t('vrx.copied', n));
      else { selectPreview(); hooks?.showToast?.(t('vrx.copyManual'), 'error'); }
      break;
    }
    case 'save': {
      const one = items && n === 1 ? items.find((it) => sel.has(it.key))?.name : null;
      const base = one || `${String(getProjectFileName?.() || 'project').replace(/\.[a-z0-9]+$/i, '')}-${cur}`;
      triggerDownload(new Blob([currentText()], { type: 'text/plain;charset=utf-8' }), `${safeName(String(base), 'settings')}-settings.txt`);
      hooks?.showToast?.(t('vrx.saved', n));
      break;
    }
    default: break;
  }
}

// ==========================================================================
// Self-check / 자가 점검
// ==========================================================================

registerSelfCheck('Voice settings export: only the engine in use, sections, numbers', (a) => {
  const v = createDefaultVoice(0, { name: 'Test A' });
  v.engine = 'bounce'; v.bounceN = 7;
  v.ops = [{ type: 'repeat', on: true, n: 3, mode: 'loop' }];
  v.tremolo = { ...v.tremolo, on: true, rate: 4, rateEnd: 9 };
  v.regions = [createDefaultRegion(0.2, 0.4)];
  const txt = voiceRecipeText([v]);
  const lines = txt.split('\n');
  a.ok(lines[0] === '■ Test A', 'first line is the voice name');
  a.ok(txt.includes(': 7'), 'bounce N listed');
  a.ok(txt.split(lbl('param.alpha')).length === 2, 'harmonic α only inside the region curve');
  a.ok(txt.includes(t('curveOp.type.repeat')), 'operator listed');
  a.ok(txt.includes(lbl('trem.rateEngine')), 'sweep easing shown when rate ≠ end rate');
  a.ok(txt.includes(`${lbl('region.title')} 1`), 'region listed');
  a.equal(recipeNum(0.1 + 0.2), '0.3', 'number trimmed');
  a.equal(recipeNum(-0.0000001), '0', 'no minus zero');
  a.ok(!/undefined|NaN|\[object/.test(txt), 'no undefined / NaN in the text');
  const vm = voiceModLines({ seed: 3, trem: { on: true, rate: 4, depth: 0.3 }, vib: { on: false } });
  a.ok(vm.length === 4 && vm.some((l) => l.includes('4 Hz')), 'voice tremolo · vibrato lines');
  a.equal(voiceModLines(null).length, 1, 'voice mod off = one line');
  const ll = laneLines([{ mod: 'v1', tool: 'x', toolTitle: 'Timbre', pid: '0|Sine', label: 'Sine', min: 0, max: 1, on: true, nodes: [{ t: 0, v: 0.2, c: 0 }, { t: 2, v: 0.8, c: 1.5 }] }], '');
  a.ok(ll.length === 2 && ll[0].includes('Timbre › Sine') && ll[1].includes('(2, 0.8, 1.5)'), 'automation lane lines');
}, { group: 'ui' });

registerSelfCheck('Settings export: every key of the hand-written label table resolves', (a) => {
  for (const [studio, tab] of Object.entries(RECIPE_LABELS_MANUAL)) {
    for (const [path, v] of Object.entries(tab)) {
      if (typeof v === 'string' && v.includes('.')) a.ok(!!found(v), `${studio} ${path}: "${v}" has a label`);
    }
  }
}, { group: 'ui' });

registerSelfCheck('Settings export: every studio gives text without undefined / NaN', (a) => {
  for (const p of StudioRegistry.list?.() || []) {
    if (p.id === 'glissando') continue;
    let txt = '';
    try { txt = studioRecipeText(p.id); } catch (err) { a.ok(false, `${p.id}: ${err.message}`); continue; }
    a.ok(txt.startsWith(`[${studioTitle(p.id)}]`), `${p.id}: starts with the studio name`);
    a.ok(!/undefined|NaN|\[object/.test(txt), `${p.id}: no undefined / NaN`);
    const g = recipeLabelGaps(p.id);
    a.ok(!g.length, `${p.id}: every path has a panel label (missing: ${g.join(', ')})`);
  }
}, { group: 'ui' });
