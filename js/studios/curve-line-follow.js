/**
 * studios/curve-line-follow.js
 * Engine 16 "Line": reading a studio's pitch line into a curve, and keeping it up to date.
 * 16번 엔진 "선": 스튜디오의 음고 선을 곡선으로 읽어 오고, 최신 상태로 유지.
 *
 * A curve stores its own copy of the line (`lineY`, 129 samples) and where it came from (`lineRef`).
 * With `lineFollow` (default on) the copy is read again whenever the source line changes — a moment after
 * the edit, without an undo step of its own (the signature in `lineRef.sig` makes it self-healing after
 * undo / redo, like the sends).
 * 곡선은 선의 사본(`lineY`)과 출처(`lineRef`)를 저장한다. `lineFollow`(기본 켬)이면 원본 선이 바뀔 때마다
 * 편집 직후에 사본을 다시 읽는다 — 자체 실행 취소 단계 없이 (서명으로 실행 취소 · 다시 실행 뒤에도 스스로 맞춰짐).
 *
 * Not followed (the stored copy stays; "Update" still reads it by hand):
 *   · a line of the curve's own document (a Tempo curve fed by a Tempo line would chase itself)
 *   · curves of Manager instances that are not open in the editor (they catch up when opened)
 * 따라가지 않는 경우: 곡선 자신의 문서에서 온 선 (스스로를 쫓게 됨), 에디터에 열려 있지 않은 인스턴스의 곡선.
 */

import { clamp, roundTo } from '../core/math-utils.js';
import { appState, subscribe, dispatch, registerSelfCheck } from '../core/state.js';
import { getInstance, isFocused } from '../core/manager-state.js';
import { LINE_SAMPLES } from '../core/curve-ops.js';
import { StudioRegistry } from './registry.js';
import { listSourceLines, lineToTrajectory, trajectoryMidiAt, MEAN_LINE, ALL_LINES } from './trajectory-link.js';
import { ALL_CURVE_KEYS, storedCurve } from './cloud/cloud-engine.js';
import { sourceDoc } from './trajectory-link.js';
import { evaluateCurveObjectY, FREQ_CLAMP_MIN } from '../modules/curve-engine.js';
import { finalCurveLines, setLineFormulaSource, fac, sum } from '../modules/curve-final-formula.js';
import { getVoiceHz } from '../core/state.js';
import { freqToMidi } from '../core/units.js';
import { t } from '../core/i18n.js';

const lineSig = (ys) => { let h = 0; for (const v of ys) h = (h * 31 + Math.round(v * 4096)) | 0; return String(h); };

/**
 * Read a line of a studio into a sample table scaled to its own range (lowest = 0, highest = 1).
 * `cache` (a Map) shares the studio's line list between several reads of one pass.
 * 스튜디오의 선을 자기 범위로 정규화한 표본 표로 읽기. cache는 한 번의 처리 안에서 선 목록을 공유.
 * @param {{ studio: string, line: string, inst?: string|null, name?: string }} from
 * @returns {{ lineY: number[], lineRef: object }|null}
 */
export function captureCurveLine(from, cache = null) {
  if (!from || !from.studio) return null;
  const ck = `${from.studio}|${from.inst || ''}`;
  let all = cache?.get(ck);
  if (!all) { all = listSourceLines(from.studio, from.inst ?? null); cache?.set(ck, all); }
  const line = from.line === ALL_LINES ? all.find((l) => l.key === MEAN_LINE) || all[0] : all.find((l) => String(l.key) === String(from.line));
  const traj = line ? lineToTrajectory(line) : null;
  if (!traj || !(traj.pts?.length >= 2)) return null;
  const span = traj.midiHi - traj.midiLo;
  const ys = [];
  for (let i = 0; i <= LINE_SAMPLES; i++) {
    const m = trajectoryMidiAt(traj, i / LINE_SAMPLES);
    ys.push(span > 1e-6 ? roundTo(clamp((m - traj.midiLo) / span, 0, 1), 5) : 0.5);
  }
  return { lineY: ys, lineRef: { studio: from.studio, line: String(from.line), inst: from.inst ?? null, name: String(from.name ?? from.line), lo: roundTo(traj.midiLo, 3), hi: roundTo(traj.midiHi, 3), sig: lineSig(ys) } };
}

