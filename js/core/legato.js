/**
 * Flexatone — core/legato.js
 * Layer 1 (core, pure): Legato Join for the studios outside Glissando (Grid, Field, Draw, Fractal …).
 * Pieces of sound that meet back to back — one ends where the next starts — are played by ONE
 * oscillator: its phase runs on through the join, so there is no fade-out / fade-in and no click.
 * The same idea as Glissando's Legato Join (audio/audio-engine.js buildLegatoChains), shared here so
 * every studio joins its own pieces (runs, particles, stroke pieces, branches) the same way.
 * 코어 계층 (순수): 글리산도 밖 스튜디오의 레가토 연결. 맞닿은 소리 조각들을 오실레이터 하나가 이어서 연주
 * (위상이 접점을 지나 계속 → 페이드 아웃·인과 "뚝" 소리 없음). 글리산도 레가토 연결과 같은 방식을 공용으로.
 *
 * Document field (each studio's params, Glissando's included: studioParams.glissando.legato):
 * `legato = { on, glideMs, gapMs, picks, manual }`
 *   on       off by default (existing documents sound as before); Glissando: on, as it always was —
 *            a Glissando document without the field reads the app-wide settings of before 0.157
 *            (glissLegato). / 기본 꺼짐. 글리산도는 예전처럼 켜짐, 필드가 없으면 예전 앱 설정
 *   glideMs  junction glide: pitch, level and timbre move from one piece to the next over this
 *            window (pitch in log frequency, smootherstep). 0 = switch at the join. / 경계 글라이드
 *   gapMs    search sensitivity: a CANDIDATE is the end of one piece and the start of another that
 *            starts at most this long after it (0 = only points that touch, ±2 ms). / 후보 찾기 민감도
 *   pitchSt  pitch sensitivity: the start must also be this close in pitch to the end (0 = the same
 *            point, ±0.25 st — an end that meets an end, not a line passing by; LEGATO_PITCH_MAX_ST =
 *            any pitch). A Glissando document from before 0.157 reads the top (as it always joined).
 *            / 음고 민감도: 0 = 같은 점 (±0.25 st), 최댓값 = 음고 무관
 *   picks    null = every candidate is joined (Apply all); an array = only these join ids. / 선택한 후보
 *   manual   join ids set by hand between line ends, any gap: "endOf>startOf". / 직접 지정한 끝점 쌍
 * A join id is "<piece id>><piece id>" (the piece whose END, then the piece whose START).
 * 접합 id = "끝 조각 id>시작 조각 id".
 *
 * Pieces with different timbres join too: one oscillator per timbre, all on the same frequency curve
 * (phase-locked), crossfaded with equal gain over the glide window (≥ 6 ms) — the timbre interpolates.
 * A piece the studio cannot join (`keyOf` null, e.g. a Sampler outside Glissando) keeps its fades.
 * When several joins leave one end (a tree of branches), hand-set joins win, then the nearest pitch.
 * 음색이 다른 조각도 연결: 음색마다 오실레이터 하나 (같은 주파수 곡선, 위상 고정), 글라이드 구간에서 등이득 교차 → 음색 보간.
 */

import { appState, registerSelfCheck } from './state.js';

/** Overlap / gap still counted as touching (s) — the same as Glissando's JOIN_TOL_SEC. / 맞닿음 허용 */
export const LEGATO_TOL_SEC = 0.002;
/** Shortest crossfade between two timbres (half-width, s). / 음색 교차 최소 반폭 */
export const LEGATO_TIMBRE_XF_SEC = 0.003;
export const LEGATO_DEFAULT = Object.freeze({ on: false, glideMs: 12, gapMs: 0, pitchSt: 0, picks: null, manual: [] });
export const LEGATO_GLIDE_MAX_MS = 200;
export const LEGATO_GAP_MAX_MS = 2000;
/** Pitch gap still counted as the same point (semitones). / 같은 점으로 보는 음고 차 */
export const LEGATO_PITCH_TOL_ST = 0.25;
/** Pitch sensitivity at its top = any pitch (Glissando before 0.159 joined touching voices at any pitch). / 최댓값 = 음고 무관 */
export const LEGATO_PITCH_MAX_ST = 24;
const MAX_IDS = 4000;

