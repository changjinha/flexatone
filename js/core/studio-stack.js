/**
 * Flexatone — core/studio-stack.js
 * Layer 1 (core): actions on **Studio Stacks** (`appState.manager.stacks`, format and rules in
 * core/stack-config.js) and on the **stack links** of their members (`doc.stackIn` of the receiving member).
 * Pure data: no DOM, no audio. Every document action is one undo step; view actions (which stack is on screen,
 * folding, layer visibility) are not undo steps.
 * 계층 1 (core): **스튜디오 스택**과 멤버의 **스택 연결** 액션. 문서 액션은 각각 실행 취소 1단계, 보기 액션은 아님.
 *
 *   Stack View  `manager.stackView` = id of the stack whose monitor and bar are on screen (null = none).
 *   Member      a Manager instance. The member chosen in the stack (`sel`) is the one shown in its studio's
 *               editor, so its toolboxes are the studio's own — nothing is copied or mirrored.
 *   스택 보기 = 화면에 모니터·바가 나오는 스택. 멤버 = 매니저 인스턴스; 고른 멤버가 그 스튜디오 에디터에 표시되므로
 *   툴박스는 스튜디오의 것 그대로 (복사·미러 없음).
 */

import { I18N, t } from './i18n.js';
import { appState, dispatch, registerSelfCheck, withIsolatedState, createDefaultManagerState, resetHistory, undo } from './state.js';
import { listInstances, getInstance, getInstanceDoc, insertInstance, isFocused, ensureManager, captureLiveDoc, BASE_MANAGER_STUDIOS, MANAGER_STUDIOS } from './manager-state.js';
import { deepClone } from './math-utils.js';
import { STACK_KINDS, STACK_MAX, STACK_MAX_MEMBERS, STACK_LINK_MAX, createStack, normalizeStacks, normalizeStackIn, normalizeStackLink, canNest, bakeOrder, linkLoops, useOf, qtysFor, usesFor } from './stack-config.js';

Object.assign(I18N.en, { 'stack.short.folder': 'Folder', 'stack.short.summing': 'Stack' });
Object.assign(I18N.ko, { 'stack.short.folder': '폴더', 'stack.short.summing': '스택' });

const mgr = () => appState.manager;
const idSet = (m = mgr()) => new Set((m?.instances || []).map((i) => i.id));

/** Valid stacks, in list order (normalised copies). / 유효한 스택 (정규화 사본) */
export function listStacks(m = mgr()) {
  return m && Array.isArray(m.stacks) && m.stacks.length ? normalizeStacks(m.stacks, idSet(m)) : [];
}
export const getStack = (id) => listStacks().find((s) => s.id === id) || null;
/** The stack an instance belongs to, or null. / 인스턴스가 속한 스택 */
export const stackOf = (instId) => listStacks().find((s) => s.members.includes(instId)) || null;
export const childStacks = (id) => listStacks().filter((s) => s.parent === id);
/** The stack on screen, or null. / 화면의 스택 */
export function viewedStack() {
  const id = mgr()?.stackView;
  return id ? getStack(id) : null;
}
/** Is the instance locked to its baked form because it is a stack member? (Risset) / 스택 멤버라 구운 형태로 잠겼는가 */
export const isStackBaked = (inst) => !!inst && inst.studio === 'risset' && !!stackOf(inst.id);

