/**
 * Flexatone — studios/cloud/cloud-formula.js
 * The Cloud Studio's model as text: the function the whole cloud is, and each quantity in it (pitch law first,
 * then band, grain times, glide, length, level, envelope, sound, third axis) — the general form, and the "final"
 * form with the values of the document put in. A setting that follows a time curve shows as sym(t), with the
 * curve's own final function below. Shown in the "Function" toolbox (cloud-panels.js).
 * 클라우드 스튜디오 모델의 텍스트: 구름 전체가 이루는 함수와 그 안의 각 양 (음고 법칙부터, 띠 · 그레인 시각 · 글라이드 ·
 * 길이 · 레벨 · 엔벨로프 · 소리 · 세 번째 축) — 일반식과 문서 값을 넣은 최종식. 시간 곡선을 따르는 설정은 sym(t)로 쓰고
 * 그 곡선의 최종 함수를 아래에 적음. "함수" 툴박스에 표시.
 *
 * Pure (no DOM). The text follows generateCloudEvents (cloud-engine.js) line for line; the random seed is left out
 * (U, N, E stand for fresh draws). / 순수 모듈. generateCloudEvents의 계산을 그대로 옮김; 시드는 제외 (U, N, E = 새로 뽑는 값).
 */

import { t } from '../../core/i18n.js';
import { fmtNum, sum, finalCurveLines } from '../../modules/curve-final-formula.js';
import { timbreSpecMode } from '../../modules/timbre-spec.js';
import { ISING_ROWS } from './cloud-models.js';
import { EXTRA_CURVES, PINK_ROWS, SIEVE_GRIDS, BURST_MAX, buildSieveSet, curveTable, getCurve, storedCurve } from './cloud-engine.js';

const MINUS = '−';
const UNBOUNDED = ['gauss', 'cauchy', 'logistic', 'levy'];
/** The standard draw of each law without memory. / 기억 없는 법칙의 표준 표본 */
const STD = Object.freeze({
  uniform: 'U(−1, 1)',
  gauss: 'N(0, 1)',
  cauchy: 'tan(π·(U − ½))',
  logistic: 'ln(U / (1 − U))',
  levy: 'S_α',
});

/** General form of each pitch law (c = centre, w = scale of the band at the grain's time). / 음고 법칙의 일반식 */
export const CLOUD_LAW_FORMULA = Object.freeze({
  uniform: 'p₀ = c + w·U(−1, 1)',
  gauss: 'p₀ = c + w·N(0, 1)        density ∝ e^(−(p − c)² / 2w²)',
  cauchy: 'p₀ = c + w·tan(π·(U − ½))        density ∝ 1 / (1 + ((p − c) / w)²)',
  logistic: 'p₀ = c + w·ln(U / (1 − U))        density ∝ sech²((p − c) / 2w)',
  levy: 'p₀ = c + w·S_α        S_α = symmetric α-stable (α = 2 Gaussian, α = 1 Cauchy)',
  brownian: 'pₙ = R(pₙ₋₁ + δ + σ·N(0, 1))        R = reflection into c − w … c + w',
  markov: 'pₙ = R(pₙ₋₁ + mₙ·h),  mₙ ∈ {−1, 0, +1},  P(mₙ = mₙ₋₁) = q',
  ising: 'p₀ = c − w + 2w·(r + U) / R,  r = a cell that is on at t in an Ising lattice (R rows, share ρ on, temperature θ)',
  ou: 'pₙ = R(pₙ₋₁ + κ·(c − pₙ₋₁) + σ·N(0, 1))        R = reflection into c − w … c + w',
  pink: 'p₀ = c + w·ξₙ,  ξ = 1/f sequence (Voss–McCartney), −1 … 1',
  custom: 'p₀ = c − w + 2w·F⁻¹(U),  F(x) = ∫₀ˣ ρ / ∫₀¹ ρ,  ρ = the drawn density',
});

