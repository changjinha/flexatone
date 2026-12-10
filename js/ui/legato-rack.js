/**
 * Flexatone — ui/legato-rack.js
 * Layer 4 (ui): the "Legato Join" block, the same in every studio. It edits the document's `legato`
 * field (core/legato.js; Glissando: studioParams.glissando.legato) and shows the studio's pieces on a
 * small time × pitch monitor with the CANDIDATE points — the end of one piece and the start of another
 * within the search sensitivity (default: points that touch). Click a point to apply / leave it,
 * "Apply all" / "None", and "✎ Join ends" to join the end of one line to the start of another by hand.
 * Studios mount it as their own toolbox in ① Generate; Glissando inside its multi-voice module.
 * 계층 4 (ui): 모든 스튜디오 공통 "레가토 연결" 블록. 조각을 시간 × 음고 미니 모니터에 그리고 후보 점을 표시
 * (점 클릭 = 적용/해제, 모두 적용·모두 해제, 끝점 직접 잇기). 스튜디오는 ① 생성 툴박스로, 글리산도는 다중 보이스 모듈 안에.
 */

import { t, I18N } from '../core/i18n.js';
import { endHistoryGesture } from '../core/state.js';
import { sanitizeLegato, legatoPlan, legatoSourceOf, joinId, LEGATO_GLIDE_MAX_MS, LEGATO_GAP_MAX_MS, LEGATO_PITCH_MAX_ST, LEGATO_TOL_SEC } from '../core/legato.js';
import { sanitizeLocks } from '../core/point-lock.js';
import { openLegatoOverlay, legatoMonitorOf } from './legato-overlay.js';
import { el } from './panels.js';
import { createStudioControls, STUDIO_BTN } from './studio-controls.js';
import { HELP_DB } from './option-inspector.js';

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const SMALL = `${STUDIO_BTN} !text-[10.5px] !px-1.5 !py-0.5`;

/** Studios whose pieces join, and what a piece is there. / 조각을 잇는 스튜디오와 조각의 뜻 */
export const LEGATO_STUDIOS = Object.freeze({ glissando: 'voices', grid: 'runs', field: 'particles', draw: 'pieces', fractal: 'branches' });
/** Studios whose lines move after they are drawn, with end-point locks (doc.locks, core/point-lock.js). / 끝점 잠금 스튜디오 */
export const LOCK_STUDIOS = Object.freeze({ field: true });

