/**
 * Flexatone — ui/manager-flow.js
 * Layer 4 (ui): the **⤞ Studio flow** card of the Manager — one picture of how the instances feed each other,
 * now that one studio can have several instances (Glissando 1 → Grid 1 → Glissando 3).
 * Read-only view of four existing connection kinds (nothing new is stored):
 *   send   — a trajectory Send: a line of one instance becomes / is added to the line of another
 *            (studios/trajectory-link.js `buildSendPlan`; edited in ⇄ Sends)
 *   warp   — a Warp (곡률) track bends the pitch space (and time / level / tremolo / brightness) of its targets
 *            (instance.warp.targets, [] = every audible track; core/manager-state.js `warpSourcesFor`)
 *   chain  — a Warp track bends another Warp track (instance.warp.chain)
 *   filter — a Warp track's Filter drive cuts its lines out of its targets (instance.warp.filter)
 *   mod    — a Modulation route (core/manager-mods.js)
 * Boxes are placed in columns by stage (longest path over the working connections), so a chain reads left to
 * right. Hover a box = its upstream and downstream light up; click = pin it and list its connections in words;
 * double-click = open that instance in its studio. Click an arrow = open where it is edited.
 * 계층 4 (ui): 매니저의 스튜디오 흐름 카드 — 보내기·곡률·곡률 연쇄·필터·모듈레이션을 하나의 그림으로 (읽기 전용).
 * 단계별 열(왼쪽 → 오른쪽), 상자에 마우스 = 위·아래 흐름 강조, 클릭 = 고정 + 연결 목록, 더블클릭 = 그 인스턴스 열기.
 */

import { t, I18N } from '../core/i18n.js';
import { registerSelfCheck } from '../core/state.js';
import { clamp } from '../core/math-utils.js';
import { listInstances, getInstance, studioShortName, warpChainLoops } from '../core/manager-state.js';
import { WARP_PARAMS } from '../core/warp-config.js';
import { listModStatuses } from '../core/manager-mods.js';
import { buildSendPlan, MEAN_LINE, ALL_LINES } from '../studios/trajectory-link.js';
import { openSendRouter } from './send-router.js';
import { HELP_DB } from './option-inspector.js';
import { el } from './panels.js';

Object.assign(I18N.en, {
  'flow.title': 'Studio flow',
  'flow.hint': 'How the instances feed each other: line Sends, Warp bends, Filters and Modulation. Columns (or rows) = order of evaluation. Hover a box to follow its flow, click to pin it, double-click to open it.',
  'flow.empty': 'No connections yet. Send a line (⤴ Send in a studio), switch a track to ⌇ Warp, or add a Modulation route.',
  'flow.kind.send': 'Line send',
  'flow.kind.warp': 'Warp',
  'flow.kind.chain': 'Warp chain',
  'flow.kind.filter': 'Filter',
  'flow.kind.mod': 'Modulation',
  'flow.stage': (k) => `Stage ${k}`,
  'flow.all': 'all tracks',
  'flow.heard': 'as heard',
  'flow.silent': 'Warp · silent',
  'flow.muted': 'muted',
  'flow.outCycle': 'not in cycle',
  'flow.loose': 'Not connected',
  'flow.in': 'Receives',
  'flow.out': 'Sends to',
  'flow.none': '—',
  'flow.unpin': 'Unpin',
  'flow.open': 'Open in studio',
  'flow.status.off': 'off',
  'flow.status.loop': '⟲ loop — not applied',
  'flow.status.away': 'receiving instance removed',
  'flow.status.self': 'source itself',
  'flow.status.kind': 'needs a trigger source',
  'flow.editTip': 'Click to edit',
  'flow.labels': 'Labels on the arrows',
  'flow.dir.auto': 'Direction: fit the card (left → right when it fits, else top → bottom) — click to change',
  'flow.dir.h': 'Direction: always left → right — click to change',
  'flow.dir.v': 'Direction: always top → bottom — click to change',
});
Object.assign(I18N.ko, {
  'flow.title': '스튜디오 흐름',
  'flow.hint': '인스턴스끼리 무엇을 주고받는지: 선 보내기, 곡률, 필터, 모듈레이션. 열(또는 행) = 평가 순서. 상자에 마우스를 올리면 흐름을 따라가고, 클릭하면 고정, 더블클릭하면 엽니다.',
  'flow.empty': '아직 연결이 없습니다. 선을 보내거나(스튜디오의 ⤴ 보내기), 트랙을 ⌇ 곡률로 켜거나, 모듈레이션 라우트를 추가하세요.',
  'flow.kind.send': '선 보내기',
  'flow.kind.warp': '곡률',
  'flow.kind.chain': '곡률 연쇄',
  'flow.kind.filter': '필터',
  'flow.kind.mod': '모듈레이션',
  'flow.stage': (k) => `${k}단계`,
  'flow.all': '모든 트랙',
  'flow.heard': '들리는 대로',
  'flow.silent': '곡률 · 무음',
  'flow.muted': '뮤트',
  'flow.outCycle': '사이클 밖',
  'flow.loose': '연결 없음',
  'flow.in': '받는 것',
  'flow.out': '보내는 곳',
  'flow.none': '—',
  'flow.unpin': '고정 해제',
  'flow.open': '스튜디오에서 열기',
  'flow.status.off': '꺼짐',
  'flow.status.loop': '⟲ 순환 — 적용 안 됨',
  'flow.status.away': '받는 인스턴스가 삭제됨',
  'flow.status.self': '자기 자신',
  'flow.status.kind': '트리거 출처가 필요',
  'flow.editTip': '클릭하여 편집',
  'flow.labels': '화살표 이름표',
  'flow.dir.auto': '방향: 카드에 맞춤 (들어가면 왼쪽 → 오른쪽, 아니면 위 → 아래) — 클릭하여 바꾸기',
  'flow.dir.h': '방향: 항상 왼쪽 → 오른쪽 — 클릭하여 바꾸기',
  'flow.dir.v': '방향: 항상 위 → 아래 — 클릭하여 바꾸기',
});