/** 'ok' | 'changed' | 'missing' | 'none' for the line a curve stores. / 저장된 선의 상태 */
export function curveLineState(curve) {
  const ref = curve?.lineRef;
  if (!ref || !ref.studio) return 'none';
  const now = captureCurveLine(ref);
  if (!now) return 'missing';
  return now.lineRef.sig === ref.sig ? 'ok' : 'changed';
}

/** Does the line come from the document `studio` that is open in the editor? / 에디터에 열린 그 문서에서 온 선인가 */
export function lineIsOwn(ref, studio) {
  if (!ref || ref.studio !== studio) return false;
  if (!ref.inst) return true;
  const inst = getInstance(ref.inst);
  return !inst || isFocused(inst);
}

// ==========================================================================
// Where curves live in each document / 문서마다 곡선이 있는 자리
// ==========================================================================

const withNodes = (obj) => (obj && typeof obj === 'object' ? [obj, ...(Array.isArray(obj.morphNodes) ? obj.morphNodes : [])] : []);

/** Curve objects (and morph nodes) of a Glissando voice. / 글리산도 보이스의 곡선 객체 */
export const voiceCurves = (v) => [
  ...withNodes(v),
  ...withNodes(v?.gainEngineObj),
  ...(Array.isArray(v?.regions) ? v.regions.flatMap((r) => withNodes(r?.curve)) : []),
];

/** studio id → (doc) => curve objects. A new place that uses the shared curve slot adds itself here. / 새 자리는 여기 등록 */
const PLACES = new Map([
  ['tempo', (d) => (d?.voices || []).map((v) => v?.tempo?.curve)],
  ['cloud', (d) => ALL_CURVE_KEYS.map((k) => { try { return storedCurve(d, k) || null; } catch { return null; } })], // every stored curve: the six, the mask, numbers, shapes / 저장된 모든 곡선
  ['field', (d) => [d?.guiding]],
  ['space', (d) => (d?.sources || []).flatMap((s) => [s?.speed?.curve, s?.f?.curve])],
  ['risset', (d) => [d?.shapeEngine, ...(d?.regions || []).map((r) => r?.own?.shapeEngine)]],
]);

/** Register the curves of another studio document. / 다른 스튜디오 문서의 곡선 등록 */
export function registerCurvePlace(studioId, list) {
  PLACES.set(studioId, list);
}

const follows = (c) => !!c && typeof c === 'object' && c.engine === 'line' && c.lineFollow !== false && !!c.lineRef?.studio;

/** Refresh the followed lines among `curves`; returns how many changed. / 따라가는 선 갱신, 바뀐 개수 반환 */
function refreshCurves(curves, studio, cache, ownKey = null) {
  let n = 0;
  for (const c of curves) {
    if (!follows(c) || lineIsOwn(c.lineRef, studio)) continue;
    if (ownKey && String(c.lineRef.line) === ownKey) continue;
    const cap = captureCurveLine(c.lineRef, cache);
    if (!cap || cap.lineRef.sig === c.lineRef.sig) continue;
    c.lineY = cap.lineY;
    c.lineRef = cap.lineRef;
    n++;
  }
  return n;
}

let following = false;

/**
 * One pass over the documents open in the editor. No undo step. Returns the studios written.
 * 에디터에 열린 문서들을 한 번 훑음 (실행 취소 단계 없음). 쓴 스튜디오 목록 반환.
 */