Object.assign(I18N.en, {
  'slegato.title': 'Legato Join',
  'slegato.on': '🔗 Legato Join',
  'slegato.glide': 'Junction glide',
  'slegato.gap': 'Search sensitivity (max gap)',
  'slegato.pitch': 'Pitch sensitivity (max step)',
  'slegato.all': '✓ Apply all',
  'slegato.none': '○ None',
  'slegato.manual': '✎ Join ends',
  'slegato.clearManual': '✕ Hand-set',
  'slegato.count': '{0} candidates · {1} applied · {2} hand-set',
  'slegato.pickEnd': 'Click the END of a line (amber), then the START of the line to join it to (green).',
  'slegato.pickStart': 'Now click the START of the line that continues it (green). Click empty space to cancel.',
  'slegato.badPair': 'Not joined: the second line must start after the first one ends.',
  'slegato.added': 'Joined by hand.',
  'slegato.hover': '{0} → {1} · gap {2} ms · {3}',
  'slegato.st.applied': 'applied', 'slegato.st.left': 'not applied', 'slegato.st.busy': 'picked, but that end already joins elsewhere', 'slegato.st.manual': 'hand-set (click to remove)',
  'slegato.empty': 'No pieces to show.',
  'slegato.onMain': '🎯 On the main monitor',
  'slegato.noMain': 'The main monitor is not shown (or not in a time × pitch view).',
  'slegato.lock': '🔒 Lock',
  'slegato.lockPick': 'Lock: click a point to lock / unlock it, or the END of a line and then the START of a later one.',
  'slegato.locked': 'Locked: the start of the later line stays on the end of the earlier one.',
  'slegato.hint.voices': 'Voices that meet back to back play as one oscillator: no fade, no click. Different timbres crossfade over the glide; a Sampler voice next to a synth voice starts a new read with an equal-power crossfade.',
  'slegato.hint.runs': 'Runs that meet back to back play as one oscillator: no fade, no click. Different voices\' timbres crossfade over the glide.',
  'slegato.hint.particles': 'Particles that meet back to back play as one oscillator: no fade, no click. Different timbres crossfade over the glide. Sampler particles keep their own fades.',
  'slegato.hint.pieces': 'Stroke pieces that meet back to back play as one oscillator: no fade, no click. Different timbres crossfade over the glide. Sampler strokes keep their own fades.',
  'slegato.hint.branches': 'A branch that starts where another ends continues it on the same oscillator; where several start at one end, the nearest in pitch continues.',
  'slegato.off.cloud': 'Not used here: grains are separate events by design (they overlap and start anywhere).',
  'slegato.off.chaos': 'Not needed here: every Chaos line is already one oscillator from start to end.',
  'slegato.off.tempo': 'Not used here: each Tempo voice is already one line — use Bake shape → Continuous to join its notes.',
  'slegato.off.other': 'Not available in this studio yet: its lines are played one by one with their own processing.',
});
Object.assign(I18N.ko, {
  'slegato.title': '레가토 연결',
  'slegato.on': '🔗 레가토 연결',
  'slegato.glide': '경계 글라이드',
  'slegato.gap': '찾기 민감도 (최대 틈)',
  'slegato.pitch': '음고 민감도 (최대 음정 차)',
  'slegato.all': '✓ 모두 적용',
  'slegato.none': '○ 모두 해제',
  'slegato.manual': '✎ 끝점 직접 잇기',
  'slegato.clearManual': '✕ 직접 지정 지우기',
  'slegato.count': '후보 {0} · 적용 {1} · 직접 {2}',
  'slegato.pickEnd': '선의 끝(주황)을 클릭한 뒤, 이어질 선의 시작(초록)을 클릭하세요.',
  'slegato.pickStart': '이어질 선의 시작(초록)을 클릭하세요. 빈 곳을 클릭하면 취소.',
  'slegato.badPair': '연결 안 함: 두 번째 선은 첫 선이 끝난 뒤에 시작해야 합니다.',
  'slegato.added': '직접 연결했습니다.',
  'slegato.hover': '{0} → {1} · 틈 {2} ms · {3}',
  'slegato.st.applied': '적용', 'slegato.st.left': '미적용', 'slegato.st.busy': '선택했지만 그 끝은 이미 다른 곳과 연결됨', 'slegato.st.manual': '직접 지정 (클릭하면 삭제)',
  'slegato.empty': '보일 조각이 없습니다.',
  'slegato.onMain': '🎯 메인 모니터에서 고르기',
  'slegato.noMain': '메인 모니터가 보이지 않거나 시간 × 음고 보기가 아닙니다.',
  'slegato.lock': '🔒 잠금',
  'slegato.lockPick': '잠금: 점을 클릭하면 잠금/해제, 또는 선의 끝을 누른 뒤 뒤에 시작하는 선의 시작을 클릭.',
  'slegato.locked': '잠갔습니다: 뒤 선의 시작이 앞 선의 끝을 따라갑니다.',
  'slegato.hint.voices': '맞닿은 보이스를 오실레이터 하나로 연주: 페이드·“뚝” 소리 없음. 음색이 다르면 글라이드 동안 교차(보간)하고, 샘플러 보이스와 신스 보이스는 새 읽기로 등전력 교차.',
  'slegato.hint.runs': '맞닿은 조각을 오실레이터 하나로 연주: 페이드·“뚝” 소리 없음. 보이스 음색이 다르면 글라이드 동안 교차(보간).',
  'slegato.hint.particles': '맞닿은 입자를 오실레이터 하나로 연주: 페이드·“뚝” 소리 없음. 음색이 다르면 글라이드 동안 교차(보간). 샘플러 입자는 자기 페이드 유지.',
  'slegato.hint.pieces': '맞닿은 획 조각을 오실레이터 하나로 연주: 페이드·“뚝” 소리 없음. 음색이 다르면 글라이드 동안 교차(보간). 샘플러 획은 자기 페이드 유지.',
  'slegato.hint.branches': '다른 가지가 끝나는 곳에서 시작하는 가지는 같은 오실레이터로 이어감. 한 끝에서 여러 가지가 시작하면 음고가 가장 가까운 가지가 이어감.',
  'slegato.off.cloud': '여기서는 쓰지 않음: 그레인은 원래 따로인 사건 (겹치고 아무 때나 시작).',
  'slegato.off.chaos': '여기서는 필요 없음: 카오스의 선은 처음부터 끝까지 이미 오실레이터 하나.',
  'slegato.off.tempo': '여기서는 쓰지 않음: 템포 보이스는 이미 선 하나 — 음표를 이으려면 베이크 모양 → 연속.',
  'slegato.off.other': '이 스튜디오에는 아직 없음: 선마다 따로 처리해 재생함.',
});

