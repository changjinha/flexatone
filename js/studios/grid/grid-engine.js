/**
 * Flexatone — studios/grid/grid-engine.js
 * Grid Studio — the STUDIO ENGINE (pure: no DOM, no audio). The studio does not make lines: it takes
 * the lines of another studio (or its own demo lines) and deforms the COORDINATE SPACE they lie in.
 * The lines themselves are never edited — every point (t, pitch) is carried to where the warped space
 * puts it.
 * 그리드 스튜디오의 스튜디오 엔진 (순수). 선을 만들지 않고, 다른 스튜디오의 선(또는 자체 데모 선)이 놓인
 * 좌표 공간 자체를 변형. 선은 편집하지 않으며, 각 점 (t, 음고)이 변형된 공간이 가리키는 곳으로 옮겨짐.
 *
 *   source lines [{ key, name, color, pts: [{ t, m }] }]      (read-only)
 *     → space stack (modules/space-warp.js, the same maps the Draw Studio applies to single strokes)
 *     → runs [{ line, ch, pts: [{ t, m, g, pan, w = source time }] }]   each strictly forward in time
 * Baked at edit time and cached by signature (lines + stack + range + seed); playback only reads runs.
 * Imports: core/*, modules/*.
 */

import { clamp } from '../../core/math-utils.js';
import { TIMBRE_WAVES } from '../../core/state.js';
import { normalizeTremolo } from '../../core/tremolo-config.js';
import { sanitizeLegato } from '../../core/legato.js';
import { timbreSpecExtras } from '../../modules/timbre-spec.js';
import { sanitizeWarpStack, createWarpStage, warpPolyline, stackVariants, stackStep, isIdentityStack, sanitizeRegion, wrapJump, LIQUIFY_TOOLS, BRUSH_AXES, PULL_MODES } from '../../modules/space-warp.js';

export const GRID_PRESET_IDS = Object.freeze(['flat', 'lens', 'ripple', 'twirl', 'stairs', 'stutter', 'dotted', 'fifths', 'rough', 'hertz', 'arch', 'spiral', 'everything']);
export const GRID_OWN = 'own';
export const GRID_MAX_RUNS = 600;
/** One cell = 125 ms × 0.5 semitone: the unit in which brushes are round. / 셀 = 125 ms × 0.5 반음 (브러시가 원형인 단위) */
export const GRID_CELL = Object.freeze({ ut: 0.125, um: 0.5 });
/** Tools of the Editor monitor: the brush, four selections (pitch band = whole time range, time band =
 * whole pitch range, free box, lasso) and Pull. / Editor 모니터의 도구: 브러시, 선택 4종, 당기기 */
export const GRID_TOOLS = Object.freeze(['brush', 'selPitch', 'selTime', 'selBox', 'selLasso', 'pull']);
export const GRID_SEL_KINDS = Object.freeze(['selPitch', 'selTime', 'selBox', 'selLasso']);
/**
 * What the space bends (doc.affect). The sound is always the lines read on the straight time × pitch axes
 * (the Flat window shows it):
 *   voices  only the voices bend (default); the grid stays straight — the voices go where the space carries them
 *           (heard bent).
 *   grid    only the grid bends; the voices stay where they are and are READ in the bent grid's coordinates —
 *           heard as the inverse of the bend (a voice on a bent pitch line sounds that line's pitch).
 * Bending both together was dropped (it only redrew `voices` on a bent grid): documents without the field or
 * with the old 'both' load as `voices` — the same sound they always had.
 * 공간이 휘는 대상: voices = 보이스만 (기본, 격자는 곧게, 보이스가 공간에 실려 감), grid = 격자만 (보이스는 제자리,
 * 휜 격자의 눈금으로 읽힘 → 휨의 역변환으로 들림). '둘 다'는 삭제 — 예전 문서·'both'는 voices로 읽힘 (예전과 같은 소리).
 */
export const GRID_AFFECT = Object.freeze(['voices', 'grid']);
/** Stages that do not bend the grid (gain / copies): in `grid` mode they still act on the voices. / 격자를 휘지 않는 단계 */
const isSoundStage = (it) => it.type === 'halftone' || it.type === 'chroma';

