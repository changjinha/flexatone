/**
 * Flexatone — ui/studio-stack.js
 * Layer 4 (ui): **Studio Stacks** on screen (data and rules: core/stack-config.js, actions: core/studio-stack.js).
 * 계층 4 (ui): 화면의 **스튜디오 스택**.
 *
 *   Rail            every stack is one entry at the top of the rail, its members (and the stacks inside a folder)
 *                   indented under it; "New stack" opens the dialog that asks which studios go in and whether
 *                   they are put in themselves or as copies.
 *   Stack View      choosing a stack or one of its members puts the stack on screen: that member is shown in its
 *                   studio's editor (so the toolboxes on the right are that studio's own, live), and on top of them:
 *     · the stack bar (above the module tray): the members to choose from, ▶ for the whole stack, leave;
 *     · the Stack toolbox: name / kind / place, the Signal flow of the stack — members in bake order, their
 *       role (Source = heard, Warp = acts on another member's bake), the links with what they carry and how
 *       strongly — and adding / removing members;
 *     · the Stack monitor: every member on one time × pitch plane (fields as pictures, lines on top), so the
 *       result of an edit in one member is seen in the others as it is made.
 *   레일: 스택마다 항목 하나, 그 밑에 멤버(와 폴더 안의 스택)를 들여 씀. "새 스택"은 어떤 스튜디오를, 직접 또는 복사본으로 넣을지 묻는 창.
 *   스택 보기: 스택이나 멤버를 고르면 그 멤버가 스튜디오 에디터에 표시되고 (오른쪽 툴박스 = 그 스튜디오의 것 그대로),
 *   그 위에 스택 바 · 스택 툴박스(시그널 플로우) · 스택 모니터(모든 멤버를 한 평면에).
 *
 * Read-only toward the studios: the only documents written here are the stacks and the members' stack links.
 */

import { I18N, t } from '../core/i18n.js';
import { appState, subscribe } from '../core/state.js';
import { clamp } from '../core/math-utils.js';
import { midiToNoteName } from '../core/units.js';
import { listInstances, getInstance, getInstanceDoc, focusInstance, isFocused, setInstance, MANAGER_STUDIOS } from '../core/manager-state.js';
import { STACK_KINDS, STACK_MAX_MEMBERS, usesFor, qtysFor, useOf } from '../core/stack-config.js';
import {
  listStacks, getStack, stackOf, viewedStack, newStack, addStackMember, removeStackMember, moveStackMember, setStack, setStackLayer,
  dissolveStack, deleteStack, openStack, stackFlow, stackLinksOf, addStackLink, setStackLink, removeStackLink, linkChoices,
} from '../core/studio-stack.js';
import { StudioRegistry } from '../studios/registry.js';
import { projectStudio } from '../studios/projection.js';
import { isTrajectorySource } from '../studios/trajectory-link.js';
import { portGrid, hasFieldPort } from '../studios/stack-ports.js';
import { stackSig } from '../core/stack-port.js';
import { isLaunched, toggleLaunch, onMixerChange } from '../audio/manager-mixer.js';
import { HELP_DB } from './option-inspector.js';
import { setTrayExtra, syncRackLayout, revealRack } from './rack-layout.js';
import { studioInRail, RAIL_GROUPS } from './shell.js';
import { gridOn } from './monitor-grid.js';