function nextStackName(kind, stacks) {
  const base = t(`stack.short.${kind}`);
  const names = new Set(stacks.map((s) => s.name));
  let n = 1;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

function commit(type, fn, { history = true } = {}) {
  const out = dispatch({
    type,
    history,
    scope: ['manager', 'all'],
    mutate: (s) => {
      const list = listStacks(s.manager);
      const res = fn(list, s);
      s.manager.stacks = normalizeStacks(list, idSet(s.manager));
      if (s.manager.stackView && !s.manager.stacks.some((x) => x.id === s.manager.stackView)) s.manager.stackView = null;
      return res;
    },
  });
  return out?.result;
}

/**
 * Resolve what the user picked into an instance id inside a mutate.
 *   ref = { inst } an instance · { studio } a studio that has no Manager track yet (it gets one: the editor's
 *   document becomes that track). `copy` → a duplicate is made and returned instead; the original stays free.
 * 고른 것을 인스턴스 id로. { studio } = 아직 트랙이 없는 스튜디오 (에디터 문서가 트랙이 됨). copy → 복사본을 만들어 돌려줌.
 */
function resolveMember(s, ref, copy) {
  let inst = ref?.inst ? s.manager.instances.find((i) => i.id === ref.inst) : null;
  if (!inst && ref?.studio && MANAGER_STUDIOS.includes(ref.studio)) {
    inst = s.manager.instances.find((i) => i.studio === ref.studio && !i.take?.on) || insertInstance(s, ref.studio, null);
  }
  if (!inst) return null;
  if (!copy) return inst.id;
  const dup = insertInstance(s, inst.studio, inst.id);
  if (dup) {
    // the copy starts without the original's stack links: they are the original's place in ITS stack / 복사본은 원본의 스택 연결 없이 시작
    if (dup.doc && typeof dup.doc === 'object' && 'stackIn' in dup.doc) { dup.doc = { ...dup.doc }; delete dup.doc.stackIn; }
  }
  return dup ? dup.id : null;
}

/**
 * Make a stack of the picked studios. `copy` = put copies in (the originals stay as they are).
 * Members that already belong to another stack are left out (an instance has one stack) unless copied.
 * 고른 스튜디오로 스택 만들기. copy = 복사본을 넣음 (원본은 그대로). 이미 다른 스택의 멤버는 (복사가 아니면) 제외.
 * @returns {object|null} the new stack
 */
export function newStack({ kind = 'summing', name = '', members = [], copy = false, parent = null } = {}) {
  if (!STACK_KINDS.includes(kind)) return null;
  let made = null;
  commit('stack/new', (list, s) => {
    if (list.length >= STACK_MAX) return;
    const taken = new Set(list.flatMap((x) => x.members));
    const ids = [];
    for (const ref of members) {
      if (ids.length >= STACK_MAX_MEMBERS) break;
      const id = resolveMember(s, ref, copy);
      if (id && !taken.has(id) && !ids.includes(id)) ids.push(id);
    }
    made = createStack({ kind, name: name.trim() || nextStackName(kind, list), members: ids });
    list.push(made);
    if (parent && canNest(list, made.id, parent)) made.parent = parent;
    s.manager.stackView = made.id;
  });
  return made ? getStack(made.id) : null;
}

/** Add a studio to a stack (see resolveMember). Returns the member's instance id or null. / 스택에 멤버 추가 */
export function addStackMember(stackId, ref, { copy = false } = {}) {
  let out = null;
  commit('stack/addMember', (list, s) => {
    const st = list.find((x) => x.id === stackId);
    if (!st || st.members.length >= STACK_MAX_MEMBERS) return;
    const id = resolveMember(s, ref, copy);
    if (!id || list.some((x) => x.members.includes(id))) return;
    st.members.push(id);
    out = id;
  });
  return out;
}

/** Take a member out of its stack (the studio stays, with its links). / 멤버를 스택에서 빼기 (스튜디오와 연결은 남음) */
export function removeStackMember(stackId, instId) {
  return commit('stack/removeMember', (list) => {
    const st = list.find((x) => x.id === stackId);
    if (!st || !st.members.includes(instId)) return false;
    st.members = st.members.filter((m) => m !== instId);
    delete st.layers[instId];
    if (st.sel === instId) st.sel = st.members[0] || null;
    return true;
  });
}

/** Move a member up (−1) or down (+1) in the stack's list. / 멤버 순서 이동 */
export function moveStackMember(stackId, instId, dir) {
  return commit('stack/moveMember', (list) => {
    const st = list.find((x) => x.id === stackId);
    const i = st ? st.members.indexOf(instId) : -1;
    const j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= st.members.length) return false;
    [st.members[i], st.members[j]] = [st.members[j], st.members[i]];
    return true;
  });
}

/**
 * Change a stack: name, kind, parent (document — undoable); fold, sel (view — no undo step).
 * A summing stack that becomes a folder keeps its members' links stored but they are switched off
 * (`on: false`), so nothing acts any more; turning it back does not switch them on again.
 * 스택 변경: 이름·종류·부모 (실행 취소 가능), 접기·선택 (보기). 서밍 → 폴더는 연결을 지우지 않고 끔.
 */
