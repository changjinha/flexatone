/**
 * Flexatone — studios/trajectory-targets.js
 * Layer 2 (studios, pure): what "Import trajectory" means in each single-line studio. Each target
 * writes the trajectory and the link in ONE edit of its own document (one undo step).
 * 계층 2 (studios, 순수): 단일 선을 쓰는 각 스튜디오에서 "궤적 불러오기"가 뜻하는 것. 궤적과 연결을 한 번의 편집으로 기록.
 *
 *   Cloud   → the pitch-centre curve (lo / hi = lowest / highest pitch, ≤ 32 breakpoints) and the
 *             piece length = the voice's duration: the cloud is scattered around the glissando
 *   Tempo   → the subject: source 'curve' = the received line (pitch over its own length)
 *   Fractal → FIF mode: the interpolation points (≤ 9) and the pitch range / length — the fractal
 *             detail (vertical scales d) grows on the imported line
 *   Risset  → the line the field follows (follow.pts): the place on the circle, or the bell centre —
 *             the Risset document's follow.mode decides; the Glissando rate is never changed
 *   Glissando → one voice that the sends write (engine custom)
 * To add a studio: registerTrajectoryTarget(id, { apply }) here and put the send / receive buttons in its
 * strip (ui/trajectory-ui.js `createTrajectoryImportButton`). Sources: studios/trajectory-link.js
 * (Glissando) and audio/send-sources.js (every other studio).
 */

import { clamp, deepClone } from '../core/math-utils.js';
import { midiToFreq } from '../core/units.js';
import { registerSelfCheck, withIsolatedState, appState, createInitialState, resetHistory, createDefaultVoice, undo, dispatch } from '../core/state.js';
import {
  registerTrajectoryTarget, trajectoryBreakpoints, importTrajectory, getTrajLink, linksOfVoice, findLockedViolations, evaluateSends, setVoiceLinksLocked,
  addSend, buildSendPlan, moveInbound, getSends, MASTER, receivedVoiceId, unlinkTrajectory, listSourceLines,
  receivedVoiceIds, getInstanceTrajLink, isTrajectoryTarget, nodeKey, MEAN_LINE, ALL_LINES,
} from './trajectory-link.js';
import { ensureManager, addInstance, removeInstance, focusInstance, getFocusedInstance, getInstance } from '../core/manager-state.js';
import { editCloud, getCloudParams } from './cloud-studio.js';
import { editTempo, getTempoParams } from './tempo-studio.js';
import { editFractal, getFractalParams } from './fractal-studio.js';
import { FIF_MAX_POINTS } from './fractal/fractal-engine.js';
import { editDraw } from './draw-studio.js';
import { createStroke, roundRaw } from './draw/draw-engine.js';
import { editField } from './field-studio.js';
import { editSpace } from './space-studio.js';
import { editRisset, getRissetParams } from './risset-studio.js';

registerTrajectoryTarget('cloud', {
  apply(traj, { history = true, link = null } = {}) {
    const bp = trajectoryBreakpoints(traj, { maxPoints: 32 });
    editCloud((d) => {
      d.pitch.center = {
        ...d.pitch.center,
        engine: 'custom',
        lo: Number(clamp(bp.lo, 12, 120).toFixed(2)),
        hi: Number(clamp(bp.hi, 12, 120).toFixed(2)),
        reverse: false,
        inverse: false,
        customPoints: bp.points.map((p) => ({ x: p.x, y: p.y, handles: [] })),
      };
      d.length = Number(Math.max(1, traj.duration).toFixed(2));
      if (d.view) { d.view.curveTab = 'center'; d.view.tMin = 0; d.view.tMax = d.length; }
      d.trajLink = link;
    }, { history });
  },
});

registerTrajectoryTarget('tempo', {
  // the subject becomes the received curve (any studio's line) / 주제 = 받은 곡선 (어느 스튜디오의 선이든)
  apply(traj, { history = true, link = null } = {}) {
    editTempo((d) => {
      const L = Math.max(0.05, traj.duration);
      d.subject = { ...d.subject, source: 'curve', curve: traj.pts.map((p) => ({ s: Number((p.u * L).toFixed(4)), midi: Number(p.midi.toFixed(3)) })), curveLen: Number(L.toFixed(4)) };
      d.trajLink = link;
    }, { history });
  },
});