const fin = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ids = (a) => [...new Set(a.filter((x) => typeof x === 'string' && x.includes('>')).map(String))].slice(0, MAX_IDS);

/** Full, safe legato settings (idempotent). / 레가토 설정 정규화 */
export function sanitizeLegato(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    on: r.on === true,
    glideMs: Math.round(clamp(fin(r.glideMs, LEGATO_DEFAULT.glideMs), 0, LEGATO_GLIDE_MAX_MS)),
    gapMs: Math.round(clamp(fin(r.gapMs, LEGATO_DEFAULT.gapMs), 0, LEGATO_GAP_MAX_MS)),
    pitchSt: Math.round(clamp(fin(r.pitchSt, LEGATO_DEFAULT.pitchSt), 0, LEGATO_PITCH_MAX_ST) * 10) / 10,
    picks: Array.isArray(r.picks) ? ids(r.picks) : null,
    manual: Array.isArray(r.manual) ? ids(r.manual) : [],
  };
}

/** Join id of the end of piece a and the start of piece b. / 접합 id */
export const joinId = (a, b) => `${a}>${b}`;

/**
 * Glissando's legato settings: its document field, or — for a document made before 0.157, when Legato
 * Join was an app-wide setting — those settings (`appState.legatoJoin`, default on, and `joinGlideMs`).
 * 글리산도 레가토: 문서 필드, 없으면 (0.157 이전 문서) 예전 앱 전체 설정 (기본 켜짐).
 */
export function glissLegato(params = appState.studioParams?.glissando) {
  if (params?.legato && typeof params.legato === 'object') return sanitizeLegato(params.legato);
  return sanitizeLegato({ on: appState.legatoJoin !== false, glideMs: appState.joinGlideMs ?? LEGATO_DEFAULT.glideMs, pitchSt: LEGATO_PITCH_MAX_ST });
}

/** The settings a scheduler needs; null when off. / 스케줄러용, 꺼져 있으면 null */
export function legatoOf(doc) {
  const l = sanitizeLegato(doc?.legato);
  return l.on ? { glideSec: l.glideMs / 1000, legato: l } : null;
}

/**
 * Candidates, hand-set joins and the joins that apply, for a list of pieces.
 * 조각 목록의 후보·직접 지정·적용되는 접합.
 * @param {object[]} items
 * @param {object} L   sanitizeLegato(…) (its `on` decides whether joins apply) / 레가토 설정
 * @param {{ idOf: (it) => string, spanOf: (it) => [number, number], keyOf?: (it) => (string|null), pitchOf?: (it, end: boolean) => number }} fns
 *   idOf    a stable id of the piece / 조각의 고정 id
 *   spanOf  the heard span [s0, s1] in document seconds / 들리는 구간
 *   keyOf   null = this piece never joins (anything else may join anything else) / null이면 연결 안 함
 *   pitchOf pitch (MIDI) at the piece's start (end = false) or end (end = true) / 시작·끝 음고
 * @returns {{ recs, candidates: object[], manual: object[], applied: object[], chains: object[][] }}
 *   a join = { id, a, b (recs), gap (s), t (s), m (MIDI), manual, picked, applied } / 접합
 */
