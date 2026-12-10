/**
 * Flexatone — studios/wave/wave-compose-checks.js
 * Self-checks of composing media (0.136); imported by wave-studio.js for its side effect only.
 * 매질 합성(0.136)의 자가진단 (wave-studio.js가 부수 효과로 import).
 */

import { registerSelfCheck } from '../../core/state.js';
import { createDefaultWaveParams, createWavePreset, sanitizeWaveParams, simulateWave, waveSignature, createWaveInit } from './wave-engine.js';
import {
  createWaveLink, addWaveMedium, selectWaveMedium, removeWaveMedium, waveComposeActive, waveMediumEqs, waveLinkMask,
  waveFeedOk, waveTermsOk, pickWaveMedium, WAVE_COMPOSE_MAX,
} from './wave-compose.js';

const SHORT = { length: 3, bakeRate: 50, Nx: 96 };
const doc = (over = {}) => sanitizeWaveParams({ ...createDefaultWaveParams(), ...SHORT, ...over });
/** A document with base `a` and one more medium `b` joined by `link`. / 바탕 a + 매질 b */
const pair = (a, b, link) => doc({ ...a, compose: { on: true, slot: 0, media: [null, b], links: [null, createWaveLink(link)] } });
const maxDiff = (x, y) => { let d = 0; for (let j = 0; j < x.length; j++) d = Math.max(d, Math.abs(x[j] - y[j])); return d; };
const pulse = (over = {}) => createWaveInit('gauss', { x: 0.5, width: 2, amp: 1, ...over });

registerSelfCheck('Wave 0.136: a document without composition is baked exactly as before; editing swaps media losslessly', (a) => {
  const p = doc();
  a.ok(!waveComposeActive(p) && p.compose.media.length === 1, 'default: one medium, composition off');
  const plain = simulateWave(p);
  const d = JSON.parse(JSON.stringify(p));
  addWaveMedium(d, { op: 'add' });
  d.eq = 'kg';
  const two = sanitizeWaveParams(d);
  a.equal(two.compose.slot, 1, 'the new medium is the one being edited');
  a.equal(waveMediumEqs(two).join(','), 'wave,kg', 'media in order');
  a.ok(waveSignature(two) !== waveSignature(p), 'the signature sees the second medium');
  const off = sanitizeWaveParams({ ...two, compose: { ...two.compose, on: false } });
  a.ok(!waveComposeActive(off) && simulateWave(off).eq === 'kg', 'switched off: only the medium being edited is baked (solo)');
  const back = JSON.parse(JSON.stringify(two));
  selectWaveMedium(back, 0);
  const b0 = sanitizeWaveParams(back);
  a.equal(b0.eq, 'wave', 'selecting A puts its equation back');
  a.equal(JSON.stringify(pickWaveMedium(b0)), JSON.stringify(pickWaveMedium(p)), 'A comes back unchanged');
  a.ok(maxDiff(simulateWave(b0).U, simulateWave(two).U) === 0, 'the bake does not depend on which medium is being edited');
  removeWaveMedium(back, 1);
  const one = sanitizeWaveParams(back);
  a.equal(one.compose.media.length, 1, 'removed');
  a.ok(maxDiff(simulateWave(one).U, plain.U) === 0, 'and the bake is the old one, bit for bit');
  const full = JSON.parse(JSON.stringify(p));
  for (let i = 0; i < 6; i++) addWaveMedium(full);
  a.equal(sanitizeWaveParams(full).compose.media.length, WAVE_COMPOSE_MAX, `at most ${WAVE_COMPOSE_MAX} media`);
}, { group: 'studio' });