const num = (v, d = 3) => fmtNum(Number(v), d);
const withUnit = (v, u) => (u ? `${v} ${u}` : v);

/**
 * Reader of the document's values: `v(sym, key)` gives the number as text, or `sym(t)` when a time curve moves it —
 * the definition of that curve is then collected once (defs). key = one of the six curves, a mask line, or a number
 * of EXTRA_CURVES. / 문서 값 읽기: 숫자 텍스트, 또는 시간 곡선이 움직이면 sym(t) (곡선 정의는 defs에 한 번)
 */
function reader(p) {
  const defs = [];
  const seen = new Set();
  const curveOf = (key) => {
    if (key === 'maskLo') return p.pitch.mask.lo;
    if (key === 'maskHi') return p.pitch.mask.hi;
    return EXTRA_CURVES[key] ? storedCurve(p, key) : getCurve(p, key);
  };
  const flatOf = (key) => {
    const x = EXTRA_CURVES[key];
    if (x) return Number(p[x.at[0]][x.at[1]]);
    return Number(curveOf(key)?.lo);
  };
  const moves = (key) => { const c = curveOf(key); return !!c && Number(c.lo) !== Number(c.hi); };
  const v = (sym, key, unit = '') => {
    if (!moves(key)) return num(flatOf(key));
    if (!seen.has(sym)) {
      seen.add(sym);
      const c = curveOf(key);
      const g = `${sym}*`;
      defs.push(withUnit(`${sym}(t) = ${sum([[Number(c.lo), ''], [Number(c.hi) - Number(c.lo), `${g}(t / T)`]])}`, unit));
      for (const line of finalCurveLines(c, { name: g, base: g }).slice(0, 4)) defs.push(`  ${line}`);
    }
    return `${sym}(t)`;
  };
  /** A drawn shape (its variable is not time: x across the band, u inside a grain): its final function under the name `sym`. / 그린 모양의 최종 함수 */
  const shape = (sym, curve, x = 'x') => finalCurveLines(curve, { name: sym, base: sym }).slice(0, 4).map((line) => `  ${line.replace(`${sym}(t)`, `${sym}(${x})`)}`);
  return { v, shape, moves, flatOf, defs, take: () => defs.splice(0) };
}

/** a·b with a real number first when it is one, "a(t)·b" otherwise; 1·b = b. / 곱 */
const mul = (a, b) => (a === '1' ? b : a === '0' ? '0' : `${a}·${b}`);

/** Expected number of grains ∫λ dt (before bursts, avalanches and the caps). / 기대 그레인 수 */
export function expectedGrainCount(p) {
  const tab = curveTable(getCurve(p, 'density'), 'density', 257);
  let s = 0;
  for (let i = 0; i < 256; i++) s += 0.5 * (tab[i] + tab[i + 1]);
  return (s / 256) * p.length;
}

/**
 * The model as sections, the pitch law first: [{ id, title, group (i18n keys), general: string[], final: string[] }].
 * Only what the current settings use is written (no plasma lines while the plasma is off …).
 * 모델을 구역별로 (음고 법칙부터). 지금 설정에서 쓰이는 것만 적음.
 */