HELP_DB['mgr.flow'] = {
  en: { title: 'Studio flow', summary: 'A map of every connection between the instances: which line goes where, which Warp bends which track, what modulates what.', detail: 'Boxes are instances (Glissando 1, Grid 1 …), coloured as their tracks; a Warp track is marked silent. Arrows: blue = line Send (Replace), amber = line Send (Add), pink = Warp (its label lists what it drives: pitch, time, level …), dashed pink = a Warp bending another Warp (chain), orange = Filter, violet = Modulation; grey dashed = off, red = loop (not applied). Columns are stages: a box always stands right of everything it depends on. The chips above switch a kind on / off in the picture only. Hover = follow the flow, click = pin and list it in words, double-click = open the instance, click an arrow = open where it is edited (Sends window, the track’s Warp options, the Modulation card).', formula: '' },
  ko: { title: '스튜디오 흐름', summary: '인스턴스 사이의 모든 연결 지도: 어떤 선이 어디로 가는지, 어떤 곡률이 어떤 트랙을 휘는지, 무엇이 무엇을 변조하는지.', detail: '상자 = 인스턴스 (글리산도 1, 그리드 1 …), 트랙 색. 곡률 트랙은 무음으로 표시. 화살표: 파랑 = 선 보내기(교체), 호박색 = 선 보내기(더하기), 분홍 = 곡률(이름표 = 움직이는 것: 음고·시간·음량 …), 분홍 점선 = 곡률이 곡률을 휨(연쇄), 주황 = 필터, 보라 = 모듈레이션; 회색 점선 = 꺼짐, 빨강 = 순환(적용 안 됨). 열 = 단계: 상자는 항상 자신이 의존하는 모든 것의 오른쪽. 위의 칩은 그림에서만 종류를 켜고 끔. 마우스 = 흐름 따라가기, 클릭 = 고정 + 글로 보기, 더블클릭 = 인스턴스 열기, 화살표 클릭 = 편집하는 곳 열기(보내기 창, 트랙의 곡률 옵션, 모듈레이션 카드).', formula: '' },
};

export const FLOW_KINDS = Object.freeze(['send', 'chain', 'warp', 'filter', 'mod']);
const COLORS = { replace: '#38bdf8', add: '#fbbf24', warp: '#f472b6', chain: '#f472b6', filter: '#fb923c', mod: '#a78bfa', bad: '#f87171', off: '#6b7482' };
const LS_KEY = 'flexatone.mgrFlow.v1';
/** Layout direction: fit the card (default), always left → right, always top → bottom. / 방향: 자동·가로·세로 */
const FLOW_DIRS = ['auto', 'h', 'v'];

// ==========================================================================
// Model (pure) / 모델 (순수)
// ==========================================================================

/**
 * The flow graph from plain inputs. `instances` = Manager tracks, `sendEdges` = buildSendPlan().edges,
 * `mods` = listModStatuses(). Returns { nodes: Map(id → { id, inst, studio }), edges: [{ kind, from, to, label,
 * status, mode?, all?, ref }], stage: Map(id → column) }.
 * 일반 입력에서 흐름 그래프. 간선 종류: send / warp / chain / filter / mod.
 */