registerSelfCheck('Wave 0.136: field algebra — add, multiply, replace, warp; a region keeps the outside untouched', (a) => {
  const A = { eq: 'wave', init: [pulse({ x: 0.3 })] };
  const B = { eq: 'diffusion', init: [pulse({ x: 0.7, width: 3 })], drivers: [] };
  const base = simulateWave(doc(A));
  const other = simulateWave(doc(B));
  const k = base.uMax / other.uMax;
  const sum = simulateWave(pair(A, B, { op: 'add', amount: 1 }));
  let err = 0;
  for (let j = 0; j < sum.U.length; j++) err = Math.max(err, Math.abs(sum.U[j] - (base.U[j] + k * other.U[j])));
  a.ok(err < 1e-5, `add = A + (level-matched) B (max error ${err.toExponential(1)})`);
  const zero = simulateWave(pair(A, B, { op: 'add', amount: 0 }));
  a.ok(maxDiff(zero.U, base.U) === 0, 'amount 0 leaves A as it is');
  const rep = simulateWave(pair(A, B, { op: 'replace', amount: 1 }));
  let e2 = 0;
  for (let j = 0; j < rep.U.length; j++) e2 = Math.max(e2, Math.abs(rep.U[j] - k * other.U[j]));
  a.ok(e2 < 1e-5, 'replace at amount 1 = B alone');
  const mul = simulateWave(pair(A, B, { op: 'mul', amount: 1 }));
  let e3 = 0;
  for (let j = 0; j < mul.U.length; j++) e3 = Math.max(e3, Math.abs(mul.U[j] - (base.U[j] * other.U[j]) / other.uMax));
  a.ok(e3 < 1e-5, 'multiply = A × B / max B');
  // region: upper half only, hard edges / 영역: 위쪽 절반만
  const reg = simulateWave(pair(A, B, { op: 'replace', amount: 1, where: 'region', x0: 0.5, x1: 1, t0: 0, t1: 1, fx: 0 }));
  const N = reg.N;
  let out = 0;
  let inside = 0;
  for (let f = 0; f < reg.frames; f++) for (let i = 0; i < N; i++) {
    const j = f * N + i;
    if (i < N / 2 - 1) out = Math.max(out, Math.abs(reg.U[j] - base.U[j]));
    else if (i > N / 2) inside = Math.max(inside, Math.abs(reg.U[j] - k * other.U[j]));
  }
  a.ok(out === 0 && inside < 1e-5, 'outside the region A is untouched, inside it is B');
  const m = waveLinkMask(createWaveLink({ where: 'region', x0: 0.25, x1: 0.75, t0: 0.5, t1: 1, fx: 6, ft: 1 }), 97, 151, 36, 96, 3);
  a.ok(Math.abs(m.wx[24] - 0.5) < 0.02 && m.wx[48] === 1 && m.wx[0] === 0, 'feather: half weight on the edge, 1 inside, 0 far outside');
  a.ok(m.wt[150] === 1 && m.wt[0] === 0 && Math.abs(m.wt[75] - 0.5) < 0.02 && m.f0 === 75, 'an edge on the border of the plane is open; the region starts at its frame');
  // warp along pitch: a constant field B shifts A by amount·12 st / 상수 장으로 휘면 A가 통째로 이동
  const flat = { eq: 'diffusion', boundary: 'free', init: [createWaveInit('box', { x: 0.5, width: 24, amp: 1 })], drivers: [], dif: { nu: 0.05, wallHz: 1, wallAmp: 0, force: 0 } };
  const wd = pair({ ...A, pLo: 36, pHi: 84 }, flat, { op: 'warpX', amount: 0.5 });
  const w = simulateWave(wd);
  const b2 = simulateWave(sanitizeWaveParams({ ...wd, compose: undefined }));
  const sh = Math.round(6 / w.dp);
  const mid = Math.round(0.3 * (w.N - 1));
  a.ok(Math.abs(w.U[mid - sh] - b2.U[mid]) < 0.02, `warp x: the pulse moved ${sh} bins down (reads ${sh} bins up)`);
}, { group: 'studio' });