export function legatoPlan(items, L, { idOf, spanOf, keyOf = () => '', pitchOf = null }) {
  const recs = items.map((it, i) => {
    const [s0, s1] = spanOf(it);
    const joinable = keyOf(it) !== null;
    return { it, i, id: String(idOf(it)), s0, s1, joinable, p0: pitchOf ? pitchOf(it, false) : 0, p1: pitchOf ? pitchOf(it, true) : 0 };
  });
  const byId = new Map(recs.map((r) => [r.id, r]));
  const sorted = [...recs].sort((a, b) => a.s0 - b.s0 || a.i - b.i);
  const maxGap = Math.max(LEGATO_TOL_SEC, (L.gapMs || 0) / 1000);
  const pitchSt = Number.isFinite(L.pitchSt) ? L.pitchSt : 0;
  const maxDp = !pitchOf || pitchSt >= LEGATO_PITCH_MAX_ST ? Infinity : Math.max(LEGATO_PITCH_TOL_ST, pitchSt) + 1e-6;
  const mk = (a, b, manual) => ({ id: joinId(a.id, b.id), a, b, gap: b.s0 - a.s1, t: 0.5 * (a.s1 + b.s0), m: 0.5 * (a.p1 + b.p0), manual });
  const candidates = [];
  for (const a of recs) {
    if (!a.joinable) continue;
    // binary search: the first piece that starts at a.s1 − tol / 이분 탐색
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid].s0 < a.s1 - LEGATO_TOL_SEC) lo = mid + 1; else hi = mid; }
    for (let k = lo; k < sorted.length && sorted[k].s0 <= a.s1 + maxGap; k++) {
      const b = sorted[k];
      if (b === a || !b.joinable || b.s1 <= a.s1) continue; // a piece inside the previous one is not its continuation / 앞 조각 안의 조각은 아님
      if (!(Math.abs(b.p0 - a.p1) <= maxDp)) continue; // an end meets a start: same pitch too / 끝과 시작이 같은 음고에서 만남
      candidates.push(mk(a, b, false));
    }
  }
  const picks = L.picks ? new Set(L.picks) : null;
  for (const c of candidates) c.picked = !picks || picks.has(c.id);
  const manual = [];
  for (const id of L.manual || []) {
    const [ia, ib] = id.split('>');
    const a = byId.get(ia);
    const b = byId.get(ib);
    if (!a || !b || a === b || !a.joinable || !b.joinable || b.s0 < a.s1 - LEGATO_TOL_SEC || b.s1 <= a.s1) continue;
    manual.push(mk(a, b, true));
  }
  // what applies: hand-set first, then picked candidates by nearest pitch, then smallest gap; one join per end
  // 적용: 직접 지정 먼저, 그다음 선택된 후보를 음고가 가까운 순·틈이 작은 순으로; 끝마다 접합 하나
  const want = L.on ? [...manual, ...candidates.filter((c) => c.picked)] : [];
  const rank = (j) => (j.manual ? -1 : Math.abs(j.b.p0 - j.a.p1)) * 1e6 + Math.abs(j.gap);
  want.sort((x, y) => (x.manual === y.manual ? rank(x) - rank(y) : x.manual ? -1 : 1));
  const succ = new Map();
  const pred = new Map();
  const applied = [];
  for (const j of want) {
    if (succ.has(j.a) || pred.has(j.b)) continue;
    succ.set(j.a, j.b);
    pred.set(j.b, j.a);
    applied.push(j);
  }
  const on = new Set(applied.map((j) => j.id));
  for (const j of [...candidates, ...manual]) j.applied = on.has(j.id);
  const chains = [];
  for (const r of sorted) {
    if (pred.has(r)) continue;
    const chain = [r.it];
    for (let c = succ.get(r); c; c = succ.get(c)) chain.push(c.it);
    chains.push(chain);
  }
  return { recs, candidates, manual, applied, chains };
}

/**
 * Legato chains of pieces (arrays in time order). Without `cfg` (legato off) every piece is its own
 * chain, in the given order. `fns` as in legatoPlan.
 * 레가토 체인. cfg가 없으면(꺼짐) 조각마다 체인 하나 (주어진 순서).
 * @returns {object[][]}
 */
export function buildChains(items, cfg, fns) {
  if (!cfg || items.length < 2) return items.map((it) => [it]);
  return legatoPlan(items, cfg.legato, fns).chains;
}

