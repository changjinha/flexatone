/**
 * Flexatone — core/stack-config.js
 * Layer 0 (core, pure): the format of **Studio Stacks** and of the **stack links** between their members.
 * No state, no DOM. Actions live in core/studio-stack.js.
 * 계층 0 (core, 순수): **스튜디오 스택**과 멤버 사이 **스택 연결**의 형식. 상태·DOM 없음. 액션은 core/studio-stack.js.
 *
 * Stack / 스택   (appState.manager.stacks, saved and undoable with the Manager block)
 *   { id, kind: 'folder' | 'summing', name, members: [instanceId], parent: stackId | null,
 *     sel: instanceId | null, fold: boolean, layers: { [instanceId]: { show, alpha } } }
 *   folder  — only groups studios: they play side by side on one time axis, nothing acts on anything.
 *   summing — the members act on each other through stack links; the stack shows and plays the result.
 *   Rules (as in a DAW's track stacks):
 *     · an instance belongs to at most one stack;
 *     · a stack may sit inside a FOLDER stack (`parent`), never inside a summing stack; no loops;
 *     · at most STACK_MAX_MEMBERS members.
 *   폴더 = 분류만 (한 시간축에서 나란히 재생). 서밍 = 멤버가 스택 연결로 서로 작용, 스택이 결과를 보여 주고 재생.
 *   규칙: 인스턴스는 한 스택에만 · 스택은 폴더 스택 안에만 들어감 (서밍 안에는 불가) · 순환 없음 · 멤버 최대 8.
 *
 * Stack link / 스택 연결   (in the RECEIVING member's document: `doc.stackIn = [link]`, like the receive record
 * of a Send — the receiving studio's bake reads it, so a link is heard wherever that document is baked)
 *   { id, from: instanceId, use, qty, amount: −1 … 1, on }
 *   A link is a **Warp that acts on the bake**: the sending member's baked field or lines change the physics
 *   of the receiving member before its lines exist (the Manager's Warp bends lines that are already made).
 *   `use` = what the receiver does with it, `qty` = which quantity of the sender is carried.
 *   연결 = **굽기에 작용하는 Warp**: 보내는 멤버의 구운 장·선이 받는 멤버의 물리를 선이 만들어지기 전에 바꿈.
 */

import { clamp } from './math-utils.js';

export const STACK_KINDS = Object.freeze(['folder', 'summing']);
export const STACK_MAX_MEMBERS = 8;
export const STACK_MAX = 16;
export const STACK_MAX_DEPTH = 4;
export const STACK_LINK_MAX = 6;

/**
 * What a receiving studio can do with a link, by the studio of the receiver.
 *   carry: 'field' (a baked scalar field on the time × pitch plane) | 'line' (the sender's pitch lines)
 * 받는 스튜디오가 연결로 할 수 있는 일. carry: 'field' (시간 × 음고 평면의 구운 스칼라장) | 'line' (보내는 쪽의 음고 선)
 */
export const STACK_USES = Object.freeze({
  field: Object.freeze([
    Object.freeze({ id: 'index', carry: 'field' }), // refraction: paths bend toward where the field is large / 굴절
    Object.freeze({ id: 'force', carry: 'field' }), // gradient force: particles are pulled toward large values (amount < 0: pushed away) / 기울기 힘: 큰 값 쪽으로 끌림 (음수면 밀림)
    Object.freeze({ id: 'mask', carry: 'field' }), // the other layers act only where the field is / 마스크
  ]),
  wave: Object.freeze([
    Object.freeze({ id: 'driver', carry: 'line' }), // every line of the sender is a moving source / 움직이는 음원
    Object.freeze({ id: 'medium', carry: 'field' }), // wave speed c = c₀ · exp(−amount · field) / 공유 매질
  ]),
});

/** Quantities a sending studio offers as a field. / 보내는 스튜디오가 장으로 내놓는 양 */
export const STACK_QTYS = Object.freeze({
  wave: Object.freeze(['abs', 'u', 'energy']),
  field: Object.freeze(['index']),
});

export const usesFor = (studio) => STACK_USES[studio] || [];
export const useOf = (studio, id) => usesFor(studio).find((u) => u.id === id) || null;
export const qtysFor = (studio) => STACK_QTYS[studio] || [];
/** Can `fromStudio` send what `use` of `toStudio` needs? / 보내는 쪽이 그 쓰임에 필요한 것을 낼 수 있는가 */
export function canLink(fromStudio, toStudio, useId, { hasLines = () => true } = {}) {
  const u = useOf(toStudio, useId);
  if (!u) return false;
  return u.carry === 'field' ? qtysFor(fromStudio).length > 0 : hasLines(fromStudio);
}

let seq = 0;
const newId = (p) => { seq += 1; return `${p}${Date.now().toString(36).slice(-5)}${seq.toString(36)}`; };

/** One link, valid for a receiver of `toStudio`; null when it cannot be read. / 연결 하나 정규화 */
export function normalizeStackLink(raw, toStudio) {
  if (!raw || typeof raw !== 'object' || typeof raw.from !== 'string' || !raw.from) return null;
  const u = useOf(toStudio, raw.use);
  if (!u) return null;
  const amount = Number.isFinite(Number(raw.amount)) ? clamp(Number(raw.amount), -1, 1) : 0.5;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId('sl_'),
    from: raw.from,
    use: u.id,
    qty: typeof raw.qty === 'string' ? raw.qty : '',
    amount,
    on: raw.on !== false,
  };
}

