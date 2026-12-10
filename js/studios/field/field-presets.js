/**
 * Flexatone — studios/field/field-presets.js
 * Layer 2 (studios, pure): **Field presets** — whole documents built from the default one, like the presets of
 * the other studios. Applying one replaces the Field document (one undo step).
 * 계층 2 (studios, 순수): 필드 프리셋 — 기본 문서에서 만든 전체 문서. 적용 = 문서 교체 (실행 취소 1단계).
 */

import { deepClone } from '../../core/math-utils.js';
import { I18N } from '../../core/i18n.js';
import { registerSelfCheck } from '../../core/state.js';
import { createDefaultFieldParams, createParticleVoice, MAIN_LAYER_ID, bakeFieldVoices, particleFrame } from './vector-field-engine.js';
import { VectorFieldPluginEngine, gyrate, refract } from './vector-field-engine.js';
import { layerVector } from './field-layers.js';

export const FIELD_PRESET_IDS = Object.freeze(['default', 'vortexChoir', 'gravityWells', 'pureGlide', 'storm', 'mirror', 'flock', 'cyclotron', 'driftTrill', 'lens']);

Object.assign(I18N.en, {
  'fpreset.label': 'Preset', 'fpreset.custom': '— custom —', 'fpreset.applied': (n) => `Preset: ${n}`,
  'fpreset.default': 'Default (two particles)', 'fpreset.vortexChoir': 'Vortex choir', 'fpreset.gravityWells': 'Gravity wells (overtones)',
  'fpreset.pureGlide': 'Pure glide (no physics)', 'fpreset.storm': 'Storm (turbulence, wrap)', 'fpreset.mirror': 'Mirror (retrograde)', 'fpreset.flock': 'Flock (swarm: voices react to each other)', 'fpreset.cyclotron': 'Cyclotron (turning in a magnetic field)', 'fpreset.driftTrill': 'Drift trill (magnetic field + flow)', 'fpreset.lens': 'Lens (paths brought to a focus)',
});
Object.assign(I18N.ko, {
  'fpreset.label': '프리셋', 'fpreset.custom': '— 사용자 —', 'fpreset.applied': (n) => `프리셋: ${n}`,
  'fpreset.default': '기본 (입자 2개)', 'fpreset.vortexChoir': '소용돌이 합창', 'fpreset.gravityWells': '중력 우물 (배음)',
  'fpreset.pureGlide': '순수 글리산도 (물리 없음)', 'fpreset.storm': '폭풍 (난류, 감싸기)', 'fpreset.mirror': '거울 (역행)', 'fpreset.flock': '무리 (스웜: 성부가 서로 반응)', 'fpreset.cyclotron': '사이클로트론 (자기장 속 회전)', 'fpreset.driftTrill': '표류 트릴 (자기장 + 흐름)', 'fpreset.lens': '렌즈 (경로가 초점에 모임)',
});

const node = (id, type, sec, midi, strength, radius) => ({ id, type, sec, midi, strength, radius });

function particles(n, fn) {
  return Array.from({ length: n }, (_, i) => fn(createParticleVoice(i, `pv_preset_${i + 1}`), i));
}

