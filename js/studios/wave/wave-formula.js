/**
 * Flexatone — studios/wave/wave-formula.js
 * The Wave Studio's equation as text: the general form of the chosen medium, and the "final" form with the
 * values of the document put in (c(x)² as a number when the medium is uniform, m², γ, ν, D, V(x) …).
 * Shown in the Equation toolbox (wave-panels.js), the same way the curve slots show their final function.
 * 웨이브 스튜디오 방정식 텍스트: 고른 매질의 일반식과, 문서 값을 넣은 최종식. 방정식 툴박스에 표시.
 *
 * Pure (no DOM). The numbers follow wave-engine.js exactly: c(x) = speed·lerp(cLo, cHi, y(x)), V(x) of
 * potentialProfile, Gray–Scott time τ = GS_TU_PER_SEC·t, model time = simSpeed × piece time.
 */

import { clamp, lerp } from '../../core/math-utils.js';
import { t } from '../../core/i18n.js';
import { registerSelfCheck } from '../../core/state.js';
import { evaluateCurveObjectY } from '../../modules/curve-engine.js';
import { fmtNum, sum, term } from '../../modules/curve-final-formula.js';
import { waveComposeLines } from './wave-compose.js';
import { GS_TU_PER_SEC, createDefaultWaveParams, createWavePreset, waveEdgeActive, isWaveSecondOrderEq, WAVE_EQS } from './wave-engine.js';

const MINUS = '−';

/** General form of each medium. / 매질별 일반식 */
export const WAVE_EQ_FORMULA = Object.freeze({
  wave: 'u_tt = c(x)²·(u_xx − D·u_xxxx) − γ·u_t',
  kg: 'u_tt = c(x)²·u_xx − m²·u − γ·u_t',
  sg: 'u_tt = c(x)²·u_xx − m²·sin u − γ·u_t',
  polar: 'ψ_tt = c(x)²·ψ_xx − 2iΩ·ψ_t − γ·ψ_t,  ψ = u + i·v  (u is heard)',
  schrod: 'i·ψ_t = −D·ψ_xx + V(x)·ψ,  field = |ψ|²',
  diffusion: 'u_t = ν·u_xx + G,  wall u(x₀, t) = A·cos 2πft',
  gs: 'u_τ = Du·u_xx − u·v² + F·(1 − u),  v_τ = Dv·v_xx + u·v² − (F + k)·v,  τ = 100·t',
  burgers: 'u_t + a·u·u_x = ν·u_xx',
  kdv: 'u_t + a·u·u_x + b·u_xxx = 0',
  fhn: 'v_t = D·v_xx + r·(v − v³/3 − w + I),  w_t = r·ε·(v + 0.7 − 0.8w)',
  fput: 'üᵢ = (uᵢ₊₁ − 2uᵢ + uᵢ₋₁) + α·[(uᵢ₊₁ − uᵢ)² − (uᵢ − uᵢ₋₁)²],  τ = rate·t',
  traffic: 'vᵢ ← min(vᵢ + 1, 5, gapᵢ);  with chance p: vᵢ ← max(vᵢ − 1, 0);  xᵢ ← xᵢ + vᵢ',
  phi4: 'u_tt = c(x)²·u_xx + ½m²·(u − u³) − γ·u_t',
  kirchhoff: 'u_tt = c(x)²·(1 + β·∫u_x² dx)·u_xx − γ·u_t',
  coupled: 'u_tt = c(x)²·u_xx − ½k²·(u − v) − γ·u_t,  v_tt = c(x)²·v_xx − ½k²·(v − u) − γ·v_t  (u is heard)',
  camassa: 'm_t + u·m_x + 2·m·u_x = 0,  m = u − α²·u_xx;  u = Σ pᵢ·e^(−|x − qᵢ|/α)',
  fisher: 'u_t = D·u_xx + r·u·(1 − u)',
  porous: 'u_t = D·(uᵐ)_xx',
  brus: 'u_τ = Du·u_xx + a − (b + 1)·u + u²v,  v_τ = Dv·v_xx + b·u − u²v,  τ = ρ·t',
  allen: 'u_τ = ε²·u_xx + u − u³,  τ = ρ·t',
  cahn: 'u_τ = ∂ₓₓ(u³ − u − ε²·u_xx),  τ = ρ·t',
  sh: 'u_τ = r·u − (1 + ℓ²∂ₓₓ)²·u − u³,  τ = ρ·t',
  ks: 'u_τ = −u·u_ξ − u_ξξ − u_ξξξξ,  ξ = x/ℓ,  τ = ρ·t',
  cgl: 'A_τ = A + (1 + ib)·A_ξξ − (1 + ic)·|A|²·A,  ξ = x/ℓ,  τ = ρ·t  (Re A is heard)',
  nls: 'i·ψ_t = −D·ψ_xx + V(x)·ψ − g·|ψ|²·ψ,  field = |ψ|²',
  dirac: 'i·ψ±_t = ∓i·c·ψ±_x + μ·ψ∓ + V(x)·ψ±,  field = |ψ₊|² + |ψ₋|²',
  toda: 'üᵢ = e^(uᵢ₋₁ − uᵢ) − e^(uᵢ − uᵢ₊₁),  τ = rate·t',
  hertz: 'üᵢ = (δ₀ + uᵢ₋₁ − uᵢ)₊^1.5 − (δ₀ + uᵢ − uᵢ₊₁)₊^1.5,  τ = rate·t',
  kuramoto: 'θ̇ᵢ = ωᵢ + K·[sin(θᵢ₊₁ − θᵢ) + sin(θᵢ₋₁ − θᵢ)]  (cos θ is heard)',
  cml: 'xᵢ ← (1 − ε)·f(xᵢ) + ε/2·[f(xᵢ₋₁) + f(xᵢ₊₁)],  f(x) = r·x·(1 − x)',
  eca: 'cᵢ ← bit (4·cᵢ₋₁ + 2·cᵢ + cᵢ₊₁) of the rule number',
  sandpile: 'zᵢ > zᵢᶜ:  zᵢ ← zᵢ − 2,  zᵢ±₁ ← zᵢ±₁ + 1,  zᵢᶜ ← 1 or 2 at random',
});

