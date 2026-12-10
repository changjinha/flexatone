/**
 * Flexatone — studios/field/field-equations.js
 * Layer 2 (studios): the equations of the Field Studio, written out with the current numbers — the layer stack
 * (force nodes, turbulence, flow, magnets, lenses), the local regions, and what one particle adds to it: guide
 * pull, pitch wells, N-body coupling, Swarm, and its equation of motion.
 * 계층 2 (studios): 필드 스튜디오의 방정식을 현재 값으로 풀어 쓴 텍스트 — 레이어 스택(힘 노드·난류·흐름·자석·렌즈),
 * 국소 영역, 그리고 입자 쪽 항: 가이드 인력, 음정 우물, N체 결합, 스웜, 운동 방정식.
 *
 * Pure: no DOM, no Web Audio. It only describes what field-layers.js (layerVector / layerMagnet / layerIndex /
 * layerStack), field-regions.js (regionModulation) and vector-field-engine.js (evaluateFieldAt / bakeVoice)
 * compute — keep the constants in step with them.
 * 순수 모듈. 위 세 파일이 계산하는 식을 서술만 함 — 상수는 그쪽과 맞춰 둘 것.
 */

import { clamp } from '../../core/math-utils.js';
import { midiToNoteName } from '../../core/units.js';
import { T_REF, P_REF, MAG_TURNS, LENS_GAIN, LAYER_FN_COORDS, LAYER_FN_MIDI0 } from './field-layers.js';
import { substituteFormulaVars } from '../../modules/curve-final-formula.js';
import { nodeEnvDef } from './field-node-env.js';
import { isWide } from '../../core/wide-range.js';
import { FIELD_STEPS, FIELD_PITCH_MIN, FIELD_PITCH_MAX, SWARM_PASSES, swarmOf, particleFrame } from './vector-field-engine.js';

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const sub = (n) => String(n).split('').map((c) => SUB[c] ?? c).join('');
/** Up to `d` decimals, no trailing zeros, a real minus sign. / 소수 d자리까지, 뒤 0 제거 */
const f = (x, d = 3) => {
  const v = Number(x) || 0;
  const s = String(Number(v.toFixed(d)));
  return s.startsWith('-') ? `−${s.slice(1)}` : s;
};
const note = (m) => midiToNoteName(Math.round(m));

