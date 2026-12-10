/**
 * Flexatone — studios/cloud/cloud-models.js
 * Layer 2 (studios, pure): two models from statistical physics for the Cloud Studio.
 * 통계물리에서 온 모형 두 가지 (클라우드 스튜디오용).
 *
 *   Sandpile (Bak–Tang–Wiesenfeld): grains of sand are dropped one by one on a small table. Most do nothing;
 *     now and then one starts an avalanche, and avalanches come in every size — many small, a few huge
 *     (self-organised criticality: no setting is needed to get there).
 *     모래더미: 모래알을 하나씩 떨어뜨리면 대부분은 아무 일도 없고, 가끔 사태가 일어나며 그 크기는 온갖 규모 (자기조직 임계성).
 *   Phase separation (Ising model with conserved order, Kawasaki dynamics): a time × pitch lattice in which a
 *     fixed share of cells is "on". Hot: the on-cells are scattered at random. Cold: they gather into blobs
 *     and bands — pitch regions that hold for a while.
 *     상분리 (보존되는 질서의 이징 모형): 시간 × 음고 격자에서 일정 비율의 칸이 “켜짐”. 뜨거우면 무작위로 흩어지고, 식으면 덩어리와 띠로 모임.
 */

import { clamp } from '../../core/math-utils.js';

// ==========================================================================
// Sandpile / 모래더미
// ==========================================================================

export const SANDPILE_SIZE = 16;

/**
 * A sandpile on an L × L table with open edges. drop() adds one grain at a random cell and returns the
 * size of the avalanche it starts (number of topplings; 0 = nothing happened).
 * 가장자리가 열린 L × L 모래더미. drop()은 무작위 칸에 한 알을 더하고 그 알이 일으킨 사태의 크기(무너짐 횟수)를 돌려줌.
 */
export function createSandpile(rng, L = SANDPILE_SIZE) {
  const h = new Uint8Array(L * L);
  const stack = new Int32Array(L * L * 8);
  const pile = {
    L,
    drop() {
      let top = 0;
      const first = Math.min(L * L - 1, Math.floor(rng() * L * L));
      h[first]++;
      if (h[first] >= 4) stack[top++] = first;
      let size = 0;
      while (top > 0) {
        const c = stack[--top];
        if (h[c] < 4) continue;
        h[c] -= 4;
        size++;
        if (h[c] >= 4) stack[top++] = c;
        const x = c % L;
        const y = (c - x) / L;
        // a grain pushed over the edge is gone / 가장자리 밖으로 나간 알은 사라짐
        if (x > 0 && ++h[c - 1] >= 4 && top < stack.length) stack[top++] = c - 1;
        if (x < L - 1 && ++h[c + 1] >= 4 && top < stack.length) stack[top++] = c + 1;
        if (y > 0 && ++h[c - L] >= 4 && top < stack.length) stack[top++] = c - L;
        if (y < L - 1 && ++h[c + L] >= 4 && top < stack.length) stack[top++] = c + L;
      }
      return size;
    },
    /** Drop grains until the pile has reached its critical state. / 임계 상태에 이를 때까지 알을 떨어뜨림 */
    warmUp(n = 12 * L * L) { for (let i = 0; i < n; i++) pile.drop(); return pile; },
  };
  return pile;
}

export const AVALANCHE_CAP = 160;

/**
 * Turn arrival times into avalanches: each kept arrival drops a grain on the sandpile; the avalanche it
 * starts becomes a run of extra grains right after it (amount × its size, at most AVALANCHE_CAP). The arrivals
 * are thinned first, by the average run length measured on the same kind of pile, so the average density
 * stays what the density curve says.
 * → { times, root, order }: sorted times; root[i] = index of the grain that started the run (itself for a
 * starter); order[i] = place in the run (0 = the starter).
 * 도착 시각을 사태로: 남긴 도착마다 모래더미에 한 알을 떨어뜨리고, 그 사태가 뒤따르는 추가 그레인 열이 됨.
 * 평균 열 길이만큼 먼저 솎아 평균 밀도는 밀도 곡선 그대로.
 */
export function avalancheTimes(times, { amount, spacing }, T, rngCal, rng, maxEvents = Infinity) {
  const g = clamp(amount, 0, 1);
  if (!(g > 0) || !times.length) return { times, root: null, order: null, truncated: false };
  const runOf = (size) => Math.min(AVALANCHE_CAP, Math.round(g * size * 0.5));
  // average run length on a pile of its own (same law, separate random stream) / 평균 열 길이 측정 (별도 난수열)
  const cal = createSandpile(rngCal).warmUp();
  let sum = 0;
  const CAL_N = 3000;
  for (let i = 0; i < CAL_N; i++) sum += runOf(cal.drop());
  const keep = 1 / (1 + sum / CAL_N);
  const pile = createSandpile(rng).warmUp();
  const ev = [];
  let truncated = false;
  let id = 0;
  for (const t of times) {
    if (rng() >= keep) continue;
    if (ev.length >= maxEvents) { truncated = true; break; }
    const rootId = id++;
    ev.push({ t, rootId, k: 0 });
    const n = runOf(pile.drop());
    for (let j = 1; j <= n; j++) {
      const tc = t + spacing * (j - 0.5 + 0.5 * rng());
      if (tc < T && ev.length < maxEvents) ev.push({ t: tc, rootId, k: j });
    }
  }
  ev.sort((x, y) => x.t - y.t || x.k - y.k);
  const firstOf = new Map();
  const out = new Array(ev.length);
  const root = new Int32Array(ev.length);
  const order = new Int32Array(ev.length);
  for (let i = 0; i < ev.length; i++) {
    out[i] = ev[i].t;
    if (ev[i].k === 0) firstOf.set(ev[i].rootId, i);
    root[i] = firstOf.has(ev[i].rootId) ? firstOf.get(ev[i].rootId) : i;
    order[i] = ev[i].k;
  }
  return { times: out, root, order, truncated };
}

