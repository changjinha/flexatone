/**
 * Flexatone — studios/module-mix.js
 * Layer 2 (studios): **S / M of one module** (a line of the Timeline) in every studio that has them, behind
 * one key — the line key of the Timeline (studios/trajectory-link.js listSourceLines). Used by the Timeline
 * automation (ui/automation.js: Solo / Mute lanes) and by the Timeline's rows of silent modules.
 *   Glissando  appState.voices[id]            solo / muted
 *   Field      doc.voices[id]  (particles)    solo / muted
 *   Draw       doc.strokes[id]                solo / muted
 *   Space      doc.sources[id]                solo / muted
 *   Tempo      doc.voices[i]   (key t<i>)     solo / muted
 *   Chaos · Fractal · Wave   doc.lineMix[key] solo / mute (core/line-mix.js)
 *   Cloud (one centre line), Grid (reads Glissando's voices), Risset (no line): none.
 * 계층 2 (studios): 모듈(타임라인의 줄) 하나의 솔로·뮤트를 타임라인 줄 키 하나로 읽고 씀.
 */

import { appState, updateVoices, registerSelfCheck } from '../core/state.js';
import { StudioRegistry } from './registry.js';
import { lineMixOf, patchLineMix } from '../core/line-mix.js';

const LISTS = Object.freeze({ field: 'voices', draw: 'strokes', space: 'sources' });
const LINE_MIX = new Set(['chaos', 'fractal', 'wave']);

/** Does the studio have S / M per module? / 모듈별 S / M이 있는 스튜디오인가 */
export function moduleMixSupported(studio) {
  return studio === 'glissando' || studio === 'tempo' || !!LISTS[studio] || LINE_MIX.has(studio);
}

/** Index of the item a key names in a voice-like list (Tempo: t<i>). / 키가 가리키는 항목 번호 */
function indexOf(studio, list, key) {
  if (!Array.isArray(list)) return -1;
  if (studio === 'tempo') {
    const m = /^t(\d+)$/.exec(String(key));
    const i = m ? Number(m[1]) : -1;
    return i >= 0 && i < list.length ? i : -1;
  }
  return list.findIndex((x) => String(x?.id) === String(key));
}

const listKey = (studio) => (studio === 'tempo' ? 'voices' : LISTS[studio]);

/** { solo, mute } of a module, or null (unknown module / studio without S / M). / 모듈의 S / M */
export function moduleMixOf(studio, key, doc = null) {
  if (studio === 'glissando') {
    const v = (doc?.voices || appState.voices || []).find((x) => String(x.id) === String(key));
    return v ? { solo: !!v.solo, mute: !!v.muted } : null;
  }
  if (!moduleMixSupported(studio)) return null;
  const d = doc || StudioRegistry.getParams(studio);
  if (LINE_MIX.has(studio)) { const e = lineMixOf(d, String(key)); return { solo: e.solo, mute: e.mute }; }
  const list = d?.[listKey(studio)];
  const i = indexOf(studio, list, key);
  return i >= 0 ? { solo: !!list[i].solo, mute: !!list[i].muted } : null;
}

/**
 * Set solo or mute of a module (no undo step when history is false: automation writes while playing).
 * Returns true when the module exists (also when it already had that value).
 * 모듈의 솔로·뮤트 설정 (오토메이션은 history:false). 모듈이 있으면 true.
 */
export function setModuleMix(studio, key, field, on, { history = false } = {}) {
  if (field !== 'solo' && field !== 'mute') return false;
  const cur = moduleMixOf(studio, key);
  if (!cur) return false;
  if (cur[field] === !!on) return true;
  if (studio === 'glissando') {
    updateVoices((v) => { v[field === 'mute' ? 'muted' : 'solo'] = !!on; }, { ids: [String(key)], history, type: 'automation/mix' });
    return true;
  }
  const next = StudioRegistry.getParams(studio); // a deep copy / 깊은 복사본
  if (LINE_MIX.has(studio)) next.lineMix = patchLineMix(next.lineMix, String(key), { [field]: !!on });
  else {
    const list = next[listKey(studio)];
    const i = indexOf(studio, list, key);
    if (i < 0) return false;
    list[i] = { ...list[i], [field === 'mute' ? 'muted' : 'solo']: !!on };
  }
  StudioRegistry.setParams(studio, next, { history });
  return true;
}