const fin = (x, d) => (Number.isFinite(Number(x)) ? Number(x) : d);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);

export function hashString(s) {
  let h1 = 0x811c9dc5;
  let h2 = 0x1b873593;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = (Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13)) | 0;
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}${s.length.toString(36)}`;
}

/** Demo lines of the studio itself: three held notes and one glide. / 자체 데모 선 */
export function demoLines() {
  const mk = (key, name, color, a, b) => ({ key, name, color, pts: Array.from({ length: 33 }, (_, i) => ({ t: a[0] + ((b[0] - a[0]) * i) / 32, m: a[1] + ((b[1] - a[1]) * i) / 32 })) });
  return [
    mk('d1', 'C3', '#38bdf8', [0.5, 48], [7, 48]),
    mk('d2', 'G3', '#34d399', [3, 55], [11, 55]),
    mk('d3', 'Glide', '#f472b6', [6, 64], [12, 72]),
    mk('d4', 'A4', '#fbbf24', [10, 69], [15.5, 69]),
  ];
}

const DEFAULT_TIMBRE = Object.freeze({ sine: 0.75, tri: 0.2, saw: 0.1, sqr: 0, rich: 0.15 });
function sanitizeTimbre(raw) {
  const out = {};
  for (const k of TIMBRE_WAVES) out[k] = clamp(fin(raw?.[k], DEFAULT_TIMBRE[k] ?? 0), 0, 1);
  const x = timbreSpecExtras(raw);
  return { ...out, mode: x.mode === 'func' ? 'func' : 'mix', func: x.func, ...(x.adsr ? { adsr: x.adsr } : {}) };
}

/** View that shows a range. / 범위 전체가 보이는 뷰 */
export function fitGridView(r) {
  const span = Math.max(1, r.t1 - r.t0);
  return { tMin: Number((r.t0 - 0.03 * span).toFixed(3)), tMax: Number((r.t1 + 0.03 * span).toFixed(3)), midiMin: r.m0 - 3, midiMax: r.m1 + 3 };
}

export function createDefaultGridParams() {
  return sanitizeGridParams({ preset: 'flat' });
}

/** Normalise any stored document into full, safe params (idempotent). / 문서 정규화 (멱등) */
export function sanitizeGridParams(raw) {
  const r = raw?.range || {};
  const pLo = Math.round(clamp(fin(r.pLo, 36), 0, 120));
  const range = { auto: r.auto !== false, pLo, pHi: Math.round(clamp(fin(r.pHi, 84), pLo + 6, 132)), length: clamp(fin(r.length, 16), 1, 600) };
  const v = raw?.view || {};
  const fit = fitGridView({ t0: 0, t1: range.length, m0: range.pLo, m1: range.pHi });
  const tMin = fin(v.tMin, fit.tMin);
  const midiMin = fin(v.midiMin, fit.midiMin);
  const tl = raw?.tool || {};
  const out = {
    preset: typeof raw?.preset === 'string' ? raw.preset : '',
    // `lines` = keys of the lines taken from the source (null = all); set by a send (studios/trajectory-link.js) / 출처에서 받을 선의 키 (null = 전부)
    // `inst` = the Manager instance of that studio the lines are read from (null = the one in its editor); set by a send
    // inst = 선을 읽을 그 스튜디오의 매니저 인스턴스 (null = 에디터의 것), 보내기가 정함
    source: { studio: typeof raw?.source?.studio === 'string' && raw.source.studio ? raw.source.studio : 'glissando', inst: typeof raw?.source?.inst === 'string' && raw.source.inst ? raw.source.inst : null, ...(raw?.source?.heard ? { heard: true } : {}), lines: Array.isArray(raw?.source?.lines) ? raw.source.lines.map(String).slice(0, 256) : null },
    ...(raw?.trajLink && typeof raw.trajLink === 'object' ? { trajLink: raw.trajLink } : {}),
    space: sanitizeWarpStack(raw?.space),
    affect: oneOf(raw?.affect, GRID_AFFECT, 'voices'), // what the space bends (see GRID_AFFECT; old 'both' / none → voices) / 휘는 대상
    range,
    sound: oneOf(raw?.sound, ['source', 'grid'], 'source'), // 'source' = a Glissando voice keeps its own timbre and envelope / 원본 음색·포락선 유지
    timbre: sanitizeTimbre(raw?.timbre),
    gain: clamp(fin(raw?.gain, 0.8), 0, 2),
    seed: Math.round(clamp(fin(raw?.seed, 1), 0, 999999)),
    view: {
      tMin, tMax: Math.max(tMin + 0.25, fin(v.tMax, fit.tMax)), midiMin, midiMax: Math.max(midiMin + 3, fin(v.midiMax, fit.midiMax)),
      showGrid: v.showGrid !== false, showGhost: v.showGhost !== false, showStrokes: v.showStrokes !== false,
      showDz: v.showDz !== false, // the track's Discretize drawn in the Result / Result에 트랙의 이산화 표시
    },
    tool: {
      mode: oneOf(tl.mode, GRID_TOOLS, 'brush'),
      liq: oneOf(tl.liq, LIQUIFY_TOOLS, 'push'), size: clamp(fin(tl.size, 10), 1, 120), strength: clamp(fin(tl.strength, 0.6), 0.01, 1),
      // brush details (defaults = the round brush of 0.44) / 브러시 상세값 (기본값 = 0.44의 둥근 브러시)
      hardness: clamp(fin(tl.hardness, 0), 0, 0.95), aspect: clamp(fin(tl.aspect, 1), 0.1, 10), angle: clamp(fin(tl.angle, 0), -90, 90),
      axis: oneOf(tl.axis, BRUSH_AXES, 'both'), smooth: clamp(fin(tl.smooth, 0), 0, 0.95), clip: tl.clip !== false,
      // selection (cells, original space) + Pull / 선택 영역 (셀, 원래 공간) + 당기기
      sel: sanitizeSelection(tl.sel), feather: clamp(fin(tl.feather, 4), 0, 200), pullMode: oneOf(tl.pullMode, PULL_MODES, 'move'),
      shot: oneOf(tl.shot, ['result', 'editor', 'flat', 'both', 'all'], 'result'),
    },
    tremolo: normalizeTremolo(raw?.tremolo),
  };
  if (raw?.voiceMod) out.voiceMod = JSON.parse(JSON.stringify(raw.voiceMod));
  if (raw?.legato) out.legato = sanitizeLegato(raw.legato); // Legato Join (core/legato.js) / 레가토 연결
  return out;
}

/** A stored selection { kind, poly } (cells) or null. / 저장된 선택 영역 */
export function sanitizeSelection(raw) {
  if (!raw || !GRID_SEL_KINDS.includes(raw.kind)) return null;
  const r = sanitizeRegion({ poly: raw.poly, feather: 0 });
  return r ? { kind: raw.kind, poly: r.poly } : null;
}

/** Domain of the space for a set of lines: the manual range, or the lines' extent rounded outwards. / 공간의 영역 */
export function gridDomain(doc, lines) {
  let t1 = 0;
  let m0 = Infinity;
  let m1 = -Infinity;
  for (const l of lines) for (const q of l.pts) { if (!Number.isFinite(q.m)) continue; if (q.t > t1) t1 = q.t; if (q.m < m0) m0 = q.m; if (q.m > m1) m1 = q.m; }
  if (!doc.range.auto || !Number.isFinite(m0)) return { t0: 0, t1: doc.range.length, m0: doc.range.pLo, m1: doc.range.pHi };
  return { t0: 0, t1: Math.max(1, Math.ceil(t1 * 2) / 2), m0: Math.floor((m0 - 2) / 12) * 12, m1: Math.ceil((m1 + 2) / 12) * 12 };
}

export const gridEnv = (doc, dom) => ({ seed: doc.seed, ut: GRID_CELL.ut, um: GRID_CELL.um, ...dom });

/** Signature of a set of lines (pitch points only). / 선 집합의 시그니처 */
export function linesSignature(lines) {
  let s = '';
  for (const l of lines) { s += `|${l.key}:`; for (const q of l.pts) s += `${Math.round(q.t * 1000)},${Number.isFinite(q.m) ? Math.round(q.m * 1000) : 'x'};`; }
  return hashString(s);
}

let bakeCount = 0;
const cache = new Map(); // namespace → last result
export const getGridBakeCount = () => bakeCount;

/**
 * Carry the lines through the warped space. Memoised by signature per namespace ('edit' counts).
 * 선을 변형된 공간으로 옮김. 네임스페이스별로 시그니처 메모이즈 ('edit'만 횟수 집계).
 * @returns {{ sig, env, dom, runs: Array<{ line, key, name, color, ch, variant, pts }>, endSec, cut, ms }}
 */
export function bakeGrid(doc, lines, { ns = 'edit' } = {}) {
  const dom = gridDomain(doc, lines);
  const affect = doc.affect === 'grid' ? 'grid' : 'voices';
  const sig = hashString(`${linesSignature(lines)}|${doc.seed}|${JSON.stringify(dom)}|${JSON.stringify(doc.space)}|${affect === 'grid' ? 'g' : ''}`);
  const hit = cache.get(ns);
  if (hit && hit.sig === sig) return hit;
  const t0 = (globalThis.performance || Date).now();
  const env = gridEnv(doc, dom);
  const step = stackStep(doc.space);
  let runs = [];
  // `grid`: only the grid bends → the voices are read in the bent grid (inverse map), then the sound stages act
  // 격자만: 보이스를 휜 격자의 좌표로 읽음 (역사상), 그다음 소리 단계(halftone·chroma)만 적용
  const inv = affect === 'grid' && !isIdentityStack(doc.space) ? createGridInverse(doc, dom) : null;
  const soundStack = inv ? doc.space.filter(isSoundStage) : doc.space;
  lines.forEach((l, li) => {
    // w carries the source time, so a sound that belongs to the line (a voice envelope) can follow it
    // w에 원본 시각을 실어 보냄 → 선에 속한 소리(보이스 포락선)가 따라올 수 있음
    let src = l.pts.map((q) => ({ t: q.t, m: q.m, w: q.t }));
    if (inv) src = readInGrid(src, inv, step);
    for (const r of warpPolyline(src, soundStack, env, { step })) {
      const pts = r.pts.filter((q) => q.t >= 0);
      if (pts.length >= 2) runs.push({ line: li, key: l.key, name: l.name, color: l.color || null, ch: r.ch, variant: r.variant, pts });
    }
  });
  let cut = 0;
  if (runs.length > GRID_MAX_RUNS) {
    const weight = (r) => (r.pts[r.pts.length - 1].t - r.pts[0].t) * (r.pts.reduce((s, q) => s + q.g, 0) / r.pts.length);
    cut = runs.length - GRID_MAX_RUNS;
    runs = runs.map((r) => ({ r, w: weight(r) })).sort((a, b) => b.w - a.w).slice(0, GRID_MAX_RUNS).map((x) => x.r);
  }
  let endSec = 0;
  for (const r of runs) endSec = Math.max(endSec, r.pts[r.pts.length - 1].t);
  const res = { sig, env, dom, runs, endSec, cut, affect, inv, identity: isIdentityStack(doc.space), ms: (globalThis.performance || Date).now() - t0 };
  cache.set(ns, res);
  if (ns === 'edit') bakeCount++;
  return res;
}

/** Run fn with an empty cache and counter, then restore them (self-checks). / 캐시를 비운 상태로 실행 후 복원 */
export function withIsolatedGridCache(fn) {
  const saved = new Map(cache);
  const c = bakeCount;
  cache.clear();
  try { return fn(); } finally { cache.clear(); for (const [k, v] of saved) cache.set(k, v); bakeCount = c; }
}

/** Pitch / gain / pan / source time of a run at absolute time (linear between its points). / 조각의 값 */
export function runAt(run, t) {
  const pts = run.pts;
  let lo = 0;
  let hi = pts.length - 1;
  if (t <= pts[0].t) return pts[0];
  if (t >= pts[hi].t) return pts[hi];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].t <= t) lo = mid; else hi = mid; }
  const a = pts[lo];
  const b = pts[hi];
  const u = (t - a.t) / Math.max(1e-9, b.t - a.t);
  return { t, m: a.m + (b.m - a.m) * u, g: a.g + (b.g - a.g) * u, pan: a.pan + (b.pan - a.pan) * u, w: a.w + (b.w - a.w) * u };
}

/**
 * The deformed coordinate grid for display: images of the lines t = const and pitch = const of the
 * domain, each a list of polylines (broken where the map breaks). / 화면용 변형 격자
 */
/**
 * The bend of the grid as a point map (t, m) → { t, m, tag, wrap }: the space stack without the stages that
 * only change gain or make copies (the first variant). / 격자의 휨 (점 사상): 게인·복제 단계를 뺀 공간 스택
 */
export function gridBendFn(doc, env) {
  const pre = stackVariants(doc.space, env);
  const combo = pre.combos[0] || [];
  return (t, m) => {
    const q = { t, m, g: 1, pan: 0, tag: 0, ot: t, om: m, og: 1, vp: true };
    for (let s = 0; s < pre.plans.length; s++) {
      const { it, fns, mixFn } = pre.plans[s];
      if (isSoundStage(it)) continue; // gain and copies do not bend the grid / 게인·복제는 격자를 휘지 않음
      const t0 = q.t;
      const m0 = q.m;
      fns[combo[s]](q);
      const mix = mixFn ? mixFn(q.ot) : it.mix; // amount envelope: read at the original time / 적용량 엔벨로프: 원래 시간에서
      if (mix !== 1) { q.t = t0 + (q.t - t0) * mix; q.m = m0 + (q.m - m0) * mix; }
    }
    return q;
  };
}

/** Mesh of the inverse: columns × rows of the extended domain (the finest). Past `work` brush points the mesh
 * gets coarser, down to `min` of each side (a bake stays under ~0.1 s). / 역사상 메시 해상도 (브러시 점이 work를 넘으면 성기게) */
export const GRID_INV_MESH = Object.freeze({ cols: 192, rows: 112, margin: 0.25, bins: 96, min: 0.4, work: 2000 });

/**
 * The inverse of the grid's bend, numerically: a mesh over the domain (plus a margin) is carried by the bend,
 * and a point is located in the bent mesh (triangles, barycentric) → the original point that went there.
 * Where the bend folds (several originals land on one point) the original nearest the point is taken; where
 * it tears or squeezes a band to a line (no original lands there) the nearest bent triangle within ~1.5 mesh
 * cells is used, farther away the point has no reading (null = a gap).
 * 격자 휨의 수치 역사상: 영역(+여백) 메시를 휨으로 옮기고, 점이 놓인 휜 삼각형에서 원래 점을 찾음 (무게중심 좌표).
 * 접힌 곳은 점에 가장 가까운 원래 점, 찢기거나 띠가 선으로 눌린 곳은 1.5 셀 안의 가장 가까운 삼각형, 그보다 멀면 null (틈).
 * @returns {{ at: (t: number, m: number) => ({ t: number, m: number }|null), cell: number }}
 */
export function createGridInverse(doc, dom, mesh = GRID_INV_MESH) {
  const env = gridEnv(doc, dom);
  const bend = gridBendFn(doc, env);
  const { margin, bins } = mesh;
  let { cols, rows } = mesh;
  if (mesh.work) {
    // a costly bend (many brush points) gets a coarser mesh — counted, not timed, so every machine bakes the same
    // 비싼 휨(브러시 점이 많음)은 더 성긴 메시 — 시간이 아니라 개수로 정함 (어느 기기에서나 같은 결과)
    let work = 0;
    for (const it of doc.space) if (it.on && it.type === 'liquify') for (const op of it.params?.ops || []) work += (op.pts?.length || 0) + 4;
    const f = clamp(Math.sqrt(mesh.work / Math.max(mesh.work, work)), mesh.min ?? 0.4, 1);
    cols = Math.round(cols * f);
    rows = Math.round(rows * f);
  }
  const ts = Math.max(1, dom.t1 - dom.t0);
  const ms = Math.max(6, dom.m1 - dom.m0);
  const ta = dom.t0 - ts * margin;
  const ma = dom.m0 - ms * margin;
  const dt = (ts * (1 + 2 * margin)) / cols;
  const dm = (ms * (1 + 2 * margin)) / rows;
  // work in cell units so time and pitch weigh alike / 셀 단위로 계산 (시간·음고 같은 비중)
  const X = (t) => t / GRID_CELL.ut;
  const Y = (m) => m / GRID_CELL.um;
  const n = (cols + 1) * (rows + 1);
  const ox = new Float64Array(n); const oy = new Float64Array(n); // original / 원래 점
  const bx = new Float64Array(n); const by = new Float64Array(n); // bent / 휜 점
  const tag = new Array(n);
  const wrap = new Array(n);
  let xMin = Infinity; let xMax = -Infinity; let yMin = Infinity; let yMax = -Infinity;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const k = j * (cols + 1) + i;
    const t = ta + i * dt;
    const m = ma + j * dm;
    const q = bend(t, m);
    ox[k] = X(t); oy[k] = Y(m);
    bx[k] = Number.isFinite(q.t) ? X(q.t) : NaN; by[k] = Number.isFinite(q.m) ? Y(q.m) : NaN;
    tag[k] = q.tag; wrap[k] = q.wrap;
    if (Number.isFinite(bx[k]) && Number.isFinite(by[k])) { xMin = Math.min(xMin, bx[k]); xMax = Math.max(xMax, bx[k]); yMin = Math.min(yMin, by[k]); yMax = Math.max(yMax, by[k]); }
  }
  const cell = Math.max(X(dt), Y(dm)); // one mesh cell in cell units / 메시 셀 하나 (셀 단위)
  const tris = [];
  const joined = (a, b) => tag[a] === tag[b] && !wrapJump(wrap[a], wrap[b]);
  const addTri = (a, b, c) => {
    if (![a, b, c].every((k) => Number.isFinite(bx[k]) && Number.isFinite(by[k]))) return;
    if (!joined(a, b) || !joined(a, c)) return; // the map breaks here / 사상이 끊기는 곳
    tris.push(a, b, c);
  };
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * (cols + 1) + i;
    addTri(k, k + 1, k + cols + 2);
    addTri(k, k + cols + 2, k + cols + 1);
  }
  const nb = bins;
  const bw = Math.max(1e-9, (xMax - xMin) / nb);
  const bh = Math.max(1e-9, (yMax - yMin) / nb);
  const grid = Array.from({ length: nb * nb }, () => []);
  const bi = (x) => clamp(Math.floor((x - xMin) / bw), 0, nb - 1);
  const bj = (y) => clamp(Math.floor((y - yMin) / bh), 0, nb - 1);
  for (let q = 0; q < tris.length; q += 3) {
    const a = tris[q]; const b = tris[q + 1]; const c = tris[q + 2];
    const i0 = bi(Math.min(bx[a], bx[b], bx[c])); const i1 = bi(Math.max(bx[a], bx[b], bx[c]));
    const j0 = bj(Math.min(by[a], by[b], by[c])); const j1 = bj(Math.max(by[a], by[b], by[c]));
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > nb * nb / 16) continue; // a torn, stretched triangle / 찢겨 늘어난 삼각형
    for (let jj = j0; jj <= j1; jj++) for (let ii = i0; ii <= i1; ii++) grid[jj * nb + ii].push(q);
  }
  // barycentric of p in triangle q, clamped to it when outside; d2 = squared distance to it
  // 삼각형 안의 무게중심 좌표 (밖이면 삼각형 위로 눌러 넣음), d2 = 거리²
  const locate = (q, x, y) => {
    const a = tris[q]; const b = tris[q + 1]; const c = tris[q + 2];
    const x0 = bx[a]; const y0 = by[a];
    const e1x = bx[b] - x0; const e1y = by[b] - y0; const e2x = bx[c] - x0; const e2y = by[c] - y0;
    const det = e1x * e2y - e2x * e1y;
    let u; let v;
    if (Math.abs(det) > 1e-12) {
      u = ((x - x0) * e2y - e2x * (y - y0)) / det;
      v = (e1x * (y - y0) - (x - x0) * e1y) / det;
      if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) return { a, b, c, u, v, d2: 0 };
    }
    // outside (or flat): the nearest point on the three edges / 밖이거나 납작함: 세 변 위의 가장 가까운 점
    let best = null;
    for (const [p0, p1, f] of [[a, b, (s) => [s, 0]], [a, c, (s) => [0, s]], [b, c, (s) => [1 - s, s]]]) {
      const ex = bx[p1] - bx[p0]; const ey = by[p1] - by[p0];
      const L = ex * ex + ey * ey;
      const s = L > 1e-18 ? clamp(((x - bx[p0]) * ex + (y - by[p0]) * ey) / L, 0, 1) : 0;
      const px = bx[p0] + ex * s; const py = by[p0] + ey * s;
      const d2 = (px - x) ** 2 + (py - y) ** 2;
      if (!best || d2 < best.d2) { const [uu, vv] = f(s); best = { a, b, c, u: uu, v: vv, d2 }; }
    }
    return best;
  };
  const reach2 = (1.5 * cell) ** 2;
  return {
    cell,
    at(t, m) {
      const x = X(t); const y = Y(m);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      if (x < xMin - 2 * cell || x > xMax + 2 * cell || y < yMin - 2 * cell || y > yMax + 2 * cell) return null;
      let best = null;
      let bestD = Infinity;
      const i = bi(x); const j = bj(y);
      for (let ring = 0; ring <= 1 && !(best && best.d2 === 0); ring++) {
        for (let jj = j - ring; jj <= j + ring; jj++) for (let ii = i - ring; ii <= i + ring; ii++) {
          if (ii < 0 || jj < 0 || ii >= nb || jj >= nb || (ring && Math.abs(ii - i) < ring && Math.abs(jj - j) < ring)) continue;
          for (const q of grid[jj * nb + ii]) {
            const r = locate(q, x, y);
            if (!r || r.d2 > reach2) continue;
            const w = 1 - r.u - r.v;
            const px = ox[r.a] * w + ox[r.b] * r.u + ox[r.c] * r.v;
            const py = oy[r.a] * w + oy[r.b] * r.u + oy[r.c] * r.v;
            // inside beats outside; among equals, the original nearest the point (a fold) / 안쪽 우선, 같으면 점에 가까운 원래 점
            const d = r.d2 * 1e6 + (px - x) ** 2 + (py - y) ** 2;
            if (d < bestD) { bestD = d; best = { d2: r.d2, t: px * GRID_CELL.ut, m: py * GRID_CELL.um }; }
          }
        }
      }
      return best ? { t: best.t, m: best.m } : null;
    },
  };
}

/**
 * A line read in the bent grid: sampled densely, every point replaced by the original point of the grid
 * that the bend brought there; a gap where there is none and where neighbours jump apart (a fold seam).
 * 휜 격자에서 읽은 선: 촘촘히 표본화한 각 점을, 휨이 그 자리로 가져온 격자의 원래 점으로 바꿈. 없는 곳·접힘 이음매는 틈.
 */
export function readInGrid(pts, inv, step = 0.02) {
  const out = [];
  const jump = 4 * inv.cell;
  let prev = null;
  const push = (t, m, w) => {
    const q = inv.at(t, m);
    if (!q) { if (prev) out.push({ t: NaN, m: NaN, w }); prev = null; return; }
    if (prev && Math.hypot((q.t - prev.t) / GRID_CELL.ut, (q.m - prev.m) / GRID_CELL.um) > jump) out.push({ t: NaN, m: NaN, w });
    out.push({ t: q.t, m: q.m, w });
    prev = q;
  };
  let count = 0;
  for (let i = 0; i < pts.length && count < 6000; i++) {
    const a = pts[i];
    if (!Number.isFinite(a.m) || !Number.isFinite(a.t)) { if (prev) out.push({ t: NaN, m: NaN, w: a.w }); prev = null; continue; }
    push(a.t, a.m, a.w ?? a.t); count++;
    const b = pts[i + 1];
    if (!b || !Number.isFinite(b.m)) continue;
    const k = Math.min(2000, Math.floor(Math.abs(b.t - a.t) / step));
    for (let s = 1; s <= k; s++) { const u = s / (k + 1); push(a.t + (b.t - a.t) * u, a.m + (b.m - a.m) * u, (a.w ?? a.t) + ((b.w ?? b.t) - (a.w ?? a.t)) * u); count++; }
  }
  return out;
}

export function warpedGridLines(doc, dom, { tStep = 1, mStep = 12, samples = 64 } = {}) {
  const env = gridEnv(doc, dom);
  const one = gridBendFn(doc, env);
  const trace = (at) => {
    const out = [];
    let cur = [];
    let tag = null;
    let wrap = null;
    for (let k = 0; k <= samples; k++) {
      const q = at(k / samples);
      if (tag !== null && (q.tag !== tag || wrapJump(wrap, q.wrap))) { if (cur.length > 1) out.push(cur); cur = []; }
      tag = q.tag;
      wrap = q.wrap;
      cur.push({ t: q.t, m: q.m });
    }
    if (cur.length > 1) out.push(cur);
    return out;
  };
  const time = [];
  const pitch = [];
  for (let t = Math.ceil(dom.t0 / tStep) * tStep; t <= dom.t1 + 1e-9; t += tStep) time.push({ v: t, paths: trace((u) => one(t, dom.m0 + (dom.m1 - dom.m0) * u)) });
  for (let m = Math.ceil(dom.m0 / mStep) * mStep; m <= dom.m1 + 1e-9; m += mStep) pitch.push({ v: m, paths: trace((u) => one(dom.t0 + (dom.t1 - dom.t0) * u, m)) });
  return { time, pitch };
}

/** Presets: a space each (the source is kept). / 프리셋: 공간만 바꿈 (소스는 그대로) */
export function gridPresetSpace(id) {
  const st = (type, params = {}, over = {}) => createWarpStage(type, { params, ...over });
  return {
    flat: [],
    lens: [st('lens', { cx: 0.5, cy: 0.5, radius: 40, strength: 0.7, lockTime: true })],
    ripple: [st('wave', { ampSemi: 1.2, periodSec: 1.5, ampMs: 0 })],
    twirl: [st('twirl', { cx: 0.5, cy: 0.5, radius: 48, angle: 50 })],
    stairs: [st('quantize', { stepSemi: 2, strength: 1 })],
    stutter: [st('glitch', { rate: 5, durMin: 40, durMax: 110, rangeSemi: 7 })],
    dotted: [st('halftone', { periodMs: 160, duty: 0.45, jitter: 0.6, silenceJitter: 0.6, bandSemi: 6 })],
    fifths: [st('chroma', {})],
    rough: [st('turbulence', { ampSemi: 0.8, scaleSec: 0.6, scaleSemi: 9 })],
    hertz: [st('axisScale', { pitchScale: 'hertz' })],
    arch: [st('coords', { system: 'polar', cx: 0.5, cy: 0.1, size: 60, turns: 0.5 })],
    spiral: [st('coords', { system: 'logPolar', cx: 0.5, cy: 0.5, size: 16, turns: 1.5 })],
    everything: [st('lens', { strength: 0.4, radius: 40 }), st('wave', { ampSemi: 0.5, periodSec: 2 }), st('glitch', { rate: 1.5 }), st('halftone', { duty: 0.7, jitter: 0.3 }, { mix: 0.6 }), st('chroma', { rGain: 0.4, bGain: 0.4 })],
  }[id] || null;
}