registerTrajectoryTarget('fractal', {
  apply(traj, { history = true, link = null } = {}) {
    // integer pitch range around the line, then breakpoints relative to it / 정수 음역을 잡고 그 안에서 꺾은점 계산
    let lo = Math.floor(traj.midiLo);
    let hi = Math.ceil(traj.midiHi);
    if (hi - lo < 2) { lo -= 6; hi += 6; }
    lo = clamp(lo, 12, 114);
    hi = clamp(hi, lo + 1, 120);
    const bp = trajectoryBreakpoints(traj, { maxPoints: FIF_MAX_POINTS, minGap: 0.02, lo, hi });
    let pts = bp.points;
    if (pts.length < 3) { // FIF needs an inner point to have something to refine / 내부 점이 하나는 있어야 함
      const mid = traj.pts[Math.floor(traj.pts.length / 2)];
      pts = [pts[0], { x: 0.5, y: Number(((mid.midi - lo) / (hi - lo)).toFixed(4)) }, pts[pts.length - 1]];
    }
    editFractal((d) => {
      d.mode = 'fif';
      d.preset = '';
      d.lo = lo;
      d.hi = hi;
      d.length = Number(clamp(traj.duration, 1, 240).toFixed(2));
      d.fif = { ...d.fif, points: pts.map((p) => ({ x: p.x, y: clamp(p.y, -0.5, 1.5) })) };
      // the whole received line is kept as the FIF base curve too: Base line → Curve makes that line itself fractal
      // 받은 선 전체를 FIF 기준 곡선으로도 저장: 기준선 → 곡선으로 바꾸면 그 선 자체를 프랙탈화
      const stride = Math.max(1, Math.ceil((traj.pts.length - 1) / 63));
      const cp = [];
      for (let i = 0; i < traj.pts.length; i += stride) cp.push(traj.pts[i]);
      if (cp[cp.length - 1] !== traj.pts[traj.pts.length - 1]) cp.push(traj.pts[traj.pts.length - 1]);
      const u0 = cp[0].u;
      const uSpan = Math.max(1e-9, cp[cp.length - 1].u - u0);
      const curvePts = cp.map((q) => ({ x: Number(((q.u - u0) / uSpan).toFixed(5)), y: Number(clamp((q.midi - lo) / (hi - lo), 0, 1).toFixed(5)), handles: [] })).filter((q, i, arr) => !i || q.x > arr[i - 1].x);
      if (curvePts.length >= 2) { curvePts[0].x = 0; curvePts[curvePts.length - 1].x = 1; d.fif.curve = { engine: 'custom', reverse: false, inverse: false, customPoints: curvePts }; }
      d.trajLink = link;
    }, { history });
  },
});

// Risset → the received line as { s, midi } points on the field clock (it starts where the source line
// starts). What it moves is the document's follow.mode: 'position' = the place on the circle (voice 0 sits
// on the line's pitch, the other voices keep their grid offsets), 'center' = the centre of the bell window.
// 리세 → 받은 선을 음장 시계 위의 점으로 저장. 무엇을 움직일지는 follow.mode (위치 / 종 중심).
registerTrajectoryTarget('risset', {
  apply(traj, { history = true, link = null } = {}) {
    const L = Math.max(0.05, traj.duration);
    editRisset((d) => {
      d.follow = { ...d.follow, on: true, start: Number(Math.max(0, traj.startTime || 0).toFixed(3)), pts: traj.pts.map((p) => ({ s: Number((p.u * L).toFixed(4)), midi: Number(p.midi.toFixed(3)) })) };
      d.trajLink = link;
    }, { history });
  },
});

// --- studios with several lines: the import fills one of them ----------------------------------
// Draw  → a stroke (raw points = the sampled line); re-imports replace that same stroke
// Field → the active particle's F0 / F1 / start / duration and the guiding curve (engine 'custom')
// Space → the active source's own pitch f_s(τ) (curve mode, lowest → highest pitch) and its timing
// 여러 선을 가진 스튜디오: 드로잉 = 스트로크 하나, 필드 = 활성 입자 + 가이드 곡선, 스페이스 = 활성 음원의 자체 음고