export function setStack(id, patch) {
  const doc = ['name', 'kind', 'parent'].some((k) => k in patch);
  return commit('stack/set', (list, s) => {
    const st = list.find((x) => x.id === id);
    if (!st) return false;
    if (typeof patch.name === 'string') st.name = patch.name.trim().slice(0, 40) || nextStackName(st.kind, list.filter((x) => x !== st));
    if (STACK_KINDS.includes(patch.kind) && patch.kind !== st.kind) {
      if (patch.kind === 'folder') for (const m of st.members) editStackIn(s, m, (links) => links.map((l) => (st.members.includes(l.from) ? { ...l, on: false } : l)));
      if (patch.kind === 'summing') for (const c of list) if (c.parent === st.id) c.parent = st.parent; // nothing may sit inside a summing stack / 서밍 안에는 아무것도 못 들어감
      st.kind = patch.kind;
    }
    if ('parent' in patch) st.parent = patch.parent && canNest(list, st.id, patch.parent) ? patch.parent : null;
    if ('fold' in patch) st.fold = !!patch.fold;
    if ('sel' in patch && st.members.includes(patch.sel)) st.sel = patch.sel;
    return true;
  }, { history: doc });
}

/** Show / hide a member in the stack monitor, or set its opacity (view only). / 스택 모니터에서 멤버 보이기·투명도 */
export function setStackLayer(stackId, instId, patch) {
  return commit('stack/layer', (list) => {
    const st = list.find((x) => x.id === stackId);
    if (!st || !st.members.includes(instId)) return false;
    st.layers[instId] = { ...(st.layers[instId] || { show: true, alpha: 1 }), ...patch };
    return true;
  }, { history: false });
}

/** Dissolve a stack: its members and the stacks inside it move up one level; links stay. / 스택 풀기 */
export function dissolveStack(id) {
  return commit('stack/dissolve', (list) => {
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return false;
    const up = list[i].parent;
    for (const c of list) if (c.parent === id) c.parent = up;
    list.splice(i, 1);
    return true;
  });
}

/**
 * Delete a stack. `members: true` also deletes its member studios (the last instance of Glissando / Risset /
 * Field stays — the editor needs one) and the stacks inside it; otherwise this is dissolveStack.
 * 스택 삭제. members: true면 멤버 스튜디오와 안쪽 스택도 삭제 (글리산도·리세·필드의 마지막 하나는 남김).
 */
export function deleteStack(id, { members = false } = {}) {
  if (!members) return dissolveStack(id);
  return commit('stack/delete', (list, s) => {
    const gone = new Set();
    const walk = (sid) => { if (gone.has(sid)) return; gone.add(sid); for (const c of list) if (c.parent === sid) walk(c.id); };
    if (!list.some((x) => x.id === id)) return false;
    walk(id);
    const m = s.manager;
    for (const st of list.filter((x) => gone.has(x.id))) {
      for (const instId of st.members) {
        const inst = m.instances.find((i) => i.id === instId);
        if (!inst) continue;
        const same = m.instances.filter((i) => i.studio === inst.studio);
        if (same.length <= 1 && BASE_MANAGER_STUDIOS.includes(inst.studio)) continue;
        if (m.focus[inst.studio] === inst.id) {
          // hand the editor to another instance of the studio, or leave the document in the editor / 에디터를 다른 인스턴스에 넘김
          const next = same.find((i) => i.id !== inst.id);
          if (next) {
            const sp = { ...(s.studioParams || {}) };
            if (inst.studio === 'glissando') {
              const d = next.doc;
              if (d && Array.isArray(d.voices) && d.voices.length) { s.voices = deepClone(d.voices); s.activeVoiceId = d.activeVoiceId || s.voices[0].id; s.selectedVoiceIds = [s.activeVoiceId]; }
              if (d?.params) sp.glissando = deepClone(d.params); else delete sp.glissando;
            } else if (next.doc) sp[inst.studio] = deepClone(next.doc); else delete sp[inst.studio];
            s.studioParams = sp;
            m.focus[inst.studio] = next.id;
          } else delete m.focus[inst.studio];
        }
        m.instances = m.instances.filter((i) => i.id !== inst.id);
      }
    }
    for (let i = list.length - 1; i >= 0; i--) if (gone.has(list[i].id)) list.splice(i, 1);
    return true;
  });
}

/** Put a stack on screen (null = none). View only. / 스택을 화면에 (null = 없음) */
export function openStack(id) {
  const want = id && getStack(id) ? id : null;
  if ((mgr()?.stackView || null) === want) return false;
  dispatch({ type: 'stack/open', history: false, scope: ['manager', 'all'], mutate: (s) => { s.manager.stackView = want; } });
  return true;
}