export function buildStudioFlow({ instances = [], sendEdges = [], mods = [], label = (k) => k, chainLoops = () => false } = {}) {
  const byId = new Map(instances.map((i) => [i.id, i]));
  const nodes = new Map();
  const node = (id, studio) => {
    if (!nodes.has(id)) nodes.set(id, { id, inst: byId.get(id) || null, studio: byId.get(id)?.studio || studio });
    return id;
  };
  const edges = [];
  // 1. line sends (a studio without any instance is its own node: its studio id) / 선 보내기
  for (const e of sendEdges) {
    const from = node(e.fromInst || e.fromNode, e.from);
    const to = node(e.toInst || e.toNode, e.to);
    const line = e.line === MEAN_LINE ? label('mean') : e.line === ALL_LINES ? (e.send?.from?.keys?.length && e.send.from.name ? e.send.from.name : label('allLines')) : e.send?.from?.name || String(e.line ?? '');
    edges.push({ kind: 'send', from, to, label: line, mode: e.mode, heard: !!e.send?.from?.heard, viaMaster: !!e.viaMaster, status: e.status, ref: e.sendId });
  }
  // 2. Warp tracks: bend, chain, filter / 곡률 트랙: 휘기, 연쇄, 필터
  const audible = instances.filter((i) => !i.warp?.on);
  for (const w of instances) {
    if (!w.warp?.on) continue;
    const st = w.mute || !w.inCycle ? 'off' : 'ok';
    const all = !(w.warp.targets || []).length;
    const tgts = all ? audible.filter((i) => i.inCycle !== false) : (w.warp.targets || []).map((id) => byId.get(id)).filter((i) => i && !i.warp?.on);
    const drives = WARP_PARAMS.filter((k) => w.warp.params?.[k]?.on);
    for (const tg of tgts) {
      if (tg.id === w.id) continue;
      const only = Array.isArray(tg.warpOnly) ? tg.warpOnly : null; // a take that kept only some Warps / 일부 곡률만 유지한 테이크
      const s = st === 'ok' && only && !only.includes(w.id) ? 'off' : st;
      if (drives.length) edges.push({ kind: 'warp', from: node(w.id), to: node(tg.id), label: drives.map((k) => label(`warp.${k}`)).join('·'), all, status: s, ref: w.id });
      if (w.warp.filter?.on) edges.push({ kind: 'filter', from: node(w.id), to: node(tg.id), label: label(`filter.${w.warp.filter.shape}`), all, status: s, ref: w.id });
    }
    for (const cid of w.warp.chain || []) {
      const c = byId.get(cid);
      if (!c || !c.warp?.on || c.id === w.id) continue;
      edges.push({ kind: 'chain', from: node(w.id), to: node(c.id), label: drives.map((k) => label(`warp.${k}`)).join('·'), status: chainLoops(w.id, c.id) ? 'loop' : st, ref: w.id });
    }
  }
  // 3. modulation / 모듈레이션
  for (const { mod, status } of mods) {
    if (!byId.has(mod.src.inst) || !byId.has(mod.dst.inst)) continue;
    edges.push({ kind: 'mod', from: node(mod.src.inst), to: node(mod.dst.inst), label: label(`mod.${mod.dst.param}`), status, ref: mod.id });
  }
  return { nodes, edges, stage: flowStages(nodes, edges) };
}

/**
 * Column of every node: longest path over the working edges. Edges are taken by kind (send, chain, warp, filter,
 * then mod); one that would close a cycle with those already taken does not order the boxes (e.g. a sidechain
 * back to a track that sends the line) — it is still drawn. / 단계 = 최장 경로. 종류 순으로 받아들이고, 순환을
 * 만드는 간선(예: 선을 보낸 트랙으로 돌아오는 사이드체인)은 배치에서만 빠짐.
 */
export function flowStages(nodes, edges) {
  const adj = new Map();
  const reach = (a, b) => {
    const seen = new Set();
    const stack = [a];
    while (stack.length) {
      const x = stack.pop();
      if (x === b) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      for (const y of adj.get(x) || []) stack.push(y);
    }
    return false;
  };
  const ins = new Map();
  const rank = (e) => FLOW_KINDS.indexOf(e.kind);
  for (const e of [...edges].sort((p, q) => rank(p) - rank(q))) {
    if (e.from === e.to || !(e.status === 'ok' || e.status === 'away') || reach(e.to, e.from)) continue;
    if (!adj.has(e.from)) adj.set(e.from, new Set());
    adj.get(e.from).add(e.to);
    if (!ins.has(e.to)) ins.set(e.to, new Set());
    ins.get(e.to).add(e.from);
  }
  const stage = new Map();
  const level = (n) => {
    if (stage.has(n)) return stage.get(n);
    stage.set(n, 0); // guard / 보호
    let L = 0;
    for (const f of ins.get(n) || []) L = Math.max(L, level(f) + 1);
    stage.set(n, L);
    return L;
  };
  for (const n of nodes.keys()) level(n);
  return stage;
}