registerTrajectoryTarget('draw', {
  apply(traj, { history = true, link = null } = {}) {
    editDraw((d) => {
      const raw = traj.pts.map((p) => ({ t: traj.startTime + p.u * traj.duration, p: p.midi, w: 0.7 }));
      const at = link?.strokeId ? d.strokes.findIndex((s) => s.id === link.strokeId) : -1;
      let stroke;
      if (at >= 0) {
        stroke = d.strokes[at];
        stroke.raw = roundRaw(raw);
      } else {
        stroke = createStroke(d.strokes.length, raw, null);
        stroke.smooth = 0.05; // the line is already clean: keep it close to the voice / 이미 매끈한 선이므로 거의 그대로
        stroke.gainSource = 'fixed';
        d.strokes.push(stroke);
      }
      stroke.name = traj.name;
      stroke.direct = false;
      d.activeStrokeId = stroke.id;
      d.trajLink = link ? { ...link, strokeId: stroke.id } : link;
    }, { history });
  },
});

registerTrajectoryTarget('field', {
  apply(traj, { history = true, link = null } = {}) {
    const first = traj.pts[0].midi;
    const last = traj.pts[traj.pts.length - 1].midi;
    // The guide is y ∈ [0, 1] between the particle's F0 and F1. A line that returns to its start has
    // no usable F0 → F1 span, so the lowest / highest pitch are used instead.
    // 가이드는 입자의 F0–F1 사이 y. 시작·끝 음고가 같으면 최저·최고 음고를 사용
    const useEnds = Math.abs(last - first) >= 1;
    const m0 = useEnds ? first : traj.midiLo;
    const m1 = useEnds ? last : Math.max(traj.midiHi, traj.midiLo + 1);
    const span = m1 - m0;
    const bp = trajectoryBreakpoints({ ...traj, pts: traj.pts.map((p) => ({ u: p.u, midi: (p.midi - m0) / span })), midiLo: 0, midiHi: 1 }, { maxPoints: 32, lo: 0, hi: 1 });
    editField((d) => {
      const v = d.voices.find((x) => x.id === (link?.particleId || d.activeVoiceId)) || d.voices[0];
      if (!v) return;
      v.f0Midi = Number(clamp(m0, 0, 127).toFixed(2));
      v.f1Midi = Number(clamp(m1, 0, 127).toFixed(2));
      v.startTime = Number(Math.max(0, traj.startTime).toFixed(2));
      v.duration = Number(Math.max(0.1, traj.duration).toFixed(2));
      d.guiding = { ...d.guiding, engine: 'custom', customPoints: bp.points.map((p) => ({ x: p.x, y: p.y, handles: [] })) };
      d.activeVoiceId = v.id;
      d.trajLink = link ? { ...link, particleId: v.id } : link;
    }, { history });
  },
});

registerTrajectoryTarget('space', {
  apply(traj, { history = true, link = null } = {}) {
    const bp = trajectoryBreakpoints(traj, { maxPoints: 32 });
    editSpace((d) => {
      const s = d.sources.find((x) => x.id === (link?.sourceId || d.activeSourceId)) || d.sources[0];
      if (!s) return;
      s.f = {
        ...s.f,
        mode: 'curve',
        hz0: Number(midiToFreq(bp.lo).toFixed(3)),
        hz1: Number(midiToFreq(bp.hi).toFixed(3)),
        curve: { engine: 'custom', reverse: false, inverse: false, customPoints: bp.points.map((p) => ({ x: p.x, y: p.y, handles: [] })) },
      };
      s.start = Number(Math.max(0, traj.startTime).toFixed(2));
      s.duration = Number(Math.max(0.5, traj.duration).toFixed(2));
      d.activeSourceId = s.id;
      d.trajLink = link ? { ...link, sourceId: s.id } : link;
    }, { history });
  },
});