/** Lowest / highest wave speed of the medium, and whether it is the same everywhere. / 매질 파속의 범위 */
export function waveSpeedRange(p, n = 65) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const y = clamp(evaluateCurveObjectY(p.c, i / (n - 1), { raw: true }), 0, 1);
    const c = Math.max(0.05, p.speed * lerp(p.cLo, p.cHi, y));
    lo = Math.min(lo, c);
    hi = Math.max(hi, c);
  }
  return { lo, hi, uniform: hi - lo < 1e-6 * Math.max(1, hi) };
}

/** c(x)² as a coefficient (a number when uniform) + the line that defines c(x) otherwise. / c(x)² 계수 */
function speedSquared(p) {
  const r = waveSpeedRange(p);
  if (r.uniform) return { c2: r.lo * r.lo, sym: '', line: null };
  return { c2: 1, sym: 'c(x)²·', line: `c(x) = ${fmtNum(p.speed)}·(${sum([[p.cLo, ''], [p.cHi - p.cLo, 'y(x)']])}),  ${fmtNum(r.lo, 2)} … ${fmtNum(r.hi, 2)} st/s` };
}

/** Second-order field equation with numbers: lhs = Σ terms. / 2계 파동식 */
function secondOrder(p, field, extra) {
  const s = speedSquared(p);
  const lap = `${field}_xx`;
  const core = s.sym ? [[1, `${s.sym}${lap}`]] : [[s.c2, lap]];
  return { lead: `${field}_tt = ${sum([...core, ...extra])}`, c: s.line };
}

/**
 * The equation with the document's values. / 문서 값을 넣은 방정식
 * @param {object} p  normalized Wave document
 * @returns {string[]} lines
 */
export function waveFinalLines(p) {
  const out = mediumFinalLines(p);
  // composed: the lines above are the medium being edited; then how the media are joined / 합성: 위는 편집 중인 매질, 아래는 이음 방식
  const cmp = waveComposeLines(p, (eq) => t(`wave.eq.${eq}`));
  return cmp.length ? [...out, ...cmp] : out;
}

