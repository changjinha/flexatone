/**
 * Flexatone — studios/wave/wave-extra-checks.js
 * Self-checks of the Wave media added in 0.135 (imported by wave-studio.js for its side effect only).
 * 0.135에서 추가된 웨이브 매질의 자가진단 (wave-studio.js가 부수 효과로 import).
 */

import { registerSelfCheck } from '../../core/state.js';
import {
  WAVE_PRESET_IDS, createWavePreset, createDefaultWaveParams, sanitizeWaveParams, simulateWave, createWaveSim, potentialProfile,
} from './wave-engine.js';
import { fftRadix2, etdPhi, createNlsSim, createSwiftHohenbergSim, createCahnHilliardSim, createKsSim, createCglSim } from './wave-spectral.js';
import { createAllenCahnSim, createFisherSim, fisherSpeed, createBrusselatorSim, brusselatorInfo, createPorousSim, createPeakonSim, createDiracSim } from './wave-media.js';
import { createChainSim, createKuramotoChainSim, createCmlSim, createEcaSim, createOsloSim } from './wave-models.js';
import { WAVE_EXTRA_EQS, blochPeriod, nlsSolitonWidth, createWaveExtraDefaults, sanitizeWaveExtra } from './wave-extra.js';

const doc = (over = {}) => sanitizeWaveParams({ ...createDefaultWaveParams(), ...over });
const pulse = (over = {}) => ({ kind: 'gauss', x: 0.5, width: 2, amp: 1, mode: 3, velocity: 0, ...over });
const NEW_PRESETS = WAVE_PRESET_IDS.slice(WAVE_PRESET_IDS.indexOf('bounce'));
const rowOf = (b, sec) => b.U.subarray(Math.round(sec * b.rate) * b.N, (Math.round(sec * b.rate) + 1) * b.N);
const centroid = (row) => { let s = 0; let m = 0; for (let i = 0; i < row.length; i++) { s += i * Math.abs(row[i]); m += Math.abs(row[i]); } return s / Math.max(1e-12, m); };
const argmax = (row) => { let b = 0; for (let i = 1; i < row.length; i++) if (Math.abs(row[i]) > Math.abs(row[b])) b = i; return b; };

registerSelfCheck('Wave 0.135: every new preset bakes to a finite, sounding field; every new medium has a preset', (a) => {
  const seen = new Set();
  for (const id of NEW_PRESETS) {
    const p = sanitizeWaveParams({ ...createWavePreset(id), length: 5, bakeRate: 50 });
    seen.add(p.eq);
    const b = simulateWave(p);
    let peak = 0;
    for (let j = 0; j < b.U.length; j++) peak = Math.max(peak, Math.abs(b.U[j]));
    a.ok(b.finite && b.U.every((v) => Number.isFinite(v)) && b.W.every((v) => Number.isFinite(v)), `${id}: finite`);
    a.ok(peak > 1e-6 && Number.isFinite(b.cfl), `${id}: not silent (peak ${peak.toExponential(2)}, ${b.ms.toFixed(0)} ms)`);
  }
  for (const eq of [...WAVE_EXTRA_EQS, 'phi4', 'kirchhoff', 'coupled']) a.ok(seen.has(eq), `${eq} has a preset`);
  const d = createWaveExtraDefaults();
  a.equal(JSON.stringify(sanitizeWaveExtra(d)), JSON.stringify(d), 'defaults pass the ranges unchanged');
  a.equal(sanitizeWaveExtra({ sh: { r: 99, space: 'x' } }).sh.r, 1.5, 'out-of-range values are clamped');
}, { group: 'studio' });