Object.assign(I18N.en, {
  'stack.title': 'Stack',
  'stack.rail.h': 'Stacks',
  'stack.new': 'New stack',
  'stack.kind.summing': 'Summing stack',
  'stack.kind.folder': 'Folder stack',
  'stack.kind.summing.sub': 'The studios act on each other (stack links); the stack shows and plays the result.',
  'stack.kind.folder.sub': 'Only groups studios: they play side by side on one time axis, nothing acts on anything.',
  'stack.dlg.title': 'New stack',
  'stack.dlg.sub': 'Put two or more studios under one stack',
  'stack.dlg.name': 'Name',
  'stack.dlg.pick': 'Studios',
  'stack.dlg.how': 'How they go in',
  'stack.dlg.direct': 'Put these studios in the stack',
  'stack.dlg.direct.sub': 'They leave their place in the rail and are listed under the stack.',
  'stack.dlg.copy': 'Put copies in — the originals stay as they are',
  'stack.dlg.copy.sub': 'Each studio is duplicated; the copy goes into the stack, the original is not touched.',
  'stack.dlg.inside': 'Inside folder',
  'stack.dlg.none': '— none —',
  'stack.dlg.create': 'Create',
  'stack.dlg.cancel': 'Cancel',
  'stack.dlg.taken': (name) => `in ${name} — copy only`,
  'stack.dlg.needOne': 'Tick at least one studio.',
  'stack.made': (name, n) => `${name} made with ${n} studio${n === 1 ? '' : 's'}.`,
  'stack.bar.play': 'Play the whole stack (every member that is heard, on one time axis)',
  'stack.bar.stop': 'Stop the stack',
  'stack.bar.leave': 'Leave the stack view (the stack stays)',
  'stack.bar.member': 'Show this member: its toolboxes are loaded below',
  'stack.bar.tool': 'Stack toolbox: signal flow, members, links',
  'stack.mon.title': 'Stack monitor',
  'stack.mon.empty': 'This stack has no members yet. Add studios in the Stack toolbox.',
  'stack.mon.noLines': 'no lines',
  'stack.util.title': 'Stack',
  'stack.util.name': 'Name of this stack',
  'stack.util.kind': 'Kind',
  'stack.util.inside': 'Inside',
  'stack.util.dissolve': 'Dissolve',
  'stack.util.dissolveTip': 'Remove the stack; its studios and their links stay',
  'stack.util.delete': 'Delete…',
  'stack.util.deleteTip': 'Delete the stack AND its studios (click twice)',
  'stack.util.deleteAsk': 'Click again: stack and studios are deleted',
  'stack.util.flow': 'Signal flow',
  'stack.util.flowSub.summing': 'baked top to bottom — a member comes after every member it receives from',
  'stack.util.flowSub.folder': 'a folder only groups: its studios play side by side',
  'stack.util.heard': 'Heard',
  'stack.util.heardTip': 'Heard in the stack (off = silent; it still acts through its links)',
  'stack.util.show': 'Show',
  'stack.util.showTip': 'Draw this member in the Stack monitor',
  'stack.util.alphaTip': 'Opacity in the Stack monitor',
  'stack.util.up': 'Move up in the list',
  'stack.util.down': 'Move down in the list',
  'stack.util.out': 'Take out of the stack (the studio stays)',
  'stack.util.role.source': 'Source',
  'stack.util.role.warp': 'Warp',
  'stack.util.role.both': 'Source + Warp',
  'stack.util.role.silent': 'Silent',
  'stack.util.roleTip': 'Source = heard · Warp = acts on another member\'s bake through a link',
  'stack.util.noLinks': 'receives nothing',
  'stack.util.from': 'from',
  'stack.util.amount': 'Amount (−1 … 1)',
  'stack.util.linkOn': 'Link on / off',
  'stack.util.linkDel': 'Remove this link',
  'stack.util.addLink': '+ link',
  'stack.util.addLinkTip': 'Let another member act on this one',
  'stack.util.noSender': 'no member can send to this one',
  'stack.util.outside': 'outside the stack',
  'stack.util.gone': 'missing studio',
  'stack.util.loop': (a, b) => `The link ${a} → ${b} would close a loop and is not followed.`,
  'stack.util.leaving': (a, b) => `${a} also acts on ${b}, outside this stack.`,
  'stack.util.add': 'Add studio',
  'stack.util.addCopy': 'as a copy',
  'stack.util.addCopyTip': 'Put a copy in; the original stays as it is',
  'stack.util.addBtn': 'Add',
  'stack.util.full': `A stack holds at most ${STACK_MAX_MEMBERS} studios.`,
  'stack.util.rissetLock': 'Risset in a stack is locked to its baked form: the stack plays and shows what it bakes for its length.',
  'stack.use.index': 'Refraction',
  'stack.use.force': 'Pull (gradient)',
  'stack.use.mask': 'Mask',
  'stack.use.driver': 'Moving sources',
  'stack.use.medium': 'Shared medium (speed)',
  'stack.use.index.tip': 'Paths bend toward where the sender\'s field is large (amount < 0: away) — like a lens',
  'stack.use.force.tip': 'Particles are pulled toward where the sender\'s field is large (amount < 0: pushed away)',
  'stack.use.mask.tip': 'The receiver\'s own layers act only where the sender\'s field is (amount < 0: only where it is not)',
  'stack.use.driver.tip': 'Every line of the sender is a point source that moves along the line',
  'stack.use.medium.tip': 'Waves are slower where the sender\'s field is large: c = c₀ · exp(−amount · 1.5 · field). Second-order waves only',
  'stack.qty.abs': '|u|',
  'stack.qty.u': 'u (signed)',
  'stack.qty.energy': 'energy',
  'stack.qty.index': 'index ln n',
  'stack.qty.lines': 'lines',
});
Object.assign(I18N.ko, {
  'stack.title': '스택',
  'stack.rail.h': '스택',
  'stack.new': '새 스택',
  'stack.kind.summing': '서밍 스택',
  'stack.kind.folder': '폴더 스택',
  'stack.kind.summing.sub': '스튜디오들이 서로 작용합니다 (스택 연결). 스택이 결과를 보여 주고 재생합니다.',
  'stack.kind.folder.sub': '분류만 합니다: 한 시간축에서 나란히 재생되고, 서로 작용하지 않습니다.',
  'stack.dlg.title': '새 스택',
  'stack.dlg.sub': '둘 이상의 스튜디오를 한 스택 밑에 둡니다',
  'stack.dlg.name': '이름',
  'stack.dlg.pick': '스튜디오',
  'stack.dlg.how': '넣는 방식',
  'stack.dlg.direct': '이 스튜디오들을 스택에 넣기',
  'stack.dlg.direct.sub': '레일의 원래 자리에서 빠지고 스택 밑에 나옵니다.',
  'stack.dlg.copy': '복사본을 넣기 — 원본은 그대로',
  'stack.dlg.copy.sub': '스튜디오마다 복제해서 복사본을 스택에 넣고, 원본은 건드리지 않습니다.',
  'stack.dlg.inside': '들어갈 폴더',
  'stack.dlg.none': '— 없음 —',
  'stack.dlg.create': '만들기',
  'stack.dlg.cancel': '취소',
  'stack.dlg.taken': (name) => `${name}의 멤버 — 복사만 가능`,
  'stack.dlg.needOne': '스튜디오를 하나 이상 고르세요.',
  'stack.made': (name, n) => `${name}: 스튜디오 ${n}개로 만들었습니다.`,
  'stack.bar.play': '스택 전체 재생 (들리는 멤버 모두, 한 시간축에서)',
  'stack.bar.stop': '스택 정지',
  'stack.bar.leave': '스택 보기 나가기 (스택은 남음)',
  'stack.bar.member': '이 멤버 보기: 아래에 그 툴박스가 불려 옵니다',
  'stack.bar.tool': '스택 툴박스: 시그널 플로우 · 멤버 · 연결',
  'stack.mon.title': '스택 모니터',
  'stack.mon.empty': '이 스택에는 아직 멤버가 없습니다. 스택 툴박스에서 스튜디오를 추가하세요.',
  'stack.mon.noLines': '선 없음',
  'stack.util.title': '스택',
  'stack.util.name': '이 스택의 이름',
  'stack.util.kind': '종류',
  'stack.util.inside': '상위',
  'stack.util.dissolve': '풀기',
  'stack.util.dissolveTip': '스택을 없앰. 스튜디오와 연결은 남음',
  'stack.util.delete': '삭제…',
  'stack.util.deleteTip': '스택과 그 스튜디오들을 모두 삭제 (두 번 클릭)',
  'stack.util.deleteAsk': '한 번 더: 스택과 스튜디오가 삭제됩니다',
  'stack.util.flow': '시그널 플로우',
  'stack.util.flowSub.summing': '위에서 아래로 굽습니다 — 받는 멤버는 보내는 멤버 뒤',
  'stack.util.flowSub.folder': '폴더는 분류만 합니다: 스튜디오들이 나란히 재생됩니다',
  'stack.util.heard': '들림',
  'stack.util.heardTip': '스택에서 들림 (끄면 무음. 연결을 통한 작용은 계속됨)',
  'stack.util.show': '보이기',
  'stack.util.showTip': '스택 모니터에 이 멤버를 그림',
  'stack.util.alphaTip': '스택 모니터에서의 투명도',
  'stack.util.up': '목록에서 위로',
  'stack.util.down': '목록에서 아래로',
  'stack.util.out': '스택에서 빼기 (스튜디오는 남음)',
  'stack.util.role.source': '소스',
  'stack.util.role.warp': 'Warp',
  'stack.util.role.both': '소스 + Warp',
  'stack.util.role.silent': '무음',
  'stack.util.roleTip': '소스 = 들림 · Warp = 연결을 통해 다른 멤버의 굽기에 작용',
  'stack.util.noLinks': '받는 것 없음',
  'stack.util.from': '보내는 쪽',
  'stack.util.amount': '세기 (−1 … 1)',
  'stack.util.linkOn': '연결 켜기 / 끄기',
  'stack.util.linkDel': '이 연결 삭제',
  'stack.util.addLink': '+ 연결',
  'stack.util.addLinkTip': '다른 멤버가 이 멤버에 작용하게 함',
  'stack.util.noSender': '이 멤버로 보낼 수 있는 멤버가 없습니다',
  'stack.util.outside': '스택 밖',
  'stack.util.gone': '없는 스튜디오',
  'stack.util.loop': (a, b) => `연결 ${a} → ${b}는 순환을 닫으므로 따르지 않습니다.`,
  'stack.util.leaving': (a, b) => `${a}는 이 스택 밖의 ${b}에도 작용합니다.`,
  'stack.util.add': '스튜디오 추가',
  'stack.util.addCopy': '복사본으로',
  'stack.util.addCopyTip': '복사본을 넣음. 원본은 그대로',
  'stack.util.addBtn': '추가',
  'stack.util.full': `스택에는 스튜디오를 최대 ${STACK_MAX_MEMBERS}개까지 넣을 수 있습니다.`,
  'stack.util.rissetLock': '스택 안의 리세는 구운 형태로 잠깁니다: 스택은 그 길이만큼 구운 것을 재생하고 보여 줍니다.',
  'stack.use.index': '굴절',
  'stack.use.force': '끌림 (기울기)',
  'stack.use.mask': '마스크',
  'stack.use.driver': '움직이는 음원',
  'stack.use.medium': '공유 매질 (속도)',
  'stack.use.index.tip': '보내는 쪽의 장이 큰 쪽으로 경로가 휨 (음수: 반대쪽) — 렌즈처럼',
  'stack.use.force.tip': '보내는 쪽의 장이 큰 쪽으로 입자가 끌림 (음수: 밀림)',
  'stack.use.mask.tip': '받는 쪽 자신의 레이어가 보내는 쪽의 장이 있는 곳에서만 작용 (음수: 없는 곳에서만)',
  'stack.use.driver.tip': '보내는 쪽의 선마다 그 선을 따라 움직이는 점 파원',
  'stack.use.medium.tip': '보내는 쪽의 장이 큰 곳에서 파동이 느려짐: c = c₀ · exp(−세기 · 1.5 · 장). 2계 파동만',
  'stack.qty.abs': '|u|',
  'stack.qty.u': 'u (부호 있음)',
  'stack.qty.energy': '에너지',
  'stack.qty.index': '굴절률 ln n',
  'stack.qty.lines': '선',
});