// ==========================================================================
// Phase separation / 상분리
// ==========================================================================

export const ISING_COLS = 64; // time / 시간
export const ISING_ROWS = 24; // pitch / 음고
const ISING_SWEEPS = 420;
const ISING_ANNEAL_FROM = 2.6; // a cold lattice is cooled down to its temperature, so it can gather before it freezes / 식혀 가며 모이게 함

/**
 * Lattice of 0 / 1 cells (cols × rows, column-major: cell = col · rows + row) with a fixed share `fill` of
 * ones, relaxed by Kawasaki exchange (neighbours swap places; like cells attract) at a temperature that goes
 * from `temp` at the start of the piece to `tempEnd` at the end. Periodic in time, walls in pitch.
 * 0 / 1 칸의 격자 (채움 비율 고정), 가와사키 교환으로 완화. 온도는 곡의 시작 temp에서 끝 tempEnd로. 시간 방향은 주기, 음고 방향은 벽.
 */
export function isingLattice({ temp, tempEnd, fill }, rng) {
  const C = ISING_COLS;
  const R = ISING_ROWS;
  const n = C * R;
  const s = new Int8Array(n);
  const ones = clamp(Math.round(clamp(fill, 0.05, 0.9) * n), 1, n - 1);
  // exactly `ones` cells on, placed at random (Fisher–Yates on the indices) / 정확히 ones개를 무작위로 켬
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp; }
  for (let i = 0; i < ones; i++) s[idx[i]] = 1;
  const at = (c, r) => (r < 0 || r >= R ? 0 : s[((c + C) % C) * R + r]);
  const sameAround = (c, r, v, skipC, skipR) => {
    let k = 0;
    const cl = (c - 1 + C) % C;
    const cr = (c + 1) % C;
    if (!(cl === skipC && r === skipR) && at(cl, r) === v) k++;
    if (!(cr === skipC && r === skipR) && at(cr, r) === v) k++;
    if (r > 0 && !(c === skipC && r - 1 === skipR) && at(c, r - 1) === v) k++;
    if (r < R - 1 && !(c === skipC && r + 1 === skipR) && at(c, r + 1) === v) k++;
    return k;
  };
  const T0 = Math.max(0.05, temp);
  const T1 = Math.max(0.05, tempEnd);
  for (let sweep = 0; sweep < ISING_SWEEPS; sweep++) {
    const cool = 1 - sweep / (0.8 * ISING_SWEEPS) > 0 ? 1 - sweep / (0.8 * ISING_SWEEPS) : 0; // 1 → 0 over the first 80 % / 처음 80 % 동안 1 → 0
    for (let m = 0; m < n; m++) {
      const c = Math.floor(rng() * C);
      const r = Math.floor(rng() * R);
      const horiz = rng() < 0.5;
      const c2 = horiz ? (c + 1) % C : c;
      const r2 = horiz ? r : r + 1;
      if (r2 >= R) continue;
      const a = s[c * R + r];
      const b = s[c2 * R + r2];
      if (a === b) continue;
      // like neighbours before and after the swap (the pair itself left out) / 교환 전후의 같은 이웃 수
      const before = sameAround(c, r, a, c2, r2) + sameAround(c2, r2, b, c, r);
      const after = sameAround(c, r, b, c2, r2) + sameAround(c2, r2, a, c, r);
      const dE = 2 * (before - after); // energy −J per like pair, J = 1 / 같은 쌍마다 에너지 −1
      const target = T0 + ((T1 - T0) * (c + 0.5)) / C;
      const Tc = target + Math.max(0, ISING_ANNEAL_FROM - target) * cool * cool;
      if (dE <= 0 || rng() < Math.exp(-dE / Tc)) { s[c * R + r] = b; s[c2 * R + r2] = a; }
    }
  }
  return { cols: C, rows: R, cells: s, ones };
}

/** Rows that are on in the column of normalised time tn. / 정규화 시간 tn의 열에서 켜진 행 */
export function isingRows(lat, tn, out = []) {
  const c = Math.min(lat.cols - 1, Math.max(0, Math.floor(tn * lat.cols)));
  out.length = 0;
  for (let r = 0; r < lat.rows; r++) if (lat.cells[c * lat.rows + r]) out.push(r);
  return out;
}

/** Share of on-cells whose neighbour one step later in time is on too (order along time). / 다음 시간 칸도 켜진 비율 */
export function isingPersistence(lat) {
  let on = 0;
  let stay = 0;
  for (let c = 0; c < lat.cols - 1; c++) {
    for (let r = 0; r < lat.rows; r++) {
      if (!lat.cells[c * lat.rows + r]) continue;
      on++;
      if (lat.cells[(c + 1) * lat.rows + r]) stay++;
    }
  }
  return on ? stay / on : 0;
}