registerSelfCheck('Wave 0.135: FFT round trip and the ETD φ functions', (a) => {
  const n = 64;
  const re = Float64Array.from({ length: n }, (_, i) => Math.sin(0.3 * i) + 0.2 * i);
  const im = Float64Array.from({ length: n }, (_, i) => Math.cos(1.1 * i));
  const r0 = Float64Array.from(re);
  const i0 = Float64Array.from(im);
  fftRadix2(re, im);
  let dc = 0;
  for (let i = 0; i < n; i++) dc += r0[i];
  a.near(re[0], dc, 1e-9, 'bin 0 = the sum');
  fftRadix2(re, im, true);
  let err = 0;
  for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(re[i] - r0[i]), Math.abs(im[i] - i0[i]));
  a.ok(err < 1e-12, `forward then inverse gives the input back (${err.toExponential(1)})`);
  const p = etdPhi(-2, 0);
  a.near(p[0], (Math.exp(-2) - 1) / -2, 1e-12, 'φ₁(−2)');
  a.near(p[2], (Math.exp(-2) - 1 + 2) / 4, 1e-12, 'φ₂(−2)');
  const s1 = etdPhi(0.009, 0.004);
  const s2 = etdPhi(0.011, 0.004);
  a.ok(Math.abs(s1[0] - s2[0]) < 2e-3 && Math.abs(s1[2] - s2[2]) < 1e-3 && Math.abs(etdPhi(0, 0)[2] - 0.5) < 1e-15, 'series and closed form agree where they meet');
}, { group: 'studio' });

registerSelfCheck('Wave 0.135: φ⁴ kink keeps its place; Kirchhoff stretch speeds the wave up; a pump grows the mode it is tuned to', (a) => {
  // a kink at rest is an exact solution: it must still be there after 6 s / 정지한 킨크는 정확한 해
  const k = simulateWave(doc({ eq: 'phi4', Nx: 192, mass: 8, length: 6, init: [{ kind: 'kink', x: 0.5, width: 2, amp: 1, mode: 3, velocity: 0 }] }));
  const cross = (row) => { for (let i = 1; i < row.length; i++) if ((row[i - 1] - 0.5) * (row[i] - 0.5) <= 0) return i; return -1; };
  a.ok(Math.abs(cross(rowOf(k, 0)) - 96) <= 1 && Math.abs(cross(rowOf(k, 6)) - 96) <= 1, 'the wall stays in the middle');
  a.near(rowOf(k, 6)[10], 0, 0.02, 'vacuum −1 is shown as 0');
  a.near(rowOf(k, 6)[180], 1, 0.02, 'the other vacuum as 1');
  a.ok(k.energyErr !== null && k.energyErr < 0.02, `energy kept (${(k.energyErr ?? 1).toExponential(1)})`);
  // a moving kink travels at v·c / 움직이는 킨크는 v·c로 이동
  const m = simulateWave(doc({ eq: 'phi4', Nx: 192, mass: 8, length: 3, boundary: 'free', init: [{ kind: 'kink', x: 0.3, width: 2, amp: 1, mode: 3, velocity: 0.5 }] }));
  const vk = ((cross(rowOf(m, 2.5)) - cross(rowOf(m, 0.5))) * m.dp) / 2;
  a.near(vk, 6, 0.5, 'kink speed = 0.5·c (st/s)');

  const at = (b, sec) => argmax(rowOf(b, sec)) * b.dp;
  const base = { boundary: 'absorbing', length: 2, init: [pulse({ x: 0.2, width: 1.2, velocity: 1 })] };
  const plain = simulateWave(doc({ ...base, eq: 'kirchhoff', kir: { beta: 0 } }));
  const stiff = simulateWave(doc({ ...base, eq: 'kirchhoff', kir: { beta: 8 } }));
  const v0 = (at(plain, 1.5) - at(plain, 0.5));
  const v1 = (at(stiff, 1.5) - at(stiff, 0.5));
  a.near(v0, 12, 0.4, 'β = 0 is the plain wave');
  a.ok(v1 > v0 * 1.15 && stiff.finite, `the stretched string is faster (${v0.toFixed(1)} → ${v1.toFixed(1)} st/s)`);

  // pump at twice the rate of mode 4 (f = c·n/L): that mode grows, a mistuned pump leaves it alone / 펌프 공명
  const N = 128;
  const dx = 60 / (N - 1);
  const grow = (hz) => {
    const c = new Float64Array(N).fill(12);
    const u0 = Float64Array.from({ length: N }, (_, i) => 0.01 * Math.sin((4 * Math.PI * i) / (N - 1)));
    const sim = createWaveSim({ eq: 'wave', N, dx, c, boundary: 'fixed', cfl: 0.9, u0, pump: { depth: 0.4, hz } });
    let peak = 0;
    while (sim.t < 20) { sim.step(); if (sim.t > 18) for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(sim.u[i + sim.G])); }
    return peak / 0.01;
  };
  const on = grow(0.8);
  const off = grow(1.13);
  a.ok(on > 8 && off < 2, `tuned pump: ×${on.toFixed(1)}; mistuned: ×${off.toFixed(2)}`);
}, { group: 'studio' });