function mediumFinalLines(p) {
  const out = [];
  const gamma = Number(p.damping) || 0;
  const drv = (p.drivers || []).length;
  const src = drv ? [[1, 's(x, t)']] : [];
  switch (p.eq) {
    case 'wave': {
      const s = speedSquared(p);
      const D = Number(p.dispersion) || 0;
      const inner = D > 0 ? `(u_xx ${MINUS} ${term(D, 'u_xxxx')})` : 'u_xx';
      const lead = s.sym ? `${s.sym}${inner}` : D > 0 ? `${fmtNum(s.c2)}·${inner}` : term(s.c2, 'u_xx');
      out.push(`u_tt = ${sum([[1, lead], [-gamma, 'u_t'], ...src])}`);
      if (s.line) out.push(s.line);
      break;
    }
    case 'kg':
    case 'sg': {
      const m = Number(p.mass) || 0;
      const r = secondOrder(p, 'u', [[-m * m, p.eq === 'sg' ? 'sin u' : 'u'], [-gamma, 'u_t'], ...src]);
      out.push(r.lead);
      if (r.c) out.push(r.c);
      break;
    }
    case 'polar': {
      const om = Number(p.nl?.rot) || 0;
      const r = secondOrder(p, 'ψ', [[-2 * om, 'i·ψ_t'], [-gamma, 'ψ_t']]);
      out.push(r.lead);
      if (r.c) out.push(r.c);
      break;
    }
    case 'schrod': {
      const q = p.qm || {};
      const L = p.pHi - p.pLo;
      const pot = q.V === 'zero' ? null : 'V(x)·ψ';
      out.push(`i·ψ_t = ${sum([[-q.D, 'ψ_xx'], ...(pot ? [[1, pot]] : [])])}`);
      if (q.V === 'harmonic') out.push(`V(x) = ${term((q.omega * q.omega) / (4 * q.D), `(x ${MINUS} ${fmtNum(p.pLo + L / 2, 2)})²`)}`);
      else if (q.V === 'barrier') out.push(`V(x) = ${fmtNum(q.V0)} ${t('waveF.barrier', fmtNum(p.pLo + q.vx * L, 2), fmtNum(q.vw * L, 2))}`);
      else out.push(...potentialLines(p, q, L));
      break;
    }
    case 'nls':
    case 'dirac': {
      const q = p.qm || {};
      const L = p.pHi - p.pLo;
      const pot = q.V === 'zero' ? [] : [[1, 'V(x)·ψ']];
      if (p.eq === 'nls') out.push(`i·ψ_t = ${sum([[-q.D, 'ψ_xx'], ...pot, [-p.nls.g, '|ψ|²·ψ']])}${p.nls.bg > 0 ? `,  ψ₀ = ${fmtNum(p.nls.bg)} + …` : ''}`);
      else out.push(`i·ψ±_t = ${sum([[1, `∓${fmtNum(p.dirac.c)}·i·ψ±_x`], [p.dirac.mu, 'ψ∓'], ...(q.V === 'zero' ? [] : [[1, 'V(x)·ψ±']])])}`);
      out.push(...potentialLines(p, q, L));
      break;
    }
    case 'phi4': {
      const m = Number(p.mass) || 0;
      const r = secondOrder(p, 'u', [[0.5 * m * m, '(u − u³)'], [-gamma, 'u_t'], ...src]);
      out.push(r.lead);
      if (r.c) out.push(r.c);
      break;
    }
    case 'kirchhoff': {
      const s = speedSquared(p);
      const stretch = `(1 + ${term(p.kir.beta, '∫u_x² dx')})`;
      out.push(`u_tt = ${sum([[1, `${s.sym || `${fmtNum(s.c2)}·`}${stretch}·u_xx`], [-gamma, 'u_t'], ...src])}`);
      if (s.line) out.push(s.line);
      break;
    }
    case 'coupled': {
      const k2 = 0.5 * p.cp.k * p.cp.k;
      const r = secondOrder(p, 'u', [[-k2, '(u − v)'], [-gamma, 'u_t'], ...src]);
      out.push(r.lead);
      out.push(secondOrder(p, 'v', [[-k2, '(v − u)'], [-gamma, 'v_t']]).lead);
      if (r.c) out.push(r.c);
      break;
    }
    case 'camassa': out.push('m_t + u·m_x + 2·m·u_x = 0,  ' + `m = ${sum([[1, 'u'], [-p.cam.alpha * p.cam.alpha, 'u_xx']])}`, t('waveF.peakons', Math.max(1, (p.init || []).length), fmtNum(p.cam.alpha), fmtNum(p.cam.v))); break;
    case 'fisher': out.push(`u_t = ${sum([[p.fk.D, 'u_xx'], [p.fk.r, 'u·(1 − u)']])}`); break;
    case 'porous': out.push(`u_t = ${term(p.pm.D, `(u^${fmtNum(p.pm.m)})_xx`)}`); break;
    case 'brus': {
      const q = p.br;
      out.push(`u_τ = ${sum([[q.Du, 'u_xx'], [q.a, ''], [-(q.b + 1), 'u'], [1, 'u²v']])}`);
      out.push(`v_τ = ${sum([[q.Dv, 'v_xx'], [q.b, 'u'], [-1, 'u²v']])},  ${t('waveF.rate', fmtNum(q.rate))}`);
      break;
    }
    case 'allen': out.push(`u_τ = ${sum([[p.ps.eps * p.ps.eps, 'u_xx'], [1, 'u'], [-1, 'u³']])},  ${t('waveF.rate', fmtNum(p.ps.rate))}`); break;
    case 'cahn': out.push(`u_τ = ∂ₓₓ(${sum([[1, 'u³'], [-1, 'u'], [-p.ps.eps * p.ps.eps, 'u_xx']])}),  ${t('waveF.rate', fmtNum(p.ps.rate))}`); break;
    case 'sh': {
      const ell = p.sh.space / Math.PI;
      out.push(`u_τ = ${sum([[p.sh.r, 'u'], [-1, `(1 + ${term(ell * ell, '∂ₓₓ')})²·u`], [-1, 'u³']])},  ${t('waveF.rate', fmtNum(p.sh.rate))}`);
      break;
    }
    case 'ks': out.push(`u_τ = −u·u_ξ − u_ξξ − u_ξξξξ,  ξ = x/${fmtNum(p.ks.scale)},  ${t('waveF.rate', fmtNum(p.ks.rate))}`); break;
    case 'cgl': {
      const q = p.cgl;
      const cx = (v) => `(1 ${v < 0 ? MINUS : '+'} ${fmtNum(Math.abs(v))}i)`;
      out.push(`A_τ = A + ${cx(q.b)}·A_ξξ − ${cx(q.c)}·|A|²·A,  ξ = x/${fmtNum(q.scale)},  ${t('waveF.rate', fmtNum(q.rate))}`);
      break;
    }
    case 'toda': out.push(`üᵢ = e^(uᵢ₋₁ − uᵢ) − e^(uᵢ − uᵢ₊₁),  ${t('waveF.rate', fmtNum(p.td.rate))}`); break;
    case 'hertz': {
      const d0 = p.hc.pre > 0 ? `${fmtNum(p.hc.pre)} + ` : '';
      out.push(`üᵢ = (${d0}uᵢ₋₁ − uᵢ)₊^1.5 − (${d0}uᵢ − uᵢ₊₁)₊^1.5,  ${t('waveF.rate', fmtNum(p.hc.rate))}`);
      break;
    }
    case 'kuramoto': {
      const q = p.ku;
      out.push(`θ̇ᵢ = ωᵢ + ${term(q.K, '[sin(θᵢ₊₁ − θᵢ) + sin(θᵢ₋₁ − θᵢ)]')}`);
      out.push(`ωᵢ/2π = ${sum([[q.w0, ''], [q.grad, '(xᵢ − ½)'], [q.spread, 'ξᵢ']])} Hz`);
      break;
    }
    case 'cml': out.push(`xᵢ ← ${sum([[1 - p.cm.eps, 'f(xᵢ)'], [p.cm.eps / 2, '[f(xᵢ₋₁) + f(xᵢ₊₁)]']])},  f(x) = ${term(p.cm.r, 'x·(1 − x)')},  ${t('waveF.rate', fmtNum(p.cm.rate))}`); break;
    case 'eca': out.push(`cᵢ ← ${t('wave.ca.note', p.ca.rule, p.ca.rule.toString(2).padStart(8, '0'))},  ${t('waveF.rate', fmtNum(p.ca.rate))}`); break;
    case 'sandpile': out.push('zᵢ > zᵢᶜ:  zᵢ ← zᵢ − 2,  zᵢ±₁ ← zᵢ±₁ + 1', t('waveF.oslo', fmtNum(p.sp.rate))); break;
    case 'diffusion': {
      const d = p.dif || {};
      out.push(`u_t = ${sum([[d.nu, 'u_xx'], [d.force, '']])}`);
      if (d.wallAmp > 0 && (p.boundary === 'fixed' || p.boundary === 'absorbing')) out.push(`u(${fmtNum(p.pLo)}, t) = ${term(d.wallAmp, `cos(${fmtNum(2 * d.wallHz)}πt)`)}`);
      break;
    }
    case 'gs': {
      const g = p.gs || {};
      out.push(`u_τ = ${sum([[g.Du, 'u_xx'], [-1, 'u·v²'], [g.F, ''], [-g.F, 'u']])}`);
      out.push(`v_τ = ${sum([[g.Dv, 'v_xx'], [1, 'u·v²'], [-(g.F + g.k), 'v'], ...src])},  τ = ${GS_TU_PER_SEC}·t`);
      break;
    }
    case 'burgers': out.push(`u_t + ${term(p.nl.adv, 'u·u_x')} = ${term(p.nl.nu, 'u_xx')}`); break;
    case 'kdv': out.push(`${sum([[1, 'u_t'], [p.nl.adv, 'u·u_x'], [p.nl.disp, 'u_xxx']])} = 0`); break;
    case 'fhn': {
      const e = p.ex || {};
      out.push(`v_t = ${sum([[e.D, 'v_xx'], [e.rate, `(${sum([[1, 'v − v³/3 − w'], [e.cur, '']])})`]])}`);
      out.push(`w_t = ${term(e.rate * e.eps, `(v + 0.7 ${MINUS} 0.8w)`)}`);
      break;
    }
    case 'fput': {
      const f = p.fp || {};
      out.push(`üᵢ = (uᵢ₊₁ − 2uᵢ + uᵢ₋₁) + ${term(f.alpha, '[(uᵢ₊₁ − uᵢ)² − (uᵢ − uᵢ₋₁)²]')},  τ = ${fmtNum(f.rate)}·t`);
      break;
    }
    case 'traffic': {
      const r = p.tr || {};
      out.push(`vᵢ ← min(vᵢ + 1, 5, gapᵢ);  ${t('waveF.chance', fmtNum(r.brake))}: vᵢ ← max(vᵢ − 1, 0);  xᵢ ← xᵢ + vᵢ`);
      out.push(t('waveF.traffic', fmtNum(r.density), fmtNum(r.rate)));
      break;
    }
    default: break;
  }
  if (isWaveSecondOrderEq(p.eq) && p.pump && p.pump.depth > 0) out.push(t('waveF.pump', fmtNum(p.pump.depth), fmtNum(2 * p.pump.hz))); // parametric pump / 매개 펌프
  if (drv && (isWaveSecondOrderEq(p.eq) || p.eq === 'gs')) {
    const moving = p.drivers.filter((d) => d.vel).length;
    out.push(t('waveF.sources', drv) + (moving ? ` (${t('waveF.moving', moving)})` : ''));
  }
  const sim = Number(p.simSpeed) || 1;
  if (waveEdgeActive(p)) out.push(t('waveF.range', edgeText(p, 'lo'), edgeText(p, 'hi'))); // range over time / 시간에 따른 음역
  out.push(`x ∈ [${fmtNum(p.pLo)}, ${fmtNum(p.pHi)}] st,  ${t(`wave.boundary.${p.boundary}`)}${Math.abs(sim - 1) > 1e-9 ? `,  t = ${fmtNum(sim)} × ${t('waveF.pieceTime')}` : ''}`);
  return out;
}

