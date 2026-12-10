/**
 * Flexatone — ui/signal-flow.js
 * Layer 4 (ui): the editable **Signal flow** of a studio's toolboxes (core/signal-flow.js): where it is stored, the
 * port editor that opens from a toolbox, and the patcher drawing of the Signal flow toolbox (④ Utility).
 * 계층 4 (ui): 툴박스 시그널 플로우의 저장소, 툴박스에서 여는 포트 편집기, 시그널 플로우 툴박스의 패처 그림.
 *
 *   - Per studio, in the PROJECT (appState.studioParams._signalFlow — saved file, autosave, undo): the patch. In this
 *     browser (localStorage, a view setting): per toolbox, whether its ports are open (the small ⇄ button).
 *   - A box can receive from several boxes and send to several (many-to-many). Boxes in the same stage are parallel.
 *   - Editing first turns the shown patch into the user's own (`custom`), so what you see is what you edit. Cords of
 *     switched-off toolboxes are collapsed (bypass) at that moment. "Serial" goes back to the order-derived default.
 *   - Only the sound stages are patched (core/signal-flow.js PITCH_STAGES + extra boxes, ui/stage-racks.js): the order is
 *     HEARD, parallel branches too (each branch at 1/N, modules/discretize.js eachBranch). ▲ / ▼ inside a box trade it
 *     with its neighbour; ⋯ adds extra in / out ports (a record: not heard yet).
 * Imports: core/* (state, signal-flow, i18n), ui/option-inspector.js (help).
 */

import { I18N, t } from '../core/i18n.js';
import { appState, dispatch, subscribe, resetHistory } from '../core/state.js';
import { HELP_DB } from './option-inspector.js';
import { listInstances, studioShortName } from '../core/manager-state.js';
import { PORT_PRESETS, PRESET_NAMES, normalizePortType, presetOf, portTypeText, portCompat } from '../core/port-types.js';
import { SRC, DST, RESULT_MAX, PORT_MAX, stageRank, serialEdges, normalizeFlow, createFlow, effectiveEdges, addEdge, removeEdge, inputsOf, outputsOf, isUnpatched, stagesOf, parallelGroups, isSerial, setFlowSource, flowChanged } from '../core/signal-flow.js';

const LEGACY_FLOW_KEY = 'flexatone.signalFlow.v1'; // before 0.106.0: { [studio]: Flow } in this browser / 0.106.0 이전 브라우저 저장
const PORTS_KEY = 'flexatone.flowPorts.v2'; // { [studio]: { [rackKey]: true } } — hidden unless set to true (v1 was open by default)