/** Nodes upstream and downstream of `id` (over the edges shown). / 위·아래 흐름의 노드 */
export function flowReach(id, edges) {
  const walk = (dirFrom, dirTo) => {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const x = stack.pop();
      for (const e of edges) if (e[dirFrom] === x && !seen.has(e[dirTo])) { seen.add(e[dirTo]); stack.push(e[dirTo]); }
    }
    return seen;
  };
  return { down: walk('from', 'to'), up: walk('to', 'from') };
}

registerSelfCheck('Studio flow: sends + warp (all / named / chain / filter) + mods → stages left to right', (a) => {
  const W = (on, extra = {}) => ({ on, params: { pitch: { on: true }, time: { on: false } }, targets: [], chain: [], filter: { on: false, shape: 'cancel' }, ...extra });
  const instances = [
    { id: 'g1', studio: 'glissando', inCycle: true },
    { id: 'gr', studio: 'grid', inCycle: true },
    { id: 'g3', studio: 'glissando', inCycle: true },
    { id: 'w1', studio: 'risset', inCycle: true, warp: W(true, { filter: { on: true, shape: 'keep' } }) },
    { id: 'w2', studio: 'draw', inCycle: true, warp: W(true, { targets: ['g3'], chain: ['w1'] }) },
  ];
  const sendEdges = [
    { fromInst: 'g1', toInst: 'gr', from: 'glissando', to: 'grid', line: MEAN_LINE, mode: 'replace', status: 'ok', sendId: 's1' },
    { fromInst: 'gr', toInst: 'g3', from: 'grid', to: 'glissando', line: ALL_LINES, mode: 'add', status: 'ok', sendId: 's2' },
  ];
  const mods = [{ mod: { id: 'm1', src: { inst: 'g3' }, dst: { inst: 'g1', param: 'gain' } }, status: 'loop' }];
  const f = buildStudioFlow({ instances, sendEdges, mods });
  const count = (k) => f.edges.filter((e) => e.kind === k).length;
  a.equal(count('send'), 2, 'two sends');
  a.equal(count('warp'), 4, 'w1 → all 3 audible tracks + w2 → g3');
  a.equal(count('filter'), 3, 'w1 filter → every audible track');
  a.equal(count('chain'), 1, 'w2 bends w1');
  a.equal(count('mod'), 1, 'one modulation route');
  a.equal([f.stage.get('g1'), f.stage.get('gr'), f.stage.get('g3')].join(), '2,3,4', 'w2 → w1 → g1 → gr → g3 left to right');
  a.equal(f.stage.get('w2'), 0, 'chain source first');
  a.equal(f.stage.get('w1'), 1, 'chained Warp after the one bending it');
  a.ok(flowReach('gr', f.edges).down.has('g3') && flowReach('gr', f.edges).up.has('g1'), 'reach follows the edges');
  const back = buildStudioFlow({ instances, sendEdges, mods: [{ mod: { id: 'm2', src: { inst: 'g3' }, dst: { inst: 'g1', param: 'gain' } }, status: 'ok' }] });
  a.equal(back.stage.get('g1'), 2, 'a sidechain back to the start of the chain does not push it to the end');
  const loopy = buildStudioFlow({ instances: [{ id: 'a', studio: 'glissando' }, { id: 'b', studio: 'grid' }], sendEdges: [
    { fromInst: 'a', toInst: 'b', line: 'x', mode: 'replace', status: 'ok' }, { fromInst: 'b', toInst: 'a', line: 'x', mode: 'replace', status: 'ok' }] });
  a.ok(loopy.stage.size === 2, 'a loop that slipped through still gives every node a stage');
});

// ==========================================================================
// View / 보기
// ==========================================================================

const view = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    return { kinds: new Set(Array.isArray(s.kinds) ? s.kinds.filter((k) => FLOW_KINDS.includes(k)) : FLOW_KINDS), labels: s.labels !== false, dir: FLOW_DIRS.includes(s.dir) ? s.dir : 'auto', pin: null };
  } catch { return { kinds: new Set(FLOW_KINDS), labels: true, dir: 'auto', pin: null }; }
})();
const saveView = () => { try { localStorage.setItem(LS_KEY, JSON.stringify({ kinds: [...view.kinds], labels: view.labels, dir: view.dir })); } catch { /* private mode */ } };
let opts = { onEdit: () => {}, onWarp: () => {}, showToast: () => {} };
let hostEl = null;

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, children = []) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) n.setAttribute(k, String(v));
  for (const c of children) if (c) n.append(c);
  return n;
}

function labelOf(k) {
  if (k === 'mean') return t('traj.mean');
  if (k === 'allLines') return t('traj.allLines');
  if (k.startsWith('warp.')) return t(`mgr.warpParam.${k.slice(5)}`);
  if (k.startsWith('filter.')) return `${t('mgr.filter')} ${t(`mgr.filterShape.${k.slice(7)}`).split(' (')[0]}`; // "Cancel (cut on the lines)" → "Cancel
  if (k.startsWith('mod.')) return t(`mods.param.${k.slice(4)}`);
  return k;
}