const H = (en, ko) => ({ en: { title: en[0], summary: en[1], detail: en[2] || '', formula: en[3] || '' }, ko: { title: ko[0], summary: ko[1], detail: ko[2] || '', formula: '' } });
HELP_DB.slegato = H(['Legato Join', 'Pieces of sound that meet back to back share one phase-continuous oscillator. The monitor shows the candidate points; click one to apply or leave it.', 'Separate oscillators each start at phase 0 and fade out / in around the join, which leaves a dip and a click. Joined, the phase runs on (φ = 2π∫f dt). Points: filled green = applied, hollow = not applied, ring = picked but that end already joins elsewhere, amber = joined by hand. Different timbres get one oscillator each on the same frequency curve and crossfade over the glide (the timbre interpolates). Same block and same settings in every studio, saved with the document.', 'φ(t) = 2π ∫ f dt — no reset at the join'],
  ['레가토 연결', '맞닿은 소리 조각이 위상이 이어지는 오실레이터 하나를 공유. 모니터에 후보 점이 보이며, 클릭하면 적용/해제.', '따로 된 오실레이터는 각자 위상 0에서 시작하고 접점에서 페이드 아웃/인 → 패임과 "뚝" 소리. 이으면 위상이 이어짐(φ = 2π∫f dt). 점: 채운 초록 = 적용, 빈 원 = 미적용, 고리 = 선택했지만 그 끝이 이미 다른 곳과 연결, 주황 = 직접 지정. 음색이 다르면 같은 주파수 곡선 위에 음색마다 오실레이터를 두고 글라이드 동안 교차(음색 보간). 모든 스튜디오에서 같은 블록·같은 설정, 문서에 저장.']);
HELP_DB['slegato.glide'] = H(['Junction glide (ms)', 'Pitch, level and timbre move from one piece to the next over this window, centred on the join (pitch in log frequency).', '0 = the pitch switches at the join (the phase still runs on; two timbres still cross over 6 ms). The window never reaches past the middle of either piece.'],
  ['경계 글라이드 (ms)', '접점을 가운데로 한 이 구간에서 음고·레벨·음색이 다음 조각으로 넘어감 (음고는 로그 주파수).', '0 = 접점에서 음고가 바로 바뀜 (위상은 이어지고, 두 음색은 그래도 6 ms 교차). 어느 조각의 가운데도 넘지 않음.']);
HELP_DB['slegato.gap'] = H(['Search sensitivity (ms)', 'How far apart an end and a start may be to show as a candidate point. 0 (default) = only points that touch (±2 ms).', 'Raise it to find near misses; an applied candidate with a gap glides across the gap instead of stopping. Ends joined by hand do not depend on it.'],
  ['찾기 민감도 (ms)', '끝과 시작이 이만큼 떨어져 있어도 후보 점으로 보임. 0(기본) = 맞닿은 점만 (±2 ms).', '값을 올리면 살짝 떨어진 곳도 찾음. 틈이 있는 후보를 적용하면 소리가 멈추지 않고 틈을 미끄러지듯 건넘. 직접 이은 끝점은 민감도와 무관.']);
HELP_DB['slegato.pitch'] = H(['Pitch sensitivity (semitones)', 'How far apart in pitch an end and a start may be to show as a candidate point. 0 (default) = the same point only (±0.25 st): an end that meets the start of another line, not lines that merely start where another ends at another pitch.', 'Raise it to find joins that leap; at the top (24 st) any pitch counts (how Glissando joined before; its older documents read this). Ends joined by hand do not depend on it.'],
  ['음고 민감도 (반음)', '끝과 시작의 음고가 이만큼 달라도 후보 점으로 보임. 0(기본) = 같은 점만 (±0.25 st): 한 선의 끝이 다른 선의 시작과 실제로 만나는 곳만, 같은 시각에 다른 음고에서 시작하는 선은 제외.', '값을 올리면 도약하는 연결도 찾음. 최댓값(24 st) = 음고 무관 (예전 글리산도 방식, 예전 글리산도 문서는 이 값). 직접 이은 끝점은 민감도와 무관.']);