registerSelfCheck('Wave 0.136: term composition — one string, two equations; the border reflects', (a) => {
  a.ok(waveTermsOk('wave', 'kg') && waveTermsOk('sg', 'phi4') && !waveTermsOk('wave', 'schrod') && !waveTermsOk('diffusion', 'wave'), 'which media can share one simulation');
  const A = { eq: 'wave', boundary: 'absorbing', Nx: 192, length: 4, init: [pulse({ x: 0.25, width: 1.5, velocity: 1 })] };
  const heavy = { eq: 'kg', mass: 30, boundary: 'absorbing', init: [], drivers: [] };
  const free = simulateWave(doc(A));
  const wall = simulateWave(pair(A, heavy, { op: 'terms', amount: 1, where: 'region', x0: 0.5, x1: 1, fx: 0 }));
  a.equal(wall.parts[0].how, 'terms', 'baked as one simulation');
  const energyIn = (b, lo, hi, sec) => { let e = 0; const f = Math.round(sec * b.rate); for (let i = Math.round(lo * (b.N - 1)); i <= Math.round(hi * (b.N - 1)); i++) e += b.U[f * b.N + i] ** 2; return e; };
  // by t = 3 s the pulse (12 st/s) is far past the border at 30 st; with the heavy half it is back below
  const through = energyIn(free, 0.55, 1, 2.6);
  const blocked = energyIn(wall, 0.55, 1, 2.6);
  const thrown = energyIn(wall, 0, 0.45, 2.6);
  a.ok(through > 0.1 && blocked < 0.05 * through, `the heavy half lets almost nothing in (${(blocked / through).toExponential(1)} of the free pulse)`);
  a.ok(thrown > 0.5 * through, 'the pulse is thrown back into the light half');
  // amount 1 everywhere = the other medium itself (same speed, no own mass) / 전체에 양 1 = 그 매질 자체
  const B = { eq: 'kg', mass: 5, init: [], drivers: [] };
  const mixed = simulateWave(pair({ eq: 'wave', init: [pulse()] }, B, { op: 'terms', amount: 1 }));
  const pure = simulateWave(doc({ eq: 'kg', mass: 5, init: [pulse()] }));
  a.ok(maxDiff(mixed.U, pure.U) < 2e-3, `wave ⊕ 1·KG = KG (max difference ${maxDiff(mixed.U, pure.U).toExponential(1)})`);
  const not = simulateWave(pair({ eq: 'wave', init: [pulse()] }, { eq: 'diffusion', init: [], drivers: [] }, { op: 'terms', amount: 1 }));
  a.ok(not.parts[0].how === 'skipped' && maxDiff(not.U, simulateWave(doc({ eq: 'wave', init: [pulse()] })).U) === 0, 'media that cannot share a simulation are left out');
}, { group: 'studio' });