registerSelfCheck('Wave 0.135: coupled strings trade the pulse; a moving source carries its sound along', (a) => {
  const base = { boundary: 'periodic', length: 4, init: [pulse({ x: 0.5, width: 6 })] };
  const free = simulateWave(doc({ ...base, eq: 'coupled', cp: { k: 0 } }));
  const wave = simulateWave(doc({ ...base, eq: 'wave' }));
  let d = 0;
  for (let j = 0; j < wave.U.length; j += 37) d = Math.max(d, Math.abs(wave.U[j] - free.U[j]));
  a.ok(d < 1e-3, `no coupling = the plain wave (${d.toExponential(1)})`);
  // a level string (mode 0) swings between the two strings as cos²(κt/2)… here: u = ½(1 + cos kt) / 고른 변위는 두 현 사이를 왕복
  const k = 4; // both read before the edges of the box reach the middle (2 s) / 상자 가장자리의 파동이 가운데 닿기 전에 읽음
  const lev = simulateWave(doc({ boundary: 'free', length: 4, eq: 'coupled', cp: { k }, init: [{ kind: 'box', x: 0.5, width: 24, amp: 1, mode: 3, velocity: 0 }] }));
  const mid = (sec) => rowOf(lev, sec)[lev.N >> 1];
  a.near(mid(Math.PI / k), 0, 0.06, 'after half a trade the heard string is at rest in the middle');
  a.near(mid((2 * Math.PI) / k), 1, 0.06, 'after a whole trade it is back');

  const mv = simulateWave(doc({ boundary: 'absorbing', length: 3, speed: 30, init: [], damping: 2, drivers: [{ x: 0.1, hz: 4, amp: 0.6, t0: 0, dur: 3, vel: 12 }] }));
  const e = (sec) => { const r = rowOf(mv, sec); const w = new Float64Array(r.length); for (let i = 0; i < r.length; i++) w[i] = r[i] * r[i]; return centroid(w) * mv.dp; };
  a.ok(e(2.5) - e(0.7) > 12 && mv.finite, `the sound moves with the source (${(e(2.5) - e(0.7)).toFixed(1)} st in 1.8 s at 12 st/s)`);
  a.equal(sanitizeWaveParams({ drivers: [{}] }).drivers[0].vel, 0, 'old documents: sources stand still');
}, { group: 'studio' });