/**
 * What each studio offers the Legato toolbox: `fn(params)` → { items, fns, pitchAt(it, sec) → MIDI }
 * (items + fns exactly as the studio's scheduler passes them to legatoPlan / buildChains). Registered
 * by the studio's audio file; read by ui/legato-rack.js to draw the pieces and the candidate points.
 * 각 스튜디오가 레가토 툴박스에 주는 조각 목록 (스케줄러와 같은 items·fns). 스튜디오 오디오 파일이 등록.
 */
const SOURCES = new Map();
export function registerLegatoSource(studio, fn) { SOURCES.set(studio, fn); }
export function legatoSourceOf(studio) { return SOURCES.get(studio) || null; }

const smoother = (x) => {
  const s = clamp(x, 0, 1);
  return s * s * s * (s * (6 * s - 15) + 10);
};

/**
 * Reader of one chain: which piece(s) sound at a document second and with what weight. Each join
 * j (between piece j and j + 1) owns the window [a − g/2, b + g/2], a = min(end_j, start_j+1),
 * b = max(…) — a bridged gap lies inside it: both pieces are read (each clamped to its own span) and
 * blended by a smootherstep weight — frequency in log, level linear. Outside, exactly one piece.
 * With `groupOf` (timbre key per piece) a join between two timbres is at least 2 × 3 ms wide and
 * `groupWeights(parts)` gives each timbre's share (sum 1): the oscillator gains of the crossfade.
 * 체인 읽기: 접점 창(틈 포함) 안에서는 두 조각을 섞음. groupOf가 있으면 음색별 몫(합 1) = 교차 게인.
 * @param {object[]} chain
 * @param {(it) => [number, number]} spanOf
 * @param {number} glideSec
 * @param {{ groupOf?: (it) => string }} [opts]
 */
export function chainReader(chain, spanOf, glideSec = 0, { groupOf = null } = {}) {
  const spans = chain.map(spanOf);
  const g = Math.max(0, glideSec || 0);
  const keys = groupOf ? chain.map((it) => String(groupOf(it))) : chain.map(() => '');
  const groups = [...new Set(keys)];
  const groupIdx = keys.map((k) => groups.indexOf(k));
  const joins = [];
  for (let j = 0; j + 1 < spans.length; j++) {
    const a = Math.min(spans[j][1], spans[j + 1][0]);
    const b = Math.max(spans[j][1], spans[j + 1][0]);
    // a glide never reaches past the middle of either piece; two timbres cross over ≥ 6 ms
    // 글라이드는 어느 조각의 가운데도 넘지 않음; 두 음색은 6 ms 이상 교차
    const room = Math.min(0.5 * (spans[j][1] - spans[j][0]), 0.5 * (spans[j + 1][1] - spans[j + 1][0]));
    const want = keys[j] !== keys[j + 1] ? Math.max(g / 2, LEGATO_TIMBRE_XF_SEC) : g / 2;
    const h = Math.max(0, Math.min(want, room));
    joins.push({ lo: a - h, hi: b + h, at: 0.5 * (a + b) });
  }
  const s0 = spans[0][0];
  const s1 = spans[spans.length - 1][1];
  const clampTo = (k, sec) => clamp(sec, spans[k][0], spans[k][1]);
  /** [{ k, sec, w }] — one or two parts whose weights sum to 1. / 한두 조각과 가중치 */
  const partsAt = (sec) => {
    let k = 0;
    while (k < joins.length && sec >= joins[k].hi) k++;
    if (k < joins.length && sec > joins[k].lo) {
      const J = joins[k];
      if (J.hi - J.lo < 1e-9) return [{ k: sec < J.at ? k : k + 1, sec: clampTo(sec < J.at ? k : k + 1, sec), w: 1 }];
      const w = smoother((sec - J.lo) / (J.hi - J.lo));
      if (w <= 0) return [{ k, sec: clampTo(k, sec), w: 1 }];
      if (w >= 1) return [{ k: k + 1, sec: clampTo(k + 1, sec), w: 1 }];
      return [{ k, sec: clampTo(k, sec), w: 1 - w }, { k: k + 1, sec: clampTo(k + 1, sec), w }];
    }
    return [{ k, sec: clampTo(k, sec), w: 1 }];
  };
  /** Share of each timbre group in `parts` (indexed like `groups`). / 음색 그룹별 몫 */
  const groupWeights = (parts) => {
    const out = new Float64Array(groups.length);
    for (const p of parts) out[groupIdx[p.k]] += p.w;
    return out;
  };
  return { spans, joins, s0, s1, partsAt, groups, groupIdx, groupWeights, length: chain.length };
}