HELP_DB['app.stack'] = {
  en: {
    title: 'Studio Stack',
    summary: 'A stack puts two or more studios under one entry, like a track stack in a DAW. A Folder stack only groups them; a Summing stack lets them act on each other and shows and plays the result.',
    detail: 'New stack (in the rail) asks which studios go in and whether they go in themselves or as copies. Choosing the stack or a member opens the stack view: the chosen member is shown in its own studio, so the toolboxes on the right are that studio\'s — every edit is the studio\'s edit. Above them: the stack bar (choose a member, ▶ the whole stack, leave), the Stack toolbox and the Stack monitor.\n\nSumming stack — a member is a Source (heard), a Warp (it acts on another member through a stack link) or both. A link is a Warp that acts on the BAKE: Wave → Field can be Refraction (paths bend toward the wave), Pull (particles are drawn to it) or Mask (Field\'s layers act only where the wave is); Field → Wave can be Moving sources (every particle line radiates) or Shared medium (the wave is slower where Field\'s lenses are). The Signal flow lists the members in the order they are baked; a link that would close a loop is refused.\n\nFolder stack — nothing acts; ▶ plays the members side by side from 0 s. A summing stack may sit inside a folder; nothing sits inside a summing stack. A studio belongs to one stack.\n\nRisset in a stack is locked to its baked form.',
    formula: 'refraction: ln n = amount · 1.5 · field    pull: F = amount · 0.12 · ∇field    medium: c = c₀ · exp(−amount · 1.5 · field)',
  },
  ko: {
    title: '스튜디오 스택',
    summary: '둘 이상의 스튜디오를 한 항목 밑에 둡니다 (DAW의 트랙 스택처럼). 폴더 스택은 분류만 하고, 서밍 스택은 스튜디오들이 서로 작용하게 하며 그 결과를 보여 주고 재생합니다.',
    detail: '레일의 새 스택은 어떤 스튜디오를 넣을지, 직접 넣을지 복사본으로 넣을지를 묻습니다. 스택이나 멤버를 고르면 스택 보기가 열립니다: 고른 멤버가 그 스튜디오에 표시되므로 오른쪽 툴박스는 그 스튜디오의 것 그대로이고, 모든 편집이 그 스튜디오의 편집입니다. 그 위에 스택 바(멤버 선택, 스택 전체 ▶, 나가기), 스택 툴박스, 스택 모니터가 놓입니다.\n\n서밍 스택 — 멤버는 소스(들림), Warp(스택 연결로 다른 멤버에 작용), 또는 둘 다입니다. 연결은 **굽기에 작용하는 Warp**입니다: 웨이브 → 필드는 굴절(경로가 파동 쪽으로 휨) · 끌림(입자가 끌려감) · 마스크(필드 레이어가 파동이 있는 곳에서만 작용), 필드 → 웨이브는 움직이는 음원(입자 선마다 파를 냄) · 공유 매질(필드의 렌즈가 있는 곳에서 파동이 느려짐). 시그널 플로우는 멤버를 굽는 순서로 보여 주며, 순환을 닫는 연결은 거부됩니다.\n\n폴더 스택 — 작용 없음. ▶는 멤버들을 0초부터 나란히 재생합니다. 서밍 스택은 폴더 안에 들어갈 수 있고, 서밍 스택 안에는 아무것도 들어가지 않습니다. 스튜디오는 한 스택에만 속합니다.\n\n스택 안의 리세는 구운 형태로 잠깁니다.',
    formula: '굴절: ln n = 세기 · 1.5 · 장    끌림: F = 세기 · 0.12 · ∇장    매질: c = c₀ · exp(−세기 · 1.5 · 장)',
  },
};
HELP_DB['app.stackMonitor'] = {
  en: { title: 'Stack monitor', summary: 'Every member of the stack on one time × pitch plane: fields as pictures (Wave\'s field, Field\'s lenses), lines on top, each in its track colour.', detail: 'The chosen member is drawn stronger. Show / opacity per member are in the Stack toolbox. The picture follows every edit of every member, so the effect of one studio on another is seen while it is made. ▶ plays the whole stack. View only — edit in the member\'s own monitors below.', formula: '' },
  ko: { title: '스택 모니터', summary: '스택의 모든 멤버를 한 시간 × 음고 평면에: 장은 그림으로 (웨이브의 장, 필드의 렌즈), 선은 그 위에, 각자의 트랙 색으로.', detail: '고른 멤버는 더 진하게 그립니다. 멤버별 보이기·투명도는 스택 툴박스에 있습니다. 어느 멤버를 편집하든 그림이 따라오므로, 한 스튜디오가 다른 스튜디오에 주는 효과를 만드는 동안 볼 수 있습니다. ▶는 스택 전체를 재생합니다. 보기 전용 — 편집은 아래의 멤버 모니터에서 합니다.', formula: '' },
};

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const FIELD = 'bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200';
let toast = () => {};

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tabOf = (studio) => document.querySelector(`#studioTabs > [data-studio="${studio}"]`);
const iconOf = (studio) => tabOf(studio)?.querySelector('svg')?.cloneNode(true) || null;
const kindGlyph = (kind) => (kind === 'folder' ? '▤' : 'Σ');
const managerOpen = () => !!appState.manager?.open;

/** Is the stack view really on screen: a stack is chosen and the studio on screen shows one of its members. */
function shownStack() {
  if (managerOpen()) return null;
  const st = viewedStack();
  if (!st) return null;
  const studio = StudioRegistry.resolveStudioId();
  const member = st.members.map(getInstance).find((i) => i && i.studio === studio && isFocused(i));
  return member || !st.members.length ? { stack: st, member: member || null } : null;
}

/** Show a member of a stack: the stack view opens and the member is put in its studio's editor. / 멤버 보기 */
export function enterStackMember(stackId, instId) {
  const st = getStack(stackId);
  const inst = getInstance(instId);
  if (!st || !inst || !st.members.includes(inst.id)) return false;
  focusInstance(inst.id);
  setStack(st.id, { sel: inst.id });
  openStack(st.id);
  if (managerOpen() || StudioRegistry.resolveStudioId() !== inst.studio) tabOf(inst.studio)?.click();
  syncRackLayout();
  return true;
}

/** Open a stack: its chosen member (or the first). An empty stack opens on the studio that is on screen. */
export function enterStack(stackId) {
  const st = getStack(stackId);
  if (!st) return false;
  if (st.members.length) return enterStackMember(st.id, st.sel && st.members.includes(st.sel) ? st.sel : st.members[0]);
  openStack(st.id);
  if (managerOpen()) tabOf(StudioRegistry.resolveStudioId())?.click();
  syncRackLayout();
  return true;
}

// ==========================================================================
// Rail / 레일
// ==========================================================================

let railSig = '';

