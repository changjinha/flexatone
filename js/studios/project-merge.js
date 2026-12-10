/**
 * Flexatone — studios/project-merge.js
 * Layer 2 (studios, pure data): what "Add" means for the DOCUMENT of each studio when a file is loaded into
 * the current work (Load → Add). One rule, three cases:
 *   1. What a studio has several of is ADDED, nothing of the current work is removed:
 *        Glissando voices · Draw strokes · Field particles · Tempo voices · Space sources ·
 *        Risset regions · Cloud modules
 *      Risset regions and Cloud modules share the studio's settings, so the current ones first take the
 *      settings they had as their own (`own`) — they keep sounding as they did.
 *   2. What is not independent is COMBINED: Grid — the file's space stages are put after the current ones.
 *   3. What a studio has exactly one of comes from the FILE: the Chaos system, the Wave equation, the Fractal
 *      line, and the single settings of the studios of case 1 (Field's vector field, Tempo's subject,
 *      Space's listener, Risset's pitch frame, Cloud's shared ranges …).
 * The view (zoom, tabs) and the selection of the current work stay.
 * 계층 2 (studios, 순수 데이터): 파일을 현재 작업에 "추가"할 때 스튜디오 문서마다의 의미.
 *   1. 여러 개 가질 수 있는 것은 추가 (글리산도 보이스·드로우 획·필드 입자·템포 보이스·스페이스 음원·리세 영역·클라우드 모듈)
 *   2. 독립적이지 않은 것은 결합 (그리드: 파일의 공간 단계를 현재 단계 뒤에 붙임)
 *   3. 하나만 있을 수 있는 것은 파일의 값 (카오스 시스템, 웨이브 방정식, 프랙탈 선, 1번 스튜디오들의 단일 설정)
 *
 * Imports: core/*, studios/* constants (no DOM, no audio).
 */

import { deepClone, uid } from '../core/math-utils.js';
import { registerSelfCheck } from '../core/state.js';
import { MAX_REGIONS, createDefaultRegion } from './risset/space-regions.js';
import { REGION_OWN_KEYS } from './risset/risset-core.js';
import { MAX_MODULES, MODULE_OWN_KEYS, createCloudModule } from './cloud/cloud-modules.js';
import { MAX_TEMPO_VOICES } from './tempo/tempo-engine.js';
import { WARP_MAX_STACK } from '../modules/space-warp.js';

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const arr = (x) => (Array.isArray(x) ? x : []);

/** What Add does to each studio's document. / 스튜디오 문서마다 추가가 하는 일 */
export const MERGE_KINDS = Object.freeze({
  glissando: 'add', draw: 'add', field: 'add', tempo: 'add', space: 'add', risset: 'add', cloud: 'add',
  grid: 'combine',
  chaos: 'replace', wave: 'replace', fractal: 'replace',
});

/** Copies of `items` with ids that do not repeat `used` (which grows); renamed pairs go into `rename`. / 겹치지 않는 id */
function freshIds(items, used, prefix, rename) {
  return arr(items).map((it) => {
    const c = deepClone(it);
    if (!isObj(c)) return c;
    if (typeof c.id !== 'string' || !c.id || used.has(c.id)) {
      let id;
      do id = uid(prefix, 6); while (used.has(id));
      if (typeof c.id === 'string' && c.id) rename.push([c.id, id]);
      c.id = id;
    }
    used.add(c.id);
    return c;
  });
}

const idsOf = (list) => new Set(arr(list).map((x) => x?.id).filter((x) => typeof x === 'string'));

/** The file's document with one list = the current items followed by the file's (≤ max). / 목록 하나를 이어 붙인 문서 */
function appendList(cur, inc, key, prefix, max = Infinity) {
  const rename = [];
  const mine = arr(cur[key]);
  const used = idsOf(mine);
  let theirs = freshIds(inc[key], used, prefix, rename);
  const room = Math.max(0, max - mine.length);
  const dropped = Math.max(0, theirs.length - room);
  theirs = theirs.slice(0, room);
  const doc = { ...deepClone(inc), [key]: [...deepClone(mine), ...theirs] };
  if (isObj(cur.view)) doc.view = deepClone(cur.view); // the view of the current work stays / 현재 작업의 뷰 유지
  return { doc, how: 'add', added: theirs.length, dropped, rename };
}

/** Give a region / module the shared settings it had, as its own, where the file's differ. / 달라지는 공유 설정을 자체 설정으로 */
function ownWhatDiffers(item, keys, cur, inc) {
  const own = isObj(item.own) ? { ...item.own } : {};
  for (const k of keys) if (!(k in own) && k in cur && !same(cur[k], inc[k])) own[k] = deepClone(cur[k]);
  return own;
}