export function followCurveLines(state = appState) {
  if (following) return [];
  following = true;
  const done = [];
  const cache = new Map();
  try {
    for (const [studio, list] of PLACES) {
      const raw = state.studioParams?.[studio];
      if (!raw || typeof raw !== 'object') continue;
      let any = false;
      try { any = list(raw).some(follows); } catch { any = false; }
      if (!any || !StudioRegistry.has(studio)) continue;
      const draft = StudioRegistry.getParams(studio); // a copy / 사본
      if (refreshCurves(list(draft), studio, cache) > 0) {
        StudioRegistry.setParams(studio, draft, { history: false });
        done.push(studio);
      }
    }
    const voices = state.voices || [];
    if (voices.some((v) => voiceCurves(v).some(follows))) {
      let n = 0;
      const mutate = () => { for (const v of voices) n += refreshCurves(voiceCurves(v), 'glissando', cache, null); };
      // probe on copies first, so a pass that changes nothing sends no event / 바뀌는 것이 없으면 이벤트도 없음
      const probe = voices.some((v) => voiceCurves(v).some((c) => {
        if (!follows(c) || lineIsOwn(c.lineRef, 'glissando')) return false;
        const cap = captureCurveLine(c.lineRef, cache);
        return !!cap && cap.lineRef.sig !== c.lineRef.sig;
      }));
      if (probe) {
        dispatch({ type: 'curve/follow', history: false, scope: ['canvas', 'gain', 'panels', 'matrix'], mutate });
        if (n) done.push('glissando');
      }
    }
  } catch (err) {
    console.error('[Flexatone] line follow failed:', err);
  } finally {
    following = false;
  }
  return done;
}

const FOLLOW_MS = 150;
let timer = 0;
let started = false;

/** Follow from now on: a pass shortly after every document change. / 문서가 바뀔 때마다 잠시 뒤 한 번 */
export function startCurveLineFollow() {
  if (started) return;
  started = true;
  subscribe((e) => {
    if (following) return; // our own write / 우리가 쓴 것
    const scope = e?.scope;
    if (scope && scope.size === 1 && (scope.has('transport') || scope.has('view') || scope.has('lang'))) return;
    clearTimeout(timer);
    timer = setTimeout(() => followCurveLines(), FOLLOW_MS);
  });
}

registerSelfCheck('curve line follow: places, own-document rule', (a) => {
  const ref = { studio: 'glissando', line: 'v1', inst: null, sig: 'x' };
  const line = { engine: 'line', lineRef: ref, lineY: [0, 1] };
  a.ok(follows(line), 'a line curve follows by default');
  a.ok(!follows({ ...line, lineFollow: false }), 'switched off');
  a.ok(!follows({ engine: 'harmonic', lineRef: ref }), 'only engine 16');
  a.ok(lineIsOwn(ref, 'glissando') && !lineIsOwn(ref, 'tempo'), 'own document');
  a.equal(PLACES.get('tempo')({ voices: [{ tempo: { curve: line } }] })[0], line, 'tempo place');
  a.equal(PLACES.get('space')({ sources: [{ speed: { curve: line }, f: { curve: null } }] })[0], line, 'space place');
  a.equal(PLACES.get('risset')({ shapeEngine: line }).filter(Boolean).length, 1, 'risset place');
  a.equal(PLACES.get('field')({ guiding: line })[0], line, 'field place');
  const v = { engine: 'morph', morphNodes: [line], gainEngineObj: { engine: 'harmonic', morphNodes: [] }, regions: [{ curve: line }] };
  a.equal(voiceCurves(v).filter(follows).length, 2, 'voice: morph node and region curve are found');
  a.equal(followCurveLines({ studioParams: {}, voices: [] }).length, 0, 'nothing to follow = nothing written');
}, { group: 'engine' });

// ==========================================================================
// The line written as its source function / 선을 원본 함수로 적기
// ==========================================================================