const TEXT = {
  en: {
    secCoord: 'Coordinates', secLayers: 'Layer stack', secRegions: 'Local regions', secTarget: 'Field felt by the particle', secMotion: 'Motion of the particle',
    units: 'field units', off: 'off', full: 'full range', inside: 'inside', outside: 'outside', inverted: 'inverted', empty: 'no content',
    env: 'envelope over the piece', moving: 'moving',
    none: 'No layers: F = 0.', stack: 'bottom → top',
    fieldOff: 'Vector field OFF: no physics — the path is the guiding curve itself.',
    particle: 'particle', strength: 'field strength', guideCurve: 'guiding curve', start: 'start',
    regionMod: 'Inside the regions: g ← m_nodes · g, turbulence ← m_turb · turbulence.',
    guide: 'Guide pull', layers: 'Layers', wells: 'Pitch wells', coupling: 'N-body coupling', swarm: 'Swarm', clampT: 'Time speed',
    wellOff: 'Pitch wells off.', couplingOff: 'coupling 0: none.',
    couplingNote: 'j = the particles baked before this one, at the same τ; left out in Swarm · Exact.',
    swarmNote: 'j = the other particles sounding at the same moment.',
    swarmDelay: 'each j is seen as it was',
    swarmSolve: { relax: (n) => `solved together in ${n} relaxation passes`, exact: () => 'all particles integrated at once on one clock' },
    grid: { '12tet': 'p* = round(p)', '24tet': 'p* = round(2p) / 2', edo: 'p* = round(N·p / 12) · 12 / N  (N steps per octave)', pentatonic: 'p* = nearest of {0, 2, 4, 7, 9} in the octave of p', overtone: 'p* = pitch of f₁ · round(f / f₁),  f₁ = the lower end of the particle' },
    integ: (n) => `midpoint (RK2), ${n} steps, ds = 1 / ${n}`,
    turn: 'Magnetic turn (no speed added)', bend: 'Refraction (toward the slower side)', hold: 'Held to the guide while κ < 1',
    bound: { bounce: (e) => `bounce at MIDI ${FIELD_PITCH_MIN} / ${FIELD_PITCH_MAX}:  v_y ← −${e} · v_y`, clamp: () => `clamp to MIDI ${FIELD_PITCH_MIN} … ${FIELD_PITCH_MAX}`, wrap: () => 'wrap: y ← y mod 1' },
    ports: 'Stack links from other studios also act here (mask · force · index); they are not written out.',
    ode: 'time runs straight', free: 'time is free (retrograde possible)',
  },
  ko: {
    secCoord: '좌표', secLayers: '레이어 스택', secRegions: '국소 영역', secTarget: '입자가 느끼는 장', secMotion: '입자의 운동',
    units: '필드 단위', off: '꺼짐', full: '전체 범위', inside: '안', outside: '밖', inverted: '반전', empty: '내용 없음',
    env: '곡 시간에 따른 엔벨로프', moving: '움직임',
    none: '레이어 없음: F = 0.', stack: '아래 → 위',
    fieldOff: '벡터장 OFF: 물리 없음 — 경로가 가이드 곡선 그대로입니다.',
    particle: '입자', strength: '벡터장 세기', guideCurve: '가이드 곡선', start: '시작',
    regionMod: '영역 안에서: g ← m_nodes · g, 난류 ← m_turb · 난류.',
    guide: '가이드 인력', layers: '레이어', wells: '음정 우물', coupling: 'N체 결합', swarm: '스웜', clampT: '시간 속도',
    wellOff: '음정 우물 꺼짐.', couplingOff: '결합 0: 없음.',
    couplingNote: 'j = 이 입자보다 먼저 구운 입자들, 같은 τ에서; 스웜 · 정확에서는 빠짐.',
    swarmNote: 'j = 같은 순간에 울리는 다른 입자들.',
    swarmDelay: '각 j는 그만큼 전의 모습으로 보임',
    swarmSolve: { relax: (n) => `완화 ${n}회로 함께 풂`, exact: () => '모든 입자를 한 시계에서 동시에 적분' },
    grid: { '12tet': 'p* = round(p)', '24tet': 'p* = round(2p) / 2', edo: 'p* = round(N·p / 12) · 12 / N  (옥타브당 N음)', pentatonic: 'p* = p가 속한 옥타브의 {0, 2, 4, 7, 9} 중 가장 가까운 음', overtone: 'p* = f₁ · round(f / f₁)의 음고,  f₁ = 입자의 낮은 쪽 끝' },
    integ: (n) => `중점법 (RK2), ${n}스텝, ds = 1 / ${n}`,
    turn: '자기 회전 (속력은 그대로)', bend: '굴절 (느린 쪽으로)', hold: 'κ < 1이면 가이드에 붙잡힘',
    bound: { bounce: (e) => `MIDI ${FIELD_PITCH_MIN} / ${FIELD_PITCH_MAX}에서 반사:  v_y ← −${e} · v_y`, clamp: () => `MIDI ${FIELD_PITCH_MIN} … ${FIELD_PITCH_MAX}로 제한`, wrap: () => '랩: y ← y mod 1' },
    ports: '다른 스튜디오의 스택 연결(마스크 · 힘 · 굴절)도 여기에 작용하지만 식으로 쓰지 않았습니다.',
    ode: '시간은 곧게 흐름', free: '시간이 자유 (역행 가능)',
  },
};