function currentFlow() {
  return buildStudioFlow({ instances: listInstances(), sendEdges: buildSendPlan().edges, mods: listModStatuses(), label: labelOf, chainLoops: (s, tg) => warpChainLoops(s, tg) });
}

const nodeName = (n) => n.inst?.name || studioShortName(n.studio) || n.id;
const edgeColor = (e) => {
  if (e.status === 'loop' || e.status === 'self' || e.status === 'kind') return COLORS.bad;
  if (e.status !== 'ok') return COLORS.off;
  return e.kind === 'send' ? (e.mode === 'add' ? COLORS.add : COLORS.replace) : COLORS[e.kind];
};
const statusText = (e) => (e.status && e.status !== 'ok' ? t(`flow.status.${e.status}`) : '');
function edgeText(e, nodes) {
  const parts = [t(`flow.kind.${e.kind}`)];
  if (e.label) parts.push(e.label);
  if (e.kind === 'send') { parts.push(t(`traj.mode.${e.mode}`)); if (e.heard) parts.push(t('flow.heard')); }
  if (e.all) parts.push(t('flow.all'));
  const st = statusText(e);
  return `${nodeName(nodes.get(e.from))} → ${nodeName(nodes.get(e.to))} · ${parts.join(' · ')}${st ? ` · ${st}` : ''}`;
}

/** Mount (or re-render) the card into `host`. / 카드 그리기 */
export function mountFlowCard(host, o = {}) {
  if (!host) return;
  hostEl = host;
  opts = { ...opts, ...o };
  const flow = currentFlow();
  if (view.pin && !flow.nodes.has(view.pin)) view.pin = null;
  const chips = FLOW_KINDS.map((k) => {
    const n = flow.edges.filter((e) => e.kind === k).length;
    const on = view.kinds.has(k);
    const sw = el('span', { class: 'mgr-flow-sw', style: `background:${k === 'send' ? COLORS.replace : COLORS[k]}` });
    return el('button', {
      class: `mgr-chip mgr-flow-kind ${on ? 'on' : ''}`, title: t(`flow.kind.${k}`), 'aria-pressed': on ? 'true' : 'false',
      on: { click: () => { if (on) view.kinds.delete(k); else view.kinds.add(k); saveView(); mountFlowCard(hostEl); } },
    }, [sw, el('span', { text: `${t(`flow.kind.${k}`)}${n ? ` ${n}` : ''}` })]);
  });
  const lblBtn = el('button', { class: `mgr-btn tiny ${view.labels ? 'on' : ''}`, text: 'Aa', title: t('flow.labels'), 'aria-pressed': view.labels ? 'true' : 'false', on: { click: () => { view.labels = !view.labels; saveView(); mountFlowCard(hostEl); } } });
  const dirBtn = el('button', { class: 'mgr-btn tiny', text: { auto: '⤢', h: '→', v: '↓' }[view.dir], title: t(`flow.dir.${view.dir}`),
    on: { click: () => { view.dir = FLOW_DIRS[(FLOW_DIRS.indexOf(view.dir) + 1) % FLOW_DIRS.length]; saveView(); mountFlowCard(hostEl); } } });
  const head = el('div', { class: 'mgr-card-head' }, [
    el('h3', { text: `⤞ ${t('flow.title')}` }),
    ...chips, lblBtn, dirBtn,
    el('span', { class: 'mgr-muted mgr-mods-hint', text: t('flow.hint') }),
  ]);
  const shown = flow.edges.filter((e) => view.kinds.has(e.kind));
  const body = el('div', { class: 'mgr-flow-body' });
  if (!flow.edges.length) body.append(el('p', { class: 'mgr-muted', text: t('flow.empty') }));
  else {
    body.append(graph(flow, shown));
    if (view.pin) body.append(pinList(flow, view.pin));
  }
  const used = new Set(flow.nodes.keys());
  const loose = listInstances().filter((i) => !used.has(i.id));
  if (flow.edges.length && loose.length) {
    body.append(el('div', { class: 'mgr-flow-loose mgr-muted' }, [
      el('span', { text: `${t('flow.loose')}: ` }),
      ...loose.map((i) => el('span', { class: 'mgr-chip', title: t('flow.open'), on: { dblclick: () => opts.onEdit(i) } }, [el('span', { class: 'mgr-dot', style: `background:${i.color}` }), el('span', { text: i.name })])),
    ]));
  }
  const card = el('section', { class: 'mgr-card mgr-flow', dataset: { help: 'mgr.flow', rack: 'mgr-flow' } }, [head, body]);
  host.replaceChildren(card);
}