registerSelfCheck('Wave 0.135: NLS soliton keeps its shape; Dirac walk is unitary and moves at c; Bloch packet swings back', (a) => {
  const N = 192;
  const dx = 60 / N;
  const D = 2;
  const g = 2;
  const w = nlsSolitonWidth(D, g, 1);
  const re0 = Float64Array.from({ length: N }, (_, i) => 1 / Math.cosh((i * dx - 30) / w));
  const sim = createNlsSim({ N, dx, boundary: 'periodic', D, g, V: new Float64Array(N), dtReq: 0.01, re0, im0: new Float64Array(N) });
  const n0 = sim.norm();
  for (let s = 0; s < 800 * sim.sub; s++) sim.step(); // 8 s ≈ 2.5 turns of the soliton's phase / 솔리톤 위상 2.5바퀴
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  sim.read(re, im);
  const dens = Float64Array.from(re, (x, i) => x * x + im[i] * im[i]);
  a.near(dens[argmax(dens)], 1, 0.03, 'peak |ψ|² stays 1');
  a.ok(Math.abs(argmax(dens) * dx - 30) < 2 * dx, 'the soliton stays where it is');
  a.near(sim.norm() / n0, 1, 5e-3, 'norm kept');
  // without the nonlinear term the same packet spreads / 비선형 항이 없으면 퍼짐
  const lin = createNlsSim({ N, dx, boundary: 'periodic', D, g: 0, V: new Float64Array(N), dtReq: 0.01, re0, im0: new Float64Array(N) });
  for (let s = 0; s < 800 * lin.sub; s++) lin.step();
  lin.read(re, im);
  a.ok(re[N >> 1] * re[N >> 1] + im[N >> 1] * im[N >> 1] < 0.3, 'g = 0: the packet has spread');

  const M = 128;
  const ddx = 0.5;
  const zero = new Float64Array(M);
  const f = Float64Array.from({ length: M }, (_, i) => Math.exp(-0.5 * ((i * ddx - 16) / 2) ** 2));
  const dir = createDiracSim({ N: M, dx: ddx, boundary: 'periodic', c: 10, mu: 0, V: zero, dtReq: 0.01, plusRe: f, plusIm: zero, minusRe: zero, minusIm: zero });
  const nrm = dir.norm();
  while (dir.t < 2 - 0.5 * dir.dt) dir.step();
  const den = dir.density(new Float64Array(M));
  a.near(argmax(den) * ddx, 36, 2 * ddx, 'massless packet: 20 st in 2 s at c = 10');
  a.near(dir.norm() / nrm, 1, 1e-10, 'norm kept exactly (massless)');
  const mas = createDiracSim({ N: M, dx: ddx, boundary: 'fixed', c: 10, mu: 4, V: Float64Array.from(zero, (_, i) => (i > 90 ? 6 : 0)), dtReq: 0.01, plusRe: f, plusIm: zero, minusRe: f, minusIm: zero });
  const nm = mas.norm();
  for (let s = 0; s < 3000; s++) mas.step();
  a.near(mas.norm() / nm, 1, 1e-9, 'norm kept with mass, a step potential and walls');

  const p = sanitizeWaveParams({ ...createWavePreset('bloch'), length: 12, bakeRate: 50 });
  const T = blochPeriod(p.qm);
  const b = simulateWave(p);
  const c0 = centroid(rowOf(b, 0));
  const cHalf = centroid(rowOf(b, T / 2));
  const cFull = centroid(rowOf(b, T));
  a.ok(Math.abs(cHalf - c0) * b.dp > 2, `half a Bloch period (${(T / 2).toFixed(2)} s): the packet is ${(Math.abs(cHalf - c0) * b.dp).toFixed(1)} st away`);
  a.ok(Math.abs(cFull - c0) * b.dp < 0.35 * Math.abs(cHalf - c0) * b.dp, `one period: it is back (${(Math.abs(cFull - c0) * b.dp).toFixed(2)} st off)`);
  const V = potentialProfile(sanitizeWaveParams({ ...createWavePreset('doubleWell') }), 192, 24 / 191);
  a.ok(V[argmax(Float64Array.from(V, (x) => -x + 10))] < 0.05, 'double well: the bottoms are at 0');
}, { group: 'studio' });