Object.assign(I18N.en, {
  'sf.title': 'Signal flow',
  'sf.sub': 'who sends to whom — drag ● bottom → ● top',
  'sf.serial': 'Serial',
  'sf.serialTip': 'Back to the default order: Discretize, then vibrato',
  'sf.state.serial': 'serial',
  'sf.state.custom': 'custom patch',
  'sf.state.parallel': 'parallel',
  'sf.in': 'in',
  'sf.out': 'out',
  'sf.from': 'Receives from',
  'sf.to': 'Sends to',
  'sf.none': '—',
  'sf.unpatched': 'unpatched',
  'sf.toggle': 'Signal flow of this toolbox: open / close its ports',
  'sf.hint': 'Drag from a box’s bottom dot to another box’s top dot to patch it · click a cord to cut it · a box may take and give several',
  'sf.err.cycle': 'That cord would close a loop',
  'sf.err.dup': 'Already patched',
  'sf.err.self': 'A box cannot feed itself',
  'sf.err.src-in': 'Nothing goes into the monitors',
  'sf.err.dst-out': 'Nothing leaves the output',
  'sf.close': 'Close',
  'sf.heard.discFirst': 'Heard: Discretize → vibrato (the vibrato stays smooth around the grid points)',
  'sf.heard.vibFirst': 'Heard: vibrato → Discretize (the vibrato itself is drawn to the grid / held in time steps)',
  'sf.heard.parallel': 'Heard: each parallel branch plays at 1/N of the level, summed',
  'sf.heard.fixedStudio': 'This studio plays its vibrato inside its sound engine: Discretize → vibrato, whatever the patch',
  'sf.heard.none': 'Switch on Discretize and Voice tremolo · vibrato to patch their order',
  'sf.fixed': (list) => `Order-free (not in the patch): ${list}`,
  'sf.heard.waveRidge': '— Ridge sonification only; the spectral modes keep Discretize → vibrato',
  'sf.vibBox': 'Vibrato (voice)',
  'sf.heardPath': 'Heard:',
});
Object.assign(I18N.ko, {
  'sf.title': '시그널 플로우',
  'sf.sub': '누가 누구에게 보내는지 — 출력 ● → 입력 ●로 끌기',
  'sf.serial': '직렬',
  'sf.serialTip': '기본 순서로: 이산화 다음 비브라토',
  'sf.state.serial': '직렬',
  'sf.state.custom': '사용자 패치',
  'sf.state.parallel': '병렬',
  'sf.in': '입력',
  'sf.out': '출력',
  'sf.from': '받는 곳',
  'sf.to': '보내는 곳',
  'sf.none': '—',
  'sf.unpatched': '연결 없음',
  'sf.toggle': '이 툴박스의 시그널 플로우: 포트 열기 / 닫기',
  'sf.hint': '상자의 아래쪽 점에서 다른 상자의 위쪽 점으로 끌어 연결 · 선을 클릭하면 끊김 · 한 상자가 여러 개를 받고 줄 수 있음',
  'sf.err.cycle': '그 선은 순환(루프)을 만듭니다',
  'sf.err.dup': '이미 연결되어 있습니다',
  'sf.err.self': '상자는 자기 자신에게 보낼 수 없습니다',
  'sf.err.src-in': '모니터로 들어가는 선은 없습니다',
  'sf.err.dst-out': '출력에서 나가는 선은 없습니다',
  'sf.close': '닫기',
  'sf.heard.discFirst': '들리는 순서: 이산화 → 비브라토 (비브라토는 격자점 둘레에서 매끄럽게 흔들림)',
  'sf.heard.vibFirst': '들리는 순서: 비브라토 → 이산화 (비브라토 자체가 격자로 당겨지고 / 시간 단위로 붙잡힘)',
  'sf.heard.parallel': '들리는 방식: 병렬 가지마다 1/N 레벨로 연주되어 합쳐짐',
  'sf.heard.fixedStudio': '이 스튜디오는 비브라토를 소리 엔진 안에서 처리합니다: 패치와 상관없이 이산화 → 비브라토',
  'sf.heard.none': '이산화와 보이스 트레몰로·비브라토를 켜면 둘의 순서를 연결할 수 있습니다',
  'sf.fixed': (list) => `순서와 무관 (패치에 없음): ${list}`,
  'sf.heard.waveRidge': '— 리지 소리화에서만. 스펙트럼 모드는 이산화 → 비브라토 유지',
  'sf.vibBox': '비브라토 (보이스)',
  'sf.heardPath': '들리는 순서:',
});
HELP_DB['app.signalFlow'] = {
  en: { title: 'Signal flow', summary: 'The order of the toolboxes whose order changes the sound: Discretize and the vibrato of Voice tremolo · vibrato. Patched like Max/MSP.', detail: 'Default = Discretize → vibrato: the vibrato swings smoothly around the grid points. Patch vibrato → Discretize and the vibrato itself is drawn to the pitch grid (a trill between neighbouring steps) and held by the time axis. The other toolboxes are parameters of the studio engine or multiply the level (gain, Lines, tremolos) — their order changes nothing, so they have no ports and are listed under the patch. Drag from a box’s bottom dot to another box’s top dot to add a cord, click a cord to cut it; loops are refused. A parallel patch is heard: each branch from the monitors to the output plays at 1/N of the level and they are summed (no path = silent). ▲ / ▼ inside a box trade it with its neighbour; ⋯ adds extra in / out ports (kept in the project, not heard yet). + Discretize / + Vibrato place another box with its own settings. Risset runs its vibrato in its DSP loop and keeps the default order. The ⇄ button on Discretize / Voice tremolo · vibrato shows their ports. Saved per studio in the project (undoable).', formula: '' },
  ko: { title: '시그널 플로우', summary: '순서가 소리를 바꾸는 툴박스의 순서: 이산화와, 보이스 트레몰로·비브라토의 비브라토. Max/MSP처럼 연결합니다.', detail: '기본은 이산화 → 비브라토입니다: 비브라토가 격자점 둘레에서 매끄럽게 흔들립니다. 비브라토 → 이산화로 연결하면 비브라토 자체가 음고 격자로 당겨지고(이웃한 계단 사이의 트릴), 시간 축에서는 비브라토도 붙잡힙니다. 나머지 툴박스는 스튜디오 엔진의 파라미터이거나 레벨을 곱하는 것(게인, 선, 트레몰로)이라 순서가 소리를 바꾸지 않으므로 포트가 없고 패치 아래에 나열됩니다. 상자의 아래쪽 점에서 다른 상자의 위쪽 점으로 끌면 선이 생기고, 선을 클릭하면 끊깁니다. 순환은 거부됩니다. 병렬 패치도 들립니다: 모니터에서 출력까지의 가지마다 1/N 레벨로 연주되어 합쳐집니다(경로가 없으면 무음). 상자 안의 ▲ / ▼는 이웃 상자와 자리를 바꾸고, ⋯는 추가 입력 / 출력 포트를 만듭니다(프로젝트에 저장, 아직 소리에는 반영 안 됨). + 이산화 / + 비브라토는 자기 설정을 가진 상자를 하나 더 배치합니다. 리세는 비브라토를 DSP 루프 안에서 처리하므로 기본 순서를 유지합니다. 이산화 / 보이스 트레몰로·비브라토의 ⇄ 버튼이 포트를 보여 줍니다. 스튜디오별로 프로젝트에 저장됩니다(실행 취소 가능).', formula: '' },
};
HELP_DB['app.flowToggle'] = {
  en: { title: 'Signal flow button', summary: 'Shows / hides the ◀ in and out ▶ ports of this toolbox (who it receives from, who it sends to). They are hidden by default.', detail: 'Click a port to change it. Only Discretize and Voice tremolo · vibrato have it: the other toolboxes are not in the patch (their order does not change the sound).', formula: '' },
  ko: { title: '시그널 플로우 버튼', summary: '이 툴박스의 ◀ 입력 · 출력 ▶ 포트(누구에게서 받고 누구에게 보내는지)를 보이거나 숨깁니다. 기본은 숨김입니다.', detail: '포트를 클릭하면 바꿀 수 있습니다. 이산화와 보이스 트레몰로·비브라토에만 있습니다: 다른 툴박스는 패치에 없습니다(순서가 소리를 바꾸지 않음).', formula: '' },
};

// ==========================================================================
// Store / 저장소
// ==========================================================================

// The patch is part of the PROJECT (saved file, autosave, undo): appState.studioParams._signalFlow[studio], only
// custom patches are stored (absent = the default serial order). Which ports are shown is a view setting of this
// browser (localStorage). 패치는 프로젝트에 저장 (파일·자동 저장·실행 취소). 포트 표시 여부만 이 브라우저 설정.
export const FLOW_PARAM_KEY = '_signalFlow';
let ports = {};
const listeners = new Set();
try { ports = JSON.parse(globalThis.localStorage?.getItem(PORTS_KEY) || '{}') || {}; } catch { ports = {}; }
function savePorts() {
  try { globalThis.localStorage?.setItem(PORTS_KEY, JSON.stringify(ports)); } catch { /* session only */ }
}
const storedFlows = (s = appState) => {
  const all = s.studioParams?.[FLOW_PARAM_KEY];
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
};
setFlowSource((studio) => getFlow(studio)); // the renderers read the pitch order through core / 렌더러는 core로 순서를 읽음
const emit = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } };

// Any change of the stored patches (an edit, undo / redo, loading a project) re-lays out and re-keys the renderers.
// 저장된 패치가 바뀌면 (편집·실행 취소·프로젝트 불러오기) 다시 배치하고 렌더러 캐시를 갱신
let lastSig = JSON.stringify(storedFlows());
subscribe(() => {
  const sig = JSON.stringify(storedFlows());
  if (sig === lastSig) return;
  lastSig = sig;
  emit();
  flowChanged(); // the pitch order may have changed / 음고 순서가 바뀌었을 수 있음
});

/** Subscribe to flow / port changes (re-layout). Returns unsubscribe. */
export function onFlowChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export const getFlow = (studio) => normalizeFlow(storedFlows()[studio]);