const BUILD = {
  default: (d) => d,
  // eight voices from a wide chord: they gather, keep two semitones apart and travel together / 넓은 화음에서 모여 간격을 지키며 함께 이동
  flock: (d) => {
    d.flowMode = 'ode';
    d.wellGrid = 'none';
    d.wellStrength = 0;
    d.guideAttraction = 0.25;
    d.swarm = { on: true, cohesion: 1.1, separation: 1.2, alignment: 0.6, radius: 30, spacing: 2 };
    Object.assign(d.layers[0], { turbulence: 0.25, turbFreq: 1.5, nodes: [node('fn_f', 'attractor', 4.5, 70, 0.9, 0.4)] });
    d.voices = particles(8, (v, i) => Object.assign(v, { f0Midi: 40 + i * 5.5, f1Midi: 64 + (i % 3) * 2, startTime: 0, duration: 8, mass: 1 + (i % 3) * 0.4, drag: 2.2, coupling: 0, launchAngle: (i % 2 ? 1 : -1) * 20 }));
    d.view = { ...d.view, tMax: 8.5, midiMin: 34, midiMax: 88 };
    return d;
  },
  // four particles circling one strong vortex, pentatonic wells / 강한 소용돌이를 도는 네 입자
  vortexChoir: (d) => {
    d.wellGrid = 'pentatonic';
    d.wellStrength = 0.35;
    Object.assign(d.layers[0], { turbulence: 0.5, turbFreq: 2.5, nodes: [node('fn_v', 'vortex', 2.2, 62, 2.2, 0.38), node('fn_a', 'attractor', 3.6, 67, 0.8, 0.25)] });
    d.voices = particles(4, (v, i) => Object.assign(v, { f0Midi: 50 + i * 5, f1Midi: 74 - i * 4, startTime: i * 0.25, duration: 4.2, mass: 1.2, drag: 2.4, coupling: i ? -0.25 : 0 }));
    d.view = { ...d.view, tMax: 5, midiMin: 40, midiMax: 84 };
    return d;
  },
  // no turbulence, strong overtone wells, three attractors: glides fall into a chord / 배음 우물로 떨어지는 글리산도
  gravityWells: (d) => {
    d.wellGrid = 'overtone';
    d.wellStrength = 0.8;
    d.guideAttraction = 0.9;
    Object.assign(d.layers[0], { turbulence: 0, nodes: [node('fn_1', 'attractor', 1.2, 55, 1.4, 0.3), node('fn_2', 'attractor', 2.4, 64, 1.4, 0.3), node('fn_3', 'attractor', 3.6, 72, 1.4, 0.3)] });
    d.voices = particles(3, (v, i) => Object.assign(v, { f0Midi: 48 + i * 7, f1Midi: 60 + i * 7, startTime: 0, duration: 4.5, drag: 5, speedToGain: 0.2 }));
    d.view = { ...d.view, tMax: 5, midiMin: 40, midiMax: 84 };
    return d;
  },
  // physics off: each particle is the guiding curve itself (chirp) / 물리 끔: 가이드 곡선 그대로
  pureGlide: (d) => {
    d.fieldEnabled = false;
    d.guiding = { ...d.guiding, engine: 'chirp', chirpA: 0.2, chirpF1: 8 };
    d.voices = particles(3, (v, i) => Object.assign(v, { f0Midi: 45 + i * 12, f1Midi: 57 + i * 12, startTime: i * 0.5, duration: 3.5 }));
    d.view = { ...d.view, tMax: 5, midiMin: 36, midiMax: 84 };
    return d;
  },
  // strong fast turbulence, six short particles that wrap around the range / 강한 난류, 감싸는 여섯 입자
  storm: (d) => {
    d.wellGrid = 'none';
    Object.assign(d.layers[0], { turbulence: 1.3, turbFreq: 6, nodes: [node('fn_r', 'repeller', 2, 64, 1.2, 0.3), node('fn_v', 'vortex', 3.2, 58, 1.6, 0.25)] });
    d.voices = particles(6, (v, i) => Object.assign(v, { f0Midi: 52 + ((i * 5) % 20), f1Midi: 70 - ((i * 7) % 18), startTime: i * 0.4, duration: 1.8, boundaryMode: 'wrap', drag: 1.6, launchSpeed: 1.6 }));
    d.view = { ...d.view, tMax: 4.2, midiMin: 40, midiMax: 84 };
    return d;
  },
  // a uniform magnetic field, almost no drag: light particles swing fast, heavy ones slowly (ω ∝ 1/m) / 가벼운 입자는 빨리, 무거운 입자는 천천히
  cyclotron: (d) => {
    d.flowMode = 'ode';
    d.wellGrid = 'none';
    d.wellStrength = 0;
    d.guideAttraction = 0;
    Object.assign(d.layers[0], { turbulence: 0, nodes: [], bField: 1.5 });
    d.voices = particles(4, (v, i) => Object.assign(v, { f0Midi: 50 + i * 7, f1Midi: 62 + i * 7, startTime: 0, duration: 8, mass: [0.5, 1, 2, 4][i], drag: 0.2, coupling: 0, launchAngle: 55, launchSpeed: 1.2, boundaryMode: 'clamp' }));
    d.view = { ...d.view, tMax: 8.5, midiMin: 40, midiMax: 92 };
    return d;
  },
  // magnetic field + an upward flow push: the pitch climbs while it trills (cycloid drift) / 음고가 트릴을 하며 올라감
  driftTrill: (d) => {
    d.flowMode = 'ode';
    d.wellGrid = 'none';
    d.wellStrength = 0;
    d.guideAttraction = 0;
    Object.assign(d.layers[0], { turbulence: 0, bField: 2, flowAngle: 90, flowStrength: 0.5, nodes: [node('fn_m', 'magnet', 5, 64, 2.5, 0.25)] });
    d.voices = particles(3, (v, i) => Object.assign(v, { f0Midi: 48 + i * 6, f1Midi: 60 + i * 6, startTime: i * 0.6, duration: 7, mass: 1, drag: 0.5, coupling: 0, launchAngle: 0, launchSpeed: 1, boundaryMode: 'bounce' }));
    d.view = { ...d.view, tMax: 9, midiMin: 40, midiMax: 96 };
    return d;
  },
  // seven level lines pass a lens: they are bent together, cross at the focus, and spread again / 수평선 일곱이 렌즈를 지나 초점에서 교차
  lens: (d) => {
    d.flowMode = 'ode';
    d.wellGrid = 'none';
    d.wellStrength = 0;
    d.guideAttraction = 0;
    Object.assign(d.layers[0], { turbulence: 0, bField: 0, nodes: [node('fn_l', 'lens', 3, 62, 2.5, 0.5)] });
    d.voices = particles(7, (v, i) => Object.assign(v, { f0Midi: 53 + i * 3, f1Midi: 53 + i * 3 + 12, startTime: 0, duration: 8, mass: 1, drag: 0.2, coupling: 0, launchAngle: 0, launchSpeed: 1, boundaryMode: 'clamp' }));
    d.view = { ...d.view, tMax: 8.5, midiMin: 40, midiMax: 92 };
    return d;
  },
  // retrograde mirror: each glide comes back the way it went / 역행 거울: 간 길로 되돌아옴
  mirror: (d) => {
    d.guiding = { ...d.guiding, engine: 'bounce', bounceP: 2 };
    d.voices = particles(2, (v, i) => Object.assign(v, { retroMode: 'mirror', f0Midi: i ? 72 : 48, f1Midi: i ? 55 : 67, duration: 4 }));
    d.view = { ...d.view, tMax: 4.5 };
    return d;
  },
};

