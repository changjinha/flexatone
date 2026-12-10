/**
 * Flexatone — core/point-lock.js
 * Layer 1 (core): End-point locks. A lock "a>b" (the same id as a Legato join, core/legato.js) keeps the
 * START of line b on the END of line a in pitch, whatever moves the lines afterwards (Field: the vector
 * field bends the particles apart). The earlier line leads; the later one follows:
 *   bend  (default) — b's start moves onto a's end and the offset fades out along b (cosine), so b's end stays
 *   shift            — all of b moves by the offset
 * Applied to the heard trajectory after the physics (the other particles do not feel the moved path).
 * 계층 1 (core): 끝점 잠금. 잠금 "a>b"는 선 b의 시작을 선 a의 끝 음고에 붙여 둠 (뒤 선이 앞 선을 따라감).
 *   휘기(기본) — 시작만 붙고 오프셋이 b를 따라 코사인으로 사라짐 (b의 끝은 그대로) · 옮기기 — b 전체가 오프셋만큼 이동.
 */

export const LOCK_MODES = Object.freeze(['bend', 'shift']);
export const LOCK_PITCH_TOL_ST = 0.25; // "touching" when found without the field / 벡터장 없이 찾을 때 맞닿음 판정 (반음)
export const LOCK_TIME_TOL_SEC = 0.002;

/** `{ ids: ["a>b", …], mode }` from anything. / 정리 */
export function sanitizeLocks(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const ids = Array.isArray(r.ids) ? [...new Set(r.ids.filter((s) => typeof s === 'string' && /^.+>.+$/.test(s)))] : [];
  return { ids, mode: LOCK_MODES.includes(r.mode) ? r.mode : 'bend' };
}

export const lockPair = (id) => {
  const i = id.indexOf('>');
  return [id.slice(0, i), id.slice(i + 1)];
};

/**
 * Weight of the offset at fraction u of the later line (u0 … u1 = its heard window). / 오프셋 가중치
 * bend: 1 up to u0, cosine down to 0 at u1; shift: 1.
 */
export function lockWeight(mode, u, u0 = 0, u1 = 1) {
  if (mode === 'shift') return 1;
  const k = Math.max(0, Math.min(1, (u - u0) / Math.max(1e-9, u1 - u0)));
  return 0.5 * (1 + Math.cos(Math.PI * k));
}

/**
 * Apply locks to sampled lines. / 샘플된 선에 잠금 적용
 * @param {string[]} ids
 * @param {{ startOf(id): number, endMidi(id): number|null, startMidi(id): number|null, shift(id, dMidi): void }} io
 *   Locks are applied in the order of the leading line's start, so a chain a>b>c follows through.
 *   One lock per start (the earliest leading line wins). Returns the ids that were applied.
 */
export function applyLocks(ids, io) {
  // the later line follows: a lock whose second line does not start later does nothing / 뒤 선만 따라감
  const pairs = ids.map(lockPair).filter(([a, b]) => a !== b && Number.isFinite(io.startOf(a)) && Number.isFinite(io.startOf(b)) && io.startOf(b) > io.startOf(a));
  pairs.sort((p, q) => io.startOf(p[0]) - io.startOf(q[0]));
  const taken = new Set();
  const done = [];
  for (const [a, b] of pairs) {
    if (taken.has(b)) continue;
    const ma = io.endMidi(a);
    const mb = io.startMidi(b);
    if (!Number.isFinite(ma) || !Number.isFinite(mb)) continue;
    taken.add(b);
    if (Math.abs(ma - mb) > 1e-9) io.shift(b, ma - mb);
    done.push(`${a}>${b}`);
  }
  return done;
}

/** Studios that can find their touching ends as drawn before anything moves them. / 맞닿은 끝 찾기 등록 */
const FINDERS = new Map();
/** @param {string} studio @param {(doc: object) => string[]} fn  ids "a>b" of ends that touch in time and pitch */
export function registerLockFinder(studio, fn) {
  FINDERS.set(studio, fn);
}
export const lockFinderOf = (studio) => FINDERS.get(studio) || null;

/**
 * Pairs whose end and start touch in time (±2 ms) and pitch (±0.25 semitone). / 시간·음고가 맞닿은 쌍
 * @param {Array<{ id: string, s0: number, s1: number, p0: number, p1: number }>} lines
 */
export function touchingEnds(lines, { timeTol = LOCK_TIME_TOL_SEC, pitchTol = LOCK_PITCH_TOL_ST } = {}) {
  const out = [];
  for (const a of lines) {
    for (const b of lines) {
      if (a === b || Math.abs(b.s0 - a.s1) > timeTol || !(b.s1 > a.s1)) continue;
      if (Math.abs(b.p0 - a.p1) <= pitchTol) out.push(`${a.id}>${b.id}`);
    }
  }
  return out;
}