/** Blend per-part frequencies in log (Hz > 0). / 부분 주파수를 로그로 섞음 */
export function blendHz(parts, hzOf) {
  if (parts.length === 1) return hzOf(parts[0]);
  let acc = 0;
  for (const p of parts) acc += p.w * Math.log(Math.max(1e-6, hzOf(p)));
  return Math.exp(acc);
}

/** Blend any per-part number linearly. / 선형으로 섞음 */
export function blendLin(parts, valOf) {
  if (parts.length === 1) return valOf(parts[0]);
  let acc = 0;
  for (const p of parts) acc += p.w * valOf(p);
  return acc;
}

/**
 * Join pieces that are sampled on one regular grid (Fractal: `{ startSec, rate, hz, gain }`) into a
 * single piece: the arrays are read through chainReader at the grid times of the joined span.
 * 같은 간격으로 샘플된 조각(프랙탈)들을 하나로 합침: 합친 구간의 격자 시각에서 chainReader로 읽음.
 * @param {object[]} chain   pieces with startSec, durSec, rate, hz (Float32Array), gain (Float32Array)
 * @returns {object} a piece of the same shape (fields of the first piece kept) / 같은 모양의 조각
 */
export function joinSampledChain(chain, glideSec = 0) {
  if (chain.length < 2) return chain[0];
  const spanOf = (v) => [v.startSec, v.startSec + v.durSec];
  const rd = chainReader(chain, spanOf, glideSec);
  const rate = chain[0].rate;
  const n = Math.max(2, Math.round((rd.s1 - rd.s0) * rate) + 1);
  const hz = new Float32Array(n);
  const gain = new Float32Array(n);
  const at = (arr, v, sec) => {
    const x = clamp((sec - v.startSec) * v.rate, 0, arr.length - 1);
    const i = Math.floor(x);
    const f = x - i;
    return i + 1 < arr.length ? arr[i] + (arr[i + 1] - arr[i]) * f : arr[i];
  };
  for (let i = 0; i < n; i++) {
    const parts = rd.partsAt(rd.s0 + i / rate);
    hz[i] = blendHz(parts, (p) => at(chain[p.k].hz, chain[p.k], p.sec));
    gain[i] = blendLin(parts, (p) => at(chain[p.k].gain, chain[p.k], p.sec));
  }
  return { ...chain[0], startSec: rd.s0, durSec: (n - 1) / rate, hz, gain, joined: chain.length };
}

/**
 * Join point lists `{ t, …numbers }` (Grid runs: t, m = MIDI, g, pan, w) into one list: inside each
 * join window the points are replaced by the blended values at a few times (m blended linearly —
 * MIDI is already a log frequency). Fields that are not numbers come from the first list.
 * 점 목록(그리드 런)을 하나로 합침: 접점 창 안의 점은 섞은 값으로 바꿈 (m은 MIDI라 선형 = 로그 주파수).
 * @param {Array<object[]>} lists   time-sorted point lists / 시간순 점 목록들
 * @param {(list, t) => object} at   value of a list at time t (e.g. runAt) / 목록의 t 시각 값
 */