/** V(x) of the new potentials (lattice, tilted lattice, double well) and the older ones, for NLS / Dirac. / 퍼텐셜 식 */
function potentialLines(p, q, L) {
  const mid = fmtNum(p.pLo + L / 2, 2);
  if (q.V === 'harmonic') return [`V(x) = ${term((q.omega * q.omega) / (4 * q.D), `(x ${MINUS} ${mid})²`)}`];
  if (q.V === 'barrier') return [`V(x) = ${fmtNum(q.V0)} ${t('waveF.barrier', fmtNum(p.pLo + q.vx * L, 2), fmtNum(q.vw * L, 2))}`];
  if (q.V === 'curve') return [`V(x) = ${term(q.V0, 'y(x)')}`];
  if (q.V === 'lattice' || q.V === 'bloch') return [`V(x) = ${sum([[q.V0, `sin²(π(x ${MINUS} ${mid})/${fmtNum(q.a)})`], ...(q.V === 'bloch' ? [[q.F, `(x ${MINUS} ${mid})`]] : [])])}`];
  if (q.V === 'double') return [`V(x) = ${term(q.V0, `(((x ${MINUS} ${fmtNum(p.pLo + q.vx * L, 2)})/${fmtNum(q.vw * L, 2)})² ${MINUS} 1)²`)}`];
  return [];
}

