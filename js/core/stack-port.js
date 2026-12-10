/**
 * Flexatone — core/stack-port.js
 * Layer 0 (core, pure): what travels over a **stack link** (core/stack-config.js) and how a studio engine reads
 * it. The engines stay pure: they ask this module for the resolved links of their document (`doc.stackIn`), and a
 * resolver installed from the studios layer (studios/stack-ports.js) finds the sending instance and bakes it.
 * 계층 0 (core, 순수): **스택 연결**로 넘어가는 것과 스튜디오 엔진이 그것을 읽는 방법. 엔진은 순수하게 유지 —
 * 문서의 stackIn을 이 모듈에 물으면, studios 계층이 설치한 리졸버가 보내는 인스턴스를 찾아 구워서 돌려줌.
 *
 * Field grid / 장 격자   a scalar field on the absolute (seconds × MIDI) plane, normalised to |v| ≤ 1:
 *   { sig, t0, t1, m0, m1, nt, nm, data: Float32Array(nt · nm) }   data[it · nm + im], 0 outside the box
 * Lines / 선             [{ key, pts: [{ t, m }] }] in document seconds and MIDI (the sender's Send lines)
 * Resolved link / 풀린 연결   { use, qty, amount, sig, grid?, lines? }
 */

import { clamp } from './math-utils.js';

let resolver = null;
let depth = 0;
const MAX_DEPTH = 6; // a chain of links, never a loop (links that close one are refused when made) / 연결의 사슬 깊이
const HOLD_MS = 60; // a resolved list is reused this long: one bake asks thousands of times / 한 번 굽는 동안 수천 번 물음
const memo = new WeakMap(); // stackIn list → { at, ports }
const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

/** Install the resolver: fn(link) → { sig, grid?, lines? } | null. / 리졸버 설치 */
export function setStackResolver(fn) {
  resolver = typeof fn === 'function' ? fn : null;
}

/** Forget what was resolved (a self-check swapped the resolver, a source changed right now). / 풀어 둔 것 잊기 */
let epoch = 0;
export function flushStackPorts() {
  epoch += 1;
}

/**
 * The links of a document that are on and whose sender still exists, with what they carry.
 * A list that is empty, has no resolver, or sits too deep in a chain gives [] — the engine then bakes as if
 * the document had no links. 문서의 연결 중 켜져 있고 보내는 쪽이 존재하는 것 (없으면 [] → 연결 없는 것처럼 구움).
 */
export function stackPorts(list) {
  if (!Array.isArray(list) || !list.length || !resolver) return NONE;
  const hit = memo.get(list);
  const t = now();
  if (hit && hit.epoch === epoch && t - hit.at < HOLD_MS) return hit.ports;
  if (depth >= MAX_DEPTH) return NONE;
  const ports = [];
  depth += 1;
  try {
    for (const l of list) {
      if (!l || l.on === false || !l.from) continue;
      let r = null;
      try { r = resolver(l); } catch (err) { console.error('[Flexatone] stack link failed:', err); }
      if (!r || (!r.grid && !r.lines)) continue;
      ports.push({ use: l.use, qty: l.qty || '', amount: Number.isFinite(Number(l.amount)) ? clamp(Number(l.amount), -1, 1) : 0, sig: String(r.sig ?? ''), grid: r.grid || null, lines: r.lines || null });
    }
  } finally {
    depth -= 1;
  }
  memo.set(list, { at: t, epoch, ports });
  return ports;
}
const NONE = Object.freeze([]);

/** Part of a bake signature: changes when a link or what it carries changes. / 굽기 서명에 들어가는 부분 */
export function stackSig(list) {
  const ports = stackPorts(list);
  if (!ports.length) return '';
  return ports.map((p) => `${p.use}:${p.qty}:${p.amount}:${p.sig}`).join('|');
}

/** Value of a grid at (sec, midi), bilinear; 0 outside. / 격자 값 (쌍선형, 밖은 0) */
export function gridAt(g, sec, midi) {
  const x = ((sec - g.t0) / (g.t1 - g.t0)) * (g.nt - 1);
  const y = ((midi - g.m0) / (g.m1 - g.m0)) * (g.nm - 1);
  if (!(x >= 0 && x <= g.nt - 1 && y >= 0 && y <= g.nm - 1)) return 0;
  const i = x >= g.nt - 1 ? g.nt - 2 : Math.floor(x);
  const j = y >= g.nm - 1 ? g.nm - 2 : Math.floor(y);
  const a = x - i;
  const b = y - j;
  const d = g.data;
  const r0 = i * g.nm + j;
  const r1 = r0 + g.nm;
  return (d[r0] * (1 - b) + d[r0 + 1] * b) * (1 - a) + (d[r1] * (1 - b) + d[r1 + 1] * b) * a;
}

/**
 * Value and gradient of a grid: out = { v, dt (per second), dm (per semitone) }. Central differences over one
 * cell, so the gradient is continuous across cells. Outside the box everything is 0.
 * 격자의 값과 기울기 (초당, 반음당). 한 칸 중앙 차분. 상자 밖은 0.
 */
export function gridGrad(g, sec, midi, out = { v: 0, dt: 0, dm: 0 }) {
  const ht = (g.t1 - g.t0) / (g.nt - 1);
  const hm = (g.m1 - g.m0) / (g.nm - 1);
  out.v = gridAt(g, sec, midi);
  out.dt = (gridAt(g, sec + ht, midi) - gridAt(g, sec - ht, midi)) / (2 * ht);
  out.dm = (gridAt(g, sec, midi + hm) - gridAt(g, sec, midi - hm)) / (2 * hm);
  return out;
}

/** Pitch of a line at `sec` (linear between its points), or NaN outside it / at a break. / 선의 음고 (밖·끊김은 NaN) */
export function lineAt(pts, sec) {
  const n = pts.length;
  if (n < 2 || !(sec >= pts[0].t) || !(sec <= pts[n - 1].t)) return NaN;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].t <= sec) lo = mid; else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  if (!Number.isFinite(a.m) || !Number.isFinite(b.m)) return NaN;
  const w = b.t > a.t ? (sec - a.t) / (b.t - a.t) : 0;
  return a.m + (b.m - a.m) * w;
}

/** Cheap signature of numbers (order matters). / 숫자열의 가벼운 서명 */
export function hashNums(arr, step = 1) {
  let h = 2166136261;
  const n = arr.length;
  for (let i = 0; i < n; i += step) {
    const v = Math.round((Number(arr[i]) || 0) * 1e4);
    h ^= v & 0xffff; h = Math.imul(h, 16777619);
    h ^= (v >>> 16) & 0xffff; h = Math.imul(h, 16777619);
  }
  return `${n}.${(h >>> 0).toString(36)}`;
}