// Glissando → one voice per received line (engine custom); the receive record keeps which voice belongs to
// which line (`voices`: "<send id>:<line key>" → voice id; `voiceId` = the first). Name, colour, gain, timbre
// of those voices stay the user's: a voice whose line is no longer sent is given to a new line before any
// voice is made, and only the ones left over are removed.
// 글리산도 → 받은 선마다 보이스 하나 (엔진 custom). 받기 기록이 선 ↔ 보이스를 기억. 이름·색·게인·음색은 사용자 것:
// 선이 없어진 보이스는 새 선에 먼저 재사용하고, 남는 것만 삭제.
const GLISS_SHAPE_KEYS = ['f0Hz', 'f0Midi', 'f0Fine', 'f1Hz', 'f1Midi', 'f1Fine', 'logScale', 'engine', 'lastNonCustomEngine', 'customPoints', 'startTime', 'duration', 'regions'];
function glissandoShape(traj, index) {
  let lo = Math.floor(traj.midiLo);
  let hi = Math.ceil(traj.midiHi);
  if (hi - lo < 1) { lo -= 1; hi += 1; }
  lo = clamp(lo, 0, 126);
  hi = clamp(hi, lo + 1, 127);
  const bp = trajectoryBreakpoints(traj, { maxPoints: 48, minGap: 0.005, lo, hi });
  return createDefaultVoice(index, {
    f0Hz: midiToFreq(lo), f0Midi: lo, f0Fine: 0, f1Hz: midiToFreq(hi), f1Midi: hi, f1Fine: 0, logScale: true,
    engine: 'custom', lastNonCustomEngine: 'harmonic', regions: [],
    customPoints: bp.points.map((p) => ({ x: p.x, y: p.y, handles: [] })),
    startTime: Number(Math.max(0, traj.startTime).toFixed(3)), duration: Number(Math.max(0.05, traj.duration).toFixed(3)),
  });
}
function writeGlissandoSet(set, { history = true, link = null } = {}) {
  dispatch({
    type: 'sends/glissando',
    history,
    mutate: (s) => {
      const before = link?.voices && typeof link.voices === 'object' ? link.voices : {};
      const has = (id) => typeof id === 'string' && s.voices.some((v) => v.id === id);
      const map = {};
      const used = new Set();
      for (const { key } of set) if (has(before[key]) && !used.has(before[key])) { map[key] = before[key]; used.add(before[key]); }
      const spare = [...new Set([link?.voiceId, ...Object.values(before)])].filter((id) => has(id) && !used.has(id));
      let voices = s.voices.slice();
      for (const { key, traj } of set) {
        const shape = glissandoShape(traj, voices.length);
        const id = map[key] || spare.shift();
        if (id) {
          map[key] = id;
          voices = voices.map((x) => {
            if (x.id !== id) return x;
            const v = { ...x };
            for (const k of GLISS_SHAPE_KEYS) v[k] = deepClone(shape[k]);
            return v;
          });
        } else {
          voices.push({ ...shape, name: `⤵ ${traj.name || 'Send'}` });
          map[key] = shape.id;
        }
      }
      if (spare.length) { // received voices left without a line / 선이 없어진 받은 보이스
        voices = voices.filter((v) => !spare.includes(v.id));
        if (!voices.some((v) => v.id === s.activeVoiceId)) s.activeVoiceId = voices[0].id;
        s.selectedVoiceIds = (s.selectedVoiceIds || []).filter((id) => voices.some((v) => v.id === id));
        if (!s.selectedVoiceIds.length) s.selectedVoiceIds = [s.activeVoiceId];
      }
      s.voices = voices;
      const record = link ? { ...link, voiceId: map[set[0].key], voices: map } : link;
      s.studioParams = { ...(s.studioParams || {}), glissando: { ...(s.studioParams?.glissando || {}), trajLink: record } };
    },
  });
}
registerTrajectoryTarget('glissando', {
  apply(traj, opts) { writeGlissandoSet([{ key: '', traj }], opts); },
  applySet: writeGlissandoSet,
});