/** One edge of a moving range as text: base pitch + envelope + shake. / 움직이는 음역의 가장자리 하나 */
function edgeText(p, k) {
  const e = p.edge;
  const tied = k === 'hi' && e.link !== 'off';
  const mod = tied ? e.lo : e[k];
  const sign = tied && e.link === 'mirror' ? MINUS : '+';
  const parts = [fmtNum(k === 'lo' ? p.pLo : p.pHi)];
  if (mod.env !== 'off' && mod.pts.some((q) => q.d !== 0)) parts.push(`${sign} ${t('waveF.envelope')}(t)`);
  if (mod.shake !== 'off' && mod.depth > 0) parts.push(`${sign} ${fmtNum(mod.depth)}·${t(`wave.edge.shake.${mod.shake}`)}(${fmtNum(mod.rate)} Hz)`);
  return parts.join(' ');
}

registerSelfCheck('Wave: the final equation puts the document values in', (a) => {
  const d = createDefaultWaveParams(); // uniform medium 12·lerp(0.5, 1.5, 0.5) = 12 st/s / 균일 매질
  a.equal(waveFinalLines(d)[0], 'u_tt = 144·u_xx', 'plain wave, c = 12');
  a.equal(waveFinalLines({ ...d, damping: 0.5, dispersion: 0.25 })[0], 'u_tt = 144·(u_xx − 0.25·u_xxxx) − 0.5·u_t', 'dispersion and damping');
  a.equal(waveFinalLines({ ...d, eq: 'sg', mass: 4 })[0], 'u_tt = 144·u_xx − 16·sin u', 'sine-Gordon m² = 16');
  const med = createWavePreset('medium');
  const ls = waveFinalLines(med);
  a.ok(ls[0].startsWith('u_tt = c(x)²·u_xx') && ls[1].startsWith('c(x) = '), `a varying medium keeps c(x) and defines it: ${ls.slice(0, 2).join(' | ')}`);
  a.equal(waveFinalLines({ ...d, eq: 'gs' })[0], 'u_τ = 0.036·u_xx − u·v² + 0.03 − 0.03·u', 'Gray–Scott u');
  a.equal(waveFinalLines({ ...d, eq: 'kdv' })[0], 'u_t + 12·u·u_x + 4·u_xxx = 0', 'KdV');
  for (const eq of Object.keys(WAVE_EQ_FORMULA)) a.ok(waveFinalLines({ ...d, eq }).length >= 2, `${eq} has a final form`);
  a.equal(Object.keys(WAVE_EQ_FORMULA).slice().sort().join(), WAVE_EQS.slice().sort().join(), 'every equation has a general form');
  a.equal(waveFinalLines({ ...d, eq: 'phi4', mass: 4 })[0], 'u_tt = 144·u_xx + 8·(u − u³)', 'φ⁴: ½m² = 8');
  a.equal(waveFinalLines({ ...d, eq: 'fisher' })[0], 'u_t = 2·u_xx + 2·u·(1 − u)', 'Fisher–KPP');
  a.equal(waveFinalLines({ ...d, eq: 'nls' })[0], 'i·ψ_t = −2·ψ_xx − 1.5·|ψ|²·ψ', 'NLS');
  a.ok(waveFinalLines({ ...d, pump: { depth: 0.3, hz: 0.8 } }).some((l) => l.includes('0.3·sin(1.6πt)')), 'the pump is written out');
  a.ok(waveFinalLines({ ...d, eq: 'schrod', qm: { ...d.qm, V: 'bloch' } })[1].startsWith('V(x) = 1.6·sin²('), 'tilted lattice potential');
});