/** Store a studio's patch in the project (one undo step). / 스튜디오 패치를 프로젝트에 저장 (실행 취소 1단계) */
export function setFlow(studio, flow) {
  const f = normalizeFlow(flow);
  const cur = storedFlows()[studio];
  // a record is kept while it has cords of its own or Result monitors / 사용자 선 또는 Result 모니터가 있으면 기록 유지
  const hasPorts = Object.keys(f.ports).length > 0;
  const next = f.custom || f.results.length || f.stages.length || hasPorts
    ? { custom: f.custom, edges: f.custom ? f.edges : [], ...(f.results.length ? { results: f.results } : {}), ...(f.stages.length ? { stages: f.stages } : {}), ...(hasPorts ? { ports: f.ports } : {}) }
    : null;
  if (JSON.stringify(cur ?? null) === JSON.stringify(next)) return;
  dispatch({
    type: 'signalFlow/set',
    history: true,
    scope: ['signalFlow', 'transport'],
    mutate: (s) => {
      const all = { ...storedFlows(s) };
      if (next) all[studio] = next; else delete all[studio];
      const sp = { ...(s.studioParams || {}) };
      if (Object.keys(all).length) sp[FLOW_PARAM_KEY] = all; else delete sp[FLOW_PARAM_KEY];
      s.studioParams = sp;
    },
  });
}

/**
 * Patches made before 0.106.0 lived in this browser (localStorage). Once, at start-up after the autosave is back:
 * when the project has no patch of its own they move into it; the old browser entry is removed either way.
 * 0.106.0 이전 패치(브라우저 저장)를 한 번만 프로젝트로 옮김 (프로젝트에 패치가 없을 때). 옛 항목은 삭제.
 */
export function adoptLegacyFlows() {
  let legacy = null;
  try { legacy = JSON.parse(globalThis.localStorage?.getItem(LEGACY_FLOW_KEY) || 'null'); } catch { legacy = null; }
  try { globalThis.localStorage?.removeItem(LEGACY_FLOW_KEY); } catch { /* ignore */ }
  if (!legacy || typeof legacy !== 'object' || Object.keys(storedFlows()).length) return false;
  const all = {};
  for (const [studio, f] of Object.entries(legacy)) { const n = normalizeFlow(f); if (n.custom) all[studio] = { custom: true, edges: n.edges }; }
  if (!Object.keys(all).length) return false;
  dispatch({
    type: 'signalFlow/adopt',
    scope: ['signalFlow', 'transport'],
    mutate: (s) => { s.studioParams = { ...(s.studioParams || {}), [FLOW_PARAM_KEY]: all }; },
  });
  resetHistory(); // the moved patch is the start of the undo history (nothing to undo past it) / 실행 취소 기준점
  return true;
}

/** Back to the default serial patch. / 기본 직렬로 */
export function resetFlow(studio) { const f = getFlow(studio); setFlow(studio, { ...createFlow(), results: f.results, stages: f.stages, ports: f.ports }); } // Result monitors stay / Result 모니터는 유지

// --------------------------------------------------------------------------
// Result monitors (core/signal-flow.js normalizeResults): added like toolboxes, placed on the chain here.
// Result 모니터: 툴박스처럼 추가하고, 체인 위 자리를 여기서 정함.
// --------------------------------------------------------------------------

Object.assign(I18N.en, {
  'sf.result': 'Result',
  'sf.resTip': 'Result monitor: drag a cord from any ● outlet onto it to choose the point it shows · click to jump to it',
  'sf.tapTip': 'As heard: drag onto a Result box',
});
Object.assign(I18N.ko, {
  'sf.result': 'Result',
  'sf.resTip': 'Result 모니터: 아무 ● 출력에서 이 상자로 선을 끌면 보여 줄 지점이 바뀜 · 클릭하면 모니터로 이동',
  'sf.tapTip': '들리는 그대로: Result 상자로 끌기',
});

export const getResults = (studio) => getFlow(studio).results;

function editResults(studio, fn) {
  const f = getFlow(studio);
  setFlow(studio, { ...f, results: fn(f.results.map((r) => ({ ...r }))) });
}

/** Add a Result monitor (as heard by default). Returns its id or null when the studio has RESULT_MAX. / 추가 */
export function addResult(studio, at = DST) {
  const list = getResults(studio);
  if (list.length >= RESULT_MAX) return null;
  let n = 1;
  while (list.some((r) => r.id === `r${n}`)) n++;
  editResults(studio, (l) => [...l, { id: `r${n}`, name: '', at }]);
  return `r${n}`;
}
export function setResult(studio, id, patch) { editResults(studio, (l) => l.map((r) => (r.id === id ? { ...r, ...patch } : r))); }
export function removeResult(studio, id) { editResults(studio, (l) => l.filter((r) => r.id !== id)); }
/** Default name: "Result 2". / 기본 이름 */
export const resultName = (r) => r.name || `${t('sf.result')} ${r.id.slice(1)}`;

export const flowPortsOpen = (studio, key) => ports[studio]?.[key] === true; // hidden by default / 기본은 숨김
export function setFlowPorts(studio, key, on) {
  ports[studio] = { ...(ports[studio] || {}) };
  if (on) ports[studio][key] = true; else delete ports[studio][key];
  savePorts();
  emit();
}

/**
 * The patch as drawn now: stored cords between the switched-on boxes (off boxes bypassed) — or the serial default.
 * @param {string} studio @param {string[]} onKeys switched-on signal toolboxes in group order
 */
export function resolveEdges(studio, onKeys) {
  return effectiveEdges(getFlow(studio), onKeys);
}

/**
 * Edit the patch. The shown patch becomes the user's own first; `fn(flow)` returns { ok, flow, reason? } (addEdge /
 * removeEdge) or a Flow. Returns { ok, reason? }. 편집: 보이는 패치를 사용자 패치로 만든 뒤 적용
 */
export function editFlow(studio, onKeys, fn) {
  const f0 = getFlow(studio);
  const cur = { custom: true, edges: resolveEdges(studio, onKeys), results: f0.results, stages: f0.stages, ports: f0.ports };
  const r = fn(cur);
  const next = r && 'flow' in r ? r.flow : r;
  if (r && r.ok === false) return { ok: false, reason: r.reason };
  setFlow(studio, normalizeFlow(next));
  return { ok: true };
}

/**
 * Put the stage toolboxes one after another in this order (a serial patch); the default order clears the user's
 * cords. Result monitors stay. / 단계 툴박스를 이 순서의 직렬로 (기본 순서면 사용자 선을 지움)
 */
export function setStageOrder(studio, keys) {
  const { results, stages, ports } = getFlow(studio);
  const def = [...keys].sort((a, b) => stageRank(a) - stageRank(b));
  if (def.join() === keys.join()) setFlow(studio, { ...createFlow(), results, stages, ports });
  else setFlow(studio, { custom: true, edges: serialEdges(keys), results, stages, ports });
}

/**
 * The stage next to a box in the patch: dir −1 = the first box feeding it, +1 = the first box it feeds (not the
 * monitors / output). / 패치에서 이웃한 단계 상자 (−1 = 앞, +1 = 뒤)
 */
