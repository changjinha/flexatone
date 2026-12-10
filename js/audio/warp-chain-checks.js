/**
 * Flexatone — audio/warp-chain-checks.js
 * Layer 3 (audio): self-checks of the Warp chain (a Warp track bent by another Warp track) and of the
 * lines "as heard" that Sends can read. Logic: audio/manager-mixer.js (`warpOf`, `getTrackChain`,
 * `heardLineMap`), core/manager-state.js (`warpChainFor`, `warpChainLoops`, `warpClosureFor`),
 * studios/trajectory-link.js (`from.heard`, `edge.deps`).
 * 계층 3 (audio): 곡률 연쇄(곡률 트랙을 휘는 곡률 트랙)와 보내기가 읽는 "들리는 선"의 자가진단.
 */

import { appState, registerSelfCheck, withIsolatedState, createInitialState, createDefaultVoice, resetHistory } from '../core/state.js';
import { midiToFreq } from '../core/units.js';
import { ensureManager, addInstance, getInstance, getFocusedInstance, setInstanceWarp, warpChainFor, warpChainLoops, warpClosureFor } from '../core/manager-state.js';
import { getTrackWarp, getTrackChain, heardLineMap } from './manager-mixer.js';
import { addSend, setSend, buildSendPlan, listSourceLines, isTrajectoryTarget, nodeKey, getInstanceTrajLink } from '../studios/trajectory-link.js';

registerSelfCheck('Warp chain: a Warp track bent by another (B then A), drawn bent, loop refused; a line "as heard" follows both and is ordered after them', (a) => {
  withIsolatedState(() => {
    Object.assign(appState, createInitialState());
    ensureManager();
    const line = (m0, m1) => createDefaultVoice(0, { f0Midi: m0, f0Hz: midiToFreq(m0), f1Midi: m1, f1Hz: midiToFreq(m1), startTime: 0, duration: 4, engine: 'linear' });
    appState.voices = [line(60, 60)];
    appState.activeVoiceId = appState.voices[0].id;
    resetHistory();
    const tgt = getFocusedInstance('glissando');
    const mkWarp = (m1) => {
      const inst = addInstance('glissando');
      getInstance(inst.id).doc = { voices: [line(60, m1)], activeVoiceId: null, params: null };
      return inst.id;
    };
    const B = mkWarp(72); // +12 st over 4 s / 4초 동안 +12반음
    const A = mkWarp(67); // +7 st over 4 s
    setInstanceWarp(B, { on: true });
    setInstanceWarp(A, { on: true, targets: [B] }); // aimed at nothing audible: only the chain can carry it / 들리는 대상 없음
    a.near(getTrackWarp(tgt.id)(2, 60), 66, 0.05, 'B alone: +6 st at the middle');
    a.ok(getTrackChain(B) === null && warpChainFor(getInstance(B)).length === 0, 'naming a Warp track under "Bends" is not a chain');

    setInstanceWarp(A, { chain: [B] });
    a.equal(warpChainFor(getInstance(B)).map((i) => i.id).join(), A, 'A bends the Warp track B');
    a.near(getTrackWarp(tgt.id)(2, 60), 69.5, 0.05, 'the target hears B, then A: 60 → 66 → 69.5');
    a.near(getTrackChain(B)(2, 66), 69.5, 0.05, 'B’s own line is drawn where A puts it');
    a.near(getTrackWarp(tgt.id)(5, 60), 60, 1e-6, 'outside B’s clip neither bends');
    a.equal(warpClosureFor(tgt).map((i) => i.id).join(), `${B},${A}`, 'the target depends on B and, through it, on A');
    a.ok(warpChainLoops(B, A) && !warpChainLoops(A, B), 'B bending A would close the loop');
    setInstanceWarp(B, { chain: [A] }); // forced loop: cut where it closes, no endless recursion / 강제 순환: 닫히는 곳에서 잘림
    a.ok(Number.isFinite(getTrackWarp(tgt.id)(2, 60)), 'a forced loop of chains still evaluates');
    setInstanceWarp(B, { chain: [] });

    // lines as heard / 들리는 선
    const h = heardLineMap(tgt.id);
    a.near(h.map(2, 60), 69.5, 0.05, 'heard map = the track’s Warp at the clip’s own time');
    const vid = appState.voices[0].id;
    a.near(listSourceLines('glissando', tgt.id).find((l) => l.key === vid).pts.at(-1).m, 60, 1e-6, 'as written: the flat line');
    a.near(listSourceLines('glissando', tgt.id, { heard: true }).find((l) => l.key === vid).pts.at(-1).m, 79, 0.3, 'as heard: it ends 12 + 7 st higher (read inside the clip fades)');
    if (!isTrajectoryTarget('cloud')) { a.ok(true, 'receivers not registered in this build'); return; }
    const r = addSend({ from: { studio: 'glissando', line: vid, inst: tgt.id, heard: true }, to: 'cloud' });
    a.ok(r.ok, 'send the heard line to Cloud');
    const centre = () => appState.studioParams.cloud.pitch.center;
    a.near(centre().hi, 79, 0.3, 'Cloud received the bent line');
    let p = buildSendPlan();
    a.equal([...p.edges[0].deps].sort().join(), [nodeKey('glissando', A), nodeKey('glissando', B)].sort().join(), 'the edge depends on both Warp tracks');
    a.ok(p.stage.get('cloud') === 1, 'the receiver comes after them');
    a.equal(addSend({ from: { studio: 'cloud', line: 'centre' }, to: 'glissando', toInst: B }).reason, 'loop', 'Cloud → Warp track B would feed the line it reads');
    a.ok(setSend(r.id, { heard: false }), 'switch back to "as written"');
    a.near(centre().hi - centre().lo, 12, 0.01, 'the flat line again (a flat line gets a ±6 st range)');
    a.ok(addSend({ from: { studio: 'cloud', line: 'centre' }, to: 'glissando', toInst: B }).ok && getInstanceTrajLink('glissando', B), 'without "as heard" Cloud → B is no loop');
  });
}, { group: 'audio' });