const MERGERS = {
  glissando(cur, inc) {
    const rename = [];
    const used = idsOf(cur.voices);
    const theirs = freshIds(inc.voices, used, 'v_', rename);
    return {
      doc: { voices: [...arr(cur.voices), ...theirs], activeVoiceId: cur.activeVoiceId ?? null, params: cur.params ?? inc.params ?? null },
      how: 'add', added: theirs.length, dropped: 0, rename,
    };
  },
  draw(cur, inc) {
    const r = appendList(cur, inc, 'strokes', 'st_');
    if (cur.activeStrokeId) r.doc.activeStrokeId = cur.activeStrokeId;
    return r;
  },
  field(cur, inc) {
    const r = appendList(cur, inc, 'voices', 'fv_');
    if (cur.activeVoiceId) r.doc.activeVoiceId = cur.activeVoiceId;
    return r;
  },
  tempo: (cur, inc) => appendList(cur, inc, 'voices', 'tv', MAX_TEMPO_VOICES),
  space(cur, inc) {
    const r = appendList(cur, inc, 'sources', 's_');
    if (cur.activeSourceId) r.doc.activeSourceId = cur.activeSourceId;
    return r;
  },
  risset(cur, inc) {
    // current regions keep their settings as their own; their speed too / 현재 영역은 자기 설정과 속도를 유지
    const mine = (arr(cur.regions).length ? arr(cur.regions) : [createDefaultRegion({ id: 'r0' })]).map((r0) => {
      const r = deepClone(r0);
      const own = ownWhatDiffers(r, REGION_OWN_KEYS, cur, inc);
      if (Object.keys(own).length) r.own = own;
      if (r.linkRate !== false && !same(cur.rateHz, inc.rateHz)) { r.linkRate = false; r.rateHz = Number(cur.rateHz) || 0; }
      return r;
    });
    const rename = [];
    const used = idsOf(mine);
    let theirs = freshIds(arr(inc.regions).length ? inc.regions : [createDefaultRegion()], used, 'r', rename);
    const room = Math.max(0, MAX_REGIONS - mine.length);
    const dropped = Math.max(0, theirs.length - room);
    theirs = theirs.slice(0, room);
    const doc = { ...deepClone(inc), regions: [...mine, ...theirs], activeRegion: Number(cur.activeRegion) || 0 };
    if (isObj(cur.view)) doc.view = deepClone(cur.view);
    return { doc, how: 'add', added: theirs.length, dropped, rename };
  },
  cloud(cur, inc) {
    // a cloud without modules is one module that covers it; the current one keeps its settings as its own and
    // its pitch range as its band inside the file's range / 모듈 없는 구름 = 전체를 덮는 모듈 하나
    const fMin = Number(inc.pitch?.min);
    const fMax = Number(inc.pitch?.max);
    const band = (lo, hi) => {
      const span = fMax - fMin;
      if (!(span > 0) || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
      return { lo: Math.min(1, Math.max(0, (lo - fMin) / span)), hi: Math.min(1, Math.max(0, (hi - fMin) / span)) };
    };
    const mine = (arr(cur.modules).length ? arr(cur.modules) : [createCloudModule()]).map((m0) => {
      const m = deepClone(m0);
      const own = ownWhatDiffers(m, MODULE_OWN_KEYS, cur, inc);
      if (Object.keys(own).length) m.own = own;
      if (!arr(cur.modules).length) { // the whole current cloud: its own range inside the file's / 현재 구름 전체
        const b = band(Number(cur.pitch?.min), Number(cur.pitch?.max));
        if (b && b.hi > b.lo) { m.lo = b.lo; m.hi = b.hi; }
      }
      return m;
    });
    const rename = [];
    const used = idsOf(mine);
    let theirs = freshIds(arr(inc.modules).length ? inc.modules : [createCloudModule()], used, 'cm_', rename);
    const room = Math.max(0, MAX_MODULES - mine.length);
    const dropped = Math.max(0, theirs.length - room);
    theirs = theirs.slice(0, room);
    const doc = { ...deepClone(inc), modules: [...mine, ...theirs], activeModule: Number(cur.activeModule) || 0 };
    if (isObj(cur.view)) doc.view = deepClone(cur.view);
    return { doc, how: 'add', added: theirs.length, dropped, rename };
  },
  grid(cur, inc) {
    // the file's space stages after the current ones; everything else stays the current Grid's / 파일의 공간 단계를 뒤에 붙임
    const mine = arr(cur.space);
    const theirs = deepClone(arr(inc.space)).slice(0, Math.max(0, WARP_MAX_STACK - mine.length));
    return { doc: { ...deepClone(cur), preset: '', space: [...deepClone(mine), ...theirs] }, how: 'combine', added: theirs.length, dropped: arr(inc.space).length - theirs.length, rename: [] };
  },
};

/**
 * Merge a file's document of one studio into the current one.
 * `cur` / `inc`: the studio document (Glissando: { voices, activeVoiceId, params }); `cur` may be null (the
 * studio is still at its defaults) — then the file's document is taken as it is.
 * @returns {{ doc: object, how: 'add'|'combine'|'replace', added: number, dropped: number, rename: Array<[string, string]> } | null}
 *   null = nothing to merge (no file document)
 */
export function mergeStudioDoc(studio, cur, inc) {
  if (!isObj(inc)) return null;
  const how = MERGE_KINDS[studio] || 'replace';
  if (!isObj(cur) || how === 'replace' || !MERGERS[studio]) return { doc: deepClone(inc), how: 'replace', added: 0, dropped: 0, rename: [] };
  return MERGERS[studio](cur, inc);
}

registerSelfCheck('Load → Add: studio documents — lists are added, Grid is combined, single things come from the file', (a) => {
  const g = mergeStudioDoc('glissando', { voices: [{ id: 'a' }, { id: 'b' }], activeVoiceId: 'a', params: { k: 1 } }, { voices: [{ id: 'b' }, { id: 'c' }], activeVoiceId: 'c', params: { k: 2 } });
  a.equal(g.doc.voices.length, 4, 'Glissando: 2 + 2 voices');
  a.equal(new Set(g.doc.voices.map((v) => v.id)).size, 4, 'ids do not repeat');
  a.ok(g.doc.voices[0].id === 'a' && g.doc.voices[1].id === 'b' && g.doc.voices[3].id === 'c', 'the current voices first, untouched; a free id is kept');
  a.ok(g.rename.length === 1 && g.rename[0][0] === 'b' && g.doc.activeVoiceId === 'a' && g.doc.params.k === 1, 'the clashing id is reported; selection and studio settings stay');
  const d = mergeStudioDoc('draw', { strokes: [{ id: 's1' }], grid: { timeDiv: 1 }, view: { z: 1 } }, { strokes: [{ id: 's1' }, { id: 's2' }], grid: { timeDiv: 0.5 }, view: { z: 9 } });
  a.ok(d.how === 'add' && d.added === 2 && d.doc.strokes.length === 3 && d.doc.grid.timeDiv === 0.5 && d.doc.view.z === 1, 'Draw: strokes added, single settings from the file, the view stays');
  const tv = (n) => Array.from({ length: n }, (_, i) => ({ id: `tv${i + 1}` }));
  const tp = mergeStudioDoc('tempo', { voices: tv(MAX_TEMPO_VOICES - 2), subject: 'mine' }, { voices: tv(5), subject: 'file' });
  a.ok(tp.doc.voices.length === MAX_TEMPO_VOICES && tp.dropped === 3 && tp.doc.subject === 'file', `Tempo: at most ${MAX_TEMPO_VOICES} voices, the rest reported as dropped; the subject is the file's`);
  const rs = mergeStudioDoc('risset', { rateHz: 0.1, voiceCount: 8, envWidth: 0.2, regions: [{ id: 'r0', linkRate: true, lo: 0, hi: 1 }] }, { rateHz: -0.05, voiceCount: 12, envWidth: 0.2, regions: [{ id: 'r0', linkRate: true }] });
  a.equal(rs.doc.regions.length, 2, 'Risset: the file comes in as a second region');
  a.ok(rs.doc.regions[0].own.voiceCount === 8 && !('envWidth' in rs.doc.regions[0].own), 'the current region owns what would change (8 voices), not what is equal');
  a.ok(rs.doc.regions[0].linkRate === false && rs.doc.regions[0].rateHz === 0.1 && rs.doc.rateHz === -0.05, 'it keeps its own speed; the shared speed is the file\'s');
  a.ok(rs.doc.regions[1].id !== 'r0', 'region ids do not repeat');
  const cl = mergeStudioDoc('cloud', { seed: 1, pitch: { min: 48, max: 72 }, modules: [] }, { seed: 5, pitch: { min: 24, max: 96 }, modules: [] });
  a.equal(cl.doc.modules.length, 2, 'Cloud: two plain clouds become two modules');
  a.ok(cl.doc.modules[0].own.seed === 1 && cl.doc.modules[0].own.pitch.min === 48, 'the current cloud keeps its seed and pitch settings as its own');
  a.near(cl.doc.modules[0].lo, 1 / 3, 1e-9, 'and its range as its band inside the file\'s range (48 in 24 … 96)');
  a.ok(Object.keys(cl.doc.modules[1].own).length === 0 && cl.doc.pitch.min === 24, 'the file\'s cloud is the plain module; the shared range is the file\'s');
  const gr = mergeStudioDoc('grid', { space: [{ type: 'lens' }], gain: 0.5 }, { space: [{ type: 'wave' }, { type: 'twirl' }], gain: 0.9 });
  a.ok(gr.how === 'combine' && gr.doc.space.map((s) => s.type).join() === 'lens,wave,twirl' && gr.doc.gain === 0.5, 'Grid: stages combined in order, the rest stays');
  const ch = mergeStudioDoc('chaos', { system: 'lorenz' }, { system: 'zeta' });
  a.ok(ch.how === 'replace' && ch.doc.system === 'zeta', 'Chaos: one system only — the file\'s');
  a.ok(mergeStudioDoc('draw', null, { strokes: [{ id: 'x' }] }).how === 'replace', 'a studio still at its defaults takes the file\'s document');
  a.ok(mergeStudioDoc('draw', { strokes: [] }, null) === null, 'no file document = nothing to merge');
}, { group: 'studio' });