/** A fresh document for a preset (unknown id → default). / 프리셋 문서 */
export function createFieldPreset(id) {
  const d = deepClone(createDefaultFieldParams());
  const out = (BUILD[id] || BUILD.default)(d);
  out.activeVoiceId = out.voices[0]?.id || '';
  out.activeLayerId = MAIN_LAYER_ID;
  out.preset = FIELD_PRESET_IDS.includes(id) ? id : 'default';
  return out;
}

registerSelfCheck('Field presets: every preset builds a playable document', (a) => {
  for (const id of FIELD_PRESET_IDS) {
    const d = createFieldPreset(id);
    a.ok(d.voices.length >= 1 && d.voices.every((v) => v.duration > 0), `${id}: particles`);
    a.equal(d.preset, id);
    a.ok(new Set(d.voices.map((v) => v.id)).size === d.voices.length, `${id}: unique ids`);
  }
});

registerSelfCheck('Field swarm: mutual (order does not matter), cohesion gathers, separation keeps the spacing', (a) => {
  const base = () => {
    const d = createDefaultFieldParams();
    d.flowMode = 'ode';
    d.wellGrid = 'none';
    d.wellStrength = 0;
    d.guideAttraction = 0;
    Object.assign(d.layers[0], { turbulence: 0, nodes: [] });
    d.voices = [48, 60, 72].map((m, i) => Object.assign(createParticleVoice(i, `pv_sw_${i}`), { f0Midi: m, f1Midi: m + 12, startTime: 0, duration: 4, coupling: 0, launchAngle: 0, launchSpeed: 1, mass: 1, drag: 3 }));
    return d;
  };
  const endMidi = (d) => { const map = bakeFieldVoices(d); return d.voices.map((v) => { const fr = particleFrame(v); const p = map.get(v.id); return fr.m0 + p[p.length - 1].y * fr.span; }); };
  const free = endMidi(base());
  a.near(free[2] - free[0], 24, 1e-6, 'no field, no swarm: the voices keep their two octaves');
  const co = base();
  co.swarm = { on: true, cohesion: 1.5, separation: 0, alignment: 0, radius: 60, spacing: 2 };
  const gathered = endMidi(co);
  a.ok(gathered[2] - gathered[0] < 8, `cohesion gathers the voices (spread ${(gathered[2] - gathered[0]).toFixed(2)} st)`);
  const rev = base();
  rev.swarm = co.swarm;
  rev.voices.reverse();
  const g2 = endMidi(rev).reverse();
  a.near(g2[0], gathered[0], 1e-9, 'the same result with the particles in reverse order');
  a.near(g2[2], gathered[2], 1e-9, 'for every voice');
  const sep = base();
  sep.swarm = { on: true, cohesion: 1.5, separation: 2, alignment: 0, radius: 60, spacing: 4 };
  const kept = endMidi(sep);
  a.ok(kept[1] - kept[0] > gathered[1] - gathered[0] + 0.5 && kept[2] - kept[1] > gathered[2] - gathered[1] + 0.5, 'separation holds the voices further apart than cohesion alone');
  const ex = base();
  ex.swarm = { ...co.swarm, solve: 'exact' };
  const exact = endMidi(ex);
  a.ok(exact[2] - exact[0] < 8, `exact solve: cohesion gathers too (spread ${(exact[2] - exact[0]).toFixed(2)} st)`);
  const exRev = base();
  exRev.swarm = ex.swarm;
  exRev.voices.reverse();
  a.near(endMidi(exRev).reverse()[0], exact[0], 1e-9, 'exact solve: order does not matter');
  a.near(exact[1], free[1], 1e-6, 'exact solve: the middle voice of a symmetric trio is not moved');
  a.ok(Math.abs(exact[0] - gathered[0]) < 1.5 && Math.abs(exact[2] - gathered[2]) < 1.5, `the light solve is close to the exact one (${Math.abs(exact[0] - gathered[0]).toFixed(2)} / ${Math.abs(exact[2] - gathered[2]).toFixed(2)} st apart)`);
  const off = base();
  off.swarm = { on: false, cohesion: 3 };
  a.near(endMidi(off)[0], free[0], 1e-9, 'off = no effect');
});