export function joinPointChain(lists, at, glideSec = 0) {
  if (lists.length < 2) return lists[0];
  const rd = chainReader(lists, (l) => [l[0].t, l[l.length - 1].t], glideSec);
  const keys = Object.keys(lists[0][0]).filter((k) => k !== 't' && typeof lists[0][0][k] === 'number');
  const val = (t) => {
    const parts = rd.partsAt(t);
    const q = { ...lists[parts[0].k][0], t };
    for (const k of keys) q[k] = blendLin(parts, (p) => at(lists[p.k], p.sec)[k]);
    return q;
  };
  const out = [];
  const push = (q) => { if (!out.length || q.t > out[out.length - 1].t + 1e-9) out.push(q); };
  lists.forEach((l, j) => {
    const lo = j > 0 ? rd.joins[j - 1].hi : -Infinity;
    const hi = j < rd.joins.length ? rd.joins[j].lo : Infinity;
    if (j > 0) {
      // the window of join j − 1: blended points every ≤ 2 ms (≥ 2 points) / 접점 창: 2 ms 간격
      const J = rd.joins[j - 1];
      let m = Math.max(2, Math.ceil((J.hi - J.lo) / 0.002 - 1e-6));
      m += m % 2; // even: the middle of the window (the join) is one of the points / 짝수: 창 가운데(접점)가 점 하나
      for (let i = 0; i <= m; i++) push(val(J.lo + ((J.hi - J.lo) * i) / m));
    }
    for (const q of l) if (q.t > lo + 1e-9 && q.t < hi - 1e-9) push(q);
  });
  return out;
}

// --------------------------------------------------------------------------
// Self-checks / 자체 점검
// --------------------------------------------------------------------------