/**
 * S / M of every module, read from the stored document without copying (cheap enough for every frame):
 *   list   every module of a voice-list studio with its name — the Timeline lists only the lines that sound,
 *          so a muted (or not soloed) module would vanish with its lanes; the Timeline draws these as silent
 *          rows ([] for line-mix studios, whose silent lines stay in the Timeline)
 *   get(key) → { solo, mute } | null,  anySolo,  silent(key) → silenced by S / M
 * 모든 모듈의 S / M (저장 문서를 복사 없이 읽음). list = 보이스 목록 스튜디오의 모든 모듈 (꺼진 모듈 줄용).
 */
export function moduleMixMap(studio) {
  let list = [];
  let byKey = new Map();
  if (studio === 'glissando' || LISTS[studio] || studio === 'tempo') {
    const raw = studio === 'glissando' ? appState.voices : appState.studioParams?.[studio]?.[listKey(studio)];
    list = (Array.isArray(raw) ? raw : []).map((x, i) => ({
      key: studio === 'tempo' ? `t${i}` : String(x?.id),
      name: x?.name || (studio === 'tempo' ? `Voice ${i + 1}` : String(x?.id)),
      color: x?.color,
      solo: !!x?.solo,
      mute: !!x?.muted,
    }));
    byKey = new Map(list.map((e) => [e.key, e]));
  } else if (LINE_MIX.has(studio)) {
    const mix = appState.studioParams?.[studio]?.lineMix;
    for (const k of Object.keys(mix && typeof mix === 'object' ? mix : {})) { const e = lineMixOf({ lineMix: mix }, k); byKey.set(k, { key: k, solo: e.solo, mute: e.mute }); }
  }
  const anySolo = [...byKey.values()].some((e) => e.solo);
  return {
    list,
    anySolo,
    get: (key) => byKey.get(String(key)) || null,
    silent: (key) => { const e = byKey.get(String(key)); return anySolo ? !e?.solo : !!e?.mute; },
  };
}

/** Silent by S / M inside its list (any solo → only soloed sound; else muted is silent). / S / M로 꺼졌나 */
export function moduleSilent(entry, all) {
  if (!entry) return false;
  return all.some((x) => x.solo) ? !entry.solo : entry.mute;
}

registerSelfCheck('Module mix: S / M by Timeline key (Tempo index keys, line mix, voice lists)', (a) => {
  a.equal(indexOf('tempo', [{}, {}, {}], 't2'), 2, 'tempo key t<i> → index');
  a.equal(indexOf('tempo', [{}], 't3'), -1, 'tempo key out of range');
  a.equal(indexOf('field', [{ id: 'a' }, { id: 'b' }], 'b'), 1, 'voice list by id');
  const doc = { lineMix: { c1: { mute: true } } };
  a.ok(moduleMixOf('chaos', 'c1', doc).mute && !moduleMixOf('chaos', 'c0', doc).mute, 'line mix read by key');
  a.ok(moduleMixOf('space', 's9', { sources: [{ id: 's9', muted: true }] }).mute, 'space source mute');
  a.equal(moduleMixOf('cloud', 'centre', {}), null, 'cloud has no module S / M');
  const all = [{ solo: false, mute: true }, { solo: true, mute: false }, { solo: false, mute: false }];
  a.ok(moduleSilent(all[0], all) && !moduleSilent(all[1], all) && moduleSilent(all[2], all), 'solo wins over the rest');
  a.ok(moduleSilent({ mute: true }, [{ mute: true }]) && !moduleSilent({ mute: false }, [{ mute: false }]), 'mute alone');
});