// ==========================================================================
// Stack links / 스택 연결
// ==========================================================================

/** Where the stack links of a studio's document live. / 문서에서 stackIn이 있는 곳 */
const linkHolder = (studio, doc) => (studio === 'glissando' ? doc?.params : doc);

/** Links a member receives (normalised). / 멤버가 받는 연결 */
export function stackLinksOf(instOrId) {
  const inst = typeof instOrId === 'string' ? getInstance(instOrId) : instOrId;
  if (!inst) return [];
  return normalizeStackIn(linkHolder(inst.studio, getInstanceDoc(inst))?.stackIn, inst.studio);
}

/** Rewrite the stack links of an instance inside a mutate. / mutate 안에서 인스턴스의 연결 목록 바꾸기 */
function editStackIn(s, instId, fn) {
  const m = s.manager;
  const inst = m.instances.find((i) => i.id === instId);
  if (!inst || inst.studio === 'glissando') return false; // Glissando receives lines through Sends, not stack links / 글리산도는 보내기로 받음
  const focused = m.focus[inst.studio] === inst.id;
  const doc = focused ? s.studioParams?.[inst.studio] : inst.doc;
  const cur = normalizeStackIn(doc?.stackIn, inst.studio);
  const next = normalizeStackIn(fn(cur), inst.studio);
  const out = { ...(doc && typeof doc === 'object' ? doc : {}) };
  if (next.length) out.stackIn = next; else delete out.stackIn;
  if (focused) s.studioParams = { ...(s.studioParams || {}), [inst.studio]: out };
  else inst.doc = out;
  return true;
}

/** Every stack link between existing instances: [{ from, to, link }]. / 존재하는 인스턴스 사이의 모든 연결 */
export function allStackEdges() {
  const ids = idSet();
  const out = [];
  for (const inst of listInstances()) for (const link of stackLinksOf(inst)) if (ids.has(link.from)) out.push({ from: link.from, to: inst.id, link });
  return out;
}

/**
 * The picture of a stack's signal flow: members in bake order with their stage, the links between them,
 * links that come from outside the stack, and links that are not followed because they would close a loop.
 * 스택의 시그널 플로우: 굽는 순서의 멤버와 단계, 멤버 사이 연결, 스택 밖에서 오는 연결, 순환이라 따르지 않는 연결.
 */
export function stackFlow(stackId) {
  const st = getStack(stackId);
  if (!st) return null;
  const edges = allStackEdges().filter((e) => e.link.on);
  const off = allStackEdges().filter((e) => !e.link.on && st.members.includes(e.to));
  const inside = edges.filter((e) => st.members.includes(e.from) && st.members.includes(e.to));
  const outside = edges.filter((e) => st.members.includes(e.to) && !st.members.includes(e.from));
  const leaving = edges.filter((e) => st.members.includes(e.from) && !st.members.includes(e.to));
  const { order, stage, edges: ok, loops } = bakeOrder(st.members, st.kind === 'summing' ? inside : []);
  return { stack: st, order, stage, edges: ok, loops, outside, leaving, off };
}

/**
 * Add a link `from` → `to` (the receiver decides what it can do with it: core/stack-config.js STACK_USES).
 * Refused (null) when the receiver has no such use, the sender cannot send it, or the link would close a loop.
 * 연결 추가. 받는 쪽에 그 쓰임이 없거나, 보내는 쪽이 낼 수 없거나, 순환을 닫으면 거부 (null).
 */
export function addStackLink(toId, { from, use, qty = '', amount = 0.5 } = {}) {
  const to = getInstance(toId);
  const src = getInstance(from);
  if (!to || !src || to.id === src.id) return null;
  const u = useOf(to.studio, use);
  if (!u) return null;
  if (u.carry === 'field' && !qtysFor(src.studio).length) return null;
  if (linkLoops(allStackEdges(), src.id, to.id)) return null;
  if (stackLinksOf(to).length >= STACK_LINK_MAX) return null;
  const q = u.carry === 'field' ? (qtysFor(src.studio).includes(qty) ? qty : qtysFor(src.studio)[0]) : '';
  const link = normalizeStackLink({ from: src.id, use: u.id, qty: q, amount, on: true }, to.studio);
  dispatch({ type: 'stack/addLink', history: true, scope: ['manager', 'all'], mutate: (s) => { editStackIn(s, to.id, (links) => [...links, link]); } });
  return link;
}