registerSelfCheck('Sends: Glissando → Cloud / Tempo / Fractal, lock is detected, linked edits follow, chains and Master, undo is one step', (a) => {
  withIsolatedState(() => {
    Object.assign(appState, createInitialState());
    const mk = (i, m0, m1, duration) => createDefaultVoice(i, { f0Midi: m0, f0Hz: midiToFreq(m0), f1Midi: m1, f1Hz: midiToFreq(m1), duration });
    appState.voices = [mk(0, 50, 74, 6), mk(1, 60, 55, 3)];
    appState.activeVoiceId = appState.voices[0].id;
    resetHistory();
    let v = appState.voices[0];

    a.ok(importTrajectory('cloud', v).ok, 'cloud import');
    const c = getCloudParams();
    a.near(c.pitch.center.lo, 50, 0.05, 'cloud centre starts at F0');
    a.near(c.pitch.center.hi, 74, 0.05, 'cloud centre reaches F1');
    a.near(c.length, 6, 1e-6, 'cloud length = voice duration');
    a.ok(getTrajLink('cloud')?.sends?.length === 1 && getSends()[0].locked === true, 'receive record stored, send locked');
    a.ok(undo(), 'one undo step');
    a.ok(getTrajLink('cloud') === null && getSends().length === 0 && getCloudParams().length !== 6, 'undo removes the send, the import and the record together');
    v = appState.voices[0]; // undo replaced the voice objects / 실행 취소가 보이스 객체를 교체함

    importTrajectory('cloud', v);
    importTrajectory('fractal', v);
    importTrajectory('tempo', appState.voices[1]);
    const f = getFractalParams();
    a.ok(f.mode === 'fif' && f.fif.points.length >= 3 && f.fif.points.length <= FIF_MAX_POINTS, 'fractal FIF points');
    a.ok(f.fif.base === 'points' && f.fif.curve.engine === 'custom' && f.fif.curve.customPoints.length >= 2 && f.fif.curve.customPoints.length <= 65 && Math.abs(f.lo + f.fif.curve.customPoints[0].y * (f.hi - f.lo) - 50) < 0.05, 'fractal: the received line is also kept as the FIF base curve');
    a.near(f.lo + f.fif.points[0].y * (f.hi - f.lo), 50, 0.05, 'fractal line starts at F0');
    const sub = getTempoParams().subject;
    a.ok(sub.source === 'curve' && Math.abs(sub.curve[0].midi - 60) < 0.01 && Math.abs(sub.curveLen - 3) < 1e-3, 'tempo subject = received curve of voice 2');
    a.equal(linksOfVoice(v.id).map((x) => x.studio).join(), 'cloud,fractal', 'voice knows its studios');

    a.equal(findLockedViolations().length, 0, 'nothing changed yet');
    v.name = 'renamed';
    v.baseGain = 0.2;
    a.equal(findLockedViolations().length, 0, 'sound-only edits are free');
    v.f1Midi = 80;
    v.f1Hz = midiToFreq(80);
    a.equal(findLockedViolations().length, 2, 'a shape edit of a locked voice is detected (two sends)');
    v.f1Midi = 74; v.f1Hz = midiToFreq(74);

    setVoiceLinksLocked(v.id, false); // linked editing / 연동 편집
    v.duration = 9;
    a.equal(evaluateSends().join(), 'cloud,fractal', 'unlocked sends follow the voice');
    a.near(getCloudParams().length, 9, 1e-6, 'cloud followed the new duration');
    a.near(getFractalParams().length, 9, 1e-6, 'fractal followed');
    a.equal(evaluateSends().length, 0, 'second evaluation is a no-op');

    // chain: Glissando → Cloud → Draw, and Glissando → Draw (add) listed first / 사슬
    unlinkTrajectory('fractal');
    const r1 = addSend({ from: { studio: 'glissando', line: appState.voices[1].id }, to: 'draw', mode: 'add' });
    const r2 = addSend({ from: { studio: 'cloud', line: 'centre' }, to: 'draw', mode: 'replace' });
    a.ok(r1.ok && r2.ok, 'two sends into Draw');
    let p = buildSendPlan();
    a.ok(p.order.indexOf('cloud') < p.order.indexOf('draw'), 'Cloud is evaluated before Draw');
    a.equal(p.inbound.get('draw').map((e) => e.from).join(), 'glissando,cloud', 'Draw receives add first, then replace');
    a.ok(moveInbound('draw', r2.id, -1), 'reorder inside Draw');
    p = buildSendPlan();
    a.equal(p.inbound.get('draw').map((e) => e.mode).join(), 'replace,add', 'now replace first, then add');
    a.ok(addSend({ from: { studio: 'draw', line: 'mean' }, to: 'cloud' }).reason === 'loop', 'a direct send that closes a loop is refused');

    // master: every receiver except the source; loops skipped / 마스터
    const fl = listSourceLines('fractal')[0];
    a.ok(!!fl, 'fractal offers a line');
    const rm = addSend({ from: { studio: 'fractal', line: fl?.key }, to: MASTER });
    a.ok(rm.ok, 'master send');
    p = buildSendPlan();
    const via = p.edges.filter((e) => e.sendId === rm.id);
    a.ok(via.length >= 5 && !via.some((e) => e.to === 'fractal'), 'master → all receivers but Fractal');
    a.ok(via.some((e) => e.to === 'glissando') && receivedVoiceId(), 'Glissando received a voice');
    unlinkTrajectory('space');
    a.ok(getSends().find((s) => s.id === rm.id).except.includes('space'), 'unlink from a master send = except');
  });
}, { group: 'studio' });