function ensureRailNodes() {
  const rail = document.getElementById('studioTabs');
  if (!rail) return null;
  let box = document.getElementById('railStacks');
  if (!box) {
    box = mk('div', 'fx-rail-stacks');
    box.id = 'railStacks';
    box.dataset.help = 'app.stack';
    rail.prepend(box);
    box.addEventListener('click', (e) => {
      const fold = e.target.closest('[data-stack-fold]');
      if (fold) { e.stopPropagation(); const st = getStack(fold.dataset.stackFold); if (st) setStack(st.id, { fold: !st.fold }); return; }
      const mem = e.target.closest('[data-stack-member]');
      if (mem) { enterStackMember(mem.dataset.stack, mem.dataset.stackMember); return; }
      const row = e.target.closest('[data-stack-row]');
      if (row) enterStack(row.dataset.stackRow);
    });
    // any other studio / the Manager chosen by hand: the stack view is left / 다른 스튜디오·매니저를 직접 고르면 스택 보기에서 나감
    rail.addEventListener('click', (e) => {
      if (!e.isTrusted || e.target.closest('#railStacks')) return;
      if (e.target.closest('[data-studio], [data-inst], #btnManager')) openStack(null);
    }, true);
  }
  let btn = document.getElementById('btnNewStack');
  if (!btn) {
    btn = mk('button', 'studio-tab fx-rail-add fx-rail-del');
    btn.type = 'button';
    btn.id = 'btnNewStack';
    btn.dataset.help = 'app.stack';
    btn.innerHTML = '<svg width="22" height="12" viewBox="0 0 22 12" fill="none" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2h16M6 6h13M6 10h13"/></svg><span></span>';
    (document.getElementById('railRenList') || document.getElementById('btnRenStudio'))?.after(btn);
    btn.addEventListener('click', () => openNewStackDialog());
  }
  btn.querySelector('span').textContent = t('stack.new');
  return box;
}

function renderRail() {
  const box = ensureRailNodes();
  if (!box) return;
  const stacks = listStacks();
  const shown = shownStack();
  const sig = `${appState.lang}|${shown ? `${shown.stack.id}:${shown.member?.id}` : ''}|${JSON.stringify(stacks.map((s) => [s.id, s.kind, s.name, s.parent, s.fold, s.members.map((m) => `${m}:${getInstance(m)?.name}`)]))}`;
  if (sig === railSig) return;
  railSig = sig;
  box.textContent = '';
  if (!stacks.length) return;
  box.append(mk('span', 'fx-rail-h', t('stack.rail.h')));
  const draw = (st, depth) => {
    const row = mk('button', `studio-tab fx-rail-stack${shown?.stack.id === st.id ? ' is-open' : ''}`);
    row.type = 'button';
    row.dataset.stackRow = st.id;
    row.style.paddingLeft = `${12 + depth * 12}px`;
    row.title = `${t(`stack.kind.${st.kind}`)} — ${st.name}`;
    const caret = mk('span', 'fx-rail-caret', st.fold ? '▸' : '▾');
    caret.dataset.stackFold = st.id;
    const label = mk('span', '', `${kindGlyph(st.kind)} ${st.name}`);
    row.append(caret, label);
    box.append(row);
    if (st.fold) return;
    for (const id of st.members) {
      const inst = getInstance(id);
      if (!inst) continue;
      const m = mk('button', `studio-tab fx-rail-inst fx-rail-member${shown?.stack.id === st.id && shown.member?.id === id ? ' is-active' : ''}`);
      m.type = 'button';
      m.dataset.stack = st.id;
      m.dataset.stackMember = id;
      m.style.paddingLeft = `${24 + depth * 12}px`;
      m.title = `${t(`studio.${inst.studio}`)} — ${inst.name}`;
      const icon = iconOf(inst.studio);
      if (icon) m.append(icon);
      m.append(mk('span', '', inst.name));
      box.append(m);
    }
    for (const c of stacks.filter((x) => x.parent === st.id)) draw(c, depth + 1);
  };
  for (const st of stacks.filter((x) => !x.parent)) draw(st, 0);
}

// ==========================================================================
// New stack dialog / 새 스택 창
// ==========================================================================

/** What can be put into a stack: every rail entry, one per instance. / 스택에 넣을 수 있는 것 */
function railEntries() {
  const out = [];
  for (const [, ids] of RAIL_GROUPS) for (const studio of ids) {
    if (studio === 'manager' || !MANAGER_STUDIOS.includes(studio) || !studioInRail(studio)) continue;
    const mine = listInstances().filter((i) => i.studio === studio && !i.take?.on);
    if (mine.length) for (const i of mine) out.push({ key: `i:${i.id}`, ref: { inst: i.id }, studio, name: i.name, stack: stackOf(i.id) });
    else out.push({ key: `s:${studio}`, ref: { studio }, studio, name: t(`studio.${studio}`), stack: null });
  }
  return out;
}

let dlg = null;
export function openNewStackDialog({ kind = 'summing' } = {}) {
  if (dlg) { dlg.focus(); return; }
  const state = { kind, copy: false, picked: new Set(), name: '', parent: '' };
  dlg = mk('div', 'mgr-vid-backdrop fx-stack-dlg');
  dlg.tabIndex = -1;
  const close = () => { dlg?.remove(); dlg = null; };
  const render = () => {
    const entries = railEntries();
    const folders = listStacks().filter((s) => s.kind === 'folder');
    dlg.innerHTML = `
      <div class="mgr-vid" role="dialog" aria-label="${esc(t('stack.dlg.title'))}" style="width:min(560px,100%)">
        <div class="mgr-vid-head"><b>${esc(t('stack.dlg.title'))}</b><span class="mgr-muted">${esc(t('stack.dlg.sub'))}</span><span style="flex:1"></span><button class="mgr-btn" data-a="close">✕</button></div>
        <div class="fx-stack-dlg-body">
          <div class="fx-stack-dlg-kinds">
            ${STACK_KINDS.slice().reverse().map((k) => `<label class="fx-stack-opt${state.kind === k ? ' on' : ''}"><input type="radio" name="stkKind" value="${k}"${state.kind === k ? ' checked' : ''}><span><b>${kindGlyph(k)} ${esc(t(`stack.kind.${k}`))}</b><i>${esc(t(`stack.kind.${k}.sub`))}</i></span></label>`).join('')}
          </div>
          <label class="fx-stack-line"><span>${esc(t('stack.dlg.name'))}</span><input type="text" maxlength="40" data-a="name" value="${esc(state.name)}" placeholder="${esc(t(`stack.short.${state.kind}`))} …"></label>
          <div class="fx-stack-h">${esc(t('stack.dlg.pick'))}</div>
          <div class="fx-stack-list">
            ${entries.map((en) => {
              const blocked = !!en.stack && !state.copy;
              if (blocked) state.picked.delete(en.key);
              return `<label class="fx-stack-pick${blocked ? ' is-off' : ''}"><input type="checkbox" data-pick="${esc(en.key)}"${state.picked.has(en.key) ? ' checked' : ''}${blocked ? ' disabled' : ''}><span>${esc(en.name)}</span><i>${esc(t(`studio.${en.studio}`))}${en.stack ? ` · ${esc(t('stack.dlg.taken', en.stack.name))}` : ''}</i></label>`;
            }).join('')}
          </div>
          <div class="fx-stack-h">${esc(t('stack.dlg.how'))}</div>
          <div class="fx-stack-dlg-kinds">
            ${[false, true].map((c) => `<label class="fx-stack-opt${state.copy === c ? ' on' : ''}"><input type="radio" name="stkCopy" value="${c ? 1 : 0}"${state.copy === c ? ' checked' : ''}><span><b>${esc(t(c ? 'stack.dlg.copy' : 'stack.dlg.direct'))}</b><i>${esc(t(c ? 'stack.dlg.copy.sub' : 'stack.dlg.direct.sub'))}</i></span></label>`).join('')}
          </div>
          ${folders.length ? `<label class="fx-stack-line"><span>${esc(t('stack.dlg.inside'))}</span><select data-a="parent"><option value="">${esc(t('stack.dlg.none'))}</option>${folders.map((f) => `<option value="${esc(f.id)}"${state.parent === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
        </div>
        <div class="mgr-vid-foot"><span class="mgr-muted" data-a="status"></span><span style="flex:1"></span><button class="mgr-btn" data-a="cancel">${esc(t('stack.dlg.cancel'))}</button><button class="mgr-btn play" data-a="create">${esc(t('stack.dlg.create'))}</button></div>
      </div>`;
  };
  dlg.addEventListener('change', (e) => {
    const el = e.target;
    if (el.name === 'stkKind') { state.kind = el.value; render(); }
    else if (el.name === 'stkCopy') { state.copy = el.value === '1'; render(); }
    else if (el.dataset.pick) { if (el.checked) state.picked.add(el.dataset.pick); else state.picked.delete(el.dataset.pick); }
    else if (el.dataset.a === 'parent') state.parent = el.value;
  });
  dlg.addEventListener('input', (e) => { if (e.target.dataset.a === 'name') state.name = e.target.value; });
  dlg.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  dlg.addEventListener('keyup', (e) => e.stopPropagation());
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) { close(); return; }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'close' || a === 'cancel') close();
    if (a !== 'create') return;
    const entries = railEntries().filter((en) => state.picked.has(en.key));
    if (!entries.length && state.kind === 'summing') { dlg.querySelector('[data-a="status"]').textContent = t('stack.dlg.needOne'); return; }
    const st = newStack({ kind: state.kind, name: state.name, members: entries.map((en) => en.ref), copy: state.copy, parent: state.parent || null });
    close();
    if (!st) return;
    toast(t('stack.made', st.name, st.members.length));
    enterStack(st.id);
  });
  document.body.appendChild(dlg);
  render();
  dlg.focus();
}