registerSelfCheck('Field: delayed swarm — no delay is the swarm of before; a delay changes it, in both solvers', (a) => {
  for (const solve of ['relax', 'exact']) {
    const base = createFieldPreset('flock');
    base.swarm = { ...base.swarm, solve };
    const zero = JSON.parse(JSON.stringify(base));
    zero.swarm.delay = 0;
    const late = JSON.parse(JSON.stringify(base));
    late.swarm.delay = 0.12;
    const id = base.voices[2].id;
    const b0 = bakeFieldVoices(base).get(id);
    const b1 = bakeFieldVoices(zero).get(id);
    const b2 = bakeFieldVoices(late).get(id);
    a.ok(b0.length === b1.length && b0.every((q, i) => q.y === b1[i].y), `${solve}: delay 0 = identical`);
    a.ok(b2.every((q) => Number.isFinite(q.y)), `${solve}: finite with a delay`);
    a.ok(b2.some((q, i) => Math.abs(q.y - b0[i].y) > 1e-3), `${solve}: the delay changes the paths`);
  }
}, { group: 'studio' });

registerSelfCheck('Field: lens — paths bend toward the slow zone and come together; a negative lens spreads them; no lens changes nothing', (a) => {
  const E = VectorFieldPluginEngine;
  const spreadAt = (strength, u) => {
    const doc = createFieldPreset('lens');
    if (strength === null) doc.layers[0].nodes = []; else doc.layers[0].nodes[0].strength = strength;
    const ys = doc.voices.map((v) => { const pts = E.bakeVoice(v, doc, doc.guiding, []); const q = pts[Math.round(u * (pts.length - 1))]; return v.f0Midi + q.y * (v.f1Midi - v.f0Midi); });
    a.ok(ys.every(Number.isFinite), 'finite');
    return Math.max(...ys) - Math.min(...ys);
  };
  const us = [0.45, 0.55, 0.65, 0.75, 0.85, 1];
  const free = spreadAt(null, 0.75);
  const focus = Math.min(...us.map((u) => spreadAt(2.4, u))); // narrowest place behind the lens / 렌즈 뒤 가장 좁은 곳
  const diverge = spreadAt(-2.4, 1);
  a.near(free, 18, 1e-6, 'without a lens the seven lines stay level, 18 semitones apart');
  a.ok(focus < 0.6 * free, `a lens brings them together (${focus.toFixed(1)} st)`);
  a.ok(diverge > 1.15 * free, `a negative lens spreads them (${diverge.toFixed(1)} st)`);
  const r = refract(0.6, 0.8, 0.5, -1.2, 0.01, false);
  a.near(Math.hypot(r.a, r.b), 1, 1e-12, 'refraction turns the path and keeps the speed (2D Flow)');
  const same = refract(0.6, 0.8, 0, 0, 0.01, false);
  a.ok(same.a === 0.6 && same.b === 0.8, 'uniform medium: no turn');
  // the path turns toward the side where the index rises / 굴절률이 커지는 쪽으로 돈다
  a.ok(refract(1, 0, 0, 2, 0.01, false).b > 0 && refract(1, 0, 0, 2, 0.01, true).b > 0, 'toward the slower side, in both flow modes');
}, { group: 'studio' });