registerSelfCheck('Wave 0.135: pattern media — Swift–Hohenberg spacing, Cahn–Hilliard keeps its mean, KS stays alive and bounded, CGL settles to |A| = 1', (a) => {
  const N = 128;
  const dx = 60 / (N - 1);
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 - 0.5; };
  const re = new Float64Array(N);
  const im = new Float64Array(N);

  const sh = createSwiftHohenbergSim({ N, dx, boundary: 'periodic', r: 0.4, space: 3, rate: 4, dtReq: 0.02, u0: Float64Array.from({ length: N }, () => 0.05 * rnd()) });
  for (let s = 0; s < 1500 * sh.sub; s++) sh.step();
  sh.read(re, null);
  let zc = 0;
  for (let i = 0; i < N; i++) if (re[i] * re[(i + 1) % N] < 0) zc++;
  const spacing = (N * dx) / zc;
  a.near(spacing, 3, 0.35, `one peak of |u| every ${spacing.toFixed(2)} st (asked: 3)`);
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(re[i]));
  a.ok(peak > 0.4 && peak < 1.2, `saturated amplitude ${peak.toFixed(2)} ≈ √(4r/3)`);

  const u0 = Float64Array.from({ length: N }, () => -0.3 + 0.05 * rnd());
  let m0 = 0;
  for (let i = 0; i < N; i++) m0 += u0[i];
  const ch = createCahnHilliardSim({ N, dx, boundary: 'periodic', eps: 0.6, rate: 8, dtReq: 0.02, u0 });
  for (let s = 0; s < 1000 * ch.sub; s++) ch.step();
  let m1 = 0;
  let hi = 0;
  let lo = 0;
  for (let j = 0; j < ch.M; j++) { m1 += ch.re[j]; if (ch.re[j] > 0.8) hi++; if (ch.re[j] < -0.8) lo++; }
  a.near(m1 / ch.M, m0 / N, 5e-3, 'the mean of the mixture is conserved');
  a.ok(hi > 0.15 * ch.M && lo > 0.4 * ch.M, `two phases: ${(100 * hi / ch.M).toFixed(0)} % at +1, ${(100 * lo / ch.M).toFixed(0)} % at −1`);

  const ac = createAllenCahnSim({ N, dx, boundary: 'free', eps: 0.7, rate: 4, dtReq: 0.02, u0: Float64Array.from({ length: N }, () => 0.2 * rnd()) });
  for (let s = 0; s < 500 * ac.sub; s++) ac.step();
  let sat = 0;
  for (let i = 0; i < N; i++) if (Math.abs(Math.abs(ac.u[i]) - 1) < 0.1) sat++;
  a.ok(sat > 0.7 * N, `Allen–Cahn: ${sat} of ${N} points sit in a phase`);

  const ks = createKsSim({ N, dx, scale: 0.8, rate: 4, dtReq: 0.02, u0: Float64Array.from({ length: N }, () => 0.1 * rnd()) });
  const snap = [];
  for (let f = 0; f < 1500; f++) {
    for (let s = 0; s < ks.sub; s++) ks.step();
    if (f === 1000 || f === 1499) { ks.read(re, null); snap.push(Float64Array.from(re)); }
  }
  const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  let diff = 0;
  for (let i = 0; i < N; i++) diff += (snap[0][i] - snap[1][i]) ** 2;
  a.ok(rms(snap[1]) > 0.3 && rms(snap[1]) < 4, `KS: bounded and alive (rms ${rms(snap[1]).toFixed(2)})`);
  a.ok(Math.sqrt(diff / N) > 0.3, 'KS: the field keeps changing');

  const cg = createCglSim({ N, dx, boundary: 'periodic', b: 0.5, c: 0.5, scale: 1, rate: 2, dtReq: 0.02, re0: Float64Array.from({ length: N }, () => 0.5 + 0.02 * rnd()), im0: Float64Array.from({ length: N }, () => 0.02 * rnd()) });
  for (let s = 0; s < 800 * cg.sub; s++) cg.step();
  cg.read(re, im);
  let worst = 0;
  for (let i = 0; i < N; i++) worst = Math.max(worst, Math.abs(Math.hypot(re[i], im[i]) - 1));
  a.ok(worst < 0.02, `stable side (1 + bc > 0): |A| → 1 (off by ${worst.toExponential(1)})`);
  const tb = createCglSim({ N, dx, boundary: 'periodic', b: 2, c: -1.6, scale: 1, rate: 2, dtReq: 0.02, re0: Float64Array.from({ length: N }, () => 0.5 + 0.02 * rnd()), im0: Float64Array.from({ length: N }, () => 0.02 * rnd()) });
  for (let s = 0; s < 1500 * tb.sub; s++) tb.step();
  tb.read(re, im);
  let minA = 9;
  let maxA = 0;
  for (let i = 0; i < N; i++) { const m = Math.hypot(re[i], im[i]); minA = Math.min(minA, m); maxA = Math.max(maxA, m); }
  a.ok(maxA < 2 && maxA - minA > 0.1, `turbulent side (1 + bc < 0): |A| is uneven (${minA.toFixed(2)} … ${maxA.toFixed(2)}) and bounded`);
}, { group: 'studio' });

