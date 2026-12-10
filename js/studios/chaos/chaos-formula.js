/**
 * Flexatone — studios/chaos/chaos-formula.js
 * The Chaos system's equation with the document's values put in — shared by the "Final function" box of the
 * System toolbox (chaos-panels.js) and the "Now sounding" window on the monitor (chaos-canvases.js), where a
 * swept parameter shows its value at the playhead.
 * 카오스 방정식에 문서 값을 넣은 최종식 — 시스템 툴박스의 최종 함수 칸과 모니터의 "지금 지나가는 함수" 창이 함께 씀.
 */

import { fillEquation, fmtNum, fac } from '../../modules/curve-final-formula.js';
import { registerSelfCheck } from '../../core/state.js';
import { getChaosSystem } from './chaos-engine.js';
import { fillChaosUserEquation } from './chaos-user.js';

/** Parameter id → symbol in the written equation. / 매개변수 id → 방정식 기호 */
export const CHAOS_SYM = Object.freeze({ sigma: 'σ', rho: 'ρ', beta: 'β', delta: 'δ', alpha: 'α', gamma: 'γ', omega: 'ω', t0: 't₀', speed: 'v', mu: 'μ', amp: 'A', Omega: 'Ω', width: 'Δω', m0: 'm₀', m1: 'm₁', w0: 'ω₀', idc: 'I₀', iac: 'I₁', damp: 'β', B0: 'B₀', cur: 'I', eps: 'ε', kc: 'k', mud: 'μ', load: 'N₂', soft: 'ε', pump: 'A', mod: 'm' });
export const chaosSymOf = (id) => CHAOS_SYM[id] || id;

const num = (x, fallback = 0) => (Number.isFinite(Number(x)) ? Number(x) : fallback);

/**
 * The equation of `sys` with the values of document `d`. A swept parameter shows its range [from → to], a parameter
 * with an envelope the range it covers [lo … hi] (given `ranges`), or — given `now` — the value at the playhead.
 * `now` = a number (the swept parameter) or { paramId: value } for every moving parameter.
 * 문서 값을 넣은 방정식. 스윕은 [from → to], 엔벨로프는 지나가는 범위 [lo … hi], now가 있으면 그 순간 값.
 */
export function chaosFinalEquation(sys, d, { now = null, ranges = null } = {}) {
  if (!sys?.equation) return '';
  const pairs = (sys.params || []).map((p) => {
    const env = !!d?.env?.[p.id]?.on;
    const sw = !env && d?.sweep?.on && d.sweep.param === p.id;
    const cur = now !== null && typeof now === 'object' ? now[p.id] : (sw ? now : null);
    if ((env || sw) && Number.isFinite(cur)) return { sym: chaosSymOf(p.id), text: fac(Number(Number(cur).toFixed(4))) };
    if (sw) return { sym: chaosSymOf(p.id), text: `[${fmtNum(num(d.sweep.from), 4)} → ${fmtNum(num(d.sweep.to), 4)}]` };
    const r = env ? ranges?.[p.id] : null;
    if (env) return { sym: chaosSymOf(p.id), text: r ? `[${fmtNum(r[0], 4)} … ${fmtNum(r[1], 4)}]` : '[~]' };
    return { sym: chaosSymOf(p.id), text: fac(Number(num(d?.params?.[p.id], p.default).toFixed(4))) };
  });
  if (sys.user && sys.userDef) {
    // user system: the values go into the typed equations, letter by letter / 사용자 시스템: 입력한 식에 글자별로 값
    const text = new Map((sys.params || []).map((p, i) => [p.id, pairs[i].text]));
    return fillChaosUserEquation(sys.userDef, (name) => text.get(name) ?? null);
  }
  return fillEquation(sys.equation, pairs);
}

/** The parts of a system written as "a,   b,   c" (three spaces), one function per part. / 식 부분들 */
export const chaosEquationParts = (text) => String(text || '').split(/,\s{2,}/).map((s) => s.trim()).filter(Boolean);

registerSelfCheck('Chaos final equation: sweep range in the toolbox, value at the playhead in the monitor window', (a) => {
  const sys = getChaosSystem('lorenz');
  const d = { params: {}, sweep: { on: true, param: 'rho', from: 10, to: 30 } };
  a.equal(chaosEquationParts(chaosFinalEquation(sys, d)).length, 3, 'three parts, one per row');
  a.ok(chaosFinalEquation(sys, d).includes('[10 → 30]'), 'the toolbox shows the swept range');
  a.ok(chaosFinalEquation(sys, d, { now: 21.5 }).includes('21.5'), 'the monitor shows the value at the playhead');
  const e = { params: {}, sweep: { on: true, param: 'rho', from: 10, to: 30 }, env: { rho: { on: true }, sigma: { on: true } } };
  a.ok(!chaosFinalEquation(sys, e).includes('[10 → 30]') && chaosFinalEquation(sys, e, { ranges: { rho: [12, 40] } }).includes('[12 … 40]'), 'an envelope replaces the sweep of its parameter and shows the range it covers');
  a.ok(chaosFinalEquation(sys, e, { now: { rho: 33.25, sigma: 7.5 } }).includes('33.25') && chaosFinalEquation(sys, e, { now: { rho: 33.25, sigma: 7.5 } }).includes('7.5'), 'every moving parameter shows its value at the playhead');
}, { group: 'studio' });