registerSelfCheck('Field: magnetic force turns without adding speed; lighter particles turn faster; B = 0 changes nothing', (a) => {
  const g = gyrate(3, 4, 7.3, 0.9, 2);
  a.near(Math.hypot(g.a, g.b), 5, 1e-12, 'speed kept for any field strength and step');
  a.near(gyrate(1, 0, Math.PI / 2, 1, 1).b, 1, 1e-12, 'a quarter turn');
  a.ok(gyrate(1, 2, 0, 1).a === 1 && gyrate(1, 2, 0, 1).b === 2, 'no field = no turn');
  const E = VectorFieldPluginEngine;
  const doc = createFieldPreset('cyclotron');
  const turns = (v) => { const pts = E.bakeVoice(v, doc, doc.guiding, []); let n = 0; for (let i = 2; i < pts.length; i++) if ((pts[i].y - pts[i - 1].y) * (pts[i - 1].y - pts[i - 2].y) < 0) n++; return { n, pts }; };
  const light = turns(doc.voices[0]); // mass 0.5
  const heavy = turns(doc.voices[3]); // mass 4
  a.ok(light.pts.every((q) => Number.isFinite(q.y) && Number.isFinite(q.vy)), 'finite');
  a.ok(light.n >= 10, `the light particle swings back and forth (${light.n} turns of direction)`);
  a.ok(light.n > 3 * heavy.n, `lighter turns faster: ${light.n} vs ${heavy.n} reversals`);
  // B = 0 and no magnet node: exactly the trajectory of before / 자기장이 없으면 예전 궤적 그대로
  const plain = createFieldPreset('vortexChoir');
  const withZero = JSON.parse(JSON.stringify(plain));
  withZero.layers[0].bField = 0;
  const p0 = E.bakeVoice(plain.voices[0], plain, plain.guiding, []);
  const p1 = E.bakeVoice(withZero.voices[0], withZero, withZero.guiding, []);
  a.ok(p0.every((q, i) => q.y === p1[i].y && q.t === p1[i].t), 'B = 0: identical');
  const d2 = JSON.parse(JSON.stringify(plain));
  d2.layers[0].nodes.push({ id: 'fn_mag', type: 'magnet', sec: 2, midi: 62, strength: 2, radius: 0.5 });
  const p2 = E.bakeVoice(d2.voices[0], d2, d2.guiding, []);
  a.ok(p2.some((q, i) => Math.abs(q.y - p0[i].y) > 1e-3) && p2.every((q) => Number.isFinite(q.y)), 'a magnet node bends the path');
  const dip = JSON.parse(JSON.stringify(plain));
  dip.layers[0].nodes = [{ id: 'fn_dip', type: 'dipole', sec: 2, midi: 60, strength: 1, radius: 0.4 }];
  const V = (sec, midi) => layerVector(dip.layers[0], sec, midi);
  a.ok(V(2, 66).vy > 0 && V(2, 54).vy > 0, 'dipole: along its axis the field points the same way at both ends');
  a.ok(V(3, 60).vy < 0 && V(1, 60).vy < 0, 'dipole: beside it the field comes back the other way');
}, { group: 'studio' });