// ==========================================================================
// Stack bar (above the module tray) / 스택 바 (모듈 트레이 위)
// ==========================================================================

const playable = (inst) => !!inst && !inst.warp?.on;
const pendingPlay = new Map(); // stack id → promise of the members still starting / 시작 중인 멤버
function stackPlaying(st) {
  return pendingPlay.has(st.id) || st.members.some((id) => isLaunched(id));
}
/** ▶ of a stack: launch every member that is heard, together; again = stop them. / 스택 ▶: 들리는 멤버를 함께 시작, 다시 누르면 정지 */
export async function toggleStackPlay(stackId) {
  const st = getStack(stackId);
  if (!st) return false;
  const members = () => (getStack(stackId)?.members || []).map(getInstance).filter(playable);
  if (stackPlaying(st)) {
    // a member that is still rendering would start after the stop: wait for it first / 렌더 중인 멤버가 정지 뒤에 시작되지 않게 먼저 기다림
    try { await pendingPlay.get(stackId); } catch { /* stop anyway */ }
    for (const i of members()) if (isLaunched(i.id)) await toggleLaunch(i.id);
    return false;
  }
  const run = Promise.all(members().filter((i) => !i.mute).map((i) => toggleLaunch(i.id)));
  pendingPlay.set(stackId, run);
  try { await run; } finally { if (pendingPlay.get(stackId) === run) pendingPlay.delete(stackId); }
  return true;
}

function trayExtra() {
  const shown = shownStack();
  if (!shown) return null;
  const st = shown.stack;
  const playing = stackPlaying(st);
  const sig = `stk|${appState.lang}|${st.id}|${st.kind}|${st.name}|${shown.member?.id}|${playing ? 1 : 0}|${st.members.map((m) => `${m}:${getInstance(m)?.name}:${getInstance(m)?.mute ? 1 : 0}`).join(',')}`;
  return {
    sig,
    rows: () => {
      const row = mk('div', 'fx-tray-row fx-stack-bar');
      row.dataset.help = 'app.stack';
      const name = mk('button', 'fx-nav-chip fx-stack-name', `${kindGlyph(st.kind)} ${st.name}`);
      name.type = 'button';
      name.title = t('stack.bar.tool');
      name.addEventListener('click', () => revealRack(document.querySelector('[data-rack="stack-util"]')));
      const chips = mk('span', 'fx-tray-chips');
      for (const id of st.members) {
        const inst = getInstance(id);
        if (!inst) continue;
        const b = mk('button', `fx-nav-chip fx-stack-chip${shown.member?.id === id ? ' is-on' : ''}${inst.mute ? ' is-muted' : ''}`);
        b.type = 'button';
        b.title = `${t('stack.bar.member')} — ${t(`studio.${inst.studio}`)}`;
        b.style.setProperty('--fx-stack-c', inst.color || '#888');
        const icon = iconOf(inst.studio);
        if (icon) b.append(icon);
        b.append(mk('span', '', inst.name));
        b.addEventListener('click', () => enterStackMember(st.id, id));
        chips.append(b);
      }
      const play = mk('button', `fx-tray-btn${playing ? ' is-on' : ''}`, playing ? '■' : '▶');
      play.type = 'button';
      play.title = t(playing ? 'stack.bar.stop' : 'stack.bar.play');
      play.addEventListener('click', () => { toggleStackPlay(st.id).then(() => syncRackLayout()); });
      const leave = mk('button', 'fx-tray-btn', '✕');
      leave.type = 'button';
      leave.title = t('stack.bar.leave');
      leave.addEventListener('click', () => { openStack(null); syncRackLayout(); });
      row.append(name, chips, mk('span', 'flex-1'), play, leave);
      return [row];
    },
  };
}

// ==========================================================================
// Stack toolbox / 스택 툴박스
// ==========================================================================

let util = null;
let utilSig = '';
let armedDelete = false;
let addCopy = false;

function buildUtil() {
  const s = mk('section', SECTION);
  Object.assign(s.dataset, { rack: 'stack-util', toolCat: 'top', help: 'app.stack' });
  const h = mk('div', 'flex flex-wrap items-center gap-2');
  const name = mk('span', 'text-xs font-bold uppercase tracking-wider text-amber-300', t('stack.util.title'));
  name.dataset.help = 'app.stack';
  h.append(name);
  const body = mk('div', 'fx-stack-util flex flex-col gap-2');
  body.dataset.stackBody = '1';
  s.append(h, body);
  s.addEventListener('change', onUtilChange);
  s.addEventListener('input', onUtilInput);
  s.addEventListener('click', onUtilClick);
  return s;
}

const nameOf = (id) => getInstance(id)?.name || t('stack.util.gone');
const carryLabel = (studio, link) => {
  const u = useOf(studio, link.use);
  return u?.carry === 'field' ? t(`stack.qty.${link.qty || 'abs'}`) : t('stack.qty.lines');
};