registerSelfCheck('Sends: Risset follows a received line (place on the circle, or the bell centre); the Glissando rate is not changed', (a) => {
  withIsolatedState(() => {
    Object.assign(appState, createInitialState());
    appState.voices = [createDefaultVoice(0, { f0Midi: 48, f0Hz: midiToFreq(48), f1Midi: 60, f1Hz: midiToFreq(60), startTime: 1, duration: 4, engine: 'linear' })];
    appState.activeVoiceId = appState.voices[0].id;
    resetHistory();
    const rate0 = getRissetParams().rateHz;
    a.ok(importTrajectory('risset', appState.voices[0]).ok, 'risset import');
    const p = getRissetParams();
    a.ok(p.follow.on && p.follow.mode === 'position' && p.follow.pts.length >= 2, 'the line is stored and leads');
    a.near(p.follow.start, 1, 1e-6, 'it starts where the voice starts');
    a.near(p.follow.len, 4, 1e-3, 'its length = the voice duration');
    a.equal(p.rateHz, rate0, 'the Glissando rate is untouched');
    a.ok(getTrajLink('risset')?.sends?.length === 1, 'receive record stored');
    a.ok(undo(), 'one undo step');
    a.ok(!getRissetParams().follow.on && getSends().length === 0, 'undo removes the send and the line together');
  });
}, { group: 'studio' });