function graph(flow, shown) {
  // only nodes that have a shown edge (or are pinned) / 보이는 간선이 있는 노드만
  const ids = [...flow.nodes.keys()].filter((id) => id === view.pin || shown.some((e) => e.from === id || e.to === id));
  if (!ids.length) return el('p', { class: 'mgr-muted', text: t('flow.none') });
  const stage = flowStages(new Map(ids.map((id) => [id, flow.nodes.get(id)])), shown);
  const cols = Math.max(0, ...ids.map((id) => stage.get(id) || 0)) + 1;
  const byCol = Array.from({ length: cols }, () => []);
  const order = new Map(listInstances().map((i, k) => [i.id, k]));
  for (const id of ids) byCol[stage.get(id) || 0].push(id);
  for (const c of byCol) c.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  // Direction: left → right when it fits the card, else top → bottom (narrow column) / 방향: 들어가면 가로, 아니면 세로
  const NH = 34;
  const avail = Math.max(200, (hostEl?.clientWidth || 600) - 24);
  const rows = Math.max(1, ...byCol.map((c) => c.length));
  const wideW = cols * 128 + (cols - 1) * (view.labels ? 96 : 64) + 24;
  const vert = view.dir === 'v' || (view.dir !== 'h' && wideW > avail && cols > 1);
  // vertical: a stage is a row; boxes shrink to share the width / 세로: 단계 = 행, 상자 폭은 나눠 가짐
  const NW = vert ? clamp(Math.floor((avail - 24 - (rows - 1) * 12) / rows), 84, 128) : 128;
  const GAPX = vert ? 12 : view.labels ? 96 : 64;
  const GAPY = vert ? (view.labels ? 58 : 42) : 18;
  const W = vert ? rows * NW + (rows - 1) * GAPX + 24 : wideW;
  const H = vert ? cols * NH + (cols - 1) * GAPY + 40 : rows * NH + (rows - 1) * GAPY + 62;
  const pos = new Map();
  byCol.forEach((col, ci) => {
    if (vert) {
      const y = 22 + ci * (NH + GAPY);
      const left = 12 + ((rows - col.length) * (NW + GAPX)) / 2;
      col.forEach((id, ri) => pos.set(id, { x: left + ri * (NW + GAPX), y }));
    } else {
      const x = 12 + ci * (NW + GAPX);
      const top = 26 + ((rows - col.length) * (NH + GAPY)) / 2;
      col.forEach((id, ri) => pos.set(id, { x, y: top + ri * (NH + GAPY) }));
    }
  });
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'mgr-flow-svg' });
  const markers = [...new Set(shown.map(edgeColor))];
  root.append(svg('defs', {}, markers.map((c) => svg('marker', { id: `mgrFlowA${c.slice(1)}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, [svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: c })]))));
  for (let ci = 0; ci < cols; ci++) {
    const s = vert
      ? svg('text', { x: 4, y: 22 + ci * (NH + GAPY) - 6, class: 'mgr-flow-stage' })
      : svg('text', { x: 12 + ci * (NW + GAPX) + NW / 2, y: 14, 'text-anchor': 'middle', class: 'mgr-flow-stage' });
    s.textContent = t('flow.stage', ci + 1);
    root.append(s);
  }
  // spread the ports along each box side, ordered by where the other end is / 포트를 상대 위치 순으로 벌림
  const outs = new Map();
  const ins = new Map();
  const push = (m, k, e) => { if (!m.has(k)) m.set(k, []); m.get(k).push(e); };
  for (const e of shown) { push(outs, e.from, e); push(ins, e.to, e); }
  const axis = vert ? 'x' : 'y';
  const sortBy = (list, end) => list.sort((p, q) => (pos.get(p[end])?.[axis] ?? 0) - (pos.get(q[end])?.[axis] ?? 0) || FLOW_KINDS.indexOf(p.kind) - FLOW_KINDS.indexOf(q.kind));
  for (const l of outs.values()) sortBy(l, 'to');
  for (const l of ins.values()) sortBy(l, 'from');
  const port = (m, id, e) => {
    const l = m.get(id) || [e];
    const k = l.indexOf(e);
    const u = l.length > 1 ? k / (l.length - 1) : 0.5;
    return vert ? pos.get(id).x + 10 + (NW - 20) * u : pos.get(id).y + 7 + (NH - 14) * u;
  };
  const edgeLayer = svg('g');
  const labelLayer = svg('g');
  let lowArc = 0;
  shown.forEach((e) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) return;
    const c = edgeColor(e);
    const pa = port(outs, e.from, e);
    const pb = port(ins, e.to, e);
    let d;
    let mx;
    let my;
    let cp = null; // cubic control points for the label / 이름표 위치용 제어점
    if (vert && b.y > a.y) {
      const y0 = a.y + NH;
      const y1 = b.y - 2;
      const m = (y0 + y1) / 2;
      d = `M${pa},${y0} C${pa},${m} ${pb},${m} ${pb},${y1}`;
      cp = [[pa, y0], [pa, m], [pb, m], [pb, y1]];
    } else if (!vert && b.x > a.x) {
      const x0 = a.x + NW;
      const x1 = b.x - 2;
      const m = (x0 + x1) / 2;
      d = `M${x0},${pa} C${m},${pa} ${m},${pb} ${x1},${pb}`;
      cp = [[x0, pa], [m, pa], [m, pb], [x1, pb]];
    } else if (vert) { // same row or upwards (loop / off): an arc right of the boxes / 같은 행·역방향: 오른쪽으로 도는 호
      lowArc += 8;
      const xx = Math.max(a.x, b.x) + NW + 10 + lowArc;
      d = `M${a.x + NW},${a.y + NH / 2 + 5} C${xx},${a.y + NH / 2} ${xx},${b.y + NH / 2} ${b.x + NW + 2},${b.y + NH / 2 - 5}`;
      mx = xx - 4; my = (a.y + b.y) / 2 + NH / 2;
    } else { // same column or backwards (loop / off): an arc under the boxes / 같은 열·역방향: 아래로 도는 호
      lowArc += 8;
      const x0 = a.x + NW / 2 + 10;
      const x1 = b.x + NW / 2 - 10;
      const yy = Math.max(a.y, b.y) + NH + 14 + lowArc;
      d = `M${x0},${a.y + NH} C${x0},${yy} ${x1},${yy} ${x1},${b.y + NH + 2}`;
      mx = (x0 + x1) / 2; my = yy - 6;
    }
    const dash = e.kind === 'chain' ? '7 3 2 3' : e.status !== 'ok' ? '3 4' : e.viaMaster || e.all ? '6 4' : e.kind === 'mod' ? '1 0' : null;
    const p = svg('path', { d, fill: 'none', stroke: c, 'stroke-width': e.status === 'ok' ? 2 : 1.4, 'stroke-dasharray': dash, 'marker-end': `url(#mgrFlowA${c.slice(1)})`, class: 'mgr-flow-edge', 'data-from': e.from, 'data-to': e.to });
    const tip = svg('title');
    tip.textContent = `${edgeText(e, flow.nodes)}\n${t('flow.editTip')}`;
    p.append(tip);
    // a wide invisible stroke makes the arrow easy to click / 클릭하기 쉬운 투명한 굵은 선
    const hit = svg('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 10, class: 'mgr-flow-hit', 'data-from': e.from, 'data-to': e.to });
    hit.append(tip.cloneNode(true));
    hit.addEventListener('click', (ev) => { ev.stopPropagation(); editEdge(e); }); // the panel's own click would close the Warp options again / 패널 클릭 처리가 곡률 옵션을 다시 닫지 않게
    edgeLayer.append(p, hit);
    if (cp) { // stagger the labels of one box's arrows along the curve / 한 상자에서 나가는 화살표의 이름표를 엇갈리게
      const l = outs.get(e.from) || [e];
      const u = l.length > 1 ? 0.3 + (0.4 * l.indexOf(e)) / (l.length - 1) : 0.5;
      const bz = (i) => ((1 - u) ** 3) * cp[0][i] + 3 * ((1 - u) ** 2) * u * cp[1][i] + 3 * (1 - u) * u * u * cp[2][i] + u ** 3 * cp[3][i];
      mx = bz(0); my = bz(1) + (vert ? 4 : 0);
    }
    if (view.labels && e.label) {
      const max = vert ? 11 : 16;
      const txt = e.label.length > max ? `${e.label.slice(0, max - 1)}…` : e.label;
      const lt = svg('text', { x: mx, y: my - 3, 'text-anchor': 'middle', class: 'mgr-flow-elabel', fill: c, 'data-from': e.from, 'data-to': e.to });
      lt.textContent = txt;
      labelLayer.append(lt);
    }
  });
  root.append(edgeLayer, labelLayer);
  for (const id of ids) {
    const n = flow.nodes.get(id);
    const p = pos.get(id);
    const inst = n.inst;
    const col = inst?.color || '#6b7482';
    const warp = !!inst?.warp?.on;
    const dim = inst && (inst.mute || inst.inCycle === false);
    const g = svg('g', { class: `mgr-flow-node ${view.pin === id ? 'is-pin' : ''} ${dim ? 'is-mute' : ''}`, 'data-id': id, tabindex: 0 });
    g.append(svg('rect', { x: p.x, y: p.y, width: NW, height: NH, rx: 8, class: 'mgr-flow-box', stroke: col, 'stroke-dasharray': warp ? '4 2' : null }));
    g.append(svg('rect', { x: p.x, y: p.y, width: 5, height: NH, rx: 2, fill: col }));
    const name = nodeName(n);
    const t1 = svg('text', { x: p.x + 12, y: p.y + 14, class: 'mgr-flow-name' });
    const fit = (x, px) => { const m = Math.max(4, Math.floor((NW - 16) / px)); return x.length > m ? `${x.slice(0, m - 1)}…` : x; };
    t1.textContent = fit(name, 6.8);
    const sub = [studioShortName(n.studio)];
    if (warp) sub.push(`⌇ ${t('flow.silent')}`);
    if (inst?.mute) sub.push(t('flow.muted'));
    else if (inst && inst.inCycle === false) sub.push(t('flow.outCycle'));
    const t2 = svg('text', { x: p.x + 12, y: p.y + 27, class: 'mgr-flow-sub' });
    t2.textContent = fit(sub.join(' · '), 5.6);
    const tip = svg('title');
    tip.textContent = `${name} — ${sub.join(' · ')}\n${t('flow.open')}: double-click`;
    g.append(tip, t1, t2);
    g.addEventListener('pointerenter', () => highlight(root, id, shown));
    g.addEventListener('pointerleave', () => highlight(root, view.pin, shown));
    g.addEventListener('click', () => { view.pin = view.pin === id ? null : id; mountFlowCard(hostEl); });
    g.addEventListener('dblclick', () => { if (inst) opts.onEdit(inst); });
    g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && inst) opts.onEdit(inst); });
    root.append(g);
  }
  if (view.pin) highlight(root, view.pin, shown);
  return el('div', { class: 'mgr-flow-box-wrap custom-scroll' }, [root]);
}

/** Light up the flow through `id` (null = clear). / id를 지나는 흐름 강조 */
function highlight(root, id, shown) {
  root.classList.toggle('is-focus', !!id);
  if (!id) { root.querySelectorAll('.is-lit').forEach((n) => n.classList.remove('is-lit')); return; }
  const { up, down } = flowReach(id, shown);
  const lit = new Set([...up, ...down]);
  root.querySelectorAll('.mgr-flow-node').forEach((n) => n.classList.toggle('is-lit', lit.has(n.dataset.id)));
  root.querySelectorAll('[data-from]').forEach((n) => {
    const f = n.dataset.from;
    const to = n.dataset.to;
    n.classList.toggle('is-lit', (down.has(f) && down.has(to)) || (up.has(f) && up.has(to)));
  });
}

function pinList(flow, id) {
  const n = flow.nodes.get(id);
  const row = (e, dir) => {
    const other = flow.nodes.get(dir === 'in' ? e.from : e.to);
    return el('div', { class: `mgr-flow-row ${e.status !== 'ok' ? 'is-dim' : ''}`, title: t('flow.editTip'), on: { click: (ev) => { ev.stopPropagation(); editEdge(e); } } }, [
      el('span', { class: 'mgr-flow-sw', style: `background:${edgeColor(e)}` }),
      el('span', { class: 'mgr-dot', style: `background:${other?.inst?.color || '#6b7482'}` }),
      el('b', { text: nodeName(other) }),
      el('span', { class: 'mgr-muted', text: edgeText(e, flow.nodes).split(' · ').slice(1).join(' · ') }),
    ]);
  };
  const inn = flow.edges.filter((e) => e.to === id);
  const out = flow.edges.filter((e) => e.from === id);
  return el('div', { class: 'mgr-flow-pin' }, [
    el('div', { class: 'mgr-flow-pin-head' }, [
      el('span', { class: 'mgr-dot', style: `background:${n.inst?.color || '#6b7482'}` }),
      el('b', { text: nodeName(n) }),
      n.inst ? el('button', { class: 'mgr-btn tiny', text: t('flow.open'), on: { click: () => opts.onEdit(n.inst) } }) : null,
      el('button', { class: 'mgr-btn tiny', text: t('flow.unpin'), on: { click: () => { view.pin = null; mountFlowCard(hostEl); } } }),
    ]),
    el('div', { class: 'mgr-flow-pin-cols' }, [
      el('div', {}, [el('div', { class: 'mgr-muted', text: `← ${t('flow.in')}` }), ...(inn.length ? inn.map((e) => row(e, 'in')) : [el('div', { class: 'mgr-muted', text: t('flow.none') })])]),
      el('div', {}, [el('div', { class: 'mgr-muted', text: `→ ${t('flow.out')}` }), ...(out.length ? out.map((e) => row(e, 'out')) : [el('div', { class: 'mgr-muted', text: t('flow.none') })])]),
    ]),
  ]);
}

/** Open where a connection is edited. / 연결을 편집하는 곳 열기 */
function editEdge(e) {
  if (e.kind === 'send') openSendRouter();
  else if (e.kind === 'mod') document.querySelector('#managerPanel .mgr-mods')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  else if (getInstance(e.ref)) opts.onWarp(e.ref);
}