export function neighborOf(edges, key, dir) {
  const e = dir < 0 ? edges.find((x) => x[1] === key && x[0] !== SRC) : edges.find((x) => x[0] === key && x[1] !== DST);
  return e ? (dir < 0 ? e[0] : e[1]) : null;
}

/**
 * ▲ / ▼ inside a patcher box: the box trades places with its neighbour — every cord keeps its shape, the two labels
 * swap (works in a serial chain and inside a parallel branch). / 상자 안의 ▲ / ▼: 이웃 상자와 자리 바꾸기 (선 모양은 그대로)
 */
export function moveBox(studio, onKeys, key, dir) {
  const other = neighborOf(resolveEdges(studio, onKeys), key, dir);
  if (!other) return { ok: false };
  const sw = (k) => (k === key ? other : k === other ? key : k);
  return editFlow(studio, onKeys, (f) => ({ ...f, edges: f.edges.map(([a, b]) => [sw(a), sw(b)]) }));
}

// --------------------------------------------------------------------------
// Extra in / out ports of a box (core/signal-flow.js normalizePorts). An empty inlet can take a source from any
// studio of the project. A RECORD for now: what arrives is not mixed into the sound yet.
// 상자의 추가 입력 / 출력 포트. 빈 입력은 프로젝트의 어느 스튜디오에서든 소스를 받을 수 있음. 아직은 기록만 (소리에 섞이지 않음).
// --------------------------------------------------------------------------

Object.assign(I18N.en, {
  'sf.up': 'Move up: trade places with the box that feeds it',
  'sf.down': 'Move down: trade places with the box it feeds',
  'sf.opts': 'Options: add in / out ports',
  'sf.addIn': '+ in',
  'sf.addOut': '+ out',
  'sf.port.in': (n) => `in ${n}`,
  'sf.port.out': (n) => `out ${n}`,
  'sf.port.empty': '(empty) — choose a source',
  'sf.port.remove': 'Remove this port',
  'sf.port.full': (n) => `At most ${n} per side`,
  'sf.port.note': 'Extra ports are kept with the project; what arrives on them is not heard yet (see the proposal of what each toolbox can send and receive).',
  'sf.port.inst': 'Track',
  'sf.port.box': 'Out port',
  'sf.port.inTip': 'Extra inlet — click to choose a source (any studio)',
  'sf.port.outTip': 'Extra outlet — other boxes can take it as a source',
  'sf.port.type': 'Type of value this port carries',
  'sf.port.custom': 'own combination',
  'sf.pt.C': 'C · control curve', 'sf.pt.P': 'P · pitch lines', 'sf.pt.A': 'A · level per voice', 'sf.pt.E': 'E · events',
  'sf.pt.phase': 'phase (wraps)', 'sf.pt.pos': 'position x·y·z', 'sf.pt.F': 'F · 2-D field', 'sf.pt.Ft': 'F(t) · field in time',
  'sf.pt.T': 'T · timbre (per harmonic)', 'sf.pt.dist': 'pitch distribution', 'sf.pt.grid': 'pitch grid (points)', 'sf.pt.warp': 'warp (time·pitch map)', 'sf.pt.cat': 'choice (category)',
  'sf.cx.direct': '✓ direct',
  'sf.cx.no': '✕ cannot connect',
  'sf.cx.no.category': 'a choice feeds only a choice',
  'sf.cx.no.map': 'a warp feeds only a warp',
  'sf.cx.map-axes': 'map the axes', 'sf.cx.sample': 'read at a point', 'sf.cx.extend': 'hold along new axes', 'sf.cx.to-function': 'events → curve',
  'sf.cx.to-points': 'curve → events', 'sf.cx.pick': 'one component', 'sf.cx.spread': 'scalar → vector', 'sf.cx.reduce': 'mix the voices',
  'sf.cx.pair': 'same for each voice', 'sf.cx.unwrap': 'unwrap the phase', 'sf.cx.wrap': 'wrap to a phase', 'sf.cx.normalize': 'normalize', 'sf.cx.scale': 'convert units',
});
Object.assign(I18N.ko, {
  'sf.up': '위로: 이 상자에 보내는 상자와 자리 바꾸기',
  'sf.down': '아래로: 이 상자가 보내는 상자와 자리 바꾸기',
  'sf.opts': '옵션: 입력 / 출력 포트 추가',
  'sf.addIn': '+ 입력',
  'sf.addOut': '+ 출력',
  'sf.port.in': (n) => `입력 ${n}`,
  'sf.port.out': (n) => `출력 ${n}`,
  'sf.port.empty': '(비어 있음) — 소스 고르기',
  'sf.port.remove': '이 포트 빼기',
  'sf.port.full': (n) => `한쪽에 최대 ${n}개`,
  'sf.port.note': '추가 포트는 프로젝트에 저장됩니다. 들어오는 값은 아직 소리에 반영되지 않습니다 (툴박스마다 주고받을 수 있는 값 제안 참고).',
  'sf.port.inst': '트랙',
  'sf.port.box': '출력 포트',
  'sf.port.inTip': '추가 입력 — 클릭해 소스 고르기 (어느 스튜디오든)',
  'sf.port.outTip': '추가 출력 — 다른 상자가 소스로 가져갈 수 있음',
  'sf.port.type': '이 포트가 실어 나르는 값의 형식',
  'sf.port.custom': '직접 조합',
  'sf.pt.C': 'C · 제어 곡선', 'sf.pt.P': 'P · 음고 선', 'sf.pt.A': 'A · 보이스별 볼륨', 'sf.pt.E': 'E · 이벤트',
  'sf.pt.phase': '위상 (돌아감)', 'sf.pt.pos': '위치 x·y·z', 'sf.pt.F': 'F · 2D 장', 'sf.pt.Ft': 'F(t) · 시간에 따라 변하는 장',
  'sf.pt.T': 'T · 음색 (배음별)', 'sf.pt.dist': '음고 분포', 'sf.pt.grid': '음고 격자 (점)', 'sf.pt.warp': '변형 (시간·음고 좌표)', 'sf.pt.cat': '선택 (범주)',
  'sf.cx.direct': '✓ 바로 연결',
  'sf.cx.no': '✕ 연결 불가',
  'sf.cx.no.category': '선택(범주)은 선택에만',
  'sf.cx.no.map': '변형은 변형에만',
  'sf.cx.map-axes': '축 대응 정하기', 'sf.cx.sample': '한 지점에서 읽기', 'sf.cx.extend': '새 축 방향으로 유지', 'sf.cx.to-function': '이벤트 → 곡선',
  'sf.cx.to-points': '곡선 → 이벤트', 'sf.cx.pick': '성분 하나', 'sf.cx.spread': '스칼라 → 벡터', 'sf.cx.reduce': '보이스 섞기',
  'sf.cx.pair': '보이스마다 같게', 'sf.cx.unwrap': '위상 펼치기', 'sf.cx.wrap': '위상으로 감기', 'sf.cx.normalize': '정규화', 'sf.cx.scale': '단위 변환',
});