registerSelfCheck('Wave 0.135: Fisher front speed, porous medium mass and sharp edge, Brusselator thresholds, peakon speed = height', (a) => {
  const N = 256;
  const dx = 0.25;
  const fk = { D: 2, r: 2 };
  const fs = createFisherSim({ N, dx, boundary: 'free', D: fk.D, r: fk.r, dtReq: 0.01, u0: Float64Array.from({ length: N }, (_, i) => (i < 8 ? 1 : 0)) });
  const front = () => { for (let i = 0; i < N; i++) if (fs.u[i] < 0.5) return i * dx; return N * dx; };
  let x1 = 0;
  let x2 = 0;
  for (let f = 0; f < 1000; f++) { for (let s = 0; s < fs.sub; s++) fs.step(); if (f === 399) x1 = front(); if (f === 999) x2 = front(); }
  a.near((x2 - x1) / 6, fisherSpeed(fk), 0.12 * fisherSpeed(fk), `front speed ${((x2 - x1) / 6).toFixed(2)} st/s (2√(Dr) = ${fisherSpeed(fk).toFixed(2)})`);

  const pm = createPorousSim({ N, dx, boundary: 'free', D: 20, m: 3, dtReq: 0.01, u0: Float64Array.from({ length: N }, (_, i) => Math.exp(-0.5 * ((i * dx - 32) / 1.5) ** 2)) });
  const mass0 = pm.mass();
  for (let s = 0; s < 300 * pm.sub; s++) pm.step();
  a.near(pm.mass() / mass0, 1, 1e-6, 'mass conserved');
  let support = 0;
  let pk = 0;
  for (let i = 0; i < N; i++) { if (pm.u[i] > 1e-4) support++; pk = Math.max(pk, pm.u[i]); }
  a.ok(support < 0.8 * N && pm.u[2] < 1e-6 && pk < 0.95, `it has spread (peak ${pk.toFixed(2)}) but only over ${(support * dx).toFixed(0)} st: far away is still exactly empty`);

  const info = brusselatorInfo({ a: 2, Du: 1, Dv: 8 });
  a.near(info.bTuring, (1 + 2 * Math.sqrt(1 / 8)) ** 2, 1e-12, 'Turing threshold');
  const br = (b) => {
    let seed = 7;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 - 0.5; };
    const sim = createBrusselatorSim({ N: 128, dx: 60 / 127, boundary: 'periodic', a: 2, b, Du: 1, Dv: 8, rate: 2, dtReq: 0.02, u0: Float64Array.from({ length: 128 }, () => 2 + 0.02 * rnd()), v0: new Float64Array(128).fill(b / 2) });
    for (let s = 0; s < 1500 * sim.sub; s++) sim.step();
    let lo = 9;
    let hi = 0;
    let zc = 0;
    for (let i = 0; i < 128; i++) { lo = Math.min(lo, sim.u[i]); hi = Math.max(hi, sim.u[i]); if ((sim.u[i] - 2) * (sim.u[(i + 1) % 128] - 2) < 0) zc++; }
    return { span: hi - lo, wavelength: zc ? (2 * 128 * (60 / 127)) / zc : 0 };
  };
  const below = br(2.5);
  const above = br(4);
  a.ok(below.span < 0.01, `below the Turing point the mixture stays even (${below.span.toExponential(1)})`);
  a.ok(above.span > 0.5, `above it stripes form (span ${above.span.toFixed(2)})`);
  a.near(above.wavelength, info.wavelength, 0.4 * info.wavelength, `stripe wavelength ${above.wavelength.toFixed(1)} st (linear theory ${info.wavelength.toFixed(1)})`);

  const pk1 = createPeakonSim({ alpha: 1.5, period: 60, q: [10], p: [6], dtReq: 0.01 });
  for (let s = 0; s < 300 * pk1.sub; s++) pk1.step();
  a.near(pk1.q[0], 28, 0.01, 'a lone peakon of height 6 moves 18 st in 3 s');
  const two = createPeakonSim({ alpha: 1.5, period: null, q: [0, 12], p: [8, 2], dtReq: 0.01 });
  const h0 = two.p[0] + two.p[1];
  for (let s = 0; s < 600 * two.sub; s++) two.step();
  a.near(two.p[0] + two.p[1], h0, 1e-6, 'two peakons: the sum of the heights is conserved');
  a.ok(two.q[0] < two.q[1] && two.p[1] > 7.9 && two.p[0] < 2.1, `they have traded heights (${two.p[0].toFixed(2)}, ${two.p[1].toFixed(2)}) without crossing`);
}, { group: 'studio' });

