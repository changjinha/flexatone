/**
 * Flexatone — studios/field/field-panels.js
 * Field Studio UI tier: the workspace DOM (particle strip, toolbar, canvases, field / particle /
 * sonification racks). Mounted by ui/studio-host.js when the Field tab is active.
 * 필드 스튜디오 작업 공간 DOM (입자 스트립, 툴바, 캔버스, 필드·입자·음향화 랙).
 *
 * Every control carries data-help="…" for the Option(Alt) inspector, and every number input is
 * picked up by ui/number-scrub.js (type or drag up/down).
 * 모든 컨트롤에 data-help(인스펙터)가 있고, 숫자 입력은 number-scrub이 처리.
 */

import { lineLinkControl, createGhostToggle } from '../../ui/line-link.js';
import { setLineLink } from '../../core/line-clip.js';
import { FIELD_PRESET_IDS, createFieldPreset } from './field-presets.js';
import { HELP_DB } from '../../ui/option-inspector.js';

Object.assign(I18N.en, {
  'field.swarm.title': 'Swarm · particles react to each other',
  'field.swarm.on': 'On', 'field.swarm.off': 'Off',
  'field.swarm.cohesion': 'Cohesion', 'field.swarm.separation': 'Separation', 'field.swarm.alignment': 'Alignment',
  'field.swarm.spacing': 'Spacing', 'field.swarm.radius': 'Neighbour range', 'field.swarm.delay': 'Signal delay',
  'field.swarm.solve': 'Solve', 'field.swarm.solve.relax': 'Light', 'field.swarm.solve.exact': 'Exact',
  'field.swarm.solve.relaxTip': 'Approximation in three relaxation passes: fast.', 'field.swarm.solve.exactTip': 'All particles integrated at once on one clock: slower, the reference.',
  'field.eq.title': 'Equations', 'field.eq.copy': 'Copy', 'field.eq.copied': 'Equations copied', 'field.eq.hint': 'The field as it is computed now, with the current values.',
});
Object.assign(I18N.ko, {
  'field.swarm.title': '스웜 · 입자들이 서로 반응',
  'field.swarm.on': '켜짐', 'field.swarm.off': '꺼짐',
  'field.swarm.cohesion': '응집', 'field.swarm.separation': '분리', 'field.swarm.alignment': '정렬',
  'field.swarm.spacing': '간격', 'field.swarm.radius': '이웃 범위', 'field.swarm.delay': '신호 지연',
  'field.swarm.solve': '풀이', 'field.swarm.solve.relax': '가벼움', 'field.swarm.solve.exact': '정확',
  'field.swarm.solve.relaxTip': '세 번의 완화 회차로 근사: 빠름.', 'field.swarm.solve.exactTip': '모든 입자를 한 시계에서 동시에 적분: 느리지만 기준.',
  'field.eq.title': '방정식', 'field.eq.copy': '복사', 'field.eq.copied': '방정식을 복사했습니다', 'field.eq.hint': '지금 계산되는 장 그대로, 현재 값으로 쓴 식입니다.',
});
HELP_DB['field.swarm'] = {
  en: { title: 'Swarm', summary: 'The particles become each other\'s field: every voice feels all the others that sound at the same time.', detail: 'Cohesion pulls a voice towards the mean pitch of its neighbours (those within the neighbour range, in semitones). Separation pushes voices apart when they are closer than Spacing. Alignment makes a voice take on the neighbours\' mean pitch velocity, so they rise and fall together. All three act on top of the field (guide, nodes, turbulence, wells). The order of the particles does not matter: the trajectories are solved together, in three relaxation passes — each particle is integrated against the others\' paths of the pass before — so the result is an approximation of a simultaneous solution, and it is the same every time. That is Solve = Light. Solve = Exact integrates all particles at once on one clock (the fields of every particle taken from the same instant): slower with many particles, and the reference the light solve approximates; the per-particle N-body coupling is not added in Exact. With Swarm off, N-body coupling stays as before (a later particle feels the earlier ones only).', formula: 'F_y += cohesion·mean(Δm) + alignment·mean(v) − separation·Σ sign(Δm)(1 − |Δm| / spacing)' },
  ko: { title: '스웜', summary: '입자들이 서로의 장이 됩니다: 모든 성부가 같은 시각에 울리는 다른 성부를 전부 느낍니다.', detail: '응집은 성부를 이웃(이웃 범위 안, 반음)의 평균 음고 쪽으로 당깁니다. 분리는 간격보다 가까워진 성부를 밀어냅니다. 정렬은 이웃의 평균 음고 속도를 따르게 해 함께 오르내리게 합니다. 셋 다 장(가이드·노드·난류·우물) 위에 더해집니다. 입자 순서는 상관없습니다: 궤적을 세 번의 완화 회차로 함께 풉니다(각 입자를 앞 회차의 다른 입자 경로를 상대로 적분). 그래서 결과는 동시 풀이의 근사이며 매번 같습니다. 이것이 풀이 = 가벼움입니다. 풀이 = 정확은 모든 입자를 한 시계에서 동시에 적분합니다(모든 입자의 장을 같은 순간에서 계산): 입자가 많으면 느리고, 가벼운 풀이가 근사하는 기준입니다. 정확에서는 입자별 N체 결합을 더하지 않습니다. 스웜이 꺼져 있으면 N체 결합은 예전 그대로입니다(뒤의 입자만 앞의 입자를 느낌).', formula: 'F_y += 응집·평균(Δm) + 정렬·평균(v) − 분리·Σ sign(Δm)(1 − |Δm| / 간격)' },
};

HELP_DB['field.equations'] = {
  en: { title: 'Field equations', summary: 'The equations the Field Studio uses right now, written out with the current numbers.', detail: 'Five parts. Coordinates: field units u = seconds / 4, w = MIDI pitch / 24, and the active particle\'s own τ and y. Layer stack: for each layer the range weight w (1 inside, 0 outside, a soft edge with feather), its field V made of the force nodes (attractor, repeller, vortex, dipole), curl turbulence and uniform flow, its magnetic field B (magnets) and refraction index n (lenses), and the blend rule (Add / Multiply / Replace) that folds it into F from the bottom up. Local regions: the gains and the push they add. Field felt by the particle: guide pull, the layers, pitch wells, N-body coupling and Swarm added into the target velocity v*. Motion: the particle\'s velocity follows v* with its drag and mass, then the magnetic turn, refraction and the boundary. The particle numbers are those of the active particle. The text follows every edit; the active layer is marked and parts that are off are faint. A value with an envelope is written as a function of time, e.g. s(t).', formula: 'dv/ds = (γ / m)·(v* − v),   v* = guide + layers + wells + coupling + swarm' },
  ko: { title: '장 방정식', summary: '필드 스튜디오가 지금 쓰고 있는 방정식을 현재 값으로 풀어 씁니다.', detail: '다섯 부분입니다. 좌표: 필드 단위 u = 초 / 4, w = MIDI 음고 / 24, 그리고 활성 입자 자신의 τ와 y. 레이어 스택: 레이어마다 범위 가중치 w(안 1, 밖 0, 페더가 있으면 부드러운 경계), 힘 노드(인력·척력·소용돌이·쌍극자)·컬 난류·균일 흐름으로 이루어진 장 V, 자기장 B(자석)와 굴절률 n(렌즈), 그리고 아래에서 위로 F에 섞는 규칙(더하기 / 곱하기 / 대체). 국소 영역: 게인과 더해지는 흐름. 입자가 느끼는 장: 가이드 인력, 레이어, 음정 우물, N체 결합, 스웜이 목표 속도 v*에 더해집니다. 운동: 입자의 속도가 점성과 질량에 따라 v*를 따라가고, 이어서 자기 회전·굴절·경계 처리가 적용됩니다. 입자 값은 활성 입자의 것입니다. 편집할 때마다 식이 따라 바뀌고, 활성 레이어가 표시되며 꺼진 부분은 흐리게 나옵니다. 엔벨로프가 켜진 값은 s(t)처럼 시간의 함수로 적습니다.', formula: 'dv/ds = (γ / m)·(v* − v),   v* = 가이드 + 레이어 + 우물 + 결합 + 스웜' },
};

HELP_DB['fpreset.select'] = {
  en: { title: 'Field preset', summary: 'Replaces the whole Field document with a ready-made field: particles, force nodes, wells, guiding curve and view.', detail: 'One undo step. Default · Vortex choir · Gravity wells · Pure glide (physics off) · Storm · Mirror (retrograde). Choosing a preset again starts it fresh.', formula: '' },
  ko: { title: '필드 프리셋', summary: '필드 문서 전체를 미리 만든 장으로 바꿉니다: 입자, 힘 노드, 우물, 가이드 곡선, 보기.', detail: '실행 취소 1단계. 기본 · 소용돌이 합창 · 중력 우물 · 순수 글리산도(물리 끔) · 폭풍 · 거울(역행). 같은 프리셋을 다시 고르면 처음 상태로 시작합니다.', formula: '' },
};
import { clamp, roundTo } from '../../core/math-utils.js';
import { midiToNoteName, noteNameToMidi } from '../../core/units.js';
import { t, getLang, I18N } from '../../core/i18n.js';
import { endHistoryGesture } from '../../core/state.js';
import { PARAM_SCHEMAS, schemaVisible, getEngineLabel } from '../../modules/curve-engine.js';
import { createCurveSlot, seedEngineParams } from '../../ui/curve-slot.js';
import { slotEngines } from '../../modules/engine-traits.js';
import { StudioRegistry } from '../registry.js';
import { el, num } from '../../ui/panels.js';
import { createStudioControls, STUDIO_BTN as BTN, lvl } from '../../ui/studio-controls.js';
import { createTrajectoryImportButton } from '../../ui/trajectory-ui.js';
import { createZoomBar, zoomViewPitch, zoomViewTime } from '../../ui/view-nav.js';
import { createTimbreEditor } from '../../ui/timbre-editor.js';
import { createTremoloHost } from '../../ui/tremolo-panel.js';
import { createStudioTremoloRack } from '../../ui/studio-tremolo.js';
import { createLegatoRack } from '../../ui/legato-rack.js'; // Legato Join toolbox (① Generate) / 레가토 연결 툴박스
import { createPointLockRack } from '../../ui/point-lock-rack.js'; // End-point lock toolbox / 끝점 잠금 툴박스
import { normalizeTremolo } from '../../core/tremolo-config.js';
import { GUIDING_ENGINES, NODE_TYPES, WELL_GRIDS, BOUNDARY_MODES, RETRO_MODES, createParticleVoice, createForceNode, createFieldLayer, FIELD_STEPS, getBakeCount, swarmOf } from './vector-field-engine.js';
import { LAYER_MODES, LAYER_SHAPES, createLayerFn, compileLayerFn, syncLayerFnVars } from './field-layers.js';
import { sameFormulaVarNames } from '../../core/formula.js';
import { createFormulaInput, formulaVarRange, formulaErrorText } from '../../ui/formula-input.js';
import { describeFieldEquations, fieldEquationsText } from './field-equations.js';
import { FIELD_ID, getFieldParams, editField, getActiveParticle, FIELD_LINK_KEYS } from '../field-studio.js';
import { voiceGainControl } from '../../ui/voice-gain.js';
import { createLengthScale, scaleLengths } from '../../ui/length-scale.js';
import { createEnvelopeWindow } from '../../ui/envelope-window.js';
import { wideCheckbox, applySliderLimits } from '../../ui/wide-toggle.js';
import { isWide, toggleWide, wideLimits } from '../../core/wide-range.js';
import { NODE_ENV_KEYS, NODE_ENV_DEFS, nodeEnvDef, createNodeLane, normalizeNodeLane, followTimeLane, fadeInLane, nodeAt, nodeHasEnv, fieldEnvSpan, fieldTimeSpan } from './field-node-env.js';
import { appState } from '../../core/state.js';
import { createFieldCanvases } from './field-canvases.js';
import { createLocateButtons } from '../../ui/locate-tool.js';
import { REGION_SHAPES, REGION_TARGETS, REGION_GAIN_MAX, createFieldRegion } from './field-regions.js';
import { exportBakedJson } from './field-audio.js';

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
/** The Equations block of the layer rack stays open / closed across rebuilds. / 방정식 블록의 펼침 상태 (재구성에도 유지) */
let equationsOpen = true;