/** Where a node really sits: its position plus the phase wobble of layerVector. / 노드의 실제 중심 (위상 흔들림 포함) */
function nodeCentre(node, phase) {
  const s = String(node.id).charCodeAt(2) || 0;
  return { u: node.sec / T_REF + 0.06 * Math.sin(phase + s), w: node.midi / P_REF + 0.06 * Math.cos(phase + s) };
}
const envOn = (obj, key) => !!obj?.env?.[key]?.on;
/** "a + b + c" with a leading "−" of a term turned into the joining sign. / 음수 항은 연결 부호로 */
function pushSum(push, head, pad, terms, tag) {
  terms.forEach((term, n) => {
    const neg = term.startsWith('−');
    const body = neg ? term.slice(1).trimStart() : term;
    push('eq', n === 0 ? `${head}${neg ? '−' : ''}${body}` : `${pad}${neg ? '−' : '+'} ${body}`, tag);
  });
}
/** sdf + weight lines of a box / ellipse (layers and regions share the shape maths). / 범위 도형의 sdf·가중치 */
function shapeLines(T, name, { cu, cw, hw, hh, ellipse, feather, invert, where }) {
  const sdf = ellipse
    ? `sdf${name} = (√(((u − ${f(cu)}) / ${f(hw)})² + ((w − ${f(cw)}) / ${f(hh)})²) − 1) · ${f(Math.min(hw, hh))}`
    : `sdf${name} = max(|u − ${f(cu)}| − ${f(hw)}, |w − ${f(cw)}| − ${f(hh)})`;
  const wt = feather > 0
    ? `w${name} = ${invert ? `smoothstep(0, ${f(feather)}, sdf${name})   (${T.inverted})` : `1 − smoothstep(0, ${f(feather)}, sdf${name})`}`
    : `w${name} = ${invert ? '1 − ' : ''}[sdf${name} ≤ 0]   (${invert ? `${T.outside} 1, ${T.inside} 0` : `${T.inside} 1, ${T.outside} 0`})`;
  return [`${sdf}   (${where})`, wt];
}

/**
 * Lines describing the field. kind: 'title' (section) · 'head' (layer / region / term title) · 'eq' (equation) ·
 * 'sub' (definition) · 'note'. / 장을 서술하는 줄 목록.
 * @param {object} params Field document / 필드 문서
 * @param {{ lang?: string, layerName?: Function, nodeName?: Function, modeName?: Function, gridName?: Function, guideName?: Function, flowName?: Function }} [opt]
 * @returns {{ kind: 'title' | 'head' | 'eq' | 'sub' | 'note', text: string, layerId?: string, off?: boolean }[]}
 */