export function cloudFormulaSections(p) {
  const R = reader(p);
  const { v } = R;
  const out = [];
  // group = the toolbox the section belongs to, when its title is the chosen law / mode ("Pitch distribution · Gaussian")
  // group = 구역이 속한 툴박스 (제목이 고른 법칙 · 모드일 때)
  const add = (id, title, general, final, group = '') => out.push({ id, title, group, general, final: [...final, ...R.take()] });
  const { pitch, glide, duration, gain, third, timbre } = p;
  const dist = pitch.dist;
  const masked = !!pitch.mask.enabled;
  const walk = dist === 'brownian' || dist === 'markov' || dist === 'ou';
  // the scale w of the band: one number, or w(t) when the mask, the width curve or the collapse curve moves it
  // 띠의 척도 w: 숫자 하나, 또는 마스크 · 폭 곡선 · 수렴 곡선이 움직이면 w(t)
  const wMoves = masked || R.moves('collapse') || R.moves('width');
  const wFlat = R.flatOf('width') * (1 - Math.min(1, Math.max(0, R.flatOf('collapse'))));

  // ---------------------------------------------------------------- 1. pitch law / 음고 법칙
  {
    const final = [];
    const c = masked ? 'c(t)' : v('c', 'center', 'MIDI');
    const w = wMoves ? 'w(t)' : num(wFlat);
    const sw = masked && UNBOUNDED.includes(dist) ? mul('½', w) : w;
    if (STD[dist]) final.push(`p₀ = ${c} + ${mul(sw, STD[dist])}`);
    if (dist === 'levy') final.push(`α = ${v('α', 'levyAlpha')}`);
    if (dist === 'brownian') final.push(`pₙ = R(pₙ₋₁ + ${num(pitch.brownDrift)} + ${mul(v('σ', 'brownStep', 'st'), 'N(0, 1)')})`);
    if (dist === 'markov') final.push(`pₙ = R(pₙ₋₁ + ${mul('mₙ', v('h', 'markovStep', 'st'))}),  P(mₙ = mₙ₋₁) = ${v('q', 'markovStay')}`);
    if (dist === 'ou') final.push(`pₙ = R(pₙ₋₁ + ${mul(v('κ', 'ouPull'), '(c − pₙ₋₁)')} + ${mul(v('σ', 'ouStep', 'st'), 'N(0, 1)')})`);
    if (walk) final.push(`R: ${c} ${MINUS} ${w} … ${c} + ${w};  ${t('cloud.fx.walkStart')}`);
    if (dist === 'pink') final.push(`p₀ = ${c} + ${mul(w, 'ξₙ')},  ${PINK_ROWS} ${t('cloud.fx.octaves')}`);
    if (dist === 'ising') final.push(`p₀ = ${c} ${MINUS} ${w} + ${mul('2', w)}·(r + U) / ${ISING_ROWS},  ρ = ${num(pitch.isingFill)},  θ: ${num(pitch.isingTemp)} → ${num(pitch.isingTempEnd)}`);
    if (dist === 'custom') {
      final.push(`p₀ = ${c} ${MINUS} ${w} + ${mul('2', w)}·F⁻¹(U)`);
      if (pitch.pdfMorph) {
        final.push(`ρ = ρ₀ ${t('cloud.fx.withProb')} 1 − t / T,  ρ₁ ${t('cloud.fx.withProb')} t / T`);
        final.push(...R.shape('ρ₀', pitch.pdf), ...R.shape('ρ₁', pitch.pdfEnd));
      } else final.push(...R.shape('ρ', pitch.pdf));
    }
    add('law', `cloud.dist.${dist}`, [CLOUD_LAW_FORMULA[dist] || ''], final, 'cloud.pitchTitle');
  }

  // ---------------------------------------------------------------- 2. band, range, sieve / 띠 · 범위 · 체
  {
    const general = [masked ? 'c = (lo + hi) / 2,  w = (hi − lo) / 2 · (1 − k)' : 'w = W·(1 − k)', 'p ← clamp(p, min, max)'];
    const final = [];
    const k = v('k', 'collapse');
    const shrink = k === '0' ? '' : `·(1 ${MINUS} ${k})`;
    if (masked) {
      const lo = v('lo', 'maskLo', 'MIDI');
      const hi = v('hi', 'maskHi', 'MIDI');
      final.push(`c(t) = (${lo} + ${hi}) / 2,  w(t) = (${hi} ${MINUS} ${lo}) / 2${shrink}`);
      final.push(t('cloud.fx.maskClamp'));
      if (UNBOUNDED.includes(dist)) final.push(t('cloud.fx.maskHalf'));
    } else {
      const W = v('W', 'width', 'st');
      if (wMoves) final.push(`w(t) = ${W}${shrink}`);
      else final.push(shrink ? `w = ${W}${shrink} = ${num(wFlat)} st` : `w = ${W} st`);
      if (!R.moves('center')) final.push(`c = ${num(R.flatOf('center'))} MIDI`);
    }
    final.push(`min = ${num(pitch.min)},  max = ${num(pitch.max)} MIDI${STD[dist] ? `;  ${t('cloud.fx.redraw')}` : ''}`);
    if (pitch.sieve.enabled) {
      const n = buildSieveSet(pitch.sieve, pitch.min, pitch.max).length;
      const terms = (pitch.sieve.terms || []).map((tm) => `${num(tm.mod)}ℤ + {${(tm.residues || []).join(', ')}}${Number(tm.shift) ? ` + ${num(tm.shift)}` : ''}`).join(pitch.sieve.op === 'inter' ? ' ∩ ' : ' ∪ ');
      general.push(pitch.snapSieve ? 'p ← nearest pitch of the sieve' : 'p₀ off the sieve → no grain;  p₁ ← nearest pitch of the sieve');
      final.push(`${t('cloud.fx.sieve')}: ${terms || '∅'},  ${t('cloud.fx.step')} ${num(SIEVE_GRIDS[pitch.sieve.grid] || 1)} st → ${n} ${t('cloud.fx.pitches')}`);
    }
    add('band', 'cloud.fx.band', general, final);
  }

  // ---------------------------------------------------------------- 3. plasma swing / 플라스마 출렁임
  if (p.plasma.amount > 0 || R.moves('plasmaAmount')) {
    add('plasma', 'cloud.plasmaAmount', ['p₀ ← p₀ + A·x(tᵢ),  ẍ + 2ζω·ẋ + ω²·x = kick of every grain,  ω = 2π·r·√(λ / 10),  rms x = 1'], [
      `A = ${v('A', 'plasmaAmount', 'st')} st,  r = ${num(p.plasma.rate)} Hz,  ζ = ${num(p.plasma.damp)}`,
    ]);
  }

  // ---------------------------------------------------------------- 4. grain times / 그레인 시각
  {
    const general = ['tᵢ = Λ⁻¹(Eᵢ),  Λ(t) = ∫₀ᵗ λ,  Eᵢ − Eᵢ₋₁ = Γ(k, 1) / k   (k = 1: Exp(1), Poisson)'];
    const final = [];
    const lam = v('λ', 'density', '/s');
    const kk = v('k', 'timeShape');
    final.push(`λ = ${lam}${lam === 'λ(t)' ? '' : ' /s'},  T = ${num(p.length)} s,  ∫λ = ${num(expectedGrainCount(p), 0)} ${t('cloud.fx.grains')}`);
    final.push(kk === '1' ? `Eᵢ ${MINUS} Eᵢ₋₁ = Exp(1)` : `Eᵢ ${MINUS} Eᵢ₋₁ = Γ(${kk}, 1) / ${kk}`);
    const exact = p.timing.exact || p.timing.shape !== 1 || R.moves('timeShape');
    if (!exact) final.push(`${t('cloud.fx.grid')} T / 2047 = ${num((p.length / 2047) * 1000, 1)} ms`);
    if (p.burst.amount > 0 || R.moves('burstAmount')) {
      general.push('bursts: tᵢ kept with 1 − n;  each grain → Poisson(n) more at tᵢ + Exp(mean τ)');
      final.push(`n = ${v('n', 'burstAmount')} (≤ ${num(BURST_MAX)}),  τ = ${num(p.burst.decay)} s`);
    }
    if (p.avalanche.amount > 0) {
      general.push('avalanches: a kept grain → run of ⌊a·size / 2⌉ grains at tᵢ + s·(j − ½ + ½U);  pitch of grain j = p₀ ± j·Δ');
      final.push(`a = ${num(p.avalanche.amount)},  s = ${num(p.avalanche.spacing)} s,  Δ = ${num(p.avalanche.spread)} st`);
    }
    final.push(`${t('cloud.fx.caps')}: ≤ ${num(p.maxEvents, 0)} ${t('cloud.fx.grains')},  ≤ ${num(p.maxPolyphony, 0)} ${t('cloud.fx.atOnce')}`);
    add('time', 'cloud.fx.times', general, final);
  }

  // ---------------------------------------------------------------- 5. length / 길이
  {
    const mu = () => v('μ', 'durMean', 's');
    const lim = `${num(duration.min)}, ${num(duration.max)}`;
    const general = { exp: 'd = clamp(−μ·ln U, min, max)', lognormal: 'd = clamp(exp(ln μ − σ² / 2 + σ·N(0, 1)), min, max)', uniform: 'd = min + (max − min)·U' }[duration.dist] || '';
    const final = duration.dist === 'uniform' ? `d = ${sum([[Number(duration.min), ''], [Number(duration.max) - Number(duration.min), 'U']])} s`
      : duration.dist === 'lognormal' ? `d = clamp(exp(ln ${mu()} ${MINUS} 0.18 + 0.6·N(0, 1)), ${lim}) s`
        : `d = clamp(${MINUS}${mul(mu(), 'ln U')}, ${lim}) s`;
    add('dur', 'cloud.durTitle', [general, 'd ≤ T − tᵢ;  d < 0.03 s → no grain'], [final]);
  }

  // ---------------------------------------------------------------- 6. glide and path / 글라이드 · 궤적
  {
    const general = [glide.mode === 'target' ? 'p₁ = a second draw of the pitch law at tᵢ + d;  (p₀, p₁) swapped so that P(p₁ > p₀) = b' : 'p₁ = p₀ ± |m + s·N(0, 1)|·d,  P(+) = b'];
    const final = [];
    const b = v('b', 'upBias');
    if (glide.mode === 'target') final.push(`b = ${b}`);
    else final.push(`p₁ = p₀ ± |${v('m', 'slopeMean', 'st/s')} + ${mul(v('s', 'slopeSpread', 'st/s'), 'N(0, 1)')}|·d,  P(+) = ${b}`);
    general.push('p(u) = p₀ + (p₁ − p₀)·S(u),  u = (t − tᵢ) / d');
    if (glide.shapeOn) {
      general.push('S(u) = (y(u) − y(0)) / (y(1) − y(0));  y(1) = y(0): S(u) = y(u) − y(0)');
      final.push(...R.shape('y', glide.shape, 'u').map((x) => x.trimStart()));
    } else final.push('S(u) = u');
    add('glide', 'cloud.glideTitle', general, final);
  }

  // ---------------------------------------------------------------- 7. level and envelope / 레벨 · 엔벨로프
  {
    const loud = gain.pitchComp === 'equalLoud';
    const general = [`g = clamp(G·(1 + s·U(−1, 1))${loud ? '·E((p₀ + p₁) / 2)' : ''}, 0, 1)`];
    const final = [`g = clamp(${mul(v('G', 'gainBase'), `(1 + ${mul(v('s', 'gainSpread'), 'U(−1, 1)')})`)}${loud ? '·E' : ''}, 0, 1)`];
    if (loud) final.push(t('cloud.fx.equalLoud'));
    general.push('L = 1 / √(mean overlap)  (auto level), or 1');
    final.push(gain.autoLevel ? 'L = 1 / √(max(1, mean overlap))' : 'L = 1');
    const a = `a = min(½, ${num(gain.attack)} s / d)`;
    const cos = '½(1 − cos(πu / a))';
    if (gain.envelope === 'tukey') { general.push(`e(u) = ${cos} (u < a);  1;  mirrored (u > 1 − a)`); final.push(a); }
    else if (gain.envelope === 'expdecay') { general.push(`e(u) = ${cos} (u < a);  e^(−6.9·(u − a) / (1 − a)) after it`); final.push(a); }
    else if (gain.envelope === 'curve') { general.push(`e(u) = y(u) · taper,  taper = ${cos} (u < a);  1;  mirrored (u > 1 − a)`); final.push(a, ...R.shape('y', gain.envCurve, 'u').map((x) => x.trimStart())); }
    else { general.push('e(u) = sin²(πu)'); }
    add('gain', 'cloud.gainTitle', general, final);
  }

  // ---------------------------------------------------------------- 8. sound / 소리
  {
    const mix = ['sine', 'tri', 'saw', 'sqr', 'rich'].filter((k) => Number(timbre?.[k]) > 0).map((k) => `${num(timbre[k])}·${k}`).join(' + ');
    const mode = timbreSpecMode(timbre);
    add('sound', 'cloud.timbreTitle', ['wave(φ) = Σ aₖ·waveₖ(φ),  φ′ = 2π·f(p(u)),  f(p) = 440·2^((p − 69) / 12) Hz', 'pan = σ·U(−1, 1)'], [
      mode === 'mix' ? `wave = ${mix || '0'}` : `wave = ${mode === 'func' ? 'ƒ(x)' : mode} (${t('cloud.timbreTitle')})`,
      `pan = ${mul(num(timbre?.stereo ?? 0.6), 'U(−1, 1)')}`,
    ]);
  }

  // ---------------------------------------------------------------- 9. third axis / 세 번째 축
  {
    const zc = v('z₀', 'third');
    const zw = v('Δz', 'thirdW');
    const X = STD[third.dist] || STD.gauss;
    const general = ['z = clamp(z₀ + ½·Δz·X, 0, 1),  X clipped to ±4'];
    const final = [`z = clamp(${zc} + ${mul('½', mul(zw, third.dist === 'levy' ? 'S₁.₅' : X))}, 0, 1)`];
    if (third.mode === 'timbre') {
      general.push('shelf above the 2nd harmonic = (z − ½)·2B dB');
      final.push(`B = ${num(third.brightDb)} dB`);
    } else if (third.mode === 'space') {
      general.push('azimuth = (z − ½)·Θ,  distance D·(1 + s·U(−1, 1)),  level × 1 / distance,  pan = sin azimuth');
      final.push(`Θ = ${num(third.azRange)}°,  D = ${num(third.distance)} m,  s = ${num(third.distSpread)}`);
    } else {
      general.push('x = (z − ½)·room,  y = depth + spread·U(−1, 1),  velocity v in a random direction', 'level × 1 / distance,  pan = x / distance,  pitch + κ·Doppler shift');
      final.push(`room = ${num(third.room)} m,  depth = ${num(third.depth)} ± ${num(third.depthSpread)} m,  v = ${num(third.speed)} m/s,  κ = ${num(third.doppler)}`);
    }
    add('third', `cloud.third.${third.mode}`, general, final, 'cloud.thirdTitle');
  }
  return out;
}

/** The function the whole cloud is (every symbol is defined by a section). / 구름 전체가 이루는 함수 */
export const CLOUD_WHOLE_FORMULA = Object.freeze([
  'x(t) = L · Σᵢ gᵢ · e(uᵢ) · wave(φᵢ(t)),   uᵢ = (t − tᵢ) / dᵢ ∈ [0, 1]',
  'grain i = (tᵢ, dᵢ, p₀ᵢ, p₁ᵢ, gᵢ, panᵢ, zᵢ) — each drawn by the laws below',
]);

/** Plain text of the whole model (general + final per section). / 모델 전체의 텍스트 */
export function cloudFormulaText(p) {
  const lines = [...CLOUD_WHOLE_FORMULA];
  for (const s of cloudFormulaSections(p)) lines.push('', `[${s.group ? `${t(s.group)} · ` : ''}${t(s.title)}]`, ...s.general, ...s.final.map((x) => `  ${x}`));
  return lines.join('\n');
}