/**
 * Mount the Field workspace into `root`. / 필드 작업 공간 마운트
 * @returns {{ render: (scopes: Set<string>) => void, destroy: () => void }}
 */
export function mountFieldWorkspace(root, hooks) {
  let syncers = [];
  let key = '';
  let canvases = null;
  const commit = () => endHistoryGesture();

  const { slider, toggle, select: selectText, labelled } = createStudioControls({ push: (fn) => syncers.push(fn), commit, keyOf: (label) => `field:${label}` });
  const select = (help, options, get, set) => selectText(help, options.map(([value, labelKey]) => [value, t(labelKey)]), get, set); // options: [value, i18n key]


  // Selection (card checkboxes, Select all): doc.selectedVoiceIds. The active particle is always part of it; when
  // something else makes an unselected particle active (canvas click …) the selection falls back to that one.
  // 선택 (카드 체크박스 · 모두 선택): doc.selectedVoiceIds. 활성 입자는 항상 포함; 선택 밖 입자가 활성이 되면 그 입자만 선택.
  const selIds = (p = getFieldParams()) => {
    const act = (p.voices.find((x) => x.id === p.activeVoiceId) || p.voices[0])?.id;
    const want = new Set(p.selectedVoiceIds || []);
    const sel = p.voices.filter((x) => want.has(x.id)).map((x) => x.id);
    return sel.includes(act) ? sel : (act ? [act] : []);
  };
  /** Targets of a card action: the whole selection when this card is one of 2+ selected. / 카드 동작 대상 */
  const batchOf = (id, p = getFieldParams()) => { const s = selIds(p); return s.length > 1 && s.includes(id) ? s : [id]; };
  const allSelected = (p = getFieldParams()) => p.voices.length > 1 && selIds(p).length === p.voices.length;
  const setSelection = (fn) => editField((d) => { d.selectedVoiceIds = fn(selIds(d), d); }, { history: false });
  const toggleSelected = (id) => editField((d) => {
    const cur = selIds(d);
    if (cur.includes(id)) {
      if (cur.length < 2) return; // one stays selected / 하나는 남음
      d.selectedVoiceIds = cur.filter((x) => x !== id);
      if (d.activeVoiceId === id) d.activeVoiceId = d.selectedVoiceIds[0];
    } else d.selectedVoiceIds = [...cur, id];
  }, { history: false });
  /** Copy what changed between two states of the active particle onto another one (group edit). / 바뀐 값만 복사 */
  const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
  function copyChanges(before, after, target) {
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (k === 'id' || JSON.stringify(before[k]) === JSON.stringify(after[k])) continue;
      if (plain(before[k]) && plain(after[k]) && plain(target[k])) copyChanges(before[k], after[k], target[k]);
      else if (after[k] === undefined) delete target[k];
      else target[k] = JSON.parse(JSON.stringify(after[k]));
    }
  }

  /**
   * A strength with an envelope over the piece (whole field / one layer): the switch, the fade-in button and, when on,
   * the envelope window. getLane() → lane | undefined; editLane(fn(lane), ck) mutates a normalized draft; value() = the
   * number the lane starts from. / 곡 시간 엔벨로프가 있는 세기 (벡터장 전체 / 레이어): 스위치 · 페이드인 · 엔벨로프 창
   */
  const nowSecM = () => (appState.transport.playing && appState.transport.playheadSec >= 0 ? appState.transport.playheadSec : appState.transport.cueSec || 0);
  function strengthEnvBlock({ key, title, help, getLane, setLane, value, wide }) {
    const isW = () => !!wide?.get();
    const box = el('input', { type: 'checkbox', class: 'accent-fuchsia-500 cursor-pointer', dataset: { fieldStrengthEnv: title }, on: { change: () => {
      const old = getLane();
      setLane((d) => (old ? { ...old, on: !old.on } : createNodeLane(key, value(), { span: fieldTimeSpan(d), wide: isW() })));
      commit();
    } } });
    syncers.push(() => { box.checked = !!getLane()?.on; });
    const fade = el('button', { class: BTN, text: t('field.env.fadeIn'), title: t('field.env.fadeInTip'), dataset: { help }, on: { click: () => {
      // 0 at the start → the current strength at a third of the piece / 처음 0 → 곡의 1/3 지점에서 현재 세기
      setLane((d) => { const span = fieldTimeSpan(d); const v = value(); return fadeInLane(key, v > 0 ? v : 1, span / 3, span); });
      commit();
    } } });
    const head = el('div', { class: 'flex flex-wrap items-center gap-2 text-[10px] text-slate-400', dataset: { help } }, [
      el('label', { class: 'inline-flex items-center gap-1 cursor-pointer select-none' }, [box, el('span', { class: 'text-fuchsia-300 font-semibold', text: t('field.env.title') })]),
      wide ? wideCheckbox({ get: isW, toggle: () => { wide.toggle(); commit(); }, push: (fn) => syncers.push(fn), dataset: { fieldWide: key } }) : null,
      fade,
    ].filter(Boolean));
    if (!getLane()?.on) return head;
    const def = NODE_ENV_DEFS[key];
    const w = createEnvelopeWindow({
      title, color: '#e879f9', def: { unit: def.unit, lo: def.lo, hi: def.hi }, limits: () => { const q = nodeEnvDef(key, isW()); return [q.lo, q.hi]; }, toggle: false, domains: null,
      get: () => (getLane()?.on ? normalizeNodeLane(key, getLane(), isW()) : null),
      edit: (fn, ck) => setLane((d, cur) => { const l = normalizeNodeLane(key, cur, isW()); fn(l); return l; }, ck),
      commit, info: () => ({ range: [0, fieldEnvSpan()], marker: nowSecM() }), toast: (m) => hooks.showToast(m), id: `field-env-${key}-${title}`,
    });
    syncers.push(w.sync);
    return el('div', { class: 'flex flex-col gap-1' }, [head, el('div', { class: 'rounded-lg border border-fuchsia-900/50 bg-slate-950/50 p-1.5', dataset: { help } }, [w.root])]);
  }
  /** Slider locked while an envelope drives the same number. / 엔벨로프가 같은 값을 움직이면 잠기는 슬라이더 */
  const lockWhen = (box, on) => {
    const inputs = box.querySelectorAll('input');
    syncers.push(() => { const v = on(); for (const n of inputs) n.disabled = v; box.classList.toggle('opacity-50', v); box.title = v ? t('field.env.moving') : ''; });
    return box;
  };

  /** Delete the selected particles (✕ button, Delete / Backspace); at least one stays. / 선택된 입자 삭제 */
  function deleteActiveParticle() {
    editField((d) => {
      if (d.voices.length <= 1) return;
      const act = d.voices.find((x) => x.id === d.activeVoiceId) || d.voices[0];
      const gone = new Set(selIds(d));
      if (gone.size >= d.voices.length) gone.delete(act.id); // everything selected: the active one stays / 모두 선택 시 활성 입자는 남김
      const idx = d.voices.findIndex((x) => gone.has(x.id));
      d.voices = d.voices.filter((x) => !gone.has(x.id));
      d.activeVoiceId = gone.has(act.id) ? d.voices[Math.max(0, Math.min(d.voices.length - 1, idx - 1))].id : act.id;
      d.selectedVoiceIds = [d.activeVoiceId];
    });
    commit();
  }
  // Rack edits go to the active particle; with 2+ selected the same change is copied to the rest of the selection.
  // 랙 편집은 활성 입자에 적용; 2개 이상 선택이면 바뀐 값이 선택 전체에 복사된다.
  const editActiveParticle = (fn, coalesceKey = null) => editField((d) => {
    const v = d.voices.find((x) => x.id === d.activeVoiceId) || d.voices[0];
    if (!v) return;
    const others = selIds(d).filter((id) => id !== v.id);
    const before = others.length ? JSON.parse(JSON.stringify(v)) : null;
    fn(v, d);
    if (before) for (const x of d.voices) if (others.includes(x.id)) copyChanges(before, v, x);
  }, { coalesceKey });
  const fieldNum = (k) => () => num(getFieldParams()[k]);
  const setFieldNum = (k) => (val, ck) => editField((d) => { d[k] = val; }, { coalesceKey: ck });
  const pNum = (k) => () => num(getActiveParticle()?.[k]);
  const setPNum = (k) => (val, ck) => editActiveParticle((v) => { v[k] = val; }, ck);
  const setView = (fn) => editField((d) => fn(d.view), { history: false });

  // ------------------------------------------------------------------ strip
  function buildStrip(params) {
    const cards = params.voices.map((v) => {
      const flag = (field, label, onCls) => {
        // Batch (this card among 2+ selected): S = only the selection soloed (again = no solo), M = mute them (all muted = unmute)
        // 일괄: S = 선택만 솔로 (다시 누르면 솔로 해제), M = 선택 뮤트 (모두 뮤트면 해제)
        const b = el('button', { class: 'px-1.5 py-0.5 rounded text-[10px] font-bold border', text: label, on: { click: (e) => { e.stopPropagation(); editField((d) => {
          const ids = new Set(batchOf(v.id, d));
          if (ids.size < 2) { const x = d.voices.find((y) => y.id === v.id); if (x) x[field] = !x[field]; return; }
          if (field === 'solo') { const exact = d.voices.every((x) => !!x.solo === ids.has(x.id)); for (const x of d.voices) x.solo = !exact && ids.has(x.id); return; }
          const allOn = d.voices.filter((x) => ids.has(x.id)).every((x) => x[field]);
          for (const x of d.voices) if (ids.has(x.id)) x[field] = !allOn;
        }); commit(); } } });
        syncers.push(() => { const x = getFieldParams().voices.find((y) => y.id === v.id); b.className = `px-1.5 py-0.5 rounded text-[10px] font-bold border ${x?.[field] ? onCls : 'bg-slate-900 border-slate-700 text-slate-400'}`; });
        return b;
      };
      const info = el('div', { class: 'flex justify-between gap-2 text-[11px] font-mono text-slate-300' });
      syncers.push(() => {
        const x = getFieldParams().voices.find((y) => y.id === v.id);
        if (x) info.textContent = `${midiToNoteName(x.inverse ? x.f1Midi : x.f0Midi)} → ${midiToNoteName(x.inverse ? x.f0Midi : x.f1Midi)} · m=${num(x.mass).toFixed(1)} · ${num(x.duration).toFixed(1)}s${x.reverse ? ' · ⟲' : ''}${x.inverse ? ' · ⇅' : ''}`;
      });
      // 🔗 linked piece + play range (ui/line-link.js) / 링크·재생 구간
      const linkSlot = el('span', { class: 'inline-flex' });
      let linkKey = '';
      syncers.push(() => {
        const all = getFieldParams().voices;
        const x = all.find((y) => y.id === v.id);
        const k = x ? JSON.stringify([x.link, x.clip, all.filter((y) => y.link?.id && y.link.id === x.link?.id).length]) : '';
        if (k === linkKey) return;
        linkKey = k;
        linkSlot.replaceChildren(...[x && lineLinkControl(x, all, (onL) => { editField((d) => setLineLink(d.voices, v.id, onL, FIELD_LINK_KEYS)); commit(); })].filter(Boolean));
      });
      // Selection checkbox: tick to add, untick to remove (⌘ / Ctrl + click on the card does the same)
      // 선택 체크박스: 체크하면 더하고 해제하면 뺌 (카드를 ⌘ / Ctrl + 클릭해도 같음)
      const check = el('input', { type: 'checkbox', class: 'accent-sky-500 w-3.5 h-3.5 shrink-0 cursor-pointer', title: t('field.tip.check'), dataset: { help: 'field.particleSelect' }, on: { click: (e) => { e.stopPropagation(); toggleSelected(v.id); } } });
      check.setAttribute('aria-label', t('field.tip.check'));
      const card = el('div', {
        dataset: { help: 'field.particleCard', id: v.id },
        on: { click: (e) => { if (e.metaKey || e.ctrlKey) toggleSelected(v.id); else editField((d) => { d.activeVoiceId = v.id; d.selectedVoiceIds = [v.id]; }, { history: false }); } },
      }, [
        el('div', { class: 'flex items-center justify-between gap-1.5' }, [
          el('div', { class: 'flex items-center gap-1.5 min-w-0' }, [check, el('span', { class: 'w-2.5 h-2.5 rounded-full shrink-0', style: `background:${v.color}` }), el('span', { class: 'text-xs font-bold text-slate-100 truncate', text: v.name, title: v.name }), linkSlot]),
          el('div', { class: 'flex gap-1 shrink-0' }, [flag('solo', 'S', 'bg-amber-500 text-slate-950 border-amber-400'), flag('muted', 'M', 'bg-rose-600 text-white border-rose-500')]),
        ]),
        info,
        el('div', { class: 'flex justify-end' }, [voiceGainControl({ get: () => getFieldParams().voices.find((y) => y.id === v.id)?.baseGain ?? 0.85, set: (val, ck) => editField((dd) => { const ids = batchOf(v.id, dd); for (const x of dd.voices) if (ids.includes(x.id)) x.baseGain = val; }, { coalesceKey: `field-gain-${v.id}` }), commit, push: (fn) => syncers.push(fn), def: 0.85 })]),
      ]);
      syncers.push(() => {
        const p = getFieldParams();
        const on = v.id === (p.voices.find((x) => x.id === p.activeVoiceId) || p.voices[0])?.id;
        const sel = selIds(p).includes(v.id);
        check.checked = sel;
        card.className = `fx-card rounded-xl border p-2 flex flex-col gap-1 cursor-pointer transition ${on ? 'bg-slate-900 border-sky-500 shadow-md' : sel ? 'bg-sky-950/60 border-sky-600/80' : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'}`;
      });
      return card;
    });
    // Selected count + Select all / Deselect all (like the Glissando grapher) / 선택 개수 · 모두 선택 / 해제
    const selBadge = el('span', { class: 'hidden px-2 py-0.5 rounded-full bg-sky-900/60 border border-sky-700/60 text-[10px] font-mono text-sky-200' });
    const selAll = el('button', { class: BTN, dataset: { help: 'field.particleSelect' }, on: { click: () => setSelection((cur, d) => (allSelected(d) ? [(d.voices.find((x) => x.id === d.activeVoiceId) || d.voices[0]).id] : d.voices.map((x) => x.id))) } });
    syncers.push(() => {
      const p = getFieldParams();
      const n = selIds(p).length;
      selBadge.classList.toggle('hidden', n < 2);
      selBadge.textContent = t('grapher.selectedCount', n);
      const k = allSelected(p) ? 'deselectAll' : 'selectAll';
      selAll.textContent = t(`grapher.${k}`);
      selAll.title = t(`field.tip.${k}`);
      selAll.disabled = p.voices.length < 2;
      selAll.style.opacity = p.voices.length < 2 ? '0.45' : '1';
    });
    const badge = el('span', { class: 'px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono', dataset: { help: 'field.bake' } });
    syncers.push(() => { badge.textContent = t('field.bakeStatus', getFieldParams().voices.length, FIELD_STEPS + 1, getBakeCount()); });
    const bake = (mode) => {
      StudioRegistry.bakeVoices(FIELD_ID, { mode });
      hooks.showToast(t('field.bakedToGliss', getFieldParams().voices.length));
    };
    return el('section', { class: SECTION, dataset: { window: 'list', rack: 'field-voices' } }, [
      el('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [
        el('div', { class: 'flex items-center gap-2' }, [
          el('h2', { class: 'text-xs font-bold uppercase tracking-wider text-violet-300', text: t('field.grapher') }),
          el('span', { class: 'px-2 py-0.5 rounded-full bg-slate-800 text-[10px] text-slate-300', text: t('field.voiceCount', params.voices.length) }),
          badge,
          selBadge,
          selAll,
        ]),
        el('div', { class: 'flex flex-wrap gap-1.5' }, [
          el('button', { class: BTN, text: `+ ${t('field.addParticle')}`, dataset: { help: 'field.particleEdit' }, on: { click: () => { editField((d) => { const nv = createParticleVoice(d.voices.length); d.voices.push(nv); d.activeVoiceId = nv.id; d.selectedVoiceIds = [nv.id]; }); commit(); } } }),
          el('button', { class: BTN, text: `⧉ ${t('field.dupParticle')}`, dataset: { help: 'field.particleEdit' }, on: { click: () => { editField((d) => {
            // Every selected particle gets a copy; the copies become the selection / 선택된 입자마다 복제, 복제본이 선택됨
            const ids = selIds(d);
            const copies = d.voices.filter((x) => ids.includes(x.id)).map((cur, i) => ({ ...JSON.parse(JSON.stringify(cur)), id: createParticleVoice(0).id, name: `${cur.name} R`, color: createParticleVoice(d.voices.length + i).color, startTime: Number((cur.startTime + cur.duration).toFixed(2)) }));
            const actIdx = Math.max(0, ids.indexOf(d.activeVoiceId));
            d.voices.push(...copies);
            d.activeVoiceId = copies[Math.min(actIdx, copies.length - 1)].id;
            d.selectedVoiceIds = copies.map((c) => c.id);
          }); commit(); } } }),
          el('button', { class: BTN, text: `✕ ${t('field.delParticle')}`, dataset: { help: 'field.particleEdit' }, on: { click: deleteActiveParticle } }),
          labelled('fpreset.label', select('fpreset.select', [['', 'fpreset.custom'], ...FIELD_PRESET_IDS.map((id) => [id, `fpreset.${id}`])], () => getFieldParams().preset || '', (id) => {
            if (!id) return;
            StudioRegistry.setParams('field', createFieldPreset(id));
            commit();
            hooks.showToast(t('fpreset.applied', t(`fpreset.${id}`)));
          }), 'fpreset.select'), // presets like the other studios / 프리셋
          createTrajectoryImportButton('field'), // Glissando trajectory → this studio / 글리산도 궤적 불러오기
          el('button', { class: 'px-2.5 py-1 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-[11px] font-semibold', text: `⇪ ${t('field.bakeGliss')}`, dataset: { help: 'field.bakeGliss' }, on: { click: () => bake('replace') } }),
          el('button', { class: BTN, text: t('field.bakeAppend'), dataset: { help: 'field.bakeGliss' }, on: { click: () => bake('append') } }),
          el('button', { class: BTN, text: `⤓ ${t('field.exportJson')}`, dataset: { help: 'field.exportJson' }, on: { click: () => { exportBakedJson(); hooks.showToast(t('field.jsonDone')); } } }),
        ]),
      ]),
      // One aligned row that snaps card by card; in an enlarged list the cards wrap into equal columns (styles.css .fx-card-list)
      // 카드 단위로 맞춰 서는 한 줄; 리스트를 키우면 같은 폭의 열로 줄바꿈
      el('div', { class: 'fx-card-list', dataset: { cardList: 'field' } }, cards),
    ]);
  }

  // ------------------------------------------------------------------ canvas column
  function buildCanvasCol() {
    const hud = {
      time: el('span', { class: 'text-sky-300', text: '—' }),
      note: el('span', { class: 'text-emerald-300', text: '—' }),
      hz: el('span', { class: 'text-amber-300', text: '—' }),
      vec: el('span', { class: 'text-violet-300', text: '—' }),
      retro: el('span', { class: 'hidden inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-fuchsia-600/30 text-fuchsia-200 border border-fuchsia-500/40', dataset: { help: 'field.retro' } }, [
        el('span', { text: t('field.retroBadge'), dataset: { help: 'field.retro' } }),
        // Retrograde handling chosen right where the notice appears (as-is / retrograde about the reversal start / skip loops)
        // 알림에서 바로 고르는 역행 처리: 그대로 / 역행 시점 기준 retrograde / 루프 건너뜀
        select('field.retroMode', RETRO_MODES.map((m) => [m, `field.retroShort.${m}`]), () => getActiveParticle()?.retroMode || 'unfold', (val) => editActiveParticle((v) => { v.retroMode = val; })),
      ]),
    };
    const main = el('canvas', { class: 'w-full h-[440px] rounded-lg bg-slate-950 block', dataset: { help: 'field.canvas' } });
    const monitor = el('canvas', { class: 'w-full h-[120px] rounded-lg bg-slate-950 block', dataset: { help: 'field.monitor' } });
    const viewSeg = ['piano', 'norm'].map((mode) => {
      const b = el('button', { class: 'px-2 py-0.5 rounded text-[11px]', text: t(mode === 'piano' ? 'view.piano' : 'view.norm'), dataset: { help: 'field.view' }, on: { click: () => setView((vw) => { vw.viewMode = mode; }) } });
      syncers.push(() => { const on = getFieldParams().view.viewMode === mode; b.className = `px-2 py-0.5 rounded text-[11px] ${on ? 'bg-sky-600 text-white font-semibold' : 'text-slate-400 hover:text-white'}`; });
      return b;
    });
    // Vector field master ON/OFF (document state, undoable) / 벡터장 전체 ON/OFF (문서 상태, 실행 취소 가능)
    const fieldBtn = el('button', { class: 'px-2 py-1 rounded-md border text-[11px] font-semibold transition', dataset: { help: 'field.fieldToggle' }, on: { click: () => { editField((d) => { d.fieldEnabled = d.fieldEnabled === false; }); commit(); } } });
    syncers.push(() => {
      const on = getFieldParams().fieldEnabled !== false;
      fieldBtn.textContent = t(on ? 'field.fieldOn' : 'field.fieldOff');
      fieldBtn.className = `px-2 py-1 rounded-md border text-[11px] font-semibold transition ${on ? 'bg-violet-600 border-violet-400 text-white' : 'bg-slate-950 border-amber-500/60 text-amber-300'}`;
      fieldBtn.setAttribute('aria-pressed', String(on));
    });
    const locateBtns = createLocateButtons();
    syncers.push(locateBtns.sync);
    const ghostBtn = createGhostToggle(); // ◌ unplayed parts faint / hidden / 재생 안 하는 부분
    syncers.push(ghostBtn.sync);
    const toolbar = el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
      fieldBtn,
      ...locateBtns,
      ghostBtn,
      el('div', { class: 'flex gap-0.5 rounded-lg bg-slate-950 border border-slate-800 p-0.5' }, viewSeg),
      fieldOnlyRack(toggle('field.arrows', 'field.arrows', () => getFieldParams().view.showArrows, () => setView((vw) => { vw.showArrows = !vw.showArrows; }))),
      // live view while playing: the field of this moment, paths growing to the playhead / 재생 중 '지금' 보기
      fieldOnlyRack(toggle('field.liveNow', 'field.liveNow', () => getFieldParams().view.liveNow !== false, () => setView((vw) => { vw.liveNow = vw.liveNow === false; }))),
      lvl(2, toggle('field.wells', 'field.wellGrid', () => getFieldParams().view.showWells, () => setView((vw) => { vw.showWells = !vw.showWells; }))),
      lvl(2, toggle('field.guide', 'field.guidePull', () => getFieldParams().view.showGuide, () => setView((vw) => { vw.showGuide = !vw.showGuide; }))),
      fieldOnlyRack(toggle('field.layersToggle', 'field.layers', () => getFieldParams().view.showLayers !== false, () => setView((vw) => { vw.showLayers = vw.showLayers === false; }))),
      fieldOnlyRack(toggle('field.regionsToggle', 'field.regions', () => getFieldParams().view.showRegions !== false, () => setView((vw) => { vw.showRegions = vw.showRegions === false; }))),
      // Shared zoom toolbar (ui/view-nav.js) / 공용 줌 툴바
      createZoomBar({ onPitch: (f) => setView((vw) => zoomViewPitch(vw, f)), onTime: (f) => setView((vw) => zoomViewTime(vw, f)), onBoth: (f) => setView((vw) => { zoomViewTime(vw, f); zoomViewPitch(vw, f); }), onFit: () => fitField() }),
    ]);
    // Arrow style (view only, not undoable) / 화살표 스타일 (보기 전용)
    const vNum = (k, d) => () => num(getFieldParams().view[k], d);
    const setVNum = (k) => (val) => setView((vw) => { vw[k] = val; });
    const arrowRow = fieldOnlyRack(el('div', { class: 'grid grid-cols-3 gap-3', dataset: { help: 'field.arrowStyle' } }, [
      slider('field.arrowDensity', 'field.arrowStyle', vNum('arrowDensity', 34), setVNum('arrowDensity'), { min: 12, max: 120, step: 1, unit: 'px', accent: 'accent-violet' }),
      slider('field.arrowSize', 'field.arrowStyle', vNum('arrowSize', 1), setVNum('arrowSize'), { min: 0.2, max: 4, step: 0.05, unit: '×', accent: 'accent-violet' }),
      slider('field.arrowWidth', 'field.arrowStyle', vNum('arrowWidth', 1.1), setVNum('arrowWidth'), { min: 0.3, max: 6, step: 0.1, unit: 'px', accent: 'accent-violet' }),
    ]));
    lvl(3, arrowRow); // arrow styling is view detail / 화살표 꾸밈은 보기 세부
    syncers.push(() => arrowRow.classList.toggle('hidden', !getFieldParams().view.showArrows));
    const hudRow = el('div', { class: 'flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400' }, [
      el('span', {}, ['t ', hud.time]), el('span', {}, ['♪ ', hud.note]), el('span', {}, [hud.hz]), el('span', { dataset: { help: 'field.vector' } }, ['F(t,y) ', hud.vec]), hud.retro,
      el('span', { class: 'ml-auto text-[10px] text-slate-500', text: t('field.canvasHint') }),
    ]);
    canvases = createFieldCanvases({ main, monitor, hud }, { requestRender: hooks.requestRender });
    return el('div', { class: 'lg:col-span-7 flex flex-col gap-3 min-w-0' }, [
      el('section', { class: SECTION }, [toolbar, arrowRow, hudRow, main]),
      el('section', { class: SECTION }, [
        el('div', { class: 'flex items-center justify-between' }, [
          el('h3', { class: 'text-xs font-semibold text-emerald-300', text: t('field.monitorTitle') }),
          el('span', { class: 'text-[10px] text-slate-500', text: t('field.monitorLegend') }),
        ]),
        monitor,
      ]),
    ]);
  }

  function fitField() {
    const p = getFieldParams();
    let maxT = 3.5;
    let lo = 127;
    let hi = 0;
    for (const v of p.voices) {
      maxT = Math.max(maxT, v.startTime + v.duration + 0.5);
      lo = Math.min(lo, v.f0Midi, v.f1Midi);
      hi = Math.max(hi, v.f0Midi, v.f1Midi);
    }
    setView((vw) => { Object.assign(vw, { tMin: 0, tMax: maxT, midiMin: Math.max(0, lo - 8), midiMax: Math.min(127, hi + 8) }); });
  }

  // ------------------------------------------------------------------ field rack
  function buildGuidingRack() {
    // parameters, line picker and operators: the shared curve slot (the engine tabs stay above) / 공용 곡선 슬롯
    return [createCurveSlot({
      slot: 'field.guiding', key: 'field:guiding', help: '', accent: 'accent-violet', engine: false, commit, push: (fn) => syncers.push(fn),
      get: () => getFieldParams().guiding || null,
      edit: (fn, ck) => editField((d) => { fn(d.guiding); }, { coalesceKey: ck }),
    })];
  }

  /** Dim + lock a physics-only block while the vector field is OFF. / 벡터장 OFF 시 물리 전용 블록 비활성 */
  function fieldOnlyRack(node) {
    syncers.push(() => { const on = getFieldParams().fieldEnabled !== false; node.classList.toggle('opacity-40', !on); node.classList.toggle('pointer-events-none', !on); });
    return node;
  }

  /** Swarm: the particles react to each other (vector-field-engine.js). / 스웜: 입자들이 서로 반응 */
  function buildSwarmBlock() {
    const sw = () => swarmOf(getFieldParams());
    const setSw = (k) => (val, ck) => editField((d) => { d.swarm = { ...swarmOf(d), [k]: val }; }, { coalesceKey: ck });
    const onBtn = el('button', { dataset: { help: 'field.swarm' }, on: { click: () => { editField((d) => { d.swarm = { ...swarmOf(d), on: !swarmOf(d).on }; }); commit(); } } });
    const solveBtns = ['relax', 'exact'].map((mode) => {
      const b = el('button', { text: t(`field.swarm.solve.${mode}`), title: t(`field.swarm.solve.${mode}Tip`), dataset: { help: 'field.swarm' }, on: { click: () => { editField((d) => { d.swarm = { ...swarmOf(d), solve: mode }; }); commit(); } } });
      syncers.push(() => { const on = sw().solve === mode; b.className = `px-2 py-0.5 rounded text-[11px] ${on ? 'bg-violet-600 text-white font-semibold' : 'text-slate-400 hover:text-white'}`; b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
      return b;
    });
    const rows = el('div', { class: 'flex flex-col gap-2' }, [
      lvl(2, labelled('field.swarm.solve', el('div', { class: 'flex gap-0.5 rounded-lg bg-slate-950 border border-slate-800 p-0.5' }, solveBtns), 'field.swarm')),
      slider('field.swarm.cohesion', 'field.swarm', () => sw().cohesion, setSw('cohesion'), { min: 0, max: 3, step: 0.05, accent: 'accent-violet' }),
      slider('field.swarm.separation', 'field.swarm', () => sw().separation, setSw('separation'), { min: 0, max: 3, step: 0.05, accent: 'accent-violet' }),
      slider('field.swarm.alignment', 'field.swarm', () => sw().alignment, setSw('alignment'), { min: 0, max: 1, step: 0.02, accent: 'accent-violet' }),
      slider('field.swarm.spacing', 'field.swarm', () => sw().spacing, setSw('spacing'), { level: 2, min: 0.1, max: 12, step: 0.1, unit: ' st' }),
      slider('field.swarm.radius', 'field.swarm', () => sw().radius, setSw('radius'), { level: 2, min: 1, max: 60, step: 1, unit: ' st' }),
      slider('field.swarm.delay', 'field.swarm.delay', () => sw().delay * 1000, (v, ck) => setSw('delay')(v / 1000, ck), { level: 2, min: 0, max: 500, step: 5, unit: ' ms/st' }),
    ]);
    syncers.push(() => {
      const on = sw().on;
      onBtn.textContent = t(on ? 'field.swarm.on' : 'field.swarm.off');
      onBtn.className = `px-2 py-0.5 rounded text-[11px] border ${on ? 'bg-violet-600 border-violet-400 text-white font-semibold' : 'border-slate-700 text-slate-400 hover:text-white'}`;
      onBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      rows.classList.toggle('hidden', !on);
    });
    return el('div', { class: 'border-t border-slate-800 pt-2 flex flex-col gap-2', dataset: { help: 'field.swarm' } }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('span', { class: 'text-[11px] font-semibold text-slate-300', text: t('field.swarm.title') }),
        onBtn,
      ]),
      rows,
    ]);
  }

  function buildFieldRack(params) {
    const flowSeg = ['ode', '2d'].map((mode) => {
      const b = el('button', { class: 'px-2 py-0.5 rounded text-[11px]', text: t(`field.flow.${mode}`), dataset: { help: `field.flow.${mode}` }, on: { click: () => { editField((d) => { d.flowMode = mode; }); commit(); } } });
      syncers.push(() => { const on = getFieldParams().flowMode === mode; b.className = `px-2 py-0.5 rounded text-[11px] ${on ? 'bg-violet-600 text-white font-semibold' : 'text-slate-400 hover:text-white'}`; });
      return b;
    });
    // every engine of the shared list; one the guide cannot use stays here, switched off, with the reason / 쓸 수 없는 엔진은 사유와 함께 꺼진 채
    const tabs = el('div', { class: 'grid grid-cols-3 gap-1' }, slotEngines('field.guiding').map((e) => {
      const id = e.id;
      const on = params.guiding.engine === id;
      const b = el('button', {
        class: `px-1.5 py-1 rounded-md border text-[11px] truncate transition ${on ? 'bg-violet-600 border-violet-400 text-white font-semibold' : e.ok ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600' : 'bg-slate-950 border-slate-900 text-slate-600 cursor-not-allowed'}`,
        text: getEngineLabel(id, { short: true }),
        title: e.ok ? getEngineLabel(id) : `${getEngineLabel(id)} — ${t(e.reasonKey)}`,
        dataset: { help: `guide.${id}` },
        on: { click: () => { if (!e.ok) return; editField((d) => { d.guiding.engine = id; seedEngineParams(d.guiding, id); }); commit(); } },
      });
      if (!e.ok && !on) b.setAttribute('aria-disabled', 'true');
      return b;
    }));
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-violet-300', text: t('field.fieldTitle') }),
        fieldOnlyRack(el('div', { class: 'flex gap-0.5 rounded-lg bg-slate-950 border border-slate-800 p-0.5' }, flowSeg)),
      ]),
      el('span', { class: 'text-[11px] text-slate-400', text: t('field.guidingSub') }),
      tabs,
      ...buildGuidingRack(params),
      // Strength of the whole vector field (0 = no field: the particles ride the guiding curve) + its envelope
      // 벡터장 전체 세기 (0 = 장 없음: 입자가 가이드 곡선을 탐) + 엔벨로프
      fieldOnlyRack(el('div', { class: 'border-t border-slate-800 pt-2 flex flex-col gap-1.5', dataset: { help: 'field.amount' } }, [
        lockWhen(slider('field.amount', 'field.amount', () => num(getFieldParams().fieldAmount, 1), setFieldNum('fieldAmount'), { min: 0, max: 2, step: 0.01, def: 1, accent: 'accent-violet', limits: () => wideLimits(0, 2, isWide(getFieldParams(), 'field')) }), () => !!getFieldParams().fieldEnv?.amount?.on),
        strengthEnvBlock({
          key: 'field', title: t('field.amount'), help: 'field.amount',
          wide: { get: () => isWide(getFieldParams(), 'field'), toggle: () => editField((d) => { toggleWide(d, 'field'); }) },
          getLane: () => getFieldParams().fieldEnv?.amount,
          setLane: (fn, ck) => editField((d) => { d.fieldEnv = { ...(d.fieldEnv || {}), amount: fn(d, d.fieldEnv?.amount) }; }, { coalesceKey: ck }),
          value: () => num(getFieldParams().fieldAmount, 1),
        }),
      ])),
      fieldOnlyRack(el('div', { class: 'border-t border-slate-800 pt-2 flex flex-col gap-2' }, [
        slider('field.guidePull', 'field.guidePull', fieldNum('guideAttraction'), setFieldNum('guideAttraction'), { min: 0, max: 5, step: 0.1, accent: 'accent-violet' }),
        lvl(2, labelled('field.wellGrid', select('field.wellGrid', WELL_GRIDS.map((g) => [g, `field.grid.${g}`]), () => getFieldParams().wellGrid, (val) => editField((d) => { d.wellGrid = val; })), 'field.wellGrid')),
        ((row) => { syncers.push(() => row.classList.toggle('hidden', getFieldParams().wellGrid !== 'edo')); return row; })( // N-TET only / N평균율일 때만
          slider('field.wellEdo', 'field.wellGrid', () => num(getFieldParams().wellEdo, 24), (val, ck) => editField((d) => { d.wellEdo = Math.round(val); }, { coalesceKey: ck }), { level: 2, min: 1, max: 72, step: 1, def: 24, accent: 'accent-amber' })),
        slider('field.wellPull', 'field.wellGrid', fieldNum('wellStrength'), setFieldNum('wellStrength'), { level: 2, min: 0, max: 2, step: 0.05, accent: 'accent-amber' }),
      ])),
      fieldOnlyRack(buildSwarmBlock()),
    ]);
  }

  // ------------------------------------------------------------------ field equations
  /**
   * The equations of the layer stack with the current numbers (field-equations.js); follows every edit.
   * 레이어 스택의 방정식을 현재 값으로 서술 — 편집할 때마다 갱신.
   */
  function buildEquationBlock() {
    const opt = () => ({
      lang: getLang(),
      layerName: (L) => (L.id === 'fl_main' ? t('field.layer.main') : (L.name || t('field.layer'))),
      nodeName: (type) => t(`field.node.${type}`),
      modeName: (mode) => t(`field.layer.mode.${mode}`),
      gridName: (g) => t(`field.grid.${g}`),
      guideName: (id) => getEngineLabel(id),
      flowName: (m) => t(`field.flow.${m}`),
    });
    const CLS = { title: 'mt-2 pt-1.5 border-t border-slate-800 font-bold tracking-wide text-slate-300', head: 'pt-1.5 font-bold text-violet-300', eq: 'pl-2 text-slate-200', sub: 'pl-4 text-slate-400', note: 'pt-1.5 text-slate-500 whitespace-normal' };
    const lines = el('div', { class: 'font-mono text-[10px] leading-relaxed whitespace-pre overflow-x-auto select-text cursor-text pb-1' });
    let sig = '';
    syncers.push(() => {
      if (!equationsOpen) return;
      const p = getFieldParams();
      // everything the text is made of: layers, regions, the field's own numbers and the active particle / 식에 쓰이는 모든 것
      const k = JSON.stringify([p.layers, p.activeLayerId, p.regions, getActiveParticle(), p.fieldEnabled, p.flowMode, p.guideAttraction, p.guiding?.engine, p.wellGrid, p.wellEdo, p.wellStrength, p.swarm, p.fieldAmount, !!p.fieldEnv?.amount?.on, !!p.stackIn, getLang()]);
      if (k === sig) return;
      sig = k;
      lines.replaceChildren(...describeFieldEquations(p, opt()).map((ln) => el('div', {
        class: `${CLS[ln.kind]}${ln.off ? ' opacity-40' : ''}${ln.layerId && ln.layerId === p.activeLayerId ? ' border-l-2 border-violet-500/70' : ln.layerId ? ' border-l-2 border-transparent' : ''}`,
        text: ln.text,
      })));
    });
    const copyBtn = el('button', { class: `${BTN} ml-auto whitespace-nowrap shrink-0`, text: `⧉ ${t('field.eq.copy')}`, dataset: { help: 'field.equations' }, on: { click: (e) => {
      e.preventDefault(); // inside <summary>: do not fold / summary 안이므로 접히지 않게
      navigator.clipboard?.writeText(fieldEquationsText(getFieldParams(), opt()).trim()).then(() => hooks.showToast(t('field.eq.copied')), () => {});
    } } });
    const box = el('details', { class: 'border-t border-slate-800 pt-2', dataset: { help: 'field.equations' } }, [
      el('summary', { class: 'flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-300 select-none', dataset: { help: 'field.equations' } }, [
        el('span', { class: 'whitespace-nowrap', text: `ƒ ${t('field.eq.title')}` }),
        el('span', { class: 'text-[10px] font-normal text-slate-500 truncate flex-1 min-w-0', text: t('field.eq.hint'), title: t('field.eq.hint') }),
        copyBtn,
      ]),
      lines,
    ]);
    box.open = equationsOpen;
    box.addEventListener('toggle', () => { equationsOpen = box.open; if (box.open) hooks.requestRender?.(); });
    return box;
  }

  /**
   * The user function of a layer: two typed expressions vx(x, y), vy(x, y) added to the layer's field; their
   * variables are found in the text, each with a slider and min / max (core/formula.js).
   * 레이어 사용자 함수: 입력한 두 식을 레이어 장에 더함. 변수는 식에서 자동 인식 → 슬라이더 + 최소/최대.
   */
  function layerFnBlock(L, getL, editL) {
    const help = 'field.fn';
    const fnOf = () => getL(L.id)?.fn || null;
    if (!L.fn) {
      return el('div', { class: 'border-t border-slate-800 pt-2 flex items-center gap-2' }, [
        el('span', { class: 'text-[11px] text-slate-300', text: t('field.fn.title'), dataset: { help } }),
        el('button', { class: `${BTN} ml-auto`, text: t('field.fn.add'), dataset: { help }, on: { click: () => { editL(L.id, (x) => { x.fn = createLayerFn(); }); commit(); } } }),
      ]);
    }
    const editFn = (fn, ck) => editL(L.id, (x) => { if (x.fn) fn(x.fn); }, ck);
    const checkAll = () => { const c = compileLayerFn(fnOf()); return c.vx.ok ? c.vy : c.vx; };
    const input = (k, label) => createFormulaInput({
      key: `field:${L.id}:fn:${k}`,
      label,
      help,
      status: false,
      get: () => fnOf()?.[k] ?? '',
      set: (text, ck) => editFn((F) => { F[k] = text; F.vars = syncLayerFnVars(F); }, ck),
      commit: () => { const F = fnOf(); if (F && !sameFormulaVarNames(syncLayerFnVars(F, true), F.vars)) editFn((G) => { G.vars = syncLayerFnVars(G, true); }); commit(); },
      check: () => compileLayerFn(fnOf())[k],
      push: (fn) => syncers.push(fn),
    });
    const status = el('div', { class: 'text-[10px] font-mono' });
    syncers.push(() => { const r = checkAll(); status.textContent = formulaErrorText(r.error); status.className = `text-[10px] font-mono ${r.ok ? 'text-emerald-400' : 'text-rose-400'}`; });
    const vars = (L.fn.vars || []).map((fv, i) => {
      const getVar = () => fnOf()?.vars?.[i];
      return el('div', { class: 'flex flex-col gap-0.5 rounded border border-slate-800 p-1.5' }, [
        slider(fv.name, help, () => num(getVar()?.value), (val, ck) => editFn((F) => { if (F.vars?.[i]) F.vars[i].value = val; }, ck && `${ck}:fnv:${fv.name}`), { min: fv.min, max: fv.max, step: Math.max(0.001, Number(((fv.max - fv.min) / 200).toFixed(4))), raw: true, def: fv.value, accent: 'accent-violet' }),
        formulaVarRange({ get: getVar, edit: (fn) => editFn((F) => { if (F.vars?.[i]) fn(F.vars[i]); }), commit, push: (fn) => syncers.push(fn) }),
      ]);
    });
    const onBtn = toggle('field.fn.on', help, () => fnOf()?.on !== false, () => { editFn((F) => { F.on = F.on === false; }); commit(); });
    return el('div', { class: 'border-t border-slate-800 pt-2 flex flex-col gap-1.5', dataset: { help } }, [
      el('div', { class: 'flex items-center gap-2' }, [
        el('span', { class: 'text-[11px] text-slate-300', text: t('field.fn.title') }),
        onBtn,
        el('button', { class: 'ml-auto text-slate-500 hover:text-rose-400 font-bold px-1', text: '✕', title: t('field.fn.remove'), on: { click: () => { editL(L.id, (x) => { delete x.fn; }); commit(); } } }),
      ]),
      input('vx', 'ẋ =').root,
      input('vy', 'ẏ =').root,
      status,
      el('p', { class: 'text-[10px] text-slate-500', text: t('field.fn.hint') }),
      ...vars,
    ]);
  }

  // ------------------------------------------------------------------ field layers
  /**
   * Vector-field layers, listed top → bottom (the stack is evaluated bottom → top).
   * 벡터장 레이어 — 위 → 아래로 표시 (계산은 아래 → 위).
   */
  function buildLayerRack(params) {
    const layers = params.layers || [];
    const getL = (id) => (getFieldParams().layers || []).find((x) => x.id === id);
    // ---- node envelopes (field-node-env.js): strength / radius / time X / pitch Y over the piece / 노드 엔벨로프
    const nowSec = () => (appState.transport.playing && appState.transport.playheadSec >= 0 ? appState.transport.playheadSec : appState.transport.cueSec || 0);
    const editNode = (layerId, nodeId, fn, ck = null) => editL(layerId, (x, d) => { const n = (x.nodes || []).find((y) => y.id === nodeId); if (n) fn(n, d); }, ck);
    /** A slider that an envelope takes over: dimmed and locked while its lane is on. / 엔벨로프가 켜지면 잠기는 슬라이더 */
    const envSlider = (key, box, getN, lim = null) => {
      const inputs = box.querySelectorAll('input');
      // ×15: the slider's own range, widened when node.wide[key] / ×15: 슬라이더 자체 범위를 넓힘
      if (lim) syncers.unshift(() => applySliderLimits(box, wideLimits(lim[0], lim[1], isWide(getN(), key), key === 'radius' ? [0.001, Infinity] : undefined)));
      syncers.push(() => {
        const on = !!getN()?.env?.[key]?.on;
        for (const n of inputs) n.disabled = on;
        box.classList.toggle('opacity-50', on);
        box.title = on ? t('field.env.moving') : '';
      });
      return box;
    };
    function nodeEnvBlock(L, node, getN) {
      // switches: one per quantity / 양마다 스위치
      const boxes = NODE_ENV_KEYS.map((k) => {
        const box = el('input', { type: 'checkbox', class: 'accent-fuchsia-500 cursor-pointer', dataset: { fieldNodeEnv: `${node.id}:${k}` }, on: { change: () => {
          editNode(L.id, node.id, (n, d) => {
            const old = n.env?.[k];
            n.env = { ...(n.env || {}), [k]: old ? { ...old, on: !old.on } : createNodeLane(k, n[k], { span: fieldTimeSpan(d), midiRange: [d.view.midiMin, d.view.midiMax], wide: isWide(n, k) }) };
          });
          commit();
        } } });
        syncers.push(() => { box.checked = !!getN()?.env?.[k]?.on; });
        // ×15 of this quantity (slider + envelope) / 이 양의 ×15 (슬라이더 + 엔벨로프)
        const wide = wideCheckbox({ get: () => isWide(getN(), k), toggle: () => { editNode(L.id, node.id, (n) => { toggleWide(n, k); }); commit(); }, push: (fn) => syncers.push(fn), dataset: { fieldNodeWide: `${node.id}:${k}` } });
        return el('span', { class: 'inline-flex items-center gap-1.5' }, [el('label', { class: 'inline-flex items-center gap-1 cursor-pointer select-none' }, [box, el('span', { text: t(`field.env.${k}`) })]), wide]);
      });
      const out = [el('div', { class: 'flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-slate-400', dataset: { help: 'field.nodeEnv' } }, [el('span', { class: 'text-fuchsia-300 font-semibold', text: t('field.env.title') }), ...boxes])];
      for (const k of NODE_ENV_KEYS) {
        if (!node.env?.[k]?.on) continue;
        const def = NODE_ENV_DEFS[k];
        const w = createEnvelopeWindow({
          title: `${t(`field.node.${node.type}`)} · ${t(`field.env.${k}`)}`, color: '#e879f9', def: { unit: def.unit, lo: def.lo, hi: def.hi }, limits: () => { const q = nodeEnvDef(k, isWide(getN(), k)); return [q.lo, q.hi]; }, toggle: false, domains: null,
          get: () => (getN()?.env?.[k]?.on ? normalizeNodeLane(k, getN().env[k], isWide(getN(), k)) : null),
          edit: (fn, ck) => editNode(L.id, node.id, (n) => { const l = normalizeNodeLane(k, n.env?.[k], isWide(n, k)); fn(l); n.env = { ...(n.env || {}), [k]: l }; }, ck),
          commit, info: () => ({ range: [0, fieldEnvSpan()], marker: nowSec() }), toast: (m) => hooks.showToast(m), id: `field-env-${node.id}-${k}`,
        });
        syncers.push(w.sync);
        const extra = k === 'sec'
          // the node acts all through the piece: its time coordinate follows the clock / 시간 좌표가 시계를 따라감
          ? el('div', { class: 'flex items-center gap-1.5' }, [
            el('button', { class: BTN, text: t('field.env.follow'), title: t('field.env.followTip'), dataset: { help: 'field.nodeEnv' }, on: { click: () => { editNode(L.id, node.id, (n, d) => { n.env = { ...(n.env || {}), sec: followTimeLane(fieldTimeSpan(d)) }; }); commit(); } } }),
          ])
          : null;
        out.push(el('div', { class: 'rounded-lg border border-fuchsia-900/50 bg-slate-950/50 p-1.5 flex flex-col gap-1', dataset: { help: 'field.nodeEnv' } }, [extra, w.root].filter(Boolean)));
      }
      return out;
    }
    const editL = (id, fn, ck = null) => editField((d) => { const L = (d.layers || []).find((x) => x.id === id); if (L) fn(L, d); }, { coalesceKey: ck && `${ck}:${id}` });
    const OPT = { accent: 'accent-violet' };

    const addLocal = () => {
      editField((d) => {
        if (!Array.isArray(d.layers)) d.layers = [];
        const vw = d.view;
        const ts = vw.tMax - vw.tMin;
        const ms = vw.midiMax - vw.midiMin;
        const t0 = Number((vw.tMin + ts * 0.3).toFixed(2));
        const t1 = Number((vw.tMin + ts * 0.6).toFixed(2));
        const m0 = Number((vw.midiMin + ms * 0.35).toFixed(1));
        const m1 = Number((vw.midiMin + ms * 0.65).toFixed(1));
        const n = d.layers.filter((x) => x.id !== 'fl_main').length + 1;
        const L = createFieldLayer({
          name: `${t('field.layer.local')} ${n}`,
          range: { full: false, t0, t1, m0, m1 },
          feather: 0.05,
          nodes: [createForceNode('vortex', Number(((t0 + t1) / 2).toFixed(2)), Number(((m0 + m1) / 2).toFixed(1)))],
        });
        d.layers.push(L); // new layers go on top / 새 레이어는 맨 위
        d.activeLayerId = L.id;
        d.view.showLayers = true;
      });
      commit();
    };
    const move = (id, dir) => {
      editField((d) => {
        const i = d.layers.findIndex((x) => x.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= d.layers.length) return;
        [d.layers[i], d.layers[j]] = [d.layers[j], d.layers[i]];
      });
      commit();
    };

    const cards = layers.map((L, idx) => {
      const active = L.id === params.activeLayerId;
      const stop = (fn) => (e) => { e.stopPropagation(); fn(e); };
      const modeSel = select('field.layer.mode', LAYER_MODES.map((md) => [md, `field.layer.mode.${md}`]), () => getL(L.id)?.mode || 'add', (val) => editL(L.id, (x) => { x.mode = val; }));
      modeSel.addEventListener('click', (e) => e.stopPropagation());
      const onBtn = toggle('field.region.on', 'field.layers', () => getL(L.id)?.enabled !== false, stop(() => { editL(L.id, (x) => { x.enabled = x.enabled === false; }); commit(); }));
      const arrow = (txt, dir, help) => el('button', { class: 'px-1 text-slate-400 hover:text-white disabled:opacity-30', text: txt, dataset: { help }, disabled: (dir > 0 ? idx === layers.length - 1 : idx === 0) || undefined, on: { click: stop(() => move(L.id, dir)) } });
      const header = el('div', { class: 'flex items-center gap-1.5 text-[11px]' }, [
        el('span', { class: 'font-mono text-slate-500 w-4 text-right', text: String(idx + 1), title: t('field.layer.orderHint') }),
        el('span', { class: 'font-mono font-bold text-violet-300 truncate max-w-[9rem]', text: L.id === 'fl_main' ? t('field.layer.main') : (L.name || t('field.layer')) }),
        modeSel,
        onBtn,
        el('span', { class: 'ml-auto flex items-center' }, [
          arrow('▲', +1, 'field.layer.order'),
          arrow('▼', -1, 'field.layer.order'),
          el('button', { class: 'text-slate-500 hover:text-rose-400 font-bold px-1', text: '✕', on: { click: stop(() => { editField((d) => { d.layers = d.layers.filter((x) => x.id !== L.id); if (d.activeLayerId === L.id) d.activeLayerId = d.layers[d.layers.length - 1]?.id || ''; }); commit(); }) } }),
        ]),
      ]);
      const body = [];
      if (active) {
        const lNum = (k, d = 0) => () => num(getL(L.id)?.[k], d);
        const setLNum = (k) => (val, ck) => editL(L.id, (x) => { x[k] = val; }, ck);
        const rNum = (k) => () => num(getL(L.id)?.range?.[k]);
        const setRNum = (k) => (val, ck) => editL(L.id, (x) => { x.range = { ...x.range, [k]: val }; }, ck);
        const mode = L.mode || 'add';
        // Strength of the layer (replace: how far it takes over, 0 … 1) + its envelope over the piece
        // 레이어 세기 (대체: 넘겨받는 정도 0 … 1) + 곡 시간 엔벨로프
        body.push(
          lockWhen(slider('field.layer.amount', 'field.layer.amount', lNum('amount', 1), setLNum('amount'), mode === 'replace' ? { min: 0, max: 1, step: 0.01, def: 1, ...OPT } : { min: -1, max: 3, step: 0.01, def: mode === 'multiply' ? 0 : 1, ...OPT, limits: () => wideLimits(-1, 3, isWide(getL(L.id), 'amount')) }), () => !!getL(L.id)?.env?.amount?.on),
          strengthEnvBlock({
            key: 'amount', title: `${L.name || t('field.layer')} · ${t('field.layer.amount')}`, help: 'field.layer.amount',
            wide: mode === 'replace' ? null : { get: () => isWide(getL(L.id), 'amount'), toggle: () => editL(L.id, (x) => { toggleWide(x, 'amount'); }) },
            getLane: () => getL(L.id)?.env?.amount,
            setLane: (fn, ck) => editL(L.id, (x, d) => { x.env = { ...(x.env || {}), amount: fn(d, x.env?.amount) }; }, ck),
            value: () => num(getL(L.id)?.amount, mode === 'multiply' ? 0 : 1),
          }),
        );
        // Range / 범위
        const full = L.range?.full !== false;
        const fullBtn = toggle('field.layer.full', 'field.layer.range', () => getL(L.id)?.range?.full !== false, () => {
          editField((d) => {
            const x = (d.layers || []).find((y) => y.id === L.id);
            if (!x) return;
            const nowFull = x.range?.full !== false;
            if (nowFull) {
              // Leaving full range: start from the visible area / 전체 해제 시 보이는 영역에서 시작
              const vw = d.view;
              x.range = { full: false, t0: Number(vw.tMin.toFixed(2)), t1: Number(vw.tMax.toFixed(2)), m0: Number(vw.midiMin.toFixed(1)), m1: Number(vw.midiMax.toFixed(1)) };
            } else {
              x.range = { ...x.range, full: true };
            }
          });
          commit();
        });
        body.push(el('div', { class: 'text-[10px] uppercase tracking-wider text-slate-500 pt-1 flex items-center gap-2' }, [t('field.layer.rangeTitle'), fullBtn]));
        if (!full) {
          const noteName = (k) => { const sp = el('span', { class: 'font-mono text-[10px] text-sky-300' }); syncers.push(() => { sp.textContent = midiToNoteName(Math.round(num(getL(L.id)?.range?.[k]))); }); return sp; };
          body.push(
            el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
              slider('field.layer.t0', 'field.layer.range', rNum('t0'), setRNum('t0'), { min: 0, max: 60, step: 0.01, unit: 's', ...OPT }),
              slider('field.layer.t1', 'field.layer.range', rNum('t1'), setRNum('t1'), { min: 0, max: 60, step: 0.01, unit: 's', ...OPT }),
              el('div', { class: 'flex flex-col' }, [slider('field.layer.m0', 'field.layer.range', rNum('m0'), setRNum('m0'), { min: 0, max: 127, step: 0.5, unit: 'MIDI', ...OPT }), noteName('m0')]),
              el('div', { class: 'flex flex-col' }, [slider('field.layer.m1', 'field.layer.range', rNum('m1'), setRNum('m1'), { min: 0, max: 127, step: 0.5, unit: 'MIDI', ...OPT }), noteName('m1')]),
            ]),
          );
          // Inside / outside and edge / 안·밖과 경계
          const shapeSel = select('field.layer.edge', LAYER_SHAPES.map((sh) => [sh, `field.region.${sh}`]), () => getL(L.id)?.shape || 'rect', (val) => editL(L.id, (x) => { x.shape = val; }));
          const invBtn = toggle('field.region.invert', 'field.layer.invert', () => !!getL(L.id)?.invert, () => { editL(L.id, (x) => { x.invert = !x.invert; }); commit(); });
          const edgeSeg = ['soft', 'hard'].map((kind) => {
            const b = el('button', { class: 'px-2 py-0.5 rounded text-[11px]', text: t(`field.layer.edge.${kind}`), dataset: { help: 'field.layer.edge' }, on: { click: () => {
              editL(L.id, (x) => {
                if (kind === 'hard') { if ((x.feather || 0) > 0) x.softFeather = x.feather; x.feather = 0; }
                else if (!((x.feather || 0) > 0)) x.feather = x.softFeather > 0 ? x.softFeather : 0.08;
              });
              commit();
            } } });
            syncers.push(() => { const hard = !((getL(L.id)?.feather || 0) > 0); const on = kind === 'hard' ? hard : !hard; b.className = `px-2 py-0.5 rounded text-[11px] ${on ? 'bg-violet-600 text-white font-semibold' : 'text-slate-400 hover:text-white'}`; });
            return b;
          });
          const featherBox = slider('field.layer.feather', 'field.layer.edge', lNum('feather'), setLNum('feather'), { min: 0, max: 0.5, step: 0.005, ...OPT });
          syncers.push(() => featherBox.classList.toggle('opacity-40', !((getL(L.id)?.feather || 0) > 0)));
          body.push(
            el('div', { class: 'flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300' }, [
              shapeSel,
              invBtn,
              el('div', { class: 'flex gap-0.5 rounded-lg bg-slate-950 border border-slate-800 p-0.5 ml-auto' }, edgeSeg),
            ]),
            featherBox,
          );
        }
        // Content (multiply only scales what is below, so it has none) / 내용 (곱하기는 내용 없음)
        if (mode !== 'multiply') {
          const nodes = (L.nodes || []).map((node) => {
            const getN = () => (getL(L.id)?.nodes || []).find((x) => x.id === node.id);
            const setN = (k) => (val, ck) => editL(L.id, (x) => { const n = (x.nodes || []).find((y) => y.id === node.id); if (n) n[k] = val; }, ck && `${ck}:${node.id}`);
            const pos = el('span', { class: 'font-mono text-slate-400 text-[10px]' });
            syncers.push(() => {
              const n0 = getN();
              if (!n0) return;
              // with a position envelope: where the node is at the cue / playhead / 위치 엔벨로프: 큐·플레이헤드 순간의 위치
              const moving = nodeHasEnv(n0, ['sec', 'midi']);
              const n = moving ? nodeAt(n0, nowSec()) : n0;
              pos.textContent = `${moving ? '◆ ' : ''}${n.sec.toFixed(2)}s · ${midiToNoteName(Math.round(n.midi))}`;
            });
            const col = node.type === 'attractor' ? 'text-emerald-300' : node.type === 'repeller' ? 'text-rose-300' : node.type === 'dipole' ? 'text-amber-300' : node.type === 'magnet' ? 'text-sky-300' : node.type === 'lens' ? 'text-teal-300' : 'text-violet-300';
            return el('div', { class: 'flex flex-col gap-1 bg-slate-900 border border-slate-800 rounded-lg p-1.5', dataset: { help: `field.node.${node.type}` } }, [
              el('div', { class: 'flex items-center justify-between gap-2 text-[11px]' }, [
                el('span', { class: `font-mono font-bold ${col}`, text: t(`field.node.${node.type}`) }),
                pos,
                el('button', { class: 'text-slate-500 hover:text-rose-400 font-bold px-1', text: '✕', on: { click: () => { editL(L.id, (x) => { x.nodes = (x.nodes || []).filter((y) => y.id !== node.id); }); commit(); } } }),
              ]),
              envSlider('strength', slider('field.nodeStrength', `field.node.${node.type}`, () => num(getN()?.strength), setN('strength'), { min: 0.1, max: 3, step: 0.05, ...OPT }), getN, [0.1, 3]),
              envSlider('radius', slider('field.nodeRadius', `field.node.${node.type}`, () => num(getN()?.radius), setN('radius'), { min: 0.05, max: 0.8, step: 0.01, ...OPT }), getN, [0.05, 0.8]),
              ...nodeEnvBlock(L, node, getN),
            ]);
          });
          const addNode = (type) => {
            editField((d) => {
              const x = (d.layers || []).find((y) => y.id === L.id);
              if (!x) return;
              const vw = d.view;
              const r = x.range?.full !== false ? { t0: vw.tMin, t1: vw.tMax, m0: vw.midiMin, m1: vw.midiMax } : x.range;
              const f = () => 0.3 + Math.random() * 0.4;
              if (!Array.isArray(x.nodes)) x.nodes = [];
              x.nodes.push(createForceNode(type, Number((r.t0 + (r.t1 - r.t0) * f()).toFixed(2)), Number((r.m0 + (r.m1 - r.m0) * f()).toFixed(1))));
            });
            commit();
          };
          body.push(
            el('div', { class: 'border-t border-slate-800 pt-2 flex flex-col gap-2' }, [
              slider('field.phase', 'field.phase', lNum('fieldPhase'), setLNum('fieldPhase'), { min: 0, max: 1, step: 0.01, ...OPT }),
              slider('field.turbulence', 'field.turbulence', lNum('turbulence'), setLNum('turbulence'), { min: 0, max: 2, step: 0.05, ...OPT }),
              slider('field.turbFreq', 'field.turbulence', lNum('turbFreq', 3.5), setLNum('turbFreq'), { min: 0.5, max: 12, step: 0.1, ...OPT }),
              el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
                slider('field.region.flowAngle', 'field.region.flow', lNum('flowAngle'), setLNum('flowAngle'), { min: -180, max: 180, step: 1, unit: '°', ...OPT }),
                slider('field.region.flowStrength', 'field.region.flow', lNum('flowStrength'), setLNum('flowStrength'), { min: -3, max: 3, step: 0.05, ...OPT }),
              ]),
              slider('field.bField', 'field.bField', lNum('bField'), setLNum('bField'), { min: -3, max: 3, step: 0.05, ...OPT }),
            ]),
            el('div', { class: 'border-t border-slate-800 pt-2 flex flex-col gap-1.5' }, [
              el('div', { class: 'flex flex-wrap items-center gap-1' }, [
                el('span', { class: 'text-[11px] text-slate-300 mr-1', text: t('field.nodes') }),
                ...NODE_TYPES.map((type) => el('button', { class: BTN, text: `+ ${t(`field.node.${type}`)}`, dataset: { help: `field.node.${type}` }, on: { click: () => addNode(type) } })),
                el('button', { class: `${BTN} ml-auto`, text: t('field.clearNodes'), dataset: { help: 'field.clearNodes' }, on: { click: () => { editL(L.id, (x) => { x.nodes = []; }); commit(); } } }),
              ]),
              ...nodes,
            ]),
          );
          body.push(layerFnBlock(L, getL, editL));
        } else {
          body.push(el('span', { class: 'text-[10px] text-slate-500', text: t('field.layer.multiplyNote') }));
        }
      }
      return el('div', {
        class: `flex flex-col gap-1.5 rounded-lg p-1.5 border cursor-pointer ${active ? 'bg-slate-950 border-violet-500/60' : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'}`,
        dataset: { help: 'field.layers' },
        on: { click: () => { if (!active) editField((d) => { d.activeLayerId = L.id; }, { history: false }); } },
      }, [header, ...body]);
    });

    return el('section', { class: SECTION }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-violet-300', text: t('field.layersTitle') }),
        el('button', { class: BTN, text: t('field.layer.addLocal'), dataset: { help: 'field.layers' }, on: { click: addLocal } }),
      ]),
      el('span', { class: 'text-[10px] text-slate-500', text: t('field.layer.stackHint') }),
      layers.length ? null : el('span', { class: 'text-[11px] text-slate-500', text: t('field.layersEmpty') }),
      // Top of the stack first / 스택 위쪽부터 표시
      ...cards.reverse(),
      buildEquationBlock(),
    ]);
  }

  // ------------------------------------------------------------------ local regions
  function buildRegionRack(params) {
    const regions = params.regions || [];
    const getR = (id) => (getFieldParams().regions || []).find((x) => x.id === id);
    const editR = (id, fn, ck = null) => editField((d) => { const r = (d.regions || []).find((x) => x.id === id); if (r) fn(r, d); }, { coalesceKey: ck && `${ck}:${id}` });
    const add = (shape) => {
      editField((d) => {
        if (!Array.isArray(d.regions)) d.regions = [];
        const vw = d.view;
        const r = createFieldRegion(shape, Number((vw.tMin + (vw.tMax - vw.tMin) * (0.3 + Math.random() * 0.4)).toFixed(2)), Number((vw.midiMin + (vw.midiMax - vw.midiMin) * (0.3 + Math.random() * 0.4)).toFixed(1)));
        d.regions.push(r);
        d.activeRegionId = r.id;
        d.view.showRegions = true;
      });
      commit();
    };

    const cards = regions.map((r, idx) => {
      const active = r.id === params.activeRegionId;
      const flag = (labelKey, help, key, invertSense = false) => toggle(labelKey, help,
        () => { const x = getR(r.id); return invertSense ? x?.[key] !== false : !!x?.[key]; },
        (e) => { e.stopPropagation(); editR(r.id, (x) => { x[key] = invertSense ? x[key] === false : !x[key]; }); commit(); });
      const shapeSel = select('field.regions', REGION_SHAPES.map((sh) => [sh, `field.region.${sh}`]), () => getR(r.id)?.shape || 'rect', (val) => editR(r.id, (x) => { x.shape = val; }));
      shapeSel.addEventListener('click', (e) => e.stopPropagation());
      const header = el('div', { class: 'flex items-center gap-1.5 text-[11px]' }, [
        el('span', { class: 'font-mono font-bold text-cyan-300', text: `${t('field.region')} ${idx + 1}` }),
        shapeSel,
        flag('field.region.on', 'field.regions', 'enabled', true),
        flag('field.region.invert', 'field.region.invert', 'invert'),
        el('button', { class: 'ml-auto text-slate-500 hover:text-rose-400 font-bold px-1', text: '✕', on: { click: (e) => { e.stopPropagation(); editField((d) => { d.regions = (d.regions || []).filter((x) => x.id !== r.id); if (d.activeRegionId === r.id) d.activeRegionId = d.regions[d.regions.length - 1]?.id || ''; }); commit(); } } }),
      ]);
      const body = [];
      if (active) {
        const rNum = (k) => () => num(getR(r.id)?.[k]);
        const setRNum = (k) => (val, ck) => editR(r.id, (x) => { x[k] = val; }, ck);
        const gNum = (k) => () => num(getR(r.id)?.gain?.[k], 1);
        const setGNum = (k) => (val, ck) => editR(r.id, (x) => { x.gain = { ...(x.gain || {}), [k]: val }; }, ck);
        const OPT = { accent: 'accent-cyan' };
        body.push(
          el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
            slider('field.region.x', 'field.region.geometry', rNum('x'), setRNum('x'), { min: 0, max: 30, step: 0.01, unit: 's', ...OPT }),
            slider('field.region.y', 'field.region.geometry', rNum('y'), setRNum('y'), { min: 12, max: 120, step: 0.1, unit: 'MIDI', ...OPT }),
            slider('field.region.w', 'field.region.geometry', rNum('w'), setRNum('w'), { min: 0.05, max: 15, step: 0.01, unit: 's', ...OPT }),
            slider('field.region.h', 'field.region.geometry', rNum('h'), setRNum('h'), { min: 0.25, max: 48, step: 0.25, unit: 'st', ...OPT }),
          ]),
          slider('field.region.feather', 'field.region.feather', rNum('feather'), setRNum('feather'), { min: 0, max: 0.4, step: 0.005, ...OPT }),
          el('div', { class: 'text-[10px] uppercase tracking-wider text-slate-500 pt-1', text: t('field.region.gainTitle') }),
          el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, REGION_TARGETS.map((k) => slider(`field.region.gain.${k}`, 'field.region.gain', gNum(k), setGNum(k), { min: 0, max: REGION_GAIN_MAX, step: 0.05, unit: '×', ...OPT }))),
          el('div', { class: 'text-[10px] uppercase tracking-wider text-slate-500 pt-1', text: t('field.region.flowTitle') }),
          el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
            slider('field.region.flowAngle', 'field.region.flow', rNum('flowAngle'), setRNum('flowAngle'), { min: -180, max: 180, step: 1, unit: '°', ...OPT }),
            slider('field.region.flowStrength', 'field.region.flow', rNum('flowStrength'), setRNum('flowStrength'), { min: -3, max: 3, step: 0.05, ...OPT }),
          ]),
        );
      }
      return el('div', {
        class: `flex flex-col gap-1.5 rounded-lg p-1.5 border cursor-pointer ${active ? 'bg-slate-950 border-cyan-500/60' : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'}`,
        dataset: { help: 'field.regions' },
        on: { click: () => { if (!active) editField((d) => { d.activeRegionId = r.id; }, { history: false }); } },
      }, [header, ...body]);
    });

    return el('section', { class: SECTION }, [
      el('div', { class: 'flex flex-wrap items-center gap-1' }, [
        el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-cyan-300 mr-1', text: t('field.regionsTitle'), dataset: { help: 'field.regions' } }),
        ...REGION_SHAPES.map((sh) => el('button', { class: BTN, text: `+ ${t(`field.region.${sh}`)}`, dataset: { help: 'field.regions' }, on: { click: () => add(sh) } })),
        el('button', { class: `${BTN} ml-auto`, text: t('field.clearNodes'), dataset: { help: 'field.clearRegions' }, on: { click: () => { editField((d) => { d.regions = []; d.activeRegionId = ''; }); commit(); } } }),
      ]),
      regions.length ? null : el('span', { class: 'text-[11px] text-slate-500', text: t('field.regionsEmpty') }),
      ...cards,
    ]);
  }

  // ------------------------------------------------------------------ particle + sonify
  function noteInput(side) {
    const inp = el('input', { type: 'text', class: 'w-14 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-center font-mono text-[11px]' });
    inp.addEventListener('keydown', (e) => e.stopPropagation());
    inp.addEventListener('change', () => {
      const m = noteNameToMidi(inp.value);
      if (m === null) { hooks.showToast(t('pitch.invalidNote', inp.value), 'error'); return; }
      editActiveParticle((v) => { v[side] = clamp(m, 21, 108); });
      commit();
    });
    syncers.push(() => { const v = getActiveParticle(); if (v && document.activeElement !== inp) inp.value = midiToNoteName(v[side]); });
    return inp;
  }
  function numberInput(k, min, max, step) {
    const inp = el('input', { type: 'number', min, max, step, class: 'w-16 px-1 py-0.5 rounded bg-slate-950 border border-slate-700 text-right font-mono text-[11px]' });
    inp.addEventListener('change', () => { editActiveParticle((v) => { v[k] = clamp(num(inp.value, v[k]), min, max); }); commit(); });
    syncers.push(() => { const v = getActiveParticle(); if (v && document.activeElement !== inp) inp.value = String(roundTo(v[k], 3)); });
    return inp;
  }

  function buildParticleRack() {
    return el('section', { class: SECTION }, [
      el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-sky-300', text: t('field.particleTitle') }),
      el('div', { class: 'grid grid-cols-2 gap-2' }, [
        labelled('field.f0', noteInput('f0Midi'), 'field.pitchRange'),
        labelled('field.f1', noteInput('f1Midi'), 'field.pitchRange'),
        labelled('field.start', numberInput('startTime', 0, 120, 0.05), 'field.timing'),
        labelled('field.duration', numberInput('duration', 0.1, 120, 0.05), 'field.timing'),
      ]),
      // Length scale: every selected particle's length × one factor (ui/length-scale.js) / 선택 입자의 길이 × 배율
      ((ls) => { syncers.push(ls.sync); return ls.root; })(createLengthScale({
        count: () => selIds().length,
        apply: (f, { starts }) => {
          editField((d) => {
            const ids = selIds(d);
            const res = scaleLengths(d.voices.filter((x) => ids.includes(x.id)).map((x) => ({ id: x.id, start: num(x.startTime), duration: num(x.duration, 1) })), f, { starts, min: 0.1, max: 120 });
            for (const x of d.voices) { const r = res.get(x.id); if (r) { x.startTime = r.start; x.duration = r.duration; } }
          });
          commit();
        },
      })),
      // Retrograde / Inverse of the heard path (the same transforms as the curve engine) / 들리는 궤적의 역행 · 반전
      el('div', { class: 'flex flex-wrap gap-1.5' }, [
        toggle('field.reverse', 'field.reverseInverse', () => !!getActiveParticle()?.reverse, () => { editActiveParticle((v) => { v.reverse = !v.reverse; }); commit(); }),
        toggle('field.inverse', 'field.reverseInverse', () => !!getActiveParticle()?.inverse, () => { editActiveParticle((v) => { v.inverse = !v.inverse; }); commit(); }),
      ]),
      // Boundary (shown in Basic): this particle / the selection, or every particle at once
      // 경계 처리 (기본 보기): 이 입자 / 선택, 또는 모든 입자 한 번에
      el('div', { class: 'flex items-end gap-1.5', dataset: { help: 'field.boundary' } }, [
        el('div', { class: 'flex-1 min-w-0' }, [labelled('field.boundary', select('field.boundary', BOUNDARY_MODES.map((b) => [b, `field.boundary.${b}`]), () => getActiveParticle()?.boundaryMode || 'bounce', (val) => { editActiveParticle((v) => { v.boundaryMode = val; }); commit(); }), 'field.boundary')]),
        el('button', { class: BTN, text: t('field.boundary.applyAll'), title: t('field.boundary.applyAllTip'), dataset: { fieldBoundaryAll: '1' }, on: { click: () => {
          const mode = getActiveParticle()?.boundaryMode || 'bounce';
          editField((d) => { for (const v of d.voices) v.boundaryMode = mode; });
          commit();
          hooks.showToast(t('field.boundary.applied', { n: getFieldParams().voices.length, mode: t(`field.boundary.${mode}`) }));
        } } }),
      ]),
      slider('field.mass', 'field.mass', pNum('mass'), setPNum('mass'), { min: 0.2, max: 6, step: 0.1 }),
      slider('field.drag', 'field.drag', pNum('drag'), setPNum('drag'), { min: 0.3, max: 12, step: 0.2 }),
      slider('field.launchAngle', 'field.launch', pNum('launchAngle'), setPNum('launchAngle'), { min: -75, max: 75, step: 1, unit: '°' }),
      slider('field.launchSpeed', 'field.launch', pNum('launchSpeed'), setPNum('launchSpeed'), { min: 0.1, max: 3, step: 0.05 }),
      // restitution only matters for the bounce / 반발 계수는 반사일 때만 의미
      ...((getActiveParticle()?.boundaryMode || 'bounce') === 'bounce' ? [slider('field.restitution', 'field.boundary', pNum('restitution'), setPNum('restitution'), { min: 0, max: 1, step: 0.05 })] : []),
      slider('field.coupling', 'field.coupling', pNum('coupling'), setPNum('coupling'), { level: 3, min: -2, max: 2, step: 0.05, accent: 'accent-amber' }),
    ]);
  }

  function buildSonifyRack() {
    // Shared timbre synthesis editor: Mix | ƒ(x), same as the Glissando Studio (ui/timbre-editor.js).
    // 공용 음색 합성 편집기: 믹스 | ƒ(x) — 글리산도 스튜디오와 동일
    const timbreEd = createTimbreEditor({ get: () => getActiveParticle()?.timbre, edit: (fn, k) => editActiveParticle((v) => { fn(v.timbre); }, k), sample: true, toast: (m) => hooks.showToast(m), idPrefix: 'field-timbre' });
    syncers.push(timbreEd.sync);
    const timbre = el('div', { class: 'min-w-0', dataset: { help: 'field.timbre' } }, [timbreEd.root]);
    return el('section', { class: SECTION }, [
      el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-emerald-300', text: t('field.sonifyTitle') }),
      lvl(3, labelled('field.retroMode', select('field.retroMode', RETRO_MODES.map((m) => [m, `field.retro.${m}`]), () => getActiveParticle()?.retroMode || 'unfold', (val) => editActiveParticle((v) => { v.retroMode = val; })), 'field.retroMode')),
      slider('field.baseGain', 'field.speedToGain', pNum('baseGain'), setPNum('baseGain'), { min: 0, max: 1.5, step: 0.01, accent: 'accent-emerald' }),
      slider('field.speedToGain', 'field.speedToGain', pNum('speedToGain'), setPNum('speedToGain'), { level: 2, min: 0, max: 1, step: 0.02, accent: 'accent-emerald' }),
      slider('field.curvToBright', 'field.curvToBright', pNum('curvToBright'), setPNum('curvToBright'), { level: 2, min: 0, max: 1, step: 0.02, accent: 'accent-rose' }),
      timbre,
    ]);
  }

  /** Per-particle tremolo rack (shared panel from ui/tremolo-panel.js). / 입자별 트레몰로 랙 */
  function buildTremoloRack() {
    const section = el('section', { class: SECTION });
    const host = createTremoloHost(section, {
      get: () => getActiveParticle()?.tremolo,
      edit: (fn, k) => editActiveParticle((v) => { v.tremolo = normalizeTremolo(v.tremolo); fn(v.tremolo); v.tremolo = normalizeTremolo(v.tremolo); }, k),
      duration: () => getActiveParticle()?.duration ?? 1,
      envelope: () => null,
      hintKey: 'trem.hintParticle',
    });
    syncers.push(() => host.sync());
    return section;
  }

  // ------------------------------------------------------------------ build / render
  function build() {
    const params = getFieldParams();
    syncers = [];
    canvases?.destroy();
    const oldList = root.querySelector('[data-card-list="field"]');
    const scroll = oldList ? [oldList.scrollLeft, oldList.scrollTop] : null; // the list stays where it was scrolled / 스크롤 위치 유지
    if (scroll) requestAnimationFrame(() => { const n = root.querySelector('[data-card-list="field"]'); if (n) { n.scrollLeft = scroll[0]; n.scrollTop = scroll[1]; } });
    root.replaceChildren(
      buildStrip(params),
      el('div', { class: 'grid grid-cols-1 lg:grid-cols-12 gap-3' }, [
        buildCanvasCol(),
        el('div', { class: 'lg:col-span-5 flex flex-col gap-3 min-w-0' }, [buildFieldRack(params), fieldOnlyRack(buildLayerRack(params)), fieldOnlyRack(buildRegionRack(params)), buildParticleRack(), buildSonifyRack(), buildTremoloRack(), ((r) => { syncers.push(r.sync); return r.root; })(createStudioTremoloRack({ get: getFieldParams, edit: editField, studio: 'field' })), ((r) => { syncers.push(r.sync); return r.root; })(createLegatoRack({ get: getFieldParams, edit: editField, studio: 'field' })), ((r) => { syncers.push(r.sync); return r.root; })(createPointLockRack({ get: getFieldParams, edit: editField, studio: 'field' }))]), // per-particle tremolo, then the shared studio output tremolo / 입자별 트레몰로 + 공용 스튜디오 출력 트레몰로
      ]),
    );
  }

  function structureKey() {
    const p = getFieldParams();
    const layers = (p.layers || []).map((L) => `${L.id}:${L.name}:${L.id === p.activeLayerId ? `${L.mode}:${L.env?.amount?.on ? 'E' : ''}:${L.range?.full !== false}:${(L.nodes || []).map((n) => `${n.id}${n.env ? `~${NODE_ENV_KEYS.filter((k) => n.env[k]?.on).join('')}` : ''}`).join('+')}:${L.fn ? (L.fn.vars || []).map((v) => `${v.name}${v.min}~${v.max}`).join(';') || 'F' : ''}` : ''}`).join(',');
    return [getLang(), p.fieldEnv?.amount?.on ? 'FE' : '', p.activeVoiceId, (p.voices.find((v) => v.id === p.activeVoiceId) || p.voices[0])?.boundaryMode || 'bounce', p.guiding.engine, p.guiding.flowKind, p.voices.map((v) => v.id).join(','), layers, p.activeLayerId || '', (p.regions || []).map((r) => r.id).join(','), p.activeRegionId || ''].join('|');
  }

  return {
    render() {
      const k = structureKey();
      if (k !== key) { key = k; build(); }
      syncers.forEach((fn) => fn());
      canvases?.render();
    },
    fit: fitField,
    deleteSelection: deleteActiveParticle, // Delete / Backspace (ui/studio-host.js)
    destroy() {
      canvases?.destroy();
      canvases = null;
      root.replaceChildren();
      key = '';
    },
  };
}
