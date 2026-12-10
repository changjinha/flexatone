/**
 * Flexatone — studios/wave/wave-models.js
 * Layer 2 (studios, pure): three more media for the Wave Studio. Each is a small self-contained simulation;
 * wave-engine.js runs them frame by frame and writes the heard field.
 * 웨이브 스튜디오의 매질 세 가지 추가. 각각 독립된 작은 시뮬레이션이며 wave-engine.js가 프레임마다 실행한다.
 *
 *   fhn      Excitable medium (FitzHugh–Nagumo with diffusion): a pulse above the threshold travels at a fixed
 *            speed and shape; two pulses that meet ANNIHILATE (behind each is tissue that cannot fire yet).
 *            The opposite of a soliton. / 흥분성 매질: 문턱을 넘은 펄스가 일정한 모양과 속도로 전파, 만나면 소멸.
 *   fput     Fermi–Pasta–Ulam–Tsingou chain: 32 masses on slightly nonlinear springs. Energy put into the lowest
 *            mode spreads to a few higher modes and then comes back almost completely (the recurrence).
 *            The heard field is the energy of each MODE, not of each place. / 비선형 스프링 사슬: 에너지가 퍼졌다가 돌아옴.
 *   traffic  Nagel–Schreckenberg traffic on a ring road: cars accelerate, keep their distance and brake at
 *            random. Above a critical density jams appear from nothing and travel BACKWARDS.
 *            / 순환 도로의 교통 흐름: 임계 밀도를 넘으면 정체가 저절로 생겨 뒤로 이동.
 */

import { clamp, createSeededRandom } from '../../core/math-utils.js';

// ==========================================================================
// Excitable medium / 흥분성 매질
// ==========================================================================

/** Rest state (v, w) of the FitzHugh–Nagumo cell for current I: v − v³/3 − w + I = 0, v + 0.7 − 0.8w = 0. / 정지 상태 */
export function fhnRest(cur = 0) {
  let v = -1.2;
  for (let k = 0; k < 60; k++) { // Newton on g(v) = v − v³/3 − (v + 0.7)/0.8 + I / 뉴턴법
    const g = v - (v * v * v) / 3 - (v + 0.7) / 0.8 + cur;
    const dg = 1 - v * v - 1.25;
    v -= g / dg;
  }
  return { v, w: (v + 0.7) / 0.8 };
}

/**
 * v_t = D·v_xx + r·(v − v³/3 − w + I),  w_t = r·ε·(v + 0.7 − 0.8w).  r = reaction rate (model units per second).
 * `u0` is the push added to the resting v. Ends: periodic, or no-flux (a pulse that reaches the end dies there).
 * u0 = 정지 상태의 v에 더하는 자극. 끝: 주기 또는 무유속 (끝에 닿은 펄스는 거기서 소멸).
 */