HELP_DB['slegato.manual'] = H(['Join ends by hand', 'Click the end of one line, then the start of another: those two join, whatever the gap.', 'Only line ends can be joined (the end of one to the start of a later one). Click an amber point to remove a hand-set join; "✕ Hand-set" removes them all.'],
  ['끝점 직접 잇기', '한 선의 끝을 클릭한 뒤 다른 선의 시작을 클릭: 틈과 상관없이 두 끝이 연결됨.', '선의 끝단끼리만 (앞 선의 끝 → 뒤에 시작하는 선의 시작). 주황 점을 클릭하면 그 연결 삭제, "✕ 직접 지정 지우기"는 전부 삭제.']);

HELP_DB['slegato.onMain'] = H(['On the main monitor', 'Shows the same points on the studio\'s big monitor; click them there (pick, Join ends, Lock work the same).', 'While it is on, a click on a point (or, in Join ends / Lock, on a line end) goes to the Legato block; any other click edits the monitor as usual. Click the button again to stop.'],
  ['메인 모니터에서 고르기', '같은 점을 스튜디오의 큰 모니터에 보이고 거기서 클릭 (선택·끝점 잇기·잠금 동일).', '켜져 있는 동안 점(끝점 잇기·잠금 모드에서는 선의 끝)을 클릭하면 레가토 블록으로 가고, 나머지 클릭은 원래대로 모니터를 편집. 버튼을 다시 누르면 끔.']);
HELP_DB.plock = H(['End-point lock', 'A locked point keeps the start of the later line on the end of the earlier line, whatever the vector field does to them.', 'Bend (default): the start moves onto the end and the offset fades out along the later line, so its end stays. Shift: the whole later line moves. Applied to what is heard and drawn; the other particles do not feel the moved path. Saved in the document (locks).'],
  ['끝점 잠금', '잠근 점은 벡터장이 선을 어떻게 움직여도 뒤 선의 시작을 앞 선의 끝에 붙여 둠.', '휘기(기본): 시작이 끝에 붙고 오프셋이 뒤 선을 따라 사라져 끝은 그대로. 옮기기: 뒤 선 전체가 이동. 들리는 소리와 그림에 적용되며, 다른 입자는 옮겨진 경로를 느끼지 않음. 문서에 저장(locks).']);

/**
 * @param {{ get: () => object, edit: (fn: (doc: object) => void, opts: { coalesceKey: string|null }) => void, studio?: string, embedded?: boolean }} binding
 *   get → the document (its `legato` is read); embedded → a plain block (Glissando's module) instead of a toolbox
 * @returns {{ root: HTMLElement, sync: () => void }}
 */