/** The `stackIn` list of a document of `toStudio`. / 문서의 stackIn 목록 정규화 */
export function normalizeStackIn(raw, toStudio) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(raw) ? raw : []) {
    const l = normalizeStackLink(x, toStudio);
    if (!l || seen.has(l.id)) continue;
    seen.add(l.id);
    out.push(l);
    if (out.length >= STACK_LINK_MAX) break;
  }
  return out;
}

/** A new stack record. / 새 스택 */
export function createStack({ kind = 'summing', name = '', members = [], parent = null } = {}) {
  return { id: newId('st_'), kind: STACK_KINDS.includes(kind) ? kind : 'summing', name: String(name).slice(0, 40), members: [...members], parent, sel: members[0] || null, fold: false, layers: {} };
}

/**
 * Saved stacks → valid stacks (see the rules in the header). `ids` = the instance ids that exist.
 * 저장된 스택 정규화. ids = 존재하는 인스턴스 id.
 */
export function normalizeStacks(raw, ids) {
  const have = ids instanceof Set ? ids : new Set(ids || []);
  const out = [];
  const taken = new Set();
  const seen = new Set();
  for (const s of Array.isArray(raw) ? raw : []) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id || seen.has(s.id)) continue;
    if (out.length >= STACK_MAX) break;
    seen.add(s.id);
    const members = [];
    for (const m of Array.isArray(s.members) ? s.members : []) {
      if (typeof m !== 'string' || !have.has(m) || taken.has(m) || members.length >= STACK_MAX_MEMBERS) continue;
      taken.add(m);
      members.push(m);
    }
    const layers = {};
    for (const m of members) {
      const l = s.layers?.[m];
      layers[m] = { show: l?.show !== false, alpha: Number.isFinite(Number(l?.alpha)) ? clamp(Number(l.alpha), 0.05, 1) : 1 };
    }
    out.push({
      id: s.id,
      kind: STACK_KINDS.includes(s.kind) ? s.kind : 'summing',
      name: String(s.name || '').slice(0, 40),
      members,
      parent: typeof s.parent === 'string' ? s.parent : null,
      sel: members.includes(s.sel) ? s.sel : members[0] || null,
      fold: !!s.fold,
      layers,
    });
  }
  // parents: an existing FOLDER stack, no loops, limited depth / 부모: 존재하는 폴더 스택, 순환 없음, 깊이 제한
  const byId = new Map(out.map((s) => [s.id, s]));
  for (const s of out) {
    let p = byId.get(s.parent);
    let ok = !!p && p !== s && p.kind === 'folder';
    for (let depth = 2; ok && p; depth++) {
      if (p.id === s.id || depth > STACK_MAX_DEPTH + 1) ok = false;
      p = byId.get(p.parent);
    }
    if (!ok) s.parent = null;
  }
  return out;
}

/** May `child` be put inside `parent`? (folder only, no loop) / child를 parent 안에 넣을 수 있는가 */
export function canNest(stacks, childId, parentId) {
  const byId = new Map(stacks.map((s) => [s.id, s]));
  const child = byId.get(childId);
  let p = byId.get(parentId);
  if (!child || !p || p.kind !== 'folder' || p === child) return false;
  let depth = 1;
  while (p) {
    if (p.id === childId) return false;
    depth += 1;
    if (depth > STACK_MAX_DEPTH) return false;
    p = byId.get(p.parent);
  }
  return true;
}

/**
 * Order in which the members of a stack are baked: a member comes after every member it receives from.
 * `edges` = [{ from, to }] (ids). Edges that would close a loop are reported in `loops` and not followed.
 * Members without edges keep their list order.
 * 굽는 순서: 받는 멤버는 보내는 멤버 뒤. 순환을 닫는 연결은 loops에 담고 따르지 않음.
 */
export function bakeOrder(members, edges) {
  const set = new Set(members);
  const ok = [];
  const loops = [];
  const reach = (a, b, seen = new Set()) => { // is b reachable from a over ok edges? / a에서 b로 갈 수 있는가
    if (a === b) return true;
    if (seen.has(a)) return false;
    seen.add(a);
    return ok.some((e) => e.from === a && reach(e.to, b, seen));
  };
  for (const e of edges || []) {
    if (!set.has(e.from) || !set.has(e.to) || e.from === e.to) { if (e.from === e.to) loops.push(e); continue; }
    if (reach(e.to, e.from)) loops.push(e); else ok.push(e);
  }
  const stage = new Map(members.map((m) => [m, 0]));
  for (let pass = 0; pass < members.length; pass++) {
    let moved = false;
    for (const e of ok) {
      const want = stage.get(e.from) + 1;
      if (stage.get(e.to) < want) { stage.set(e.to, want); moved = true; }
    }
    if (!moved) break;
  }
  const order = [...members].sort((a, b) => stage.get(a) - stage.get(b) || members.indexOf(a) - members.indexOf(b));
  return { order, stage, edges: ok, loops };
}

/** Would a link from → to close a loop over `edges`? / from → to 연결이 순환을 닫는가 */
export function linkLoops(edges, from, to) {
  if (from === to) return true;
  const seen = new Set();
  const walk = (a) => {
    if (a === from) return true;
    if (seen.has(a)) return false;
    seen.add(a);
    return (edges || []).some((e) => e.from === a && walk(e.to));
  };
  return walk(to);
}