/** Change a link (use, qty, amount, on). `coalesce` joins slider steps into one undo step. / 연결 변경 */
export function setStackLink(toId, linkId, patch, { coalesce = null } = {}) {
  const to = getInstance(toId);
  if (!to) return false;
  return !!dispatch({
    type: 'stack/setLink',
    history: true,
    coalesceKey: coalesce,
    scope: ['manager', 'all'],
    mutate: (s) => editStackIn(s, toId, (links) => links.map((l) => {
      if (l.id !== linkId) return l;
      const next = { ...l, ...patch };
      const src = s.manager.instances.find((i) => i.id === next.from);
      const u = useOf(to.studio, next.use) || useOf(to.studio, l.use);
      next.use = u.id;
      next.qty = u.carry === 'field' && src ? (qtysFor(src.studio).includes(next.qty) ? next.qty : qtysFor(src.studio)[0] || '') : '';
      return next;
    })),
  })?.result;
}

/** Remove a link. / 연결 삭제 */
export function removeStackLink(toId, linkId) {
  return !!dispatch({ type: 'stack/removeLink', history: true, scope: ['manager', 'all'], mutate: (s) => editStackIn(s, toId, (links) => links.filter((l) => l.id !== linkId)) })?.result;
}

/** Uses the receiver offers for this sender (for the "+ link" menus). / 이 보내는 쪽에 대해 받는 쪽이 제공하는 쓰임 */
export function linkChoices(fromId, toId, { hasLines = () => true } = {}) {
  const from = getInstance(fromId);
  const to = getInstance(toId);
  if (!from || !to || from.id === to.id) return [];
  if (linkLoops(allStackEdges(), from.id, to.id)) return [];
  return usesFor(to.studio).filter((u) => (u.carry === 'field' ? qtysFor(from.studio).length > 0 : hasLines(from.studio)));
}

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('Stack: rules — one stack per instance, folder nesting only, max members, missing members dropped', (a) => {
  const ids = new Set(['a', 'b', 'c', 'd']);
  const out = normalizeStacks([
    { id: 's1', kind: 'summing', members: ['a', 'b', 'zz'] },
    { id: 's2', kind: 'folder', members: ['b', 'c'], parent: 's1' },
    { id: 's3', kind: 'summing', members: ['d'], parent: 's2' },
    { id: 's1', kind: 'folder', members: ['d'] },
    { id: 's4', kind: 'folder', members: [], parent: 's4' },
  ], ids);
  a.equal(out.length, 4, 'duplicate id dropped');
  a.equal(out[0].members.join(), 'a,b', 'missing member dropped');
  a.equal(out[1].members.join(), 'c', 'an instance belongs to one stack only');
  a.equal(out[1].parent, null, 'nothing sits inside a summing stack');
  a.equal(out[2].parent, 's2', 'a summing stack may sit inside a folder');
  a.equal(out[3].parent, null, 'a stack is not its own parent');
  a.equal(out[0].sel, 'a', 'selection falls on a member');
  const many = normalizeStacks([{ id: 'x', members: Array.from({ length: 12 }, (_, i) => `m${i}`) }], new Set(Array.from({ length: 12 }, (_, i) => `m${i}`)));
  a.equal(many[0].members.length, STACK_MAX_MEMBERS, 'member limit');
  a.equal(canNest([{ id: 'f1', kind: 'folder', parent: 'f2' }, { id: 'f2', kind: 'folder', parent: null }], 'f2', 'f1'), false, 'no loop of folders');
});

registerSelfCheck('Stack: bake order follows the links; a loop is refused', (a) => {
  const r = bakeOrder(['a', 'b', 'c'], [{ from: 'c', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'c' }]);
  a.equal(r.order.join(), 'c,a,b', 'receiver after sender');
  a.equal(r.loops.length, 1, 'the edge that closes the loop is left out');
  a.equal(linkLoops([{ from: 'a', to: 'b' }], 'b', 'a'), true, 'b → a would close a loop');
  a.equal(linkLoops([{ from: 'a', to: 'b' }], 'a', 'c'), false, 'a → c is free');
  a.equal(bakeOrder(['a', 'b'], []).order.join(), 'a,b', 'no links: list order');
});