export const portsOf = (studio, node) => getFlow(studio).ports[node] || { ins: [], outs: [] };

function editPorts(studio, node, fn) {
  const f = getFlow(studio);
  const cur = f.ports[node] || { ins: [], outs: [] };
  const next = fn({ ins: cur.ins.map((x) => ({ ...x })), outs: cur.outs.map((x) => ({ ...x })) });
  const ports = { ...f.ports };
  if (next.ins.length || next.outs.length) ports[node] = next; else delete ports[node];
  setFlow(studio, { ...f, ports });
}
/** Add an inlet ('in') or outlet ('out') to a box. Returns its id or null when full. / 포트 추가 */
export function addPort(studio, node, dir) {
  const side = dir === 'in' ? 'ins' : 'outs';
  const list = portsOf(studio, node)[side];
  if (list.length >= PORT_MAX) return null;
  const pre = dir === 'in' ? 'i' : 'o';
  let n = 1;
  while (list.some((x) => x.id === `${pre}${n}`)) n++;
  editPorts(studio, node, (p) => { p[side].push({ id: `${pre}${n}` }); return p; });
  return `${pre}${n}`;
}
export function removePort(studio, node, id) {
  editPorts(studio, node, (p) => ({ ins: p.ins.filter((x) => x.id !== id), outs: p.outs.filter((x) => x.id !== id) }));
}
/** src = { studio, node: instance id } (a track) or { studio, node: box key, port: 'oN' } (another box's outlet) or null */
export function setPortSrc(studio, node, id, src) {
  editPorts(studio, node, (p) => ({ ...p, ins: p.ins.map((x) => (x.id === id ? (src ? { id, src } : { id }) : x)) }));
}

/** Set what a port carries (a preset name or a descriptor). / 포트가 실어 나르는 형식 */
export function setPortType(studio, node, id, type) {
  const ty = normalizePortType(type);
  editPorts(studio, node, (p) => ({ ins: p.ins.map((x) => (x.id === id ? { ...x, type: ty } : x)), outs: p.outs.map((x) => (x.id === id ? { ...x, type: ty } : x)) }));
}

/** Compatibility in words: "✓ direct", "≈ mix the voices → convert units", "✕ …". / 호환성 문장 */
export function compatText(outType, inType) {
  const c = portCompat(outType, inType);
  if (!c.ok) return `${t('sf.cx.no')} (${t(`sf.cx.no.${c.reason}`)})`;
  return c.steps.length ? `≈ ${c.steps.map((x) => t(`sf.cx.${x}`)).join(' → ')}` : t('sf.cx.direct');
}

/** Every source an inlet can take, in the whole project. / 입력이 받을 수 있는 모든 소스 */
export function portSources() {
  const out = [];
  for (const inst of listInstances()) out.push({ value: `inst|${inst.studio}|${inst.id}`, label: `${t('sf.port.inst')} · ${inst.name || studioShortName(inst.studio)}`, src: { studio: inst.studio, node: inst.id }, type: PORT_PRESETS.P });
  for (const [studio, rec] of Object.entries(storedFlows())) {
    for (const [node, p] of Object.entries(normalizeFlow(rec).ports)) {
      for (const o of p.outs) out.push({ value: `out|${studio}|${node}|${o.id}`, label: `${t('sf.port.box')} · ${studioShortName(studio)} · ${node.replace(/^stage:/, '')} · ${o.id}`, src: { studio, node, port: o.id }, type: o.type });
    }
  }
  return out;
}
const srcValue = (src) => (!src ? '' : src.port ? `out|${src.studio}|${src.node}|${src.port}` : `inst|${src.studio}|${src.node}`);