registerSelfCheck('Sends: instances are the nodes — Glissando 1 → Grid → Glissando 2 is a chain, a stored instance is written, one voice per line', (a) => {
  withIsolatedState(() => {
    Object.assign(appState, createInitialState());
    ensureManager();
    if (!isTrajectoryTarget('grid')) { a.ok(true, 'Grid not registered in this build'); return; }
    const mk = (i, m0, m1, startTime, duration) => createDefaultVoice(i, { f0Midi: m0, f0Hz: midiToFreq(m0), f1Midi: m1, f1Hz: midiToFreq(m1), startTime, duration });
    appState.voices = [mk(0, 50, 62, 0, 4), mk(1, 67, 60, 1, 3)];
    appState.activeVoiceId = appState.voices[0].id;
    resetHistory();
    const g1 = getFocusedInstance('glissando');
    const g2 = addInstance('glissando'); // not in the editor: a stored document / 에디터에 없는 인스턴스
    const grid = addInstance('grid');
    const G2 = `glissando@${g2.id}`;
    a.ok(g1 && nodeKey('glissando', g1.id) === 'glissando' && nodeKey('glissando', g2.id) === G2, 'node keys: editor = studio, other instance = studio@id');

    const r1 = addSend({ from: { studio: 'glissando', line: ALL_LINES, inst: g1.id }, to: 'grid' });
    const r2 = addSend({ from: { studio: 'grid', line: ALL_LINES, inst: grid.id }, to: 'glissando', toInst: g2.id });
    a.ok(r1.ok && r2.ok, `Glissando 1 → Grid → Glissando 2 is accepted (${r1.reason || ''} ${r2.reason || ''})`);
    let p = buildSendPlan();
    a.equal(p.edges.map((e) => e.status).join(), 'ok,ok', 'no loop: the two Glissandos are different nodes');
    a.equal([p.stage.get('glissando'), p.stage.get('grid'), p.stage.get(G2)].join(), '0,1,2', 'stages 0 / 1 / 2');

    const editorVoices = appState.voices;
    const carried = listSourceLines('grid', grid.id).filter((l) => l.key !== MEAN_LINE);
    a.ok(carried.length >= 2, `the Grid carries the lines of Glissando 1 (${carried.length})`);
    const link = getInstanceTrajLink('glissando', g2.id);
    const ids = Object.values(link?.voices || {});
    const stored = () => getInstance(g2.id).doc.voices;
    a.equal(ids.length, carried.length, 'one voice per line in the receive record');
    a.ok(ids.every((id) => stored().some((v) => v.id === id && v.engine === 'custom')), 'the voices are in the STORED document of Glissando 2');
    a.ok(appState.voices === editorVoices && appState.voices.length === 2 && receivedVoiceIds().size === 0, 'the Glissando in the editor is untouched');
    const firstId = link.voices[`${r2.id}:${carried[0].key}`];
    const startOf = (id) => stored().find((v) => v.id === id)?.startTime;
    a.near(startOf(firstId), carried[0].pts[0].t, 0.01, 'a received voice starts where its line starts');

    // linked: an edit of Glissando 1 goes through the Grid into the stored Glissando 2 / 연동
    appState.voices[0].startTime = 2;
    a.equal(evaluateSends().join(), G2, 'only the stored Glissando 2 is rewritten');
    a.near(startOf(firstId), listSourceLines('grid', grid.id)[0].pts[0].t, 0.01, 'the same voice followed (kept its id)');
    a.equal(evaluateSends().length, 0, 'second evaluation is a no-op');

    // which instance is in the editor does not change the routing / 에디터에 무엇이 있든 라우팅은 같음
    focusInstance(g2.id);
    p = buildSendPlan();
    a.equal([p.stage.get(`glissando@${g1.id}`), p.stage.get('grid'), p.stage.get('glissando')].join(), '0,1,2', 'after focusing Glissando 2 the same chain, keys swapped');
    a.equal(evaluateSends().length, 0, 'nothing is rewritten by a focus change');
    a.equal(receivedVoiceIds().size, carried.length, 'the received voices are now the editor’s');

    // refusals / 거부
    const rv = [...receivedVoiceIds()][0];
    a.equal(addSend({ from: { studio: 'glissando', line: rv, inst: g2.id }, to: 'grid' }).reason, 'loop', 'Glissando 2 → Grid would close a loop');
    a.equal(addSend({ from: { studio: 'glissando', line: rv, inst: g2.id }, to: 'glissando', toInst: g2.id }).reason, 'self', 'an instance cannot send to itself');
    const n = getSends().length;
    a.ok(addSend({ from: { studio: 'glissando', line: rv, inst: g2.id }, to: 'cloud' }).ok && undo() && getSends().length === n, 'undo of a send is one step');

    // fewer lines → the voices left over go; the receiving instance removed → the send waits / 선이 줄면 남는 보이스 삭제
    focusInstance(g1.id);
    appState.voices = [appState.voices[0]];
    appState.activeVoiceId = appState.voices[0].id;
    evaluateSends();
    const left = listSourceLines('grid', grid.id).filter((l) => l.key !== MEAN_LINE).length;
    a.equal(Object.keys(getInstanceTrajLink('glissando', g2.id).voices).length, left, 'the record follows the number of lines');
    a.ok(left < carried.length && stored().length === 1 + left, 'voices without a line were removed, the user’s own voice stayed');
    a.ok(removeInstance(g2.id), 'remove Glissando 2');
    a.equal(buildSendPlan().edges.map((e) => e.status).join(), 'ok,away', 'its send is not redirected to another instance');
    a.equal(evaluateSends().length, 0, 'and nothing is written');
    a.equal(appState.voices.length, 1, 'the Glissando in the editor is still untouched');
  });
}, { group: 'studio' });