registerSelfCheck('Legato (studios): candidates, picks, hand-set ends, chains, glide, timbre crossfade', (a) => {
  let n = 0;
  const P = (s0, s1, p0, p1, key = 'x') => ({ id: `p${n++}`, s0, s1, p0, p1, key });
  const fns = { idOf: (it) => it.id, spanOf: (it) => [it.s0, it.s1], keyOf: (it) => it.key, pitchOf: (it, end) => (end ? it.p1 : it.p0) };
  const A = P(0, 1, 60, 62);
  const B = P(1, 2, 62, 64);
  const C = P(1, 2, 70, 70);
  const D = P(2.05, 3, 64, 64);
  a.equal(buildChains([A, B], null, fns).length, 2, 'off → one chain per piece');
  a.equal(sanitizeLegato({}).on, false, 'default off');
  a.equal(sanitizeLegato({}).gapMs, 0, 'default sensitivity: touching points only');
  const on = (x = {}) => sanitizeLegato({ on: true, ...x });
  const ch = buildChains([C, B, A], { legato: on() }, fns);
  a.equal(ch.length, 2, 'branch: two chains');
  a.ok(ch[0][0] === A && ch[0][1] === B, 'nearest start pitch continues the line');
  a.equal(buildChains([A, P(1, 2, 62, 62, 'y')], { legato: on() }, fns).length, 1, 'another timbre joins too');
  a.equal(buildChains([A, P(1, 2, 62, 62, null)], { legato: on() }, fns).length, 2, 'null key never joins');
  const p0 = legatoPlan([A, B, C, D], on(), fns);
  a.equal(p0.candidates.length, 1, `touching end to end only: A→B, not A→C 8 st away (${p0.candidates.length})`);
  a.equal(legatoPlan([A, B, C, D], on({ gapMs: 80 }), fns).candidates.length, 2, 'sensitivity 80 ms finds the 50 ms gap B→D (C→D is 6 st off)');
  a.equal(legatoPlan([A, B, C, D], on({ gapMs: 80, pitchSt: 8 }), fns).candidates.length, 4, 'pitch sensitivity 8 st also finds A→C, C→D');
  a.equal(legatoPlan([A, B, C, D], on({ pitchSt: LEGATO_PITCH_MAX_ST }), fns).candidates.length, 2, 'pitch sensitivity at the top: any pitch');
  a.equal(legatoPlan([A, P(1.001, 2, 62.2, 62)], on(), fns).candidates.length, 1, 'within ±2 ms and ±0.25 st: the same point');
  a.equal(glissLegato({}).pitchSt, LEGATO_PITCH_MAX_ST, 'old Glissando documents: any pitch, as before');
  const pick = legatoPlan([A, B, C, D], on({ pitchSt: 8, picks: [joinId(A.id, C.id)] }), fns);
  a.ok(pick.applied.length === 1 && pick.applied[0].b === pick.recs[2], 'only the picked candidate applies');
  a.equal(legatoPlan([A, B, C, D], on({ picks: [] }), fns).applied.length, 0, 'none picked → none applied');
  const man = legatoPlan([A, B, C, D], on({ picks: [], manual: [joinId(A.id, D.id)] }), fns);
  a.ok(man.applied.length === 1 && man.applied[0].manual && man.chains.some((c) => c[0] === A && c[1] === D), 'a hand-set join between ends, across a gap');
  a.equal(legatoPlan([A, B], on({ manual: [joinId(B.id, A.id)] }), fns).manual.length, 0, 'a hand-set join back in time is refused');
  a.equal(legatoPlan([A, B], { ...on(), on: false }, fns).applied.length, 0, 'off: candidates shown, none applied');
  const rd = chainReader([A, B], fns.spanOf, 0.02);
  a.equal(rd.partsAt(0.5).length, 1, 'one part away from the join');
  a.equal(rd.partsAt(1).length, 2, 'two parts at the join');
  a.near(rd.partsAt(1)[1].w, 0.5, 1e-9, 'half way at the join');
  a.equal(rd.partsAt(1.5)[0].k, 1, 'second piece after the join');
  const r0 = chainReader([A, B], fns.spanOf, 0);
  a.ok(r0.partsAt(0.999)[0].k === 0 && r0.partsAt(1.001)[0].k === 1, 'no glide: switch at the join');
  const rt = chainReader([A, P(1, 2, 62, 62, 'y')], fns.spanOf, 0, { groupOf: (it) => it.key });
  a.equal(rt.groups.length, 2, 'two timbres → two groups');
  const gw = rt.groupWeights(rt.partsAt(1));
  a.ok(Math.abs(gw[0] - 0.5) < 1e-9 && Math.abs(gw[0] + gw[1] - 1) < 1e-9, 'timbres cross over (≥ 6 ms) even without glide');
  // sampled join: 1 kHz grid, 220 → 440 Hz, the joined line is continuous and as long as both / 샘플 조각 합치기
  const mk = (s, f) => ({ startSec: s, durSec: 1, rate: 1000, hz: new Float32Array(1001).fill(f), gain: new Float32Array(1001).fill(0.5) });
  const J = joinSampledChain([mk(0, 220), mk(1, 440)], 0.02);
  a.near(J.durSec, 2, 1e-9, 'joined length');
  a.near(J.hz[500], 220, 1e-3, 'first piece');
  a.near(J.hz[1500], 440, 1e-3, 'second piece');
  a.near(J.hz[1000], Math.sqrt(220 * 440), 0.5, 'log-midpoint at the join');
  let jump = 0;
  for (let i = 1; i < J.hz.length; i++) jump = Math.max(jump, Math.abs(Math.log2(J.hz[i] / J.hz[i - 1])));
  a.ok(jump < 0.1, `no step larger than ${jump.toFixed(3)} oct`);
  // point lists (Grid) / 점 목록
  const L1 = [{ t: 0, m: 60, g: 1 }, { t: 1, m: 60, g: 1 }];
  const L2 = [{ t: 1, m: 72, g: 1 }, { t: 2, m: 72, g: 1 }];
  const lin = (l, t) => { const u = clamp((t - l[0].t) / (l[1].t - l[0].t), 0, 1); return { t, m: l[0].m + (l[1].m - l[0].m) * u, g: 1 }; };
  const pts = joinPointChain([L1, L2], lin, 0.02);
  a.ok(pts.every((q, i) => i === 0 || q.t > pts[i - 1].t), 'times increase');
  a.near(pts[0].t, 0, 1e-9, 'starts at the first list');
  a.near(pts[pts.length - 1].t, 2, 1e-9, 'ends at the last list');
  a.near(pts.find((q) => Math.abs(q.t - 1) < 1e-6).m, 66, 1e-6, 'midpoint pitch at the join');
}, { group: 'core' });