/** The ⋯ menu of a patcher box: add / remove ports, choose an inlet's source. / 상자의 ⋯ 메뉴 */
export function openBoxMenu(anchor, { studio, key, title }) {
  closeFlowPopover();
  const box = document.createElement('div');
  box.className = 'fx-flow-pop';
  box.dataset.pfMenu = key;
  box.style.width = '340px'; // type + source pickers side by side / 형식·소스 선택이 나란히
  box.style.maxWidth = 'calc(100vw - 16px)';
  box.addEventListener('pointerdown', (e) => e.stopPropagation());
  const paint = () => {
    const p = portsOf(studio, key);
    box.replaceChildren();
    const h = document.createElement('div');
    h.className = 'fx-flow-pop-h';
    h.textContent = title;
    box.append(h);
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:4px;padding:2px 0 4px';
    for (const dir of ['in', 'out']) {
      const full = p[dir === 'in' ? 'ins' : 'outs'].length >= PORT_MAX;
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'fx-tray-btn', textContent: t(dir === 'in' ? 'sf.addIn' : 'sf.addOut'), disabled: full, title: full ? t('sf.port.full', PORT_MAX) : '' });
      b.dataset.pfAddPort = dir;
      b.addEventListener('click', () => { addPort(studio, key, dir); paint(); });
      bar.append(b);
    }
    box.append(bar);
    const sources = portSources().filter((x) => !(x.src.port && x.src.studio === studio && x.src.node === key));
    for (const [list, dir] of [[p.ins, 'in'], [p.outs, 'out']]) {
      for (const port of list) {
        const row = document.createElement('div');
        row.className = 'fx-flow-pop-row';
        row.append(Object.assign(document.createElement('span'), { textContent: t(dir === 'in' ? 'sf.port.in' : 'sf.port.out', port.id.slice(1)), style: 'min-width:46px' }));
        // the type it carries / 실어 나르는 형식
        const ty = document.createElement('select');
        ty.className = 'bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-[11px] text-slate-200';
        ty.style.maxWidth = '118px';
        ty.title = `${t('sf.port.type')}: ${portTypeText(port.type)}`;
        ty.dataset.pfPortType = port.id;
        const pre = presetOf(port.type);
        if (!pre) ty.append(Object.assign(document.createElement('option'), { value: '', textContent: `${t('sf.port.custom')} · ${portTypeText(port.type)}` }));
        for (const n of PRESET_NAMES) ty.append(Object.assign(document.createElement('option'), { value: n, textContent: t(`sf.pt.${n}`) }));
        ty.value = pre;
        ty.addEventListener('change', () => { if (ty.value) { setPortType(studio, key, port.id, ty.value); paint(); } });
        row.append(ty);
        if (dir === 'in') {
          const sel = document.createElement('select');
          sel.className = 'bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-[11px] text-slate-200';
          sel.style.maxWidth = '120px';
          sel.dataset.pfPortSrc = port.id;
          sel.append(Object.assign(document.createElement('option'), { value: '', textContent: t('sf.port.empty') }));
          for (const x of sources) {
            const c = portCompat(x.type, port.type);
            sel.append(Object.assign(document.createElement('option'), { value: x.value, disabled: !c.ok, textContent: `${c.ok ? (c.steps.length ? '≈' : '✓') : '✕'} ${x.label}` }));
          }
          sel.value = srcValue(port.src);
          sel.addEventListener('change', () => { setPortSrc(studio, key, port.id, sources.find((x) => x.value === sel.value)?.src || null); paint(); });
          row.append(sel);
        } else row.append(Object.assign(document.createElement('span'), { textContent: '▶', style: 'flex:1;color:#94a3b8' }));
        const x = Object.assign(document.createElement('button'), { type: 'button', className: 'fx-tray-btn', textContent: '×', title: t('sf.port.remove') });
        x.addEventListener('click', () => { removePort(studio, key, port.id); paint(); });
        row.append(x);
        box.append(row);
        const from = dir === 'in' && port.src ? sources.find((y) => y.value === srcValue(port.src)) : null;
        const info = document.createElement('div');
        info.className = 'text-[10px] text-slate-500 font-mono';
        info.style.padding = '0 0 3px 50px';
        info.textContent = from ? `${portTypeText(from.type)} → ${portTypeText(port.type)} · ${compatText(from.type, port.type)}` : portTypeText(port.type);
        info.dataset.pfPortInfo = port.id;
        box.append(info);
      }
    }
    const foot = document.createElement('div');
    foot.className = 'fx-flow-pop-f';
    foot.textContent = t('sf.port.note');
    const close = Object.assign(document.createElement('button'), { type: 'button', className: 'fx-tray-btn', textContent: t('sf.close') });
    close.addEventListener('click', closeFlowPopover);
    foot.append(close);
    box.append(foot);
  };
  paint();
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - 350, r.left))}px`;
  box.style.top = `${Math.max(8, Math.min(window.innerHeight - 40 - box.offsetHeight, r.bottom + 4))}px`;
  setTimeout(() => {
    const off = (e) => { if (!pop || pop.contains(e.target) || anchor.contains(e.target)) return; closeFlowPopover(); document.removeEventListener('pointerdown', off, true); };
    document.addEventListener('pointerdown', off, true);
  }, 0);
  pop = box;
}

export const connect = (studio, onKeys, from, to) => editFlow(studio, onKeys, (f) => addEdge(f, from, to));
export const disconnect = (studio, onKeys, from, to) => editFlow(studio, onKeys, (f) => removeEdge(f, from, to));

/** "A, B" or "A, B +2" for a port label. / 포트 이름 목록 */
export function namesLabel(names, max = 2) {
  if (!names.length) return t('sf.none');
  return names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} +${names.length - max}`;
}

// ==========================================================================
// Port editor: a small popover opened from a port / 포트 편집기
// ==========================================================================

let pop = null;
export function closeFlowPopover() {
  pop?.remove();
  pop = null;
}

/**
 * @param {HTMLElement} anchor the port button
 * @param {{ studio: string, dir: 'in'|'out', key: string, steps: Array<{key:string,title:string}>, labels: {src:string,dst:string} }} o
 */