export function createFhnSim(cfg) {
  const { N, dx, boundary } = cfg;
  const D = Math.max(1e-6, cfg.D);
  const r = Math.max(1e-3, cfg.rate);
  const eps = clamp(cfg.eps, 0.005, 0.5);
  const cur = cfg.cur || 0;
  const rest = fhnRest(cur);
  const periodic = boundary === 'periodic';
  let v = Float64Array.from(cfg.u0, (x) => rest.v + x);
  let vn = new Float64Array(N);
  const w = new Float64Array(N).fill(rest.w);
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const dtLimit = 1 / ((2.5 * D) / (dx * dx) + 4 * r);
  const sub = Math.max(1, Math.ceil(dtReq / dtLimit - 1e-9));
  const dt = dtReq / sub;
  const k = (D * dt) / (dx * dx);
  const sim = {
    N, dx, dt, sub, rest,
    cfl: dt / dtLimit,
    clamped: sub > 1,
    t: 0,
    steps: 0,
    get u() { return v; },
    get w() { return w; },
    step() {
      for (let i = 0; i < N; i++) {
        const l = i > 0 ? i - 1 : periodic ? N - 1 : 1;
        const rr = i < N - 1 ? i + 1 : periodic ? 0 : N - 2;
        const x = v[i];
        vn[i] = x + k * (v[l] - 2 * x + v[rr]) + dt * r * (x - (x * x * x) / 3 - w[i] + cur);
        w[i] += dt * r * eps * (x + 0.7 - 0.8 * w[i]);
      }
      const tmp = v; v = vn; vn = tmp;
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

// ==========================================================================
// FPUT chain / FPUT 사슬
// ==========================================================================

export const FPUT_MASSES = 32;
/** Modes shown (and heard) along the pitch axis. / 음고 축에 보이는 모드 수 */
export const FPUT_MODES = 16;

/**
 * ü_i = (u_{i+1} − 2u_i + u_{i−1}) + α·[(u_{i+1} − u_i)² − (u_i − u_{i−1})²],  fixed ends, velocity Verlet.
 * `shape(x)` gives the starting displacement at x ∈ (0, 1). modeEnergies() = ½(Ȧ_k² + ω_k²A_k²) for k = 1 … FPUT_MODES.
 * 고정단, 속도 베를레. modeEnergies()는 모드별 에너지.
 */
export function createFputSim(cfg) {
  const N = FPUT_MASSES;
  const alpha = clamp(cfg.alpha, 0, 1);
  const dt = 0.05;
  const u = new Float64Array(N + 2); // u[0] = u[N + 1] = 0: the walls / 벽
  const vel = new Float64Array(N + 2);
  const acc = new Float64Array(N + 2);
  for (let i = 1; i <= N; i++) u[i] = cfg.shape(i / (N + 1));
  const force = () => {
    for (let i = 1; i <= N; i++) {
      const a = u[i + 1] - u[i];
      const b = u[i] - u[i - 1];
      acc[i] = a - b + alpha * (a * a - b * b);
    }
  };
  force();
  // sine table of the modes / 모드의 사인 표
  const S = [];
  const W = [];
  for (let k = 1; k <= FPUT_MODES; k++) {
    const row = new Float64Array(N + 2);
    for (let i = 1; i <= N; i++) row[i] = Math.sqrt(2 / (N + 1)) * Math.sin((Math.PI * k * i) / (N + 1));
    S.push(row);
    W.push(2 * Math.sin((Math.PI * k) / (2 * (N + 1))));
  }
  const sim = {
    N, dt, alpha,
    t: 0,
    steps: 0,
    get u() { return u; },
    step() {
      for (let i = 1; i <= N; i++) { vel[i] += 0.5 * dt * acc[i]; u[i] += dt * vel[i]; }
      force();
      for (let i = 1; i <= N; i++) vel[i] += 0.5 * dt * acc[i];
      sim.t += dt;
      sim.steps++;
    },
    advance(T) { const n = Math.max(0, Math.round(T / dt)); for (let k = 0; k < n; k++) sim.step(); },
    modeEnergies(out = new Float64Array(FPUT_MODES)) {
      for (let k = 0; k < FPUT_MODES; k++) {
        let A = 0;
        let Ad = 0;
        const row = S[k];
        for (let i = 1; i <= N; i++) { A += row[i] * u[i]; Ad += row[i] * vel[i]; }
        out[k] = 0.5 * (Ad * Ad + W[k] * W[k] * A * A);
      }
      return out;
    },
    /** Whole energy, cubic term included. / 전체 에너지 (3차 항 포함) */
    energy() {
      let e = 0;
      for (let i = 1; i <= N; i++) e += 0.5 * vel[i] * vel[i];
      for (let i = 0; i <= N; i++) { const d = u[i + 1] - u[i]; e += 0.5 * d * d + (alpha / 3) * d * d * d; }
      return e;
    },
  };
  return sim;
}

// ==========================================================================
// Traffic / 교통 흐름
// ==========================================================================

export const TRAFFIC_VMAX = 5;

/**
 * Nagel–Schreckenberg cellular automaton on a ring of N cells. One step, for every car at once:
 * speed up by 1 (to at most 5), slow to the gap ahead, brake by 1 with probability `brake`, move.
 * 순환 도로의 셀 자동자. 한 단계: 가속 → 앞차와의 간격까지 감속 → 확률적으로 제동 → 이동.
 */
export function createTrafficSim(cfg) {
  const N = cfg.N;
  const brake = clamp(cfg.brake, 0, 0.9);
  const rng = createSeededRandom((cfg.seed >>> 0) ^ 0x7f4a7c15);
  const count = clamp(Math.round(clamp(cfg.density, 0.01, 0.95) * N), 1, N - 1);
  // cars spread evenly, then nudged at random, so the start has no jam of its own / 고르게 놓은 뒤 무작위로 조금 옮김
  let pos = new Int32Array(count);
  const speed = new Int32Array(count);
  const taken = new Uint8Array(N);
  for (let c = 0; c < count; c++) {
    let x = Math.floor((c * N) / count + rng() * 0.9 * (N / count)) % N;
    while (taken[x]) x = (x + 1) % N;
    taken[x] = 1;
    pos[c] = x;
  }
  pos = pos.sort();
  const occ = new Float64Array(N);
  const sim = {
    N, count,
    t: 0,
    steps: 0,
    meanSpeed: 0,
    get positions() { return pos; },
    /** Cells with a car = 1. / 차가 있는 셀 = 1 */
    occupancy(out = occ) { out.fill(0); for (let c = 0; c < count; c++) out[pos[c]] = 1; return out; },
    step() {
      let sum = 0;
      for (let c = 0; c < count; c++) {
        const gap = (pos[(c + 1) % count] - pos[c] + N) % N - 1;
        let s = Math.min(TRAFFIC_VMAX, speed[c] + 1);
        if (count > 1) s = Math.min(s, gap);
        if (s > 0 && rng() < brake) s -= 1;
        speed[c] = s;
        sum += s;
      }
      for (let c = 0; c < count; c++) pos[c] = (pos[c] + speed[c]) % N;
      // the ring order never changes (no overtaking); only the index of the first car may wrap / 추월 없음
      sim.meanSpeed = sum / count;
      sim.t += 1;
      sim.steps++;
    },
  };
  return sim;
}

// ==========================================================================
// Chains of masses: Toda and Hertz / 질량 사슬: 토다 · 헤르츠
// ==========================================================================

/**
 * A chain of N unit masses whose neighbours push each other with a force f(d) that depends on how far the bond is
 * compressed, d = uᵢ − uᵢ₊₁:  üᵢ = f(dᵢ₋₁) − f(dᵢ)   (velocity Verlet).
 *   toda   f(d) = eᵈ − 1                      the exactly solvable chain: solitons of compression that pass
 *                                             through each other; taller = faster
 *   hertz  f(d) = (δ₀ + d)₊^1.5 − δ₀^1.5       beads in contact (Hertz's law). δ₀ = 0: no sound at all, only
 *                                             solitary waves about five beads wide; beads can part (no pull)
 * Ends: fixed = walls, free = nothing beyond the last bead (it can fly off), periodic = a ring.
 * `vel0` are the starting velocities (a kick). bondForce() is what is heard; siteEnergy() its weight.
 * 이웃끼리 압축량 d에 따른 힘으로 미는 질량 사슬. 토다: 서로 통과하는 압축 솔리톤. 헤르츠: 접촉한 구슬 (고독파).
 */
export function createChainSim(cfg) {
  const N = cfg.N;
  const hertz = cfg.kind === 'hertz';
  const pre = hertz ? Math.max(0, cfg.pre || 0) : 0;
  const pre15 = Math.pow(pre, 1.5);
  const pre25 = 0.4 * Math.pow(pre, 2.5);
  const f = hertz
    ? (d) => { const s = pre + d; return (s > 0 ? s * Math.sqrt(s) : 0) - pre15; }
    : (d) => Math.exp(d > 8 ? 8 : d) - 1;
  const phi = hertz
    ? (d) => { const s = pre + d; return (s > 0 ? 0.4 * s * s * Math.sqrt(s) : 0) - pre15 * d - pre25; }
    : (d) => Math.exp(d > 8 ? 8 : d) - 1 - d;
  const periodic = cfg.boundary === 'periodic';
  const walls = cfg.boundary === 'fixed';
  const dt = cfg.dt || 0.02;
  const u = new Float64Array(N);
  const vel = Float64Array.from(cfg.vel0);
  const acc = new Float64Array(N);
  const bond = new Float64Array(N + 1); // bond[i + 1] = force between i and i + 1; bond[0] = left wall / ring / 결합력
  const comp = new Float64Array(N + 1);
  const force = () => {
    comp[0] = periodic ? u[N - 1] - u[0] : walls ? -u[0] : NaN;
    for (let i = 0; i < N - 1; i++) comp[i + 1] = u[i] - u[i + 1];
    comp[N] = periodic ? comp[0] : walls ? u[N - 1] : NaN;
    for (let i = 0; i <= N; i++) bond[i] = comp[i] === comp[i] ? f(comp[i]) : 0;
    for (let i = 0; i < N; i++) acc[i] = bond[i] - bond[i + 1];
  };
  force();
  const sim = {
    N, dt,
    t: 0,
    steps: 0,
    get u() { return u; },
    get vel() { return vel; },
    step() {
      for (let i = 0; i < N; i++) { vel[i] += 0.5 * dt * acc[i]; u[i] += dt * vel[i]; }
      force();
      for (let i = 0; i < N; i++) vel[i] += 0.5 * dt * acc[i];
      sim.t += dt;
      sim.steps++;
    },
    advance(T) { const n = Math.max(0, Math.round(T / dt)); for (let k = 0; k < n; k++) sim.step(); },
    /** Mean force of the two bonds of each mass (above rest). / 질량마다 두 결합의 평균 힘 */
    bondForce(out) { for (let i = 0; i < N; i++) out[i] = 0.5 * (bond[i] + bond[i + 1]); return out; },
    /** ½v² + half the energy of each neighbouring bond. / 질량별 에너지 */
    siteEnergy(out) {
      for (let i = 0; i < N; i++) {
        const a = comp[i] === comp[i] ? phi(comp[i]) : 0;
        const b = comp[i + 1] === comp[i + 1] ? phi(comp[i + 1]) : 0;
        out[i] = 0.5 * vel[i] * vel[i] + 0.5 * (a + b);
      }
      return out;
    },
    energy() {
      let e = 0;
      for (let i = 0; i < N; i++) e += 0.5 * vel[i] * vel[i];
      for (let i = periodic ? 1 : 0; i <= N; i++) if (comp[i] === comp[i]) e += phi(comp[i]);
      return e;
    },
    momentum() { let s = 0; for (let i = 0; i < N; i++) s += vel[i]; return s; },
  };
  return sim;
}

// ==========================================================================
// Kuramoto chain / 구라모토 사슬
// ==========================================================================

/**
 * θ̇ᵢ = ωᵢ + K·[sin(θᵢ₊₁ − θᵢ) + sin(θᵢ₋₁ − θᵢ)]   (RK4).  Clocks in a row, each with its own rate, each pulled
 * towards its two neighbours. Weak pull: every clock keeps its own time. Stronger: plateaus of clocks that run
 * together, with slips between them. `omega` in rad/s; ends open, or a ring when periodic.
 * 한 줄로 선 시계들: 저마다의 빠르기를 갖고 양 이웃에게 끌린다. 결합이 세지면 함께 도는 무리가 생기고 그 사이에서 미끄러진다.
 */
export function createKuramotoChainSim(cfg) {
  const N = cfg.N;
  const K = Math.max(0, cfg.K);
  const om = cfg.omega;
  const periodic = cfg.boundary === 'periodic';
  const th = Float64Array.from(cfg.theta0);
  const k1 = new Float64Array(N), k2 = new Float64Array(N), k3 = new Float64Array(N), k4 = new Float64Array(N), tmp = new Float64Array(N);
  let wmax = 1e-6;
  for (let i = 0; i < N; i++) wmax = Math.max(wmax, Math.abs(om[i]));
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const sub = Math.max(1, Math.ceil(dtReq * (wmax + 2 * K) / 0.3 - 1e-9));
  const dt = dtReq / sub;
  const rhs = (s, out) => {
    for (let i = 0; i < N; i++) {
      let a = om[i];
      if (i > 0 || periodic) a += K * Math.sin(s[i > 0 ? i - 1 : N - 1] - s[i]);
      if (i < N - 1 || periodic) a += K * Math.sin(s[i < N - 1 ? i + 1 : 0] - s[i]);
      out[i] = a;
    }
  };
  const sim = {
    N, dt, sub,
    cfl: dt * (wmax + 2 * K),
    clamped: false,
    t: 0,
    steps: 0,
    get theta() { return th; },
    /** Present rate of every clock [rad/s]. / 각 시계의 현재 빠르기 */
    rates(out) { rhs(th, out); return out; },
    step() {
      rhs(th, k1);
      for (let i = 0; i < N; i++) tmp[i] = th[i] + 0.5 * dt * k1[i];
      rhs(tmp, k2);
      for (let i = 0; i < N; i++) tmp[i] = th[i] + 0.5 * dt * k2[i];
      rhs(tmp, k3);
      for (let i = 0; i < N; i++) tmp[i] = th[i] + dt * k3[i];
      rhs(tmp, k4);
      for (let i = 0; i < N; i++) th[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

// ==========================================================================
// Coupled map lattice, cellular automaton, sandpile / 결합 사상 격자 · 셀 자동자 · 모래더미
// ==========================================================================

/**
 * Coupled logistic maps (Kaneko):  xᵢ ← (1 − ε)·f(xᵢ) + ε/2·[f(xᵢ₋₁) + f(xᵢ₊₁)],  f(x) = r·x·(1 − x).
 * One map alone is chaotic for r > 3.57; coupled, the row freezes into domains, flickers between them, or
 * boils everywhere. / 결합된 로지스틱 사상: 혼자서는 혼돈인 사상들이 이웃과 묶이면 영역으로 얼어붙거나 깜박이거나 끓는다.
 */
export function createCmlSim(cfg) {
  const N = cfg.N;
  const r = clamp(cfg.r, 0, 4);
  const eps = clamp(cfg.eps, 0, 1);
  const periodic = cfg.boundary === 'periodic';
  let x = Float64Array.from(cfg.x0, (v) => clamp(v, 1e-6, 1 - 1e-6));
  let fx = new Float64Array(N);
  const sim = {
    N,
    t: 0,
    steps: 0,
    get x() { return x; },
    step() {
      for (let i = 0; i < N; i++) fx[i] = r * x[i] * (1 - x[i]);
      for (let i = 0; i < N; i++) {
        const l = fx[i > 0 ? i - 1 : periodic ? N - 1 : i];
        const rr = fx[i < N - 1 ? i + 1 : periodic ? 0 : i];
        x[i] = (1 - eps) * fx[i] + 0.5 * eps * (l + rr);
      }
      sim.t += 1;
      sim.steps++;
    },
  };
  return sim;
}

/**
 * Elementary cellular automaton (Wolfram): every cell looks at itself and its two neighbours; the 8 bits of
 * `rule` say what it becomes. 30 = chaos from one cell, 90 = Sierpiński triangle, 110 = gliders, 184 = traffic.
 * Beyond the ends: 0 (fixed / absorbing), a copy of the end cell (free), or the other end (periodic).
 * 기본 셀 자동자: 각 칸이 자신과 두 이웃을 보고, 규칙 번호의 8비트가 다음 상태를 정한다.
 */
export function createEcaSim(cfg) {
  const N = cfg.N;
  const rule = clamp(Math.round(cfg.rule), 0, 255);
  const b = cfg.boundary;
  let c = Uint8Array.from(cfg.cells0, (v) => (v ? 1 : 0));
  let n = new Uint8Array(N);
  const sim = {
    N, rule,
    t: 0,
    steps: 0,
    get cells() { return c; },
    step() {
      for (let i = 0; i < N; i++) {
        const l = i > 0 ? c[i - 1] : b === 'periodic' ? c[N - 1] : b === 'free' ? c[0] : 0;
        const r = i < N - 1 ? c[i + 1] : b === 'periodic' ? c[0] : b === 'free' ? c[N - 1] : 0;
        n[i] = (rule >> ((l << 2) | (c[i] << 1) | r)) & 1;
      }
      const tmp = c; c = n; n = tmp;
      sim.t += 1;
      sim.steps++;
    },
  };
  return sim;
}

/**
 * Sandpile (the Oslo rice-pile model): grains fall on the lowest cell. A cell whose slope is over its threshold
 * (1 or 2, drawn again after every topple) passes a grain upward, which may tip the next cell: an avalanche.
 * Most are tiny, a few sweep the whole pile — sizes follow a power law, with no parameter to tune.
 * One tick = one sweep of an avalanche in progress, or one new grain when the pile is at rest.
 * `activity` counts the topples of each cell since it was last cleared.
 * 모래더미 (오슬로 쌀더미 모형): 가장 낮은 칸에 알갱이가 떨어진다. 기울기가 문턱을 넘은 칸이 알갱이를 위로 넘기고,
 * 그것이 다음 칸을 무너뜨린다 = 사태. 대부분 작고 드물게 전체를 휩쓴다 (크기는 멱법칙, 조절할 파라미터 없음).
 */
export function createOsloSim(cfg) {
  const N = cfg.N;
  const rng = createSeededRandom((cfg.seed >>> 0) ^ 0x2c1b3c6d);
  const z = new Int32Array(N);
  const zc = new Int8Array(N);
  for (let i = 0; i < N; i++) zc[i] = rng() < 0.5 ? 1 : 2;
  const activity = new Float64Array(N);
  let hot = []; // cells over their threshold / 문턱을 넘은 칸
  const mark = new Uint8Array(N);
  const check = (i, list) => { if (i >= 0 && i < N && !mark[i] && z[i] > zc[i]) { mark[i] = 1; list.push(i); } };
  const sweep = (count) => {
    const cur = hot;
    hot = [];
    for (const i of cur) mark[i] = 0;
    let n = 0;
    for (const i of cur) {
      if (z[i] <= zc[i]) continue;
      if (i === N - 1) z[i] -= 1; else { z[i] -= 2; z[i + 1] += 1; }
      if (i > 0) z[i - 1] += 1;
      zc[i] = rng() < 0.5 ? 1 : 2;
      if (count) activity[i] += 1;
      n++;
    }
    for (const i of cur) { check(i - 1, hot); check(i, hot); check(i + 1, hot); }
    return n;
  };
  const sim = {
    N,
    t: 0,
    steps: 0,
    grains: 0,
    topples: 0,
    lastSize: 0,
    activity,
    get slopes() { return z; },
    get busy() { return hot.length > 0; },
    /** Drop grains and let every avalanche finish at once (no activity recorded). / 예열: 사태를 즉시 끝냄 */
    warm(n) {
      for (let k = 0; k < n; k++) {
        z[0] += 1;
        check(0, hot);
        while (hot.length) sweep(false);
      }
    },
    tick() {
      if (hot.length) {
        const n = sweep(true);
        sim.topples += n;
        sim.lastSize += n;
      } else {
        z[0] += 1;
        sim.grains++;
        sim.lastSize = 0;
        check(0, hot);
      }
      sim.t += 1;
      sim.steps++;
    },
  };
  return sim;
}