/**
 * Engine 16 reading a Glissando voice: the curve is that voice's pitch line rescaled, so it can be
 * written with the voice's own final function instead of "129 samples". Pitch on a log scale is linear
 * in the voice's y(t) (g = y); on a linear frequency scale it is linear in g = log₂(F₀ + (F₁ − F₀)·s(t)).
 * The written function is checked against the stored samples; any mismatch (stale copy, regions,
 * a trimmed line, f′ as pitch, clamped pitch …) falls back to the table text.
 * 16번 엔진이 글리산도 보이스를 읽을 때: 곡선은 그 보이스 음고 선의 재척도이므로 보이스 자신의 최종 함수로 적는다.
 * 저장된 표본과 맞지 않으면 (오래된 사본, 구간, 잘린 선, f′ 음고, 범위 제한 …) 표 설명으로 돌아간다.
 */
function lineSourceFormula(p, f) {
  const ref = p?.lineRef;
  const ys = p?.lineY;
  if (!ref || ref.studio !== 'glissando' || ref.heard || !Array.isArray(ys) || ys.length < 2) return null;
  const v = (sourceDoc('glissando', ref.inst ?? null)?.voices || []).find((x) => String(x.id) === String(ref.line));
  if (!v || (v.audioTarget || 'pos') !== 'pos') return null;
  if (Array.isArray(v.regions) && v.regions.length) return null;
  if (v.clip && !(v.clip.u0 <= 1e-9 && v.clip.u1 >= 1 - 1e-9)) return null;
  const log = v.logScale !== false;
  const f0 = clamp(getVoiceHz(v, 'f0'), FREQ_CLAMP_MIN, 18000);
  const f1 = clamp(getVoiceHz(v, 'f1'), FREQ_CLAMP_MIN, 18000);
  const y = (u) => evaluateCurveObjectY(v, u);
  // pitch = A + B·g(t) / 음고 = A + B·g(t)
  const g = log ? y : (u) => Math.log2(Math.max(1e-6, f0 + (f1 - f0) * y(u)));
  const B = log ? freqToMidi(f1) - freqToMidi(f0) : 12;
  if (Math.abs(B) < 1e-6) return null;
  const n = ys.length - 1;
  const G = ys.map((_, i) => g(i / n));
  if (!G.every(Number.isFinite)) return null;
  const lo = Math.min(...G);
  const hi = Math.max(...G);
  if (!(hi - lo > 1e-9)) return null;
  const L = G.map((x) => (B > 0 ? (x - lo) / (hi - lo) : (hi - x) / (hi - lo)));
  const ends = p.lineFit !== 'range' && Math.abs(ys[n] - ys[0]) > 1e-4;
  const model = ends ? G.map((x) => (x - G[0]) / (G[n] - G[0])) : L;
  const table = ends ? ys.map((x) => (x - ys[0]) / (ys[n] - ys[0])) : ys;
  for (let i = 0; i <= n; i++) if (Math.abs(model[i] - table[i]) > 2e-3) return null;
  const quot = (num, den) => (fac(den) === '1' ? num : `${/\s/.test(num) ? `(${num})` : num} / ${fac(den)}`);
  const d = G[n] - G[0];
  const head = ends
    ? d > 0 ? quot(sum([[1, 'g(t)'], [-G[0], '']]), d) : quot(sum([[G[0], ''], [-1, 'g(t)']]), -d)
    : B > 0 ? quot(sum([[1, 'g(t)'], [-lo, '']]), hi - lo) : quot(sum([[hi, ''], [-1, 'g(t)']]), hi - lo);
  const src = log
    ? finalCurveLines(v, { name: 'g', base: 'h' })
    : [`g(t) = log₂(${sum([[f0, ''], [f1 - f0, 's(t)']])})`, ...finalCurveLines(v, { name: 's', base: 'h' })];
  return [`${f} = ${head},  ${t('final.lineFrom', ref.name || v.name || '')}`, ...src.map((l) => `  ${l}`)];
}
setLineFormulaSource(lineSourceFormula);