export function openFlowPopover(anchor, o) {
  closeFlowPopover();
  const onKeys = o.steps.map((s) => s.key);
  const title = (k) => (k === SRC ? o.labels.src : k === DST ? o.labels.dst : o.steps.find((s) => s.key === k)?.title || k);
  const box = document.createElement('div');
  box.className = 'fx-flow-pop';
  box.addEventListener('pointerdown', (e) => e.stopPropagation());
  const paint = (msg = '') => {
    const edges = resolveEdges(o.studio, onKeys);
    const cands = o.dir === 'in' ? [SRC, ...onKeys.filter((k) => k !== o.key)] : [...onKeys.filter((k) => k !== o.key), DST];
    box.replaceChildren();
    const h = document.createElement('div');
    h.className = 'fx-flow-pop-h';
    h.textContent = `${title(o.key)} — ${t(o.dir === 'in' ? 'sf.from' : 'sf.to')}`;
    box.append(h);
    for (const c of cands) {
      const on = o.dir === 'in' ? edges.some((e) => e[0] === c && e[1] === o.key) : edges.some((e) => e[0] === o.key && e[1] === c);
      const row = document.createElement('label');
      row.className = 'fx-flow-pop-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = on;
      cb.addEventListener('change', () => {
        const [from, to] = o.dir === 'in' ? [c, o.key] : [o.key, c];
        const r = cb.checked ? connect(o.studio, onKeys, from, to) : disconnect(o.studio, onKeys, from, to);
        paint(r.ok ? '' : t(`sf.err.${r.reason}`));
      });
      row.append(cb, Object.assign(document.createElement('span'), { textContent: title(c) }));
      box.append(row);
    }
    const foot = document.createElement('div');
    foot.className = 'fx-flow-pop-f';
    foot.textContent = msg;
    const serial = Object.assign(document.createElement('button'), { type: 'button', className: 'fx-tray-btn', textContent: t('sf.serial'), title: t('sf.serialTip') });
    serial.addEventListener('click', () => { resetFlow(o.studio); paint(); });
    const close = Object.assign(document.createElement('button'), { type: 'button', className: 'fx-tray-btn', textContent: t('sf.close') });
    close.addEventListener('click', closeFlowPopover);
    foot.append(serial, close);
    box.append(foot);
  };
  paint();
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - 250, r.left))}px`;
  box.style.top = `${Math.min(window.innerHeight - 40 - box.offsetHeight, r.bottom + 4)}px`;
  setTimeout(() => {
    const off = (e) => { if (!pop || pop.contains(e.target) || anchor.contains(e.target)) return; closeFlowPopover(); document.removeEventListener('pointerdown', off, true); };
    document.addEventListener('pointerdown', off, true);
  }, 0);
  pop = box;
}

// ==========================================================================
// Patcher drawing (Signal flow toolbox) / 패처 그림
// ==========================================================================

const CAT_COLOR = { src: '#f5f6f8', gen: '#38bdf8', proc: '#a78bfa', post: '#34d399', dst: '#fbbf24', space: '#f472b6', res: '#e879f9' };
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Signature of what the patcher shows (to skip redraws). / 다시 그릴지 판단용 서명 */
export function patcherSig(studio, chain, width) {
  return `${width}|${JSON.stringify(resolveEdges(studio, chain.steps.map((s) => s.key)))}|${JSON.stringify(getResults(studio))}|${JSON.stringify(getFlow(studio).ports)}|${chain.steps.map((s) => `${s.key}:${s.title}`).join('|')}|${chain.dest.label}|${chain.dest.space ? 1 : 0}`;
}

/**
 * Draw the patcher into `box` and wire its mouse handling.
 * @param {HTMLElement} box
 * @param {{ studio: string, chain: { source: string, steps: Array<{key,title,cat,node}>, dest: {label:string,space:boolean} }, jump: (node) => void, notify: (msg: string) => void }} o
 */
export function renderPatcher(box, o) {
  const { studio, chain } = o;
  const keys = chain.steps.map((s) => s.key);
  const edges = resolveEdges(studio, keys);
  const stage = stagesOf(edges, keys);
  const info = new Map([[SRC, { title: chain.source, cat: 'src' }], [DST, { title: chain.dest.label, cat: chain.dest.space ? 'space' : 'dst' }]]);
  for (const s of chain.steps) info.set(s.key, { title: s.title, cat: s.cat, node: s.node });
  // rows = stages, top → bottom like a Max patcher (inlet on top, outlet at the bottom); boxes of one stage stand side by
  // side = parallel. Unpatched boxes wait in the first row next to the monitors. 행 = 단계 (위 → 아래), 같은 행 = 병렬
  const last = Math.max(1, ...keys.map((k) => stage.get(k) ?? 0), 1);
  const rowOf = (k) => (k === SRC ? 0 : k === DST ? last + 1 : stage.get(k) > 0 ? stage.get(k) : 0);
  const rows = new Map();
  for (const k of [SRC, ...keys, DST]) { const c = rowOf(k); rows.set(c, [...(rows.get(c) || []), k]); }
  // Result monitors (ui/result-monitors.js): a box in the row under the point it shows, fed by a dashed cord
  // Result 모니터: 보여 주는 지점 아래 줄의 상자, 점선으로 연결
  const results = getResults(studio);
  const RES = (id) => `@res:${id}`;
  let lastRow = last + 1;
  for (const r of results) {
    const at = r.at === SRC || r.at === DST || keys.includes(r.at) ? r.at : DST;
    const row = at === DST ? last + 2 : rowOf(at) + 1;
    lastRow = Math.max(lastRow, row);
    rows.set(row, [...(rows.get(row) || []), RES(r.id)]);
    info.set(RES(r.id), { title: resultName(r), cat: 'res', at });
  }
  const NW = 132;
  const NH = 24;
  const GX = 10;
  const GY = 24;
  const pos = new Map();
  let W = 0;
  for (const [rIdx, list] of rows) list.forEach((k, c) => { pos.set(k, { x: 6 + c * (NW + GX), y: 6 + rIdx * (NH + GY) }); W = Math.max(W, 6 + (c + 1) * (NW + GX)); });
  const H = 6 + (lastRow + 1) * (NH + GY) - GY + 6;
  const outP = (k) => ({ x: pos.get(k).x + NW / 2, y: pos.get(k).y + NH });
  const inP = (k) => ({ x: pos.get(k).x + NW / 2, y: pos.get(k).y });
  const cord = (a, b) => { const dy = Math.max(14, Math.abs(b.y - a.y) / 2); return `M${a.x} ${a.y} C${a.x} ${a.y + dy}, ${b.x} ${b.y - dy}, ${b.x} ${b.y}`; };
  let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">`;
  for (const [a, b] of edges) {
    const d = cord(outP(a), inP(b));
    const col = CAT_COLOR[info.get(b).cat] || '#6b7482';
    svg += `<path d="${d}" fill="none" stroke="${col}" stroke-opacity=".8" stroke-width="1.6"/><path d="${d}" fill="none" stroke="transparent" stroke-width="9" data-pf-edge="${esc(a)}>${esc(b)}" style="cursor:pointer"><title>${esc(info.get(a).title)} → ${esc(info.get(b).title)}</title></path>`;
  }
  for (const r of results) {
    const k = RES(r.id);
    const d = cord(outP(info.get(k).at), inP(k));
    svg += `<path d="${d}" fill="none" stroke="${CAT_COLOR.res}" stroke-opacity=".75" stroke-width="1.3" stroke-dasharray="4 3"/>`;
  }
  for (const r of results) {
    const k = RES(r.id);
    const { x, y } = pos.get(k);
    const n = info.get(k);
    const label = n.title.length > 15 ? `${n.title.slice(0, 14)}…` : n.title;
    svg += `<g data-pf-res="${esc(r.id)}" style="cursor:pointer"><title>${esc(n.title)} — ${esc(t('sf.resTip'))}</title>`
      + `<rect x="${x}" y="${y}" width="${NW}" height="${NH}" rx="11" fill="#0b0d11" stroke="${CAT_COLOR.res}" stroke-width="1.2"/>`
      + `<text x="${x + 11}" y="${y + 16}" fill="#f5d0fe" font-size="10.5" font-family="ui-monospace, monospace" style="pointer-events:none">◉ ${esc(label)}</text>`
      + `<circle cx="${x + NW / 2}" cy="${y}" r="4.5" fill="${CAT_COLOR.res}" stroke="#0b0d11" data-pf-resin="${esc(r.id)}" style="cursor:crosshair"/>`
      + '</g>';
  }
  for (const k of [SRC, ...keys, DST]) {
    const { x, y } = pos.get(k);
    const n = info.get(k);
    const c = CAT_COLOR[n.cat] || '#6b7482';
    const dim = k !== SRC && k !== DST && isUnpatched(edges, k);
    const stageBox = k !== SRC && k !== DST;
    const label = n.title.length > (stageBox ? 13 : 16) ? `${n.title.slice(0, stageBox ? 12 : 15)}…` : n.title;
    // ▲ / ▼ (trade places with the neighbour) on the left, ⋯ (ports) on the right / 왼쪽 ▲▼, 오른쪽 ⋯
    const up = stageBox && neighborOf(edges, k, -1);
    const dn = stageBox && neighborOf(edges, k, 1);
    const ctl = !stageBox ? ''
      : `<g data-pf-move="${esc(k)}|-1" style="cursor:${up ? 'pointer' : 'default'}" opacity="${up ? 1 : 0.25}"><title>${esc(t('sf.up'))}</title><rect x="${x + 2}" y="${y + 2}" width="12" height="10" fill="transparent"/><path d="M${x + 4} ${y + 10} L${x + 8} ${y + 4} L${x + 12} ${y + 10} Z" fill="#cbd5e1"/></g>`
      + `<g data-pf-move="${esc(k)}|1" style="cursor:${dn ? 'pointer' : 'default'}" opacity="${dn ? 1 : 0.25}"><title>${esc(t('sf.down'))}</title><rect x="${x + 2}" y="${y + 12}" width="12" height="10" fill="transparent"/><path d="M${x + 4} ${y + 14} L${x + 8} ${y + 20} L${x + 12} ${y + 14} Z" fill="#cbd5e1"/></g>`
      + `<g data-pf-opts="${esc(k)}" style="cursor:pointer"><title>${esc(t('sf.opts'))}</title><rect x="${x + NW - 16}" y="${y + 3}" width="13" height="18" rx="2" fill="transparent"/><text x="${x + NW - 14}" y="${y + 16}" fill="#94a3b8" font-size="12" font-family="ui-monospace, monospace" style="pointer-events:none">⋯</text></g>`;
    const pp = stageBox ? portsOf(studio, k) : { ins: [], outs: [] };
    // port shape by kind: square = function, round = points, diamond-ish = category / 모양: 네모 = 함수, 동그라미 = 점, 범주 = 둥근 네모
    const rx = (q) => (q.type?.kind === 'points' ? 3.5 : q.type?.kind === 'category' ? 2 : 1);
    const typeTip = (q) => `${presetOf(q.type) || t('sf.port.custom')} · ${portTypeText(q.type)}`;
    const extra = pp.ins.map((q, i) => `<rect x="${x + NW / 2 + 12 + i * 11 - 3.5}" y="${y - 3.5}" width="7" height="7" rx="${rx(q)}" fill="${q.src ? c : '#0b0d11'}" stroke="${c}" stroke-width="1.2" data-pf-pin="${esc(k)}|${q.id}" style="cursor:pointer"><title>${esc(t('sf.port.in', q.id.slice(1)))} · ${esc(typeTip(q))} — ${esc(t('sf.port.inTip'))}</title></rect>`).join('')
      + pp.outs.map((q, i) => `<rect x="${x + NW / 2 + 12 + i * 11 - 3.5}" y="${y + NH - 3.5}" width="7" height="7" rx="${rx(q)}" fill="${c}" stroke="#0b0d11" data-pf-pout="${esc(k)}|${q.id}" style="cursor:pointer"><title>${esc(t('sf.port.out', q.id.slice(1)))} · ${esc(typeTip(q))} — ${esc(t('sf.port.outTip'))}</title></rect>`).join('');
    svg += `<g ${stageBox ? `data-pf-box="${esc(k)}"` : ''} opacity="${dim ? 0.55 : 1}"><title>${esc(n.title)}${dim ? ` (${esc(t('sf.unpatched'))})` : ''}</title>`
      + `<rect x="${x}" y="${y}" width="${NW}" height="${NH}" rx="3" fill="#0b0d11" stroke="${c}" stroke-width="1.2" ${dim ? 'stroke-dasharray="3 3"' : ''}/>`
      + `<text x="${x + (stageBox ? 18 : 9)}" y="${y + 16}" fill="#d6dae1" font-size="10.5" font-family="ui-monospace, monospace" style="pointer-events:none">${esc(label)}</text>`
      + ctl + extra
      + (k !== SRC ? `<circle cx="${x + NW / 2}" cy="${y}" r="4.5" fill="${c}" stroke="#0b0d11" data-pf-in="${esc(k)}" style="cursor:crosshair"/>` : '')
      + (k !== DST ? `<circle cx="${x + NW / 2}" cy="${y + NH}" r="4.5" fill="${c}" stroke="#0b0d11" data-pf-out="${esc(k)}" style="cursor:crosshair"/>`
        : `<circle cx="${x + NW / 2}" cy="${y + NH}" r="4" fill="#0b0d11" stroke="${CAT_COLOR.res}" stroke-width="1.4" data-pf-out="${esc(k)}" style="cursor:crosshair"><title>${esc(t('sf.tapTip'))}</title></circle>`)
      + '</g>';
  }
  svg += '</svg>';
  const par = parallelGroups(edges, keys).length;
  const state = !isSerial(edges, keys) ? (par ? 'parallel' : 'custom') : 'serial';
  box.innerHTML = `<div class="fx-pf-scroll">${svg}</div>`;
  box.dataset.pfState = state;

  const svgEl = box.querySelector('svg');
  const toLocal = (e) => { const r = svgEl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  box.onpointerdown = (e) => {
    const out = e.target.closest?.('[data-pf-out]');
    if (!out) return;
    e.preventDefault();
    const from = out.dataset.pfOut;
    const tmp = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    tmp.setAttribute('fill', 'none');
    tmp.setAttribute('stroke', '#d6dae1');
    tmp.setAttribute('stroke-dasharray', '4 3');
    tmp.setAttribute('stroke-width', '1.4');
    svgEl.append(tmp);
    const move = (ev) => tmp.setAttribute('d', cord(outP(from), toLocal(ev)));
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      tmp.remove();
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const res = el?.closest?.('[data-pf-resin], [data-pf-res]');
      if (res) { setResult(studio, res.dataset.pfResin || res.dataset.pfRes, { at: from }); return; } // a Result shows this point / Result가 이 지점을 보여 줌
      const hit = el?.closest?.('[data-pf-in]');
      if (!hit) return;
      if (from === DST) { o.notify(t('sf.err.dst-out')); return; }
      const r = connect(studio, keys, from, hit.dataset.pfIn);
      if (!r.ok) o.notify(t(`sf.err.${r.reason}`));
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    move(e);
  };
  box.onclick = (e) => {
    const mv = e.target.closest?.('[data-pf-move]');
    if (mv) { const [k, d] = mv.dataset.pfMove.split('|'); moveBox(studio, keys, k, Number(d)); return; }
    const op = e.target.closest?.('[data-pf-opts], [data-pf-pin], [data-pf-pout]');
    if (op) {
      const k = op.dataset.pfOpts || (op.dataset.pfPin || op.dataset.pfPout).split('|')[0];
      openBoxMenu(op, { studio, key: k, title: info.get(k)?.title || k });
      return;
    }
    const edge = e.target.closest?.('[data-pf-edge]');
    if (edge) { const [a, b] = edge.dataset.pfEdge.split('>'); disconnect(studio, keys, a, b); return; }
    const b = e.target.closest?.('[data-pf-box]');
    if (b && !e.target.closest('[data-pf-in],[data-pf-out],[data-pf-move],[data-pf-opts],[data-pf-pin],[data-pf-pout]')) o.jump(info.get(b.dataset.pfBox)?.node);
    const rb = e.target.closest?.('[data-pf-res]');
    if (rb && !e.target.closest('[data-pf-resin]')) o.jump(document.querySelector(`[data-shared-monitor="result"][data-result-id="${rb.dataset.pfRes}"]`));
  };
  return { state, edges };
}