function utilHtml(st) {
  const flow = stackFlow(st.id);
  const folders = listStacks().filter((x) => x.kind === 'folder' && x.id !== st.id);
  const senders = new Set([...flow.edges, ...flow.outside, ...flow.leaving].map((e) => e.from));
  const rows = flow.order.map((id) => {
    const inst = getInstance(id);
    if (!inst) return '';
    const layer = st.layers[id] || { show: true, alpha: 1 };
    const acts = st.kind === 'summing' && senders.has(id);
    const role = acts ? (inst.mute ? 'warp' : 'both') : inst.mute ? 'silent' : 'source';
    const links = st.kind === 'summing' ? stackLinksOf(inst) : [];
    const cand = st.kind === 'summing' && usesFor(inst.studio).length ? st.members.filter((m) => m !== id && linkChoices(m, id, { hasLines: isTrajectorySource }).length) : [];
    const linkRows = links.map((l) => {
      const src = getInstance(l.from);
      const inside = st.members.includes(l.from);
      const uses = usesFor(inst.studio).filter((u) => (u.carry === 'field' ? src && qtysFor(src.studio).length : src && isTrajectorySource(src.studio)) || u.id === l.use);
      const u = useOf(inst.studio, l.use);
      const qtys = u?.carry === 'field' && src ? qtysFor(src.studio) : [];
      return `<div class="fx-stack-link${l.on ? '' : ' is-off'}" data-to="${esc(id)}" data-link="${esc(l.id)}">
        <span class="fx-stack-arrow">←</span>
        <span class="fx-stack-src" title="${esc(t('stack.util.from'))}">${esc(nameOf(l.from))}${inside ? '' : ` <i>(${esc(t(src ? 'stack.util.outside' : 'stack.util.gone'))})</i>`}</span>
        <select class="${FIELD}" data-a="use" title="${esc(t(`stack.use.${l.use}.tip`))}">${uses.map((x) => `<option value="${x.id}"${x.id === l.use ? ' selected' : ''}>${esc(t(`stack.use.${x.id}`))}</option>`).join('')}</select>
        ${qtys.length > 1 ? `<select class="${FIELD}" data-a="qty">${qtys.map((q) => `<option value="${q}"${q === l.qty ? ' selected' : ''}>${esc(t(`stack.qty.${q}`))}</option>`).join('')}</select>` : `<span class="fx-stack-qty">${esc(carryLabel(inst.studio, l))}</span>`}
        <input type="range" min="-1" max="1" step="0.01" value="${l.amount}" data-a="amount" title="${esc(t('stack.util.amount'))}">
        <span class="fx-stack-val" data-val>${l.amount.toFixed(2)}</span>
        <label title="${esc(t('stack.util.linkOn'))}"><input type="checkbox" data-a="on"${l.on ? ' checked' : ''}></label>
        <button type="button" class="fx-tray-btn" data-a="delLink" title="${esc(t('stack.util.linkDel'))}">×</button>
      </div>`;
    }).join('');
    const addLink = st.kind !== 'summing' || !usesFor(inst.studio).length ? '' : cand.length
      ? `<div class="fx-stack-addlink" data-to="${esc(id)}"><select class="${FIELD}" data-a="linkFrom">${cand.map((m) => `<option value="${esc(m)}">${esc(nameOf(m))}</option>`).join('')}</select><button type="button" class="fx-tray-btn" data-a="addLink" title="${esc(t('stack.util.addLinkTip'))}">${esc(t('stack.util.addLink'))}</button></div>`
      : links.length ? '' : `<div class="fx-stack-note">${esc(t('stack.util.noSender'))}</div>`;
    return `<div class="fx-stack-member${st.sel === id ? ' is-sel' : ''}" data-member="${esc(id)}">
      <div class="fx-stack-mrow">
        <span class="fx-stack-stage">${st.kind === 'summing' ? flow.stage.get(id) + 1 : '·'}</span>
        <button type="button" class="fx-tray-btn" data-a="up" title="${esc(t('stack.util.up'))}">▲</button>
        <button type="button" class="fx-tray-btn" data-a="down" title="${esc(t('stack.util.down'))}">▼</button>
        <span class="fx-stack-dot" style="background:${esc(inst.color || '#888')}"></span>
        <button type="button" class="fx-stack-mname" data-a="enter" title="${esc(t('stack.bar.member'))}">${esc(inst.name)} <i>${esc(t(`studio.${inst.studio}`))}</i></button>
        <span class="fx-stack-role fx-stack-role-${role}" title="${esc(t('stack.util.roleTip'))}">${esc(t(`stack.util.role.${role}`))}</span>
        <span style="flex:1"></span>
        <label title="${esc(t('stack.util.heardTip'))}"><input type="checkbox" data-a="heard"${inst.mute ? '' : ' checked'}> ${esc(t('stack.util.heard'))}</label>
        <label title="${esc(t('stack.util.showTip'))}"><input type="checkbox" data-a="show"${layer.show ? ' checked' : ''}> ${esc(t('stack.util.show'))}</label>
        <input type="range" min="0.05" max="1" step="0.05" value="${layer.alpha}" data-a="alpha" title="${esc(t('stack.util.alphaTip'))}" style="width:56px">
        <button type="button" class="fx-tray-btn" data-a="out" title="${esc(t('stack.util.out'))}">×</button>
      </div>
      ${st.kind === 'summing' ? `<div class="fx-stack-links">${linkRows || (usesFor(inst.studio).length ? `<div class="fx-stack-note">${esc(t('stack.util.noLinks'))}</div>` : '')}${addLink}</div>` : ''}
      ${inst.studio === 'risset' ? `<div class="fx-stack-note">${esc(t('stack.util.rissetLock'))}</div>` : ''}
    </div>`;
  }).join('');
  const notes = [
    ...flow.loops.map((e) => t('stack.util.loop', nameOf(e.from), nameOf(e.to))),
    ...flow.leaving.map((e) => t('stack.util.leaving', nameOf(e.from), nameOf(e.to))),
  ];
  const free = railEntries().filter((en) => addCopy || !en.stack);
  return `
    <div class="fx-stack-headrow">
      <input type="text" class="${FIELD}" data-a="name" maxlength="40" value="${esc(st.name)}" title="${esc(t('stack.util.name'))}" style="width:9rem">
      <label>${esc(t('stack.util.kind'))} <select class="${FIELD}" data-a="kind">${STACK_KINDS.map((k) => `<option value="${k}"${k === st.kind ? ' selected' : ''}>${esc(t(`stack.kind.${k}`))}</option>`).join('')}</select></label>
      ${folders.length ? `<label>${esc(t('stack.util.inside'))} <select class="${FIELD}" data-a="parent"><option value="">${esc(t('stack.dlg.none'))}</option>${folders.map((f) => `<option value="${esc(f.id)}"${st.parent === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
      <span style="flex:1"></span>
      <button type="button" class="fx-tray-btn" data-a="dissolve" title="${esc(t('stack.util.dissolveTip'))}">${esc(t('stack.util.dissolve'))}</button>
      <button type="button" class="fx-tray-btn${armedDelete ? ' is-on' : ''}" data-a="delete" title="${esc(t('stack.util.deleteTip'))}">${esc(t(armedDelete ? 'stack.util.deleteAsk' : 'stack.util.delete'))}</button>
    </div>
    <div class="fx-stack-h">${esc(t('stack.util.flow'))} <i>${esc(t(`stack.util.flowSub.${st.kind}`))}</i></div>
    <div class="fx-stack-members">${rows || `<div class="fx-stack-note">${esc(t('stack.mon.empty'))}</div>`}</div>
    ${notes.map((n) => `<div class="fx-stack-note fx-stack-warn">${esc(n)}</div>`).join('')}
    <div class="fx-stack-addrow">
      <span>${esc(t('stack.util.add'))}</span>
      ${st.members.length >= STACK_MAX_MEMBERS ? `<span class="fx-stack-note">${esc(t('stack.util.full'))}</span>` : `
      <select class="${FIELD}" data-a="addWhat">${free.map((en) => `<option value="${esc(en.key)}">${esc(en.name)}${en.stack ? ` (${esc(en.stack.name)})` : ''}</option>`).join('')}</select>
      <label title="${esc(t('stack.util.addCopyTip'))}"><input type="checkbox" data-a="addCopy"${addCopy ? ' checked' : ''}> ${esc(t('stack.util.addCopy'))}</label>
      <button type="button" class="fx-tray-btn" data-a="addMember"${free.length ? '' : ' disabled'}>${esc(t('stack.util.addBtn'))}</button>`}
    </div>`;
}

function renderUtil(st) {
  const body = util.querySelector('[data-stack-body]');
  const flow = stackFlow(st.id);
  const sig = `${appState.lang}|${armedDelete}|${addCopy}|${JSON.stringify(st)}|${JSON.stringify(st.members.map((m) => { const i = getInstance(m); return [i?.name, i?.mute, i?.color, stackLinksOf(m)]; }))}|${flow.order.join()}|${flow.loops.length}|${listStacks().length}|${railEntries().map((e) => `${e.key}${e.stack?.id || ''}`).join()}`;
  if (sig === utilSig) return;
  // a slider being dragged or a field being typed in keeps its node: the rebuild waits / 조작 중인 슬라이더·입력칸은 유지
  const act = document.activeElement;
  if (act && body.contains(act) && (act.type === 'range' || act.type === 'text') && utilSig) { if (act.type === 'range') return; if (act.dataset.a === 'name') return; }
  utilSig = sig;
  body.innerHTML = utilHtml(st);
}

const memberOf = (el) => el.closest('[data-member]')?.dataset.member || null;
const linkOf = (el) => { const n = el.closest('[data-link]'); return n ? { to: n.dataset.to, id: n.dataset.link } : null; };

function onUtilInput(e) {
  const el = e.target;
  const st = viewedStack();
  if (!st) return;
  if (el.dataset.a === 'amount') { const v = el.parentElement.querySelector('[data-val]'); if (v) v.textContent = Number(el.value).toFixed(2); }
  else if (el.dataset.a === 'alpha') setStackLayer(st.id, memberOf(el), { alpha: clamp(Number(el.value), 0.05, 1) });
}

function onUtilChange(e) {
  const el = e.target;
  const st = viewedStack();
  if (!st) return;
  const a = el.dataset.a;
  const lk = linkOf(el);
  if (a === 'name') { setStack(st.id, { name: el.value }); el.blur(); }
  else if (a === 'kind') setStack(st.id, { kind: el.value });
  else if (a === 'parent') setStack(st.id, { parent: el.value || null });
  else if (a === 'heard') setInstance(memberOf(el), { mute: !el.checked });
  else if (a === 'show') setStackLayer(st.id, memberOf(el), { show: el.checked });
  else if (a === 'addCopy') { addCopy = el.checked; utilSig = ''; }
  else if (lk && a === 'amount') { setStackLink(lk.to, lk.id, { amount: Number(el.value) }); el.blur(); }
  else if (lk && a === 'use') setStackLink(lk.to, lk.id, { use: el.value });
  else if (lk && a === 'qty') setStackLink(lk.to, lk.id, { qty: el.value });
  else if (lk && a === 'on') setStackLink(lk.to, lk.id, { on: el.checked });
  utilSig = utilSig && a === 'alpha' ? utilSig : '';
}

function onUtilClick(e) {
  const btn = e.target.closest('button[data-a]');
  if (!btn) return;
  const st = viewedStack();
  if (!st) return;
  const a = btn.dataset.a;
  const id = memberOf(btn);
  if (a !== 'delete') armedDelete = false;
  if (a === 'up') moveStackMember(st.id, id, -1);
  else if (a === 'down') moveStackMember(st.id, id, 1);
  else if (a === 'enter') enterStackMember(st.id, id);
  else if (a === 'out') {
    removeStackMember(st.id, id);
    const left = getStack(st.id);
    if (left?.members.length) enterStackMember(left.id, left.sel || left.members[0]);
  } else if (a === 'delLink') { const lk = linkOf(btn); if (lk) removeStackLink(lk.to, lk.id); }
  else if (a === 'addLink') {
    const box = btn.closest('[data-to]');
    const from = box.querySelector('[data-a="linkFrom"]')?.value;
    const to = box.dataset.to;
    const use = linkChoices(from, to, { hasLines: isTrajectorySource })[0];
    if (use) addStackLink(to, { from, use: use.id, amount: 0.5 });
  } else if (a === 'dissolve') { dissolveStack(st.id); syncRackLayout(); }
  else if (a === 'delete') {
    if (!armedDelete) armedDelete = true;
    else {
      armedDelete = false;
      const here = StudioRegistry.resolveStudioId();
      deleteStack(st.id, { members: true });
      if (!listInstances().some((i) => i.studio === here) && here !== 'glissando') tabOf('glissando')?.click();
      syncRackLayout();
    }
  } else if (a === 'addMember') {
    const key = util.querySelector('[data-a="addWhat"]')?.value;
    const en = railEntries().find((x) => x.key === key);
    if (en) {
      const added = addStackMember(st.id, en.ref, { copy: addCopy || !!en.stack });
      if (added) enterStackMember(st.id, added);
    }
  }
  utilSig = '';
  renderAll();
}

// ==========================================================================
// Stack monitor / 스택 모니터
// ==========================================================================

let mon = null;
const lineCache = new Map(); // instance id → { ref, sig, paths }
const imgCache = new Map(); // grid sig + colour → canvas

function buildMonitor() {
  const s = mk('section', SECTION);
  Object.assign(s.dataset, { window: '1', monitor: 'stack', sharedMonitor: 'stack', rack: 'stack-monitor', help: 'app.stackMonitor', ownPlay: '1' });
  const row = mk('div', 'flex flex-wrap items-center gap-2');
  const name = mk('span', 'text-xs font-bold uppercase tracking-wider text-amber-300');
  name.dataset.smName = '1';
  const legend = mk('span', 'fx-stack-legend flex flex-wrap items-center gap-2 text-[10.5px] text-slate-400');
  legend.dataset.smLegend = '1';
  row.append(name, legend);
  const host = mk('div', 'relative w-full rounded-lg overflow-hidden border border-slate-800 bg-slate-950');
  host.style.height = '260px';
  const cv = mk('canvas', 'w-full h-full block');
  host.append(cv);
  const note = mk('div', 'text-[10.5px] text-slate-500');
  note.dataset.smNote = '1';
  s.append(row, host, note);
  s.addEventListener('fx-mon-play', () => { const st = viewedStack(); if (st) toggleStackPlay(st.id).then(() => syncRackLayout()); });
  return s;
}

function docRefOf(inst) {
  if (inst.studio === 'glissando' && isFocused(inst)) return appState.voices;
  return getInstanceDoc(inst);
}

/** Lines of a member as it is baked now (cached per document and per what its links carry). / 멤버의 선 (캐시) */
function memberPaths(inst) {
  const ref = docRefOf(inst);
  const doc = getInstanceDoc(inst);
  const holder = inst.studio === 'glissando' ? doc?.params : doc;
  const sig = Array.isArray(holder?.stackIn) && holder.stackIn.length ? stackSig(holder.stackIn) : '';
  const hit = lineCache.get(inst.id);
  if (hit && hit.ref === ref && hit.sig === sig) return hit.paths;
  let paths = [];
  try { paths = projectStudio(inst.studio, doc, { fromDoc: true }); } catch (err) { console.error('[Flexatone] stack monitor:', err); }
  lineCache.set(inst.id, { ref, sig, paths });
  return paths;
}

function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  const n = m ? parseInt(m[1], 16) : 0x94a3b8;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A grid as a picture: the track colour, opacity = |value|. Rows = pitch (top = high), columns = time. */
function gridImage(g, color) {
  const key = `${g.sig}|${color}`;
  const hit = imgCache.get(key);
  if (hit) return hit;
  const W = Math.min(g.nt, 480);
  const H = Math.min(g.nm, 256);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const [r, gg, b] = hexRgb(color);
  for (let y = 0; y < H; y++) {
    const j = Math.round(((H - 1 - y) / Math.max(1, H - 1)) * (g.nm - 1));
    for (let x = 0; x < W; x++) {
      const i = Math.round((x / Math.max(1, W - 1)) * (g.nt - 1));
      const v = g.data[i * g.nm + j];
      const a = Math.min(1, Math.abs(v));
      const o = (y * W + x) * 4;
      // negative values lean to the complementary side so a signed field reads as two tones / 음수는 보색 쪽으로
      img.data[o] = v < 0 ? 255 - r : r;
      img.data[o + 1] = v < 0 ? 255 - gg : gg;
      img.data[o + 2] = v < 0 ? 255 - b : b;
      img.data[o + 3] = Math.round(255 * Math.pow(a, 0.8));
    }
  }
  ctx.putImageData(img, 0, 0);
  imgCache.set(key, cv);
  while (imgCache.size > 12) imgCache.delete(imgCache.keys().next().value);
  return cv;
}

function drawMonitor(shown) {
  const st = shown.stack;
  const cv = mon.querySelector('canvas');
  const host = cv.parentElement;
  const rect = host.getBoundingClientRect();
  mon.querySelector('[data-sm-name]').textContent = `${kindGlyph(st.kind)} ${st.name}`;
  const playing = stackPlaying(st);
  if (mon.dataset.playing !== (playing ? '1' : '0')) mon.dataset.playing = playing ? '1' : '0';
  const note = mon.querySelector('[data-sm-note]');
  if (!rect.width) return;
  const zoom = Math.max(0.1, (Number(appState.uiZoom) || 100) / 100);
  const W = Math.max(80, Math.round(rect.width / zoom));
  const H = Math.max(60, Math.round(rect.height / zoom));
  const flow = stackFlow(st.id);
  const members = flow.order.map(getInstance).filter(Boolean);
  // what each member shows / 멤버마다 보여 줄 것
  const layers = members.map((inst) => {
    const lay = st.layers[inst.id] || { show: true, alpha: 1 };
    const paths = lay.show ? memberPaths(inst) : [];
    const grid = lay.show && hasFieldPort(inst.studio) ? portGrid(inst.id, qtysFor(inst.studio)[0]) : null;
    return { inst, lay, paths, grid };
  });
  let T = 1;
  let m0 = Infinity;
  let m1 = -Infinity;
  let nLines = 0;
  for (const L of layers) {
    for (const p of L.paths) for (const q of p.pts) if (Number.isFinite(q.m) && Number.isFinite(q.t)) { if (q.t > T) T = q.t; if (q.m < m0) m0 = q.m; if (q.m > m1) m1 = q.m; }
    nLines += L.paths.length;
    if (L.grid && L.inst.studio === 'wave') { T = Math.max(T, L.grid.t1); m0 = Math.min(m0, L.grid.m0); m1 = Math.max(m1, L.grid.m1); }
  }
  if (!Number.isFinite(m0)) { m0 = 48; m1 = 72; }
  m0 = Math.floor(m0 - 1);
  m1 = Math.ceil(m1 + 1);
  T = Math.min(T, 600);
  const dsig = `${W}|${H}|${T}|${m0}|${m1}|${st.sel}|${layers.map((L) => `${L.inst.id}:${L.lay.show}:${L.lay.alpha}:${L.inst.color}:${L.grid?.sig || ''}:${L.paths.length}`).join(',')}|${flow.edges.map((e) => `${e.from}>${e.to}:${e.link.use}:${e.link.amount}`).join(',')}`;
  const same = cv._dsig === dsig && layers.every((L, i) => cv._paths?.[i] === L.paths);
  if (same) return;
  cv._dsig = dsig;
  cv._paths = layers.map((L) => L.paths);
  const dpr = globalThis.devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = '10px ui-monospace, monospace';
  // legend / 범례
  const legend = mon.querySelector('[data-sm-legend]');
  legend.replaceChildren(...layers.map((L) => {
    const chip = mk('span', `fx-stack-leg${L.lay.show ? '' : ' is-off'}${st.sel === L.inst.id ? ' is-sel' : ''}`);
    const dot = mk('span', 'fx-stack-dot');
    dot.style.background = L.inst.color || '#888';
    chip.append(dot, mk('span', '', L.inst.name));
    return chip;
  }), ...flow.edges.map((e) => mk('span', 'fx-stack-leg fx-stack-leg-link', `${nameOf(e.from)} → ${nameOf(e.to)} · ${t(`stack.use.${e.link.use}`)} ${e.link.amount.toFixed(2)}`)));
  if (!members.length) { g.fillStyle = '#6b7482'; g.fillText(t('stack.mon.empty'), 8, H / 2); note.textContent = ''; return; }
  note.textContent = nLines ? '' : t('stack.mon.noLines');
  const padL = 30;
  const padR = 6;
  const top = 6;
  const bot = 14;
  const X = (sec) => padL + (sec / T) * (W - padL - padR);
  const Y = (m) => top + (1 - (m - m0) / Math.max(1, m1 - m0)) * (H - top - bot);
  const semi = (H - top - bot) / Math.max(1, m1 - m0);
  const mStep = semi >= 9 ? 1 : semi >= 3 ? 3 : 12;
  g.lineWidth = 1;
  const gOct = gridOn(g, 'octave');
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
  g.save();
  g.beginPath(); g.rect(padL, top, W - padL - padR, H - top - bot); g.clip();
  // fields first (pictures), then lines; the chosen member last / 장(그림) 먼저, 그 위에 선, 고른 멤버를 마지막에
  g.imageSmoothingEnabled = true;
  for (const L of layers) {
    if (!L.grid) continue;
    const img = gridImage(L.grid, L.inst.color);
    const x0 = X(L.grid.t0);
    const x1 = X(L.grid.t1);
    const y0 = Y(L.grid.m1);
    const y1 = Y(L.grid.m0);
    g.globalAlpha = L.lay.alpha * (L.inst.studio === 'field' ? 0.45 : 0.85);
    g.drawImage(img, x0, y0, x1 - x0, y1 - y0);
    g.globalAlpha = 1;
  }
  const order = [...layers].sort((a, b) => (a.inst.id === st.sel ? 1 : 0) - (b.inst.id === st.sel ? 1 : 0));
  for (const L of order) {
    const sel = L.inst.id === st.sel;
    g.strokeStyle = L.inst.color || '#94a3b8';
    g.lineWidth = sel ? 2 : 1.3;
    g.globalAlpha = L.lay.alpha * (sel ? 1 : 0.8);
    g.lineJoin = 'round';
    for (const p of L.paths) {
      g.beginPath();
      let pen = false;
      for (const q of p.pts) {
        if (!Number.isFinite(q.m) || !Number.isFinite(q.t)) { pen = false; continue; }
        if (pen) g.lineTo(X(q.t), Y(q.m)); else g.moveTo(X(q.t), Y(q.m));
        pen = true;
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  g.restore();
}

// ==========================================================================
// Placement + render / 배치와 렌더
// ==========================================================================

function hosts() {
  const ws = document.getElementById('studioWorkspace');
  const gliss = !ws || ws.classList.contains('hidden');
  return { monitor: gliss ? document.getElementById('leftCanvasCol') : ws, tool: gliss ? document.getElementById('rightControlCol') : ws };
}

function place(node, host) {
  if (!host || node.parentElement === host) return;
  node.classList.remove('fx-win', 'fx-tg-hidden');
  for (const p of ['left', 'top', 'width', 'order']) node.style[p] = '';
  host.prepend(node);
  globalThis.dispatchEvent(new Event('resize'));
}

let lastLang = null;
let lastShown = '';

function renderAll() {
  if (lastLang !== appState.lang) {
    lastLang = appState.lang;
    util?.remove(); util = null; utilSig = '';
    mon?.remove(); mon = null;
    railSig = '';
  }
  renderRail();
  const shown = shownStack();
  const key = shown ? `${shown.stack.id}:${shown.member?.id}` : '';
  if (key !== lastShown) { lastShown = key; utilSig = ''; armedDelete = false; syncRackLayout(); }
  if (!shown) {
    if (util?.isConnected) util.remove();
    if (mon?.isConnected) mon.remove();
    return;
  }
  const h = hosts();
  if (!util) util = buildUtil();
  if (!mon) mon = buildMonitor();
  place(mon, h.monitor);
  place(util, h.tool);
  try { renderUtil(shown.stack); } catch (err) { console.error('[Flexatone] stack toolbox:', err); }
  try { drawMonitor(shown); } catch (err) { console.error('[Flexatone] stack monitor:', err); }
}

/** Called once per render frame (js/main.js). / 렌더마다 호출 */
export function renderStudioStack() {
  renderAll();
}

export function initStudioStack({ showToast } = {}) {
  if (showToast) toast = showToast;
  setTrayExtra(trayExtra);
  subscribe(() => requestAnimationFrame(renderAll));
  onMixerChange(() => requestAnimationFrame(() => { renderAll(); syncRackLayout(); }));
  setInterval(() => { if (!document.hidden && (mon?.isConnected || listStacks().length)) renderAll(); }, 250);
  renderAll();
}