registerSelfCheck('Wave 0.135: chains keep energy and momentum; clocks lock; maps, automaton and sandpile follow their rules', (a) => {
  const N = 64;
  const kick = Float64Array.from({ length: N }, (_, i) => 2 * Math.exp(-0.5 * ((i - 10) / 1.5) ** 2));
  for (const kind of ['toda', 'hertz']) {
    const sim = createChainSim({ N, kind, boundary: 'periodic', pre: kind === 'hertz' ? 0.2 : 0, vel0: kick });
    const e0 = sim.energy();
    const p0 = sim.momentum();
    sim.advance(60);
    a.near(sim.energy() / e0, 1, 2e-3, `${kind}: energy kept over 3000 steps`);
    a.near(sim.momentum(), p0, 1e-9 * Math.abs(p0) + 1e-9, `${kind}: momentum kept`);
  }
  // Toda: a stronger push makes a faster soliton / 더 세게 밀면 더 빠른 솔리톤
  const speed = (k) => {
    const sim = createChainSim({ N: 128, kind: 'toda', boundary: 'free', vel0: Float64Array.from({ length: 128 }, (_, i) => k * Math.exp(-0.5 * ((i - 10) / 1.2) ** 2)) });
    const f = new Float64Array(128);
    sim.advance(10);
    const x1 = argmax(sim.bondForce(f));
    sim.advance(30);
    return (argmax(sim.bondForce(f)) - x1) / 30;
  };
  const slow = speed(0.5);
  const fast = speed(4);
  a.ok(slow > 0.95 && fast > slow * 1.2, `soliton speed grows with its height (${slow.toFixed(2)} → ${fast.toFixed(2)} masses per unit)`);
  // Hertz, beads just touching, free end: the last bead leaves and nothing pulls it back / 맞닿은 구슬, 열린 끝
  const hz = createChainSim({ N: 24, kind: 'hertz', boundary: 'free', pre: 0, vel0: Float64Array.from({ length: 24 }, (_, i) => (i === 0 ? 1 : 0)) });
  hz.advance(120);
  a.ok(hz.vel[23] > 0.5 && hz.u[23] - hz.u[22] > 1, `the last bead flies off (v = ${hz.vel[23].toFixed(2)})`);

  const om = Float64Array.from({ length: 16 }, (_, i) => 2 * Math.PI * (1 + 0.02 * i));
  const lock = (K) => {
    const sim = createKuramotoChainSim({ N: 16, K, omega: om, boundary: 'free', dtReq: 0.01, theta0: new Float64Array(16) });
    for (let s = 0; s < 3000 * sim.sub; s++) sim.step();
    const r = sim.rates(new Float64Array(16));
    return Math.max(...r) - Math.min(...r);
  };
  a.ok(lock(8) < 1e-3, 'strong coupling: all clocks run at one rate');
  a.ok(lock(0) > 1.8, 'no coupling: each keeps its own');

  const cm = createCmlSim({ N: 4, r: 3.9, eps: 0, boundary: 'periodic', x0: [0.2, 0.4, 0.6, 0.8] });
  cm.step();
  a.near(cm.x[0], 3.9 * 0.2 * 0.8, 1e-12, 'uncoupled map = the logistic map');
  const cm2 = createCmlSim({ N: 3, r: 4, eps: 1, boundary: 'periodic', x0: [0.5, 0.25, 0.25] });
  cm2.step();
  a.near(cm2.x[0], 0.75, 1e-12, 'full coupling: a cell becomes the mean of its neighbours’ images');

  const r90 = createEcaSim({ N: 9, rule: 90, boundary: 'fixed', cells0: [0, 0, 0, 0, 1, 0, 0, 0, 0] });
  r90.step();
  a.equal(Array.from(r90.cells).join(''), '000101000', 'rule 90, step 1');
  r90.step();
  a.equal(Array.from(r90.cells).join(''), '001000100', 'rule 90, step 2');
  const r184 = createEcaSim({ N: 12, rule: 184, boundary: 'periodic', cells0: [1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0] });
  for (let s = 0; s < 20; s++) r184.step();
  a.equal(r184.cells.reduce((s, v) => s + v, 0), 6, 'rule 184 (traffic) keeps the number of cars');

  const os = createOsloSim({ N: 48, seed: 3 });
  os.warm(48 * 48);
  let mean = 0;
  for (let i = 0; i < 48; i++) mean += os.slopes[i];
  mean /= 48;
  a.ok(mean > 1.45 && mean < 1.95, `Oslo pile settles at its own slope (${mean.toFixed(2)}; theory ≈ 1.73)`);
  let biggest = 0;
  let small = 0;
  let count = 0;
  for (let k = 0; k < 40000; k++) {
    const before = os.busy;
    os.tick();
    if (before && !os.busy) { count++; biggest = Math.max(biggest, os.lastSize); if (os.lastSize <= 3) small++; }
  }
  a.ok(count > 100 && small > 0.3 * count && biggest > 48, `${count} avalanches: ${small} tiny, the largest ${biggest} topples`);
  const twin = () => { const q = createOsloSim({ N: 48, seed: 3 }); q.warm(48 * 48); return Array.from(q.slopes).join(); };
  a.equal(twin(), twin(), 'the same seed gives the same pile');
}, { group: 'studio' });