registerSelfCheck('Wave 0.136: cascade — the result so far as speed, potential, source and starting state', (a) => {
  a.ok(waveFeedOk('wave', 'speed') && !waveFeedOk('diffusion', 'speed') && waveFeedOk('schrod', 'potential') && waveFeedOk('burgers', 'source') && waveFeedOk('eca', 'state'), 'which medium takes which feed');
  const still = { eq: 'diffusion', boundary: 'free', init: [createWaveInit('box', { x: 0.5, width: 60, amp: 1 })], drivers: [], dif: { nu: 0.05, wallHz: 1, wallAmp: 0, force: 0 } };
  const B = { eq: 'wave', boundary: 'absorbing', init: [pulse({ x: 0.2, width: 1.5, velocity: 1 })], drivers: [] };
  const front = (b) => { const f = Math.round(1.5 * b.rate); let best = 0; for (let i = 1; i < b.N; i++) if (Math.abs(b.U[f * b.N + i]) > Math.abs(b.U[f * b.N + best])) best = i; return best * b.dp; };
  const plain = front(simulateWave(doc(B)));
  const fast = front(simulateWave(pair(still, B, { op: 'replace', amount: 1, feed: 'speed', feedAmt: 1 })));
  // a constant field of level 1 at feed 1 doubles c² → the pulse travels √2 times as far / c²가 2배 → √2배 멀리
  a.ok(Math.abs((fast - 12) / (plain - 12) - Math.SQRT2) < 0.08, `speed feed: ${(fast - 12).toFixed(1)} st against ${(plain - 12).toFixed(1)} st (ratio √2)`);
  // source: a silent string is set in motion by the field / 원천: 가만히 있던 현이 장에 떠밀려 움직임
  const quiet = { eq: 'wave', init: [], drivers: [] };
  const driven = simulateWave(pair({ eq: 'wave', init: [pulse()] }, quiet, { op: 'replace', amount: 1, feed: 'source', feedAmt: 1 }));
  const dead = simulateWave(pair({ eq: 'wave', init: [pulse()] }, quiet, { op: 'replace', amount: 1, feed: 'none' }));
  a.ok(driven.uMax > 1e-3 && dead.uMax < 1e-9, 'source feed moves a silent string; without it nothing sounds');
  // potential on Schrödinger keeps the norm / 슈뢰딩거의 퍼텐셜 먹임은 노름 보존
  const q = { eq: 'schrod', boundary: 'fixed', init: [pulse({ width: 3 })], drivers: [] };
  const qs = simulateWave(pair({ eq: 'wave', init: [pulse({ x: 0.3 })] }, q, { op: 'replace', amount: 1, feed: 'potential', feedAmt: 1 }));
  const q0 = simulateWave(doc(q));
  const norm = (b, f) => { let s = 0; for (let i = 0; i < b.N; i++) s += b.U[f * b.N + i]; return s; };
  a.ok(Math.abs(norm(qs, qs.frames - 1) / norm(qs, 0) - 1) < 0.02, 'potential feed keeps the probability');
  a.ok(maxDiff(qs.U, Float32Array.from(q0.U, (x) => (x * qs.uMax) / q0.uMax)) > 1e-3 * qs.uMax, 'and changes where the packet goes');
  // state: B starts at t0 from the shape A has there; before t0 the result is A / 상태: t0에 A의 모양에서 시작
  const A = { eq: 'wave', init: [pulse({ x: 0.4, width: 4 })] };
  const melt = { eq: 'diffusion', boundary: 'free', init: [], drivers: [], dif: { nu: 2, wallHz: 1, wallAmp: 0, force: 0 } };
  const base = simulateWave(doc(A));
  const h = simulateWave(pair(A, melt, { op: 'replace', amount: 1, feed: 'state', feedAmt: 1, where: 'region', x0: 0, x1: 1, t0: 0.5, t1: 1, ft: 0 }));
  const f0 = Math.round(0.5 * (h.frames - 1));
  let before = 0;
  let join = 0;
  for (let i = 0; i < h.N; i++) {
    before = Math.max(before, Math.abs(h.U[(f0 - 1) * h.N + i] - base.U[(f0 - 1) * h.N + i]));
    join = Math.max(join, Math.abs(h.U[f0 * h.N + i] - base.U[f0 * h.N + i]));
  }
  a.ok(before === 0, 'before the hand-over the result is A');
  a.ok(join < 0.02 * base.uMax, `at the hand-over B has exactly the shape of A (difference ${join.toExponential(1)})`);
}, { group: 'studio' });

registerSelfCheck('Wave 0.136: the composed presets bake finite and are deterministic', (a) => {
  for (const id of ['twoLands', 'breathing', 'handover', 'comb']) {
    const p = sanitizeWaveParams({ ...createWavePreset(id), length: 4, bakeRate: 50 });
    a.ok(waveComposeActive(p), `${id}: composed`);
    const b = simulateWave(p);
    a.ok(b.finite && b.uMax > 1e-6 && b.U.every((v) => Number.isFinite(v)), `${id}: finite and sounding (${b.ms.toFixed(0)} ms)`);
    a.ok(maxDiff(simulateWave(p).U, b.U) === 0, `${id}: same bake twice`);
  }
}, { group: 'studio' });