export function createLegatoRack(binding) {
  const studio = binding.studio || '';
  const kind = LEGATO_STUDIOS[studio];
  const syncers = [];
  const commit = () => endHistoryGesture();
  const L = () => sanitizeLegato(binding.get()?.legato);
  const editL = (fn, ck = null) => binding.edit((d) => { d.legato = sanitizeLegato(d.legato ?? L()); fn(d.legato); d.legato = sanitizeLegato(d.legato); }, { coalesceKey: ck });
  const { slider } = createStudioControls({ push: (fn) => syncers.push(fn), commit, keyOf: (label, help) => `${studio}:slegato:${help}:${label}` });
  const head = el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-emerald-300', text: t('slegato.title') });
  const rootAttrs = (cls) => (binding.embedded ? { class: cls, dataset: { help: 'slegato' } } : { class: cls, dataset: { rack: 'legato', help: 'slegato', toolCat: 'gen' } });
  if (!kind) {
    // switched off, in place, with the reason / 꺼진 채 이유와 함께 자리 유지
    const reason = I18N.en[`slegato.off.${studio}`] ? `slegato.off.${studio}` : 'slegato.off.other';
    const btn = el('button', { class: `fx-toggle ${STUDIO_BTN} opacity-50 cursor-not-allowed`, text: t('slegato.on'), dataset: { help: 'slegato' }, disabled: true });
    const root = el('section', rootAttrs(SECTION), [
      el('div', { class: 'flex items-center justify-between gap-2' }, [head, btn]),
      el('p', { class: 'text-[10.5px] text-slate-500 leading-snug', text: t(reason) }),
    ]);
    return { root, sync: () => {} };
  }

  const onBtn = el('button', { class: `fx-toggle ${STUDIO_BTN}`, dataset: { help: 'slegato' }, on: { click: () => { editL((l) => { l.on = !l.on; }); commit(); } } });
  syncers.push(() => {
    const on = L().on;
    onBtn.textContent = `${on ? '●' : '○'} ${t('slegato.on')}`;
    onBtn.classList.toggle('bg-emerald-700', on);
    onBtn.classList.toggle('border-emerald-400', on);
    onBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });

  // ---- candidate monitor (mini) + the studio's main monitor (ui/legato-overlay.js) / 후보 모니터 (미니 + 메인) ----
  const H_PX = 150;
  const cv = el('canvas', { class: 'w-full rounded-lg bg-slate-950 border border-slate-800 cursor-crosshair', dataset: { help: 'slegato' } });
  cv.style.height = `${H_PX}px`;
  const status = el('p', { class: 'text-[10.5px] text-slate-400 leading-snug min-h-[1.2em]' });
  const count = el('span', { class: 'font-mono text-[10px] text-slate-400' });
  const lockable = !!LOCK_STUDIOS[studio];
  const Locks = () => sanitizeLocks(binding.get()?.locks);
  let manualMode = false;
  let lockMode = false;
  let pickA = null; // rec whose END was clicked / 끝을 고른 조각
  let hover = null;
  let note = '';
  let cache = null; // { src, plan, lines } until the next sync / 다음 sync까지 캐시
  const setNote = (s) => { note = s; status.textContent = s; };

  function compute() {
    if (cache) return cache;
    const fn = legatoSourceOf(studio);
    const doc = binding.get();
    if (!fn || !doc) return null;
    let src;
    try { src = fn(doc); } catch (err) { console.error('[Flexatone] legato source failed:', err); return null; }
    if (!src?.items?.length) { cache = { empty: true }; return cache; }
    const plan = legatoPlan(src.items, { ...L(), on: true }, src.fns);
    const lines = plan.recs.map((r) => {
      const pts = [];
      for (let i = 0; i < 24; i++) {
        const sec = r.s0 + ((r.s1 - r.s0) * i) / 23;
        const m = Number(src.pitchAt(r.it, sec));
        if (Number.isFinite(m)) pts.push([sec, m]);
      }
      return { r, pts };
    });
    cache = { src, plan, lines };
    return cache;
  }

  /** Points of one surface (X: sec → px, Y: MIDI → px). / 한 화면의 점 */
  function hitsOn(X, Y) {
    const c = compute();
    if (!c || c.empty) return null;
    const pts = [...c.plan.candidates, ...c.plan.manual].map((j) => ({ j, x: X(j.t), y: Y(j.m) }));
    const ends = [];
    const starts = [];
    for (const { r } of c.lines) {
      if (!r.joinable && !lockMode) continue;
      ends.push({ r, x: X(r.s1), y: Y(r.p1) });
      starts.push({ r, x: X(r.s0), y: Y(r.p0) });
    }
    return { c, pts, ends, starts };
  }

  /** Dots (and, on the mini monitor, the pieces) on one surface. / 한 화면에 점 (미니에는 조각도) */
  function paint(g, X, Y, { lines = false } = {}) {
    const h = hitsOn(X, Y);
    if (!h) return h;
    const on = L().on;
    const locked = new Set(lockable ? Locks().ids : []);
    if (lines) {
      for (const { r, pts } of h.c.lines) {
        g.strokeStyle = r.joinable ? 'rgba(148,163,184,0.75)' : 'rgba(100,116,139,0.45)';
        g.setLineDash(r.joinable ? [] : [3, 3]);
        g.lineWidth = 1.25;
        g.beginPath();
        pts.forEach(([s, m], i) => (i ? g.lineTo(X(s), Y(m)) : g.moveTo(X(s), Y(m))));
        g.stroke();
      }
      g.setLineDash([]);
    }
    if (manualMode || lockMode) {
      for (const e of h.ends) { g.fillStyle = pickA === e.r ? '#fbbf24' : 'rgba(251,191,36,0.55)'; g.fillRect(e.x - 2.5, e.y - 2.5, 5, 5); }
      if (pickA) for (const s of h.starts) { g.fillStyle = 'rgba(52,211,153,0.8)'; g.fillRect(s.x - 2.5, s.y - 2.5, 5, 5); }
    }
    for (const { j, x, y } of h.pts) {
      g.strokeStyle = j.manual ? 'rgba(245,158,11,0.6)' : j.applied ? 'rgba(52,211,153,0.55)' : 'rgba(148,163,184,0.35)';
      g.lineWidth = 1;
      g.setLineDash([2, 2]);
      g.beginPath();
      g.moveTo(X(j.a.s1), Y(j.a.p1));
      g.lineTo(X(j.b.s0), Y(j.b.p0));
      g.stroke();
      g.setLineDash([]);
      const r = hover && hover.j === j ? 5.5 : 4;
      g.globalAlpha = on ? 1 : 0.5;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      if (j.manual) { g.fillStyle = '#f59e0b'; g.fill(); g.strokeStyle = '#fde68a'; g.lineWidth = 1.5; g.stroke(); }
      else if (j.applied) { g.fillStyle = '#34d399'; g.fill(); }
      else if (j.picked) { g.strokeStyle = '#34d399'; g.lineWidth = 1.5; g.stroke(); }
      else { g.strokeStyle = '#94a3b8'; g.lineWidth = 1.25; g.stroke(); }
      g.globalAlpha = 1;
      if (locked.has(j.id)) { g.strokeStyle = '#e2e8f0'; g.lineWidth = 1.25; g.strokeRect(x - r - 2.5, y - r - 2.5, 2 * r + 5, 2 * r + 5); }
    }
    return h;
  }

  function drawMini() {
    const dpr = globalThis.devicePixelRatio || 1;
    const w = Math.max(120, cv.clientWidth || 300);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(H_PX * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, H_PX);
    const c = compute();
    if (!c || c.empty) {
      g.fillStyle = '#64748b';
      g.font = '11px system-ui';
      g.fillText(t('slegato.empty'), 10, H_PX / 2);
      count.textContent = '';
      return;
    }
    let t0 = Infinity; let t1 = -Infinity; let m0 = Infinity; let m1 = -Infinity;
    for (const { r, pts } of c.lines) {
      t0 = Math.min(t0, r.s0);
      t1 = Math.max(t1, r.s1);
      for (const [, m] of pts) { m0 = Math.min(m0, m); m1 = Math.max(m1, m); }
    }
    if (!(t1 > t0)) t1 = t0 + 1;
    if (!(m1 > m0)) { m0 -= 6; m1 += 6; }
    const pad = 8;
    miniX = (sec) => pad + ((sec - t0) / (t1 - t0)) * (w - 2 * pad);
    miniY = (m) => H_PX - pad - ((m - (m0 - 1)) / (m1 - m0 + 2)) * (H_PX - 2 * pad);
    paint(g, miniX, miniY, { lines: true });
    const nl = lockable ? Locks().ids.length : 0;
    count.textContent = t('slegato.count', c.plan.candidates.length, c.plan.applied.length, c.plan.manual.length) + (nl ? ` · 🔒 ${nl}` : '');
  }
  let miniX = null;
  let miniY = null;

  let raf = 0;
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawMini(); overlay?.redraw(); }); };
  syncers.push(() => { cache = null; redraw(); });
  if (typeof ResizeObserver === 'function') new ResizeObserver(redraw).observe(cv);

  const nearest = (list, x, y, rad) => {
    let best = null;
    let d0 = rad * rad;
    for (const p of list) { const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d <= d0) { d0 = d; best = p; } }
    return best;
  };
  const label = (rec) => String(rec.id).slice(0, 18);
  const toggleLock = (id) => {
    binding.edit((d) => { const lk = sanitizeLocks(d.locks); lk.ids = lk.ids.includes(id) ? lk.ids.filter((x) => x !== id) : [...lk.ids, id]; d.locks = lk; }, { coalesceKey: null });
    commit();
  };

  /** Hover on a surface; true when over a point. / 점 위면 true */
  function hoverAt(X, Y, x, y) {
    const h = hitsOn(X, Y);
    if (!h) return false;
    const hit = nearest(h.pts, x, y, 9);
    if ((hit?.j ?? null) !== (hover?.j ?? null)) { hover = hit; redraw(); }
    if (hit) {
      const j = hit.j;
      const st = j.manual ? 'slegato.st.manual' : j.applied ? 'slegato.st.applied' : j.picked ? 'slegato.st.busy' : 'slegato.st.left';
      const lk = lockable && Locks().ids.includes(j.id) ? ' · 🔒' : '';
      status.textContent = t('slegato.hover', label(j.a), label(j.b), Math.round(j.gap * 1000), t(st)) + lk;
    } else status.textContent = note;
    const endHit = (manualMode || lockMode) && (nearest(h.ends, x, y, 10) || (pickA && nearest(h.starts, x, y, 10)));
    return !!(hit || endHit);
  }

  /** Click on a surface; true when it was ours (a point or a line end in a mode). / 우리 클릭이면 true */
  function clickAt(X, Y, x, y) {
    const h = hitsOn(X, Y);
    if (!h) return false;
    if (manualMode || lockMode) {
      // join (or lock) two ends by hand: the end of a line, then the start of a later one / 끝 → 시작
      const hp = lockMode && !pickA ? nearest(h.pts, x, y, 9) : null;
      if (hp) { toggleLock(hp.j.id); return true; }
      if (!pickA) {
        const e = nearest(h.ends, x, y, 10);
        if (!e) return false;
        pickA = e.r;
        setNote(t('slegato.pickStart'));
        redraw();
        return true;
      }
      const s = nearest(h.starts, x, y, 10);
      const a = pickA;
      pickA = null;
      if (!s) { setNote(t(lockMode ? 'slegato.lockPick' : 'slegato.pickEnd')); redraw(); return true; }
      const b = s.r;
      if (a === b || b.s0 < a.s1 - LEGATO_TOL_SEC || b.s1 <= a.s1) { setNote(t('slegato.badPair')); redraw(); return true; }
      const id = joinId(a.id, b.id);
      if (lockMode) { if (!Locks().ids.includes(id)) toggleLock(id); setNote(t('slegato.locked')); return true; }
      editL((l) => { if (!l.manual.includes(id)) l.manual.push(id); if (!l.on) l.on = true; });
      commit();
      setNote(t('slegato.added'));
      return true;
    }
    const hp = nearest(h.pts, x, y, 9);
    if (!hp) return false;
    const j = hp.j;
    if (j.manual) { editL((l) => { l.manual = l.manual.filter((id) => id !== j.id); }); commit(); return true; }
    const all = h.c.plan.candidates.map((c) => c.id);
    editL((l) => {
      const set = new Set(l.picks ?? all);
      if (set.has(j.id)) set.delete(j.id); else set.add(j.id);
      l.picks = all.every((id) => set.has(id)) ? null : [...set];
      if (!l.on) l.on = true;
    });
    commit();
    return true;
  }

  const posOf = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  cv.addEventListener('mousemove', (e) => { if (miniX) hoverAt(miniX, miniY, ...posOf(e)); });
  cv.addEventListener('mouseleave', () => { hover = null; status.textContent = note; redraw(); });
  cv.addEventListener('click', (e) => {
    if (!miniX) return;
    const hit = clickAt(miniX, miniY, ...posOf(e));
    if (!hit && pickA) { pickA = null; setNote(t(lockMode ? 'slegato.lockPick' : 'slegato.pickEnd')); redraw(); }
  });

  // the same points on the studio's main monitor / 스튜디오 메인 모니터에 같은 점
  let overlay = null;
  let rootRef = null;
  const mainBtn = el('button', { class: `fx-toggle ${SMALL}`, text: t('slegato.onMain'), dataset: { help: 'slegato.onMain' }, on: { click: () => {
    if (overlay) { overlay.close(); overlay = null; } else {
      overlay = openLegatoOverlay(studio, { paint: (g, X, Y) => paint(g, X, Y), hoverAt, clickAt, alive: () => !!rootRef?.isConnected, onClose: () => { overlay = null; mainBtn.classList.remove('bg-sky-700', 'border-sky-400'); } });
      if (!overlay) setNote(t('slegato.noMain'));
    }
    mainBtn.classList.toggle('bg-sky-700', !!overlay);
    mainBtn.classList.toggle('border-sky-400', !!overlay);
  } } });
  syncers.push(() => mainBtn.classList.toggle('hidden', !legatoMonitorOf(studio)));

  const allBtn = el('button', { class: SMALL, text: t('slegato.all'), dataset: { help: 'slegato' }, on: { click: () => { editL((l) => { l.picks = null; l.on = true; }); commit(); } } });
  const noneBtn = el('button', { class: SMALL, text: t('slegato.none'), dataset: { help: 'slegato' }, on: { click: () => { editL((l) => { l.picks = []; }); commit(); } } });
  const setMode = (man, lock) => {
    manualMode = man;
    lockMode = lock;
    pickA = null;
    manBtn.classList.toggle('bg-amber-700', manualMode);
    manBtn.classList.toggle('border-amber-400', manualMode);
    lockBtn.classList.toggle('bg-slate-600', lockMode);
    lockBtn.classList.toggle('border-slate-300', lockMode);
    setNote(manualMode ? t('slegato.pickEnd') : lockMode ? t('slegato.lockPick') : '');
    redraw();
  };
  const manBtn = el('button', { class: `fx-toggle ${SMALL}`, text: t('slegato.manual'), dataset: { help: 'slegato.manual' }, on: { click: () => setMode(!manualMode, false) } });
  // 🔒 lock mode (studios with end-point locks, core/point-lock.js): click a point to lock / unlock it / 잠금 모드
  const lockBtn = el('button', { class: `fx-toggle ${SMALL}`, text: t('slegato.lock'), dataset: { help: 'plock' }, on: { click: () => setMode(false, !lockMode) } });
  if (!lockable) lockBtn.classList.add('hidden');
  const clearBtn = el('button', { class: SMALL, text: t('slegato.clearManual'), dataset: { help: 'slegato.manual' }, on: { click: () => { editL((l) => { l.manual = []; }); commit(); } } });
  syncers.push(() => { clearBtn.classList.toggle('hidden', !L().manual.length); });

  const body = el('div', { class: 'flex flex-col gap-1.5' }, [
    el('div', { class: 'flex flex-wrap items-center gap-1' }, [allBtn, noneBtn, manBtn, clearBtn, lockBtn, mainBtn, el('span', { class: 'flex-1' }), count]),
    cv,
    status,
    slider('slegato.gap', 'slegato.gap', () => L().gapMs, (v, ck) => editL((l) => { l.gapMs = v; }, ck), { min: 0, max: LEGATO_GAP_MAX_MS, step: 1, unit: 'ms', integer: true, accent: 'accent-emerald', def: 0 }),
    slider('slegato.pitch', 'slegato.pitch', () => L().pitchSt, (v, ck) => editL((l) => { l.pitchSt = v; }, ck), { min: 0, max: LEGATO_PITCH_MAX_ST, step: 0.1, unit: 'st', accent: 'accent-emerald', def: 0 }),
    slider('slegato.glide', 'slegato.glide', () => L().glideMs, (v, ck) => editL((l) => { l.glideMs = v; }, ck), { min: 0, max: LEGATO_GLIDE_MAX_MS, step: 1, unit: 'ms', integer: true, accent: 'accent-emerald', def: 12 }),
  ]);
  syncers.push(() => body.classList.toggle('opacity-70', !L().on));
  const root = el(binding.embedded ? 'div' : 'section', rootAttrs(binding.embedded ? 'flex flex-col gap-2 w-full basis-full rounded-xl border border-slate-800 bg-slate-950/40 p-2' : SECTION), [
    el('div', { class: 'flex items-center justify-between gap-2' }, [head, onBtn]),
    el('p', { class: 'text-[10.5px] text-slate-400 leading-snug', text: t(`slegato.hint.${kind}`) }),
    body,
  ]);
  rootRef = root;
  return { root, sync: () => syncers.forEach((fn) => fn()) };
}