export function describeFieldEquations(params, opt = {}) {
  const T = TEXT[opt.lang] || TEXT.en;
  const layerName = opt.layerName || ((L) => L.name || 'Field');
  const nodeName = opt.nodeName || ((type) => type);
  const modeName = opt.modeName || ((mode) => mode);
  const gridName = opt.gridName || ((g) => g);
  const guideName = opt.guideName || ((id) => String(id));
  const flowName = opt.flowName || ((m) => m);
  const layers = params?.layers || [];
  const regions = params?.regions || [];
  const out = [];
  /** tag: a layer (its id marks the active one), or { off } to dim. / 레이어 또는 { off } */
  const push = (kind, text, tag) => out.push({ kind, text, layerId: tag?.id, off: tag ? tag.enabled === false || tag.off === true : false });

  const voice = (params?.voices || []).find((v) => v.id === params.activeVoiceId) || (params?.voices || [])[0] || null;
  const fr = particleFrame(voice);
  const ode = params?.flowMode === 'ode';

  // ---------------------------------------------------------------- coordinates / 좌표
  push('title', T.secCoord);
  push('sub', `u = t / ${T_REF} s,  w = p / ${P_REF} st   (t = s, p = MIDI; ${T.units})`);
  if (voice) {
    push('sub', `τ = (t − t₀) / T,  y = (p − p₀) / Δp   (${T.particle}: ${voice.name || ''})`);
    push('sub', `t₀ = ${f(fr.start, 2)} s,  T = ${f(fr.dur, 2)} s,  p₀ = ${f(fr.m0, 1)} (${note(fr.m0)}),  Δp = ${f(fr.span, 1)} st`);
  }
  if (params?.fieldEnabled === false) { push('note', T.fieldOff); push('eq', `y(τ) = g(τ)   (${T.guideCurve}: ${guideName(params?.guiding?.engine)})`); return out; }

  // ---------------------------------------------------------------- layer stack / 레이어 스택
  push('title', `${T.secLayers}   (${T.stack})`);
  if (!layers.length) push('note', T.none);
  else push('sub', 'F = (F_u, F_w) ← 0,  B ← 0,  ln n ← 0');
  layers.forEach((L, i) => {
    const k = sub(i + 1);
    const mode = L.mode || 'add';
    const on = L.enabled !== false;
    const full = L.range?.full !== false;
    const phase = (L.fieldPhase || 0) * Math.PI * 2;
    push('head', `${i + 1} · ${layerName(L)} · ${modeName(mode)}${on ? '' : ` · ${T.off}`}`, L);

    // Range weight / 범위 가중치
    if (!on) push('sub', `w${k} = 0`, L);
    else if (full) push('sub', `w${k} = 1   (${T.full})`, L);
    else {
      const r = L.range || {};
      shapeLines(T, k, {
        cu: (r.t0 + r.t1) / 2 / T_REF, cw: (r.m0 + r.m1) / 2 / P_REF,
        hw: Math.max(1e-3, Math.abs(r.t1 - r.t0) / 2 / T_REF), hh: Math.max(1e-3, Math.abs(r.m1 - r.m0) / 2 / P_REF),
        ellipse: L.shape === 'ellipse', feather: Math.max(0, L.feather || 0), invert: !!L.invert,
        where: `${f(Math.min(r.t0, r.t1), 2)}–${f(Math.max(r.t0, r.t1), 2)} s, ${note(Math.min(r.m0, r.m1))}–${note(Math.max(r.m0, r.m1))}`,
      }).forEach((ln) => push('sub', ln, L));
    }

    // Strength: a number, or an envelope over the piece (layerAmountAt) / 세기: 숫자 또는 엔벨로프
    const aEnv = envOn(L, 'amount');
    const aDef = nodeEnvDef('amount', isWide(L, 'amount'));
    const aNum = clamp(L.amount ?? (mode === 'multiply' ? 0 : 1), aDef.lo, aDef.hi);
    const a = aEnv ? `a${k}(t)` : f(mode === 'replace' ? clamp(aNum, 0, 1) : aNum, 2);
    if (aEnv) push('sub', `a${k}(t) = ${T.env}${mode === 'replace' ? ', 0 … 1' : ''}`, L);

    // Blend into the stack / 스택에 섞기
    if (mode === 'multiply') {
      const sa = aEnv ? `+ ${a}` : `${aNum < 0 ? '−' : '+'} ${f(Math.abs(aNum), 2)}`;
      push('eq', `F ← F · (1 ${sa} · w${k}),  B ← B · (1 ${sa} · w${k})`, L);
      return;
    }
    const blend = (X, Xk) => (mode === 'replace' ? `${X} ← (1 − ${a} · w${k}) · ${X} + ${a} · w${k} · ${Xk}` : `${X} ← ${X} + ${a} · w${k} · ${Xk}`);
    push('eq', blend('F', `V${k}`), L);

    // The layer's own field V / 레이어 자체의 장 V
    const terms = [];
    const defs = [];
    const mags = [];
    const lenses = [];
    (L.nodes || []).forEach((node, j) => {
      const id = `${k}.${sub(j + 1)}`;
      const c = nodeCentre(node, phase);
      const rad = Math.max(0.02, node.radius || 0.28);
      const str = node.strength || 0;
      const moves = envOn(node, 'sec') || envOn(node, 'midi');
      const at = `${nodeName(node.type)} @ ${f(node.sec, 2)} s, ${note(node.midi)}${moves ? `, ${T.moving}` : ''}`;
      const cu = envOn(node, 'sec') ? `c_u${id}(t)` : f(c.u);
      const cw = envOn(node, 'midi') ? `c_w${id}(t)` : f(c.w);
      const sTxt = (gain = 1) => (envOn(node, 'strength') ? `${gain === 1 ? '' : `${f(gain)} · `}s${id}(t)` : f(str * gain, gain === 1 ? 2 : 3));
      const den = envOn(node, 'radius') ? `(2 · r${id}(t)²)` : f(2 * rad * rad, 4);
      defs.push(`d${id} = (${cu} − u, ${cw} − w)   (${at})`);
      if (node.type === 'magnet') { mags.push(`${sTxt()} · exp(−|d${id}|² / ${den})`); return; }
      if (node.type === 'lens') { lenses.push(`${sTxt(LENS_GAIN)} · exp(−|d${id}|² / ${den})`); return; }
      defs.push(`ρ${id}² = |d${id}|² + 0.012,  g${id} = ${sTxt()} · exp(−ρ${id}² / ${den})`);
      if (node.type === 'attractor') terms.push(`2.2 · g${id} · d${id}`);
      else if (node.type === 'repeller') terms.push(`− 2.5 · g${id} · d${id}`);
      else if (node.type === 'dipole') terms.push(`1.6 · g${id} · (3 · d_u · d_w, 3 · d_w² − ρ${id}²) / ρ${id}²   (d = d${id})`);
      else terms.push(`3.2 · g${id} · (−d_w, d_u)   (d = d${id})`);
    });
    const turb = L.turbulence || 0;
    if (turb > 0) {
      const fq = L.turbFreq || 3.5;
      terms.push(`${f(turb, 2)} · (0.6 · ∂N/∂y, −0.9 · ∂N/∂x)`);
      defs.push(`N = noise(x, y),  x = ${f(fq, 2)} · u + ${f(phase)},  y = ${f(fq, 2)} · w − ${f(phase * 0.7)}`);
    }
    const fs = L.flowStrength || 0;
    if (Math.abs(fs) > 1e-6) {
      const ang = ((L.flowAngle || 0) * Math.PI) / 180;
      terms.push(`${f(fs, 2)} · (cos ${f(L.flowAngle || 0, 1)}°, sin ${f(L.flowAngle || 0, 1)}°) = (${f(fs * Math.cos(ang))}, ${f(fs * Math.sin(ang))})`);
    }
    if (L.fn && L.fn.on !== false) {
      // user function: the typed expressions with the variables' values / 사용자 함수: 변수 값을 넣은 입력식
      const vars = L.fn.vars || [];
      const fx = substituteFormulaVars(String(L.fn.vx ?? '').trim() || '0', vars, LAYER_FN_COORDS);
      const fy = substituteFormulaVars(String(L.fn.vy ?? '').trim() || '0', vars, LAYER_FN_COORDS);
      terms.push(`(${fx}, ${fy})`);
      defs.push(`x = u,  y = w − ${f(LAYER_FN_MIDI0 / P_REF, 3)}   (y = 0 at ${note(LAYER_FN_MIDI0)})`);
    }
    if (!terms.length) push('eq', `V${k} = 0   (${T.empty})`, L);
    else pushSum(push, `V${k} = `, '     ', terms, L);

    // Magnetic field and refraction of this layer / 이 레이어의 자기장과 굴절
    const b0 = Number(L.bField) || 0;
    if (b0 || mags.length) {
      push('eq', blend('B', `B${k}`), L);
      pushSum(push, `B${k} = `, '     ', [...(b0 ? [f(b0, 2)] : []), ...mags], L);
    }
    if (lenses.length) {
      push('eq', `ln n ← ln n + ${a} · w${k} · N${k}`, L);
      pushSum(push, `N${k} = `, '     ', lenses, L);
    }
    defs.forEach((d) => push('sub', d, L));
  });

  // ---------------------------------------------------------------- local regions / 국소 영역
  if (regions.length) {
    push('title', T.secRegions);
    push('eq', 'm_c = Π_r (1 + w_r · (gain_r,c − 1)),   c ∈ {guide, nodes, turb, wells}');
    push('eq', 'P = Σ_r w_r · s_r · (cos θ_r, sin θ_r)');
    push('note', T.regionMod);
    regions.forEach((r, i) => {
      const name = `_R${i + 1}`;
      const tag = { off: r.enabled === false };
      const g = r.gain || {};
      push('head', `R${i + 1}${r.enabled === false ? ` · ${T.off}` : ''}`, tag);
      shapeLines(T, name, {
        cu: r.x / T_REF, cw: r.y / P_REF, hw: Math.max(1e-3, r.w / T_REF), hh: Math.max(1e-3, r.h / P_REF),
        ellipse: r.shape === 'ellipse', feather: Math.max(0, r.feather || 0), invert: !!r.invert,
        where: `${f(r.x - r.w, 2)}–${f(r.x + r.w, 2)} s, ${note(r.y - r.h)}–${note(r.y + r.h)}`,
      }).forEach((ln) => push('sub', ln, tag));
      push('sub', `gain: guide ${f(g.guide ?? 1, 2)},  nodes ${f(g.nodes ?? 1, 2)},  turb ${f(g.turb ?? 1, 2)},  wells ${f(g.wells ?? 1, 2)}`, tag);
      if (Math.abs(r.flowStrength || 0) > 1e-6) push('sub', `s = ${f(r.flowStrength, 2)},  θ = ${f(r.flowAngle || 0, 1)}°`, tag);
    });
  }
  if (!voice) return out;

  // ---------------------------------------------------------------- what the particle feels / 입자가 느끼는 장
  const mG = regions.length ? ' · m_guide' : '';
  const mW = regions.length ? ' · m_wells' : '';
  const P = (ax) => (regions.length ? `(F_${ax} + P_${ax})` : `F_${ax}`);
  const kEnv = !!params?.fieldEnv?.amount?.on;
  const kNum = Number.isFinite(Number(params?.fieldAmount)) ? clamp(Number(params.fieldAmount), nodeEnvDef('field', isWide(params, 'field')).lo, nodeEnvDef('field', isWide(params, 'field')).hi) : 1;
  const kOne = !kEnv && kNum === 1;
  const K = kOne ? '' : 'κ · ';
  push('title', `${T.secTarget}   v* = (v*_τ, v*_y)`);
  push('sub', `v* ← (1, 0)${kOne ? '' : `,   κ = ${kEnv ? `κ(t), ${T.env}` : f(kNum, 2)}   (${T.strength})`}`);

  // Guide pull / 가이드 인력
  const G = params?.guideAttraction ?? 1.8;
  push('head', `${T.guide}${G > 0 ? '' : ` · ${T.off}`}`, { off: !(G > 0) });
  push('eq', `v*_y += ${f(Math.min(1, G * 0.5), 3)}${regions.length ? '†' : ''} · g′(τ) + ${f(G * 3.5, 3)}${mG} · (g(τ) − y)`, { off: !(G > 0) });
  push('sub', `g = ${T.guideCurve} (${guideName(params?.guiding?.engine)}),  G = ${f(G, 2)}${regions.length ? `;  † = min(1, G${mG} / 2)` : ''}`, { off: !(G > 0) });

  // Layers / 레이어
  push('head', T.layers);
  push('eq', `v*_τ += ${K}${P('u')} · ${T_REF} / T = ${K}${P('u')} · ${f(T_REF / fr.dur)}`);
  push('eq', `v*_y += ${K}${P('w')} · ${P_REF} / Δp = ${K}${P('w')} · ${f(P_REF / fr.span)}`);
  if (params?.stackIn) push('note', T.ports);

  // Pitch wells / 음정 우물
  const W = params?.wellStrength || 0;
  const grid = params?.wellGrid || 'none';
  const wellOn = W > 1e-4 && grid !== 'none';
  push('head', `${T.wells} · ${gridName(grid)}${grid === 'edo' ? ` N = ${Math.round(Number(params?.wellEdo) || 24)}` : ''}${wellOn ? '' : ` · ${T.off}`}`, { off: !wellOn });
  if (!wellOn) push('sub', T.wellOff, { off: true });
  else {
    push('eq', `v*_y += ${K}${f(W * 12, 3)}${mW} · Δ · exp(−Δ² / 0.00245)`);
    push('sub', `Δ = (p* − p) / Δp,   ${T.grid[grid] || ''}`);
  }

  // N-body coupling of this particle / 이 입자의 N체 결합
  const c = voice.coupling || 0;
  const cOn = Math.abs(c) > 1e-3;
  push('head', `${T.coupling}${cOn ? '' : ` · ${T.off}`}`, { off: !cOn });
  if (!cOn) push('sub', T.couplingOff, { off: true });
  else {
    push('eq', `v*_y += Σ_j ${f(c * 0.35, 3)} · sign(y_j − y) / (|y_j − y| + 0.04)`);
    push('sub', T.couplingNote);
  }

  // Swarm / 스웜
  const sw = swarmOf(params);
  const swTag = { off: !sw.on };
  const kk = `T / Δp = ${f(fr.dur / fr.span)}`;
  push('head', `${T.swarm}${sw.on ? ` · ${T.swarmSolve[sw.solve](SWARM_PASSES)}` : ` · ${T.off}`}`, swTag);
  push('sub', `Δm_j = p_j − p  (st),   ṗ_j = dp_j/dt  (st/s),   ${kk}`, swTag);
  push('eq', `v*_y += (T / Δp) · (${f(sw.cohesion, 2)} · mean_j Δm_j + ${f(sw.alignment, 2)} · mean_j ṗ_j)   (|Δm_j| ≤ ${f(sw.radius, 1)})`, swTag);
  push('eq', `v*_y −= (T / Δp) · ${f(sw.separation * 4 * sw.spacing, 3)} · Σ_j sign(Δm_j) · (1 − |Δm_j| / ${f(sw.spacing, 2)})   (|Δm_j| < ${f(sw.spacing, 2)})`, swTag);
  push('sub', `${T.swarmNote}${sw.delay > 0 ? `  ${T.swarmDelay}: t − ${f(sw.delay, 3)} · |Δm_j| s.` : ''}`, swTag);

  // Time speed / 시간 속도
  push('head', `${T.clampT} · ${flowName(ode ? 'ode' : '2d')}`);
  push('eq', ode ? `v*_τ = 1   (${T.ode})` : `v*_τ ← clamp(v*_τ, −1.6, 2.4)   (${T.free})`);

  // ---------------------------------------------------------------- motion / 운동
  const mass = clamp(voice.mass || 1, 0.1, 8);
  const drag = clamp(voice.drag || 3.5, 0.2, 15);
  const rest = clamp(voice.restitution ?? 0.75, 0, 1);
  const bMode = voice.boundaryMode || 'bounce';
  const v0 = voice.launchSpeed || 1;
  const ang = ((voice.launchAngle || 0) * Math.PI) / 180;
  push('title', `${T.secMotion}   v = (v_τ, v_y)`);
  push('eq', `dv/ds = (γ / m) · (v* − v) = ${f(drag / mass)} · (v* − v),   γ = ${f(drag, 2)},  m = ${f(mass, 2)}`);
  push('eq', ode ? 'dy/ds = v_y,   τ = s' : 'dτ/ds = v_τ,   dy/ds = v_y');
  push('sub', `${T.start}: (τ, y) = (0, 0),  v = ${f(v0, 2)} · (cos ${f(voice.launchAngle || 0, 1)}°, 2 · sin ${f(voice.launchAngle || 0, 1)}°) = (${f(Math.cos(ang) * v0)}, ${f(Math.sin(ang) * v0 * 2)})`);
  push('sub', T.integ(FIELD_STEPS));
  const hasB = layers.some((L) => L.enabled !== false && (Number(L.bField) || (L.nodes || []).some((n) => n.type === 'magnet')));
  if (hasB) {
    push('head', T.turn);
    push('eq', `${ode ? '(h, v_y)' : 'v'} ← rot(ω · ds / m) · ${ode ? '(h, v_y)' : 'v'},   ω = 2π · ${MAG_TURNS} · ${K}B · T / ${T_REF} = ${f(2 * Math.PI * MAG_TURNS * fr.dur / T_REF)} · ${K}B`);
  }
  if (layers.some((L) => L.enabled !== false && (L.nodes || []).some((n) => n.type === 'lens')) || params?.stackIn) {
    push('head', T.bend);
    push('sub', `G = ${K}(∂ln n/∂u · T / ${T_REF}, ∂ln n/∂w · Δp / ${P_REF})`);
    push('eq', ode ? 'v_y += (G_y − v_y · G_τ) · ds' : 'v ← rot((v_τ · G_y − v_y · G_τ) · ds) · v');
  }
  if (!kOne) {
    push('head', T.hold);
    push('eq', `y += (1 − κ) · (g(τ) − y),   v_y += (1 − κ) · (g′(τ) − v_y)${ode ? '' : ',   v_τ += (1 − κ) · (1 − v_τ)'}`);
  }
  push('sub', (T.bound[bMode] || T.bound.clamp)(f(rest, 2)));
  return out;
}

/** The same lines as plain text (clipboard). / 같은 내용을 일반 텍스트로 */
export function fieldEquationsText(params, opt) {
  return describeFieldEquations(params, opt).map((ln) => (
    ln.kind === 'title' ? `\n== ${ln.text} ==` : ln.kind === 'head' ? `\n[${ln.text}]` : ln.kind === 'sub' ? `    ${ln.text}` : ln.kind === 'eq' ? `  ${ln.text}` : ln.text
  )).join('\n');
}