registerSelfCheck('Stack: new (direct / copy), links in the receiving document, dissolve, delete, undo', (a) => {
  withIsolatedState(() => {
    appState.manager = createDefaultManagerState();
    appState.studioParams = {};
    ensureManager();
    resetHistory();
    const field = listInstances().find((i) => i.studio === 'field');
    const n0 = listInstances().length;
    // direct: Field (has a track) + Wave (no track yet → gets one) / 직접: 필드 + 웨이브(트랙 없음 → 생김)
    const st = newStack({ kind: 'summing', members: [{ inst: field.id }, { studio: 'wave' }] });
    a.ok(st && st.members.length === 2, 'two members');
    a.equal(listInstances().length, n0 + 1, 'Wave got its track');
    a.equal(mgr().stackView, st.id, 'the new stack is on screen');
    const wave = listInstances().find((i) => i.studio === 'wave');
    a.equal(stackOf(wave.id)?.id, st.id, 'stackOf');
    // link Wave → Field (refraction), then the reverse is a loop / 웨이브 → 필드, 반대 방향은 순환
    const link = addStackLink(field.id, { from: wave.id, use: 'index', amount: 0.4 });
    a.ok(link && link.qty === 'abs', 'field link takes the sender\'s first quantity');
    a.equal(stackLinksOf(field).length, 1, 'stored in the receiving document');
    a.equal(appState.studioParams.field.stackIn[0].from, wave.id, 'focused member: the editor document');
    a.equal(addStackLink(wave.id, { from: field.id, use: 'medium' }), null, 'loop refused');
    a.equal(addStackLink(field.id, { from: wave.id, use: 'driver' }), null, 'Field has no such use');
    const flow = stackFlow(st.id);
    a.equal(flow.order.join(), `${wave.id},${field.id}`, 'Wave is baked before Field');
    setStackLink(field.id, link.id, { amount: -2, use: 'force' });
    a.equal(stackLinksOf(field)[0].amount, -1, 'amount clamped');
    a.equal(stackLinksOf(field)[0].use, 'force', 'use changed');
    // folder: links are switched off, not removed / 폴더: 연결은 꺼질 뿐
    setStack(st.id, { kind: 'folder' });
    a.equal(stackLinksOf(field)[0].on, false, 'folder switches the links off');
    a.equal(stackFlow(st.id).edges.length, 0, 'nothing acts in a folder');
    setStack(st.id, { kind: 'summing' });
    // copy: the originals stay free / 복사: 원본은 그대로
    const n1 = listInstances().length;
    const st2 = newStack({ kind: 'folder', members: [{ inst: field.id }, { inst: wave.id }], copy: true });
    a.equal(listInstances().length, n1 + 2, 'two copies');
    a.ok(!st2.members.includes(field.id) && !st2.members.includes(wave.id), 'copies are the members');
    a.equal(stackLinksOf(st2.members[0]).length, 0, 'a copy starts without the original\'s links');
    a.equal(undo(), true, 'one undo step');
    a.equal(listInstances().length, n1, 'copies gone');
    a.equal(listStacks().length, 1, 'stack gone');
    // a member of one stack cannot join another / 한 스택의 멤버는 다른 스택에 못 들어감
    const st3 = newStack({ kind: 'folder', members: [{ inst: field.id }] });
    a.equal(st3.members.length, 0, 'already a member elsewhere');
    a.equal(setStack(st.id, { parent: st3.id }), true, 'summing into folder');
    a.equal(getStack(st.id).parent, st3.id, 'nested');
    a.equal(setStack(st3.id, { parent: st.id }) && getStack(st3.id).parent, null, 'nothing inside a summing stack');
    dissolveStack(st3.id);
    a.equal(getStack(st.id).parent, null, 'dissolving a folder moves its stacks up');
    removeStackMember(st.id, wave.id);
    a.equal(getStack(st.id).members.join(), field.id, 'member taken out');
    a.equal(stackLinksOf(field).length, 1, 'the link stays (it now comes from outside)');
    a.equal(stackFlow(st.id).outside.length, 0, 'switched-off links are not edges');
    addStackMember(st.id, { inst: wave.id });
    deleteStack(st.id, { members: true });
    a.equal(listStacks().length, 0, 'stack deleted');
    a.ok(listInstances().some((i) => i.studio === 'field'), 'the last Field stays');
    a.ok(!listInstances().some((i) => i.studio === 'wave'), 'Wave deleted with the stack');
    void captureLiveDoc; void isFocused;
  });
});
