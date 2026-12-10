/**
 * Flexatone — ui/live-view.js
 * Live view gestures: while a view is dragged (orbit, pan) or wheeled, its view fields are changed on the document the
 * monitors draw from and only the studio's monitors are drawn again (render scope LIVE_VIEW → the workspace's
 * renderLive()). The document is written once, when the gesture ends (or `settleMs` after the last wheel step).
 * A view edit used to be a full document commit per pointer move: deep copies, autosave, every panel and toolbox
 * synced again — that, not the drawing, made the 3-D monitors stutter.
 *
 * 라이브 보기 제스처: 보기를 끌거나(회전·이동) 휠로 움직이는 동안 모니터가 읽는 문서의 보기 필드만 바꾸고 스튜디오의
 * 모니터만 다시 그림 (렌더 범위 LIVE_VIEW → 작업 공간의 renderLive()). 문서 기록은 제스처가 끝날 때 한 번
 * (휠은 마지막 단계 후 settleMs). 예전에는 포인터 이동마다 문서 전체 커밋 — 깊은 복사·자동 저장·모든 패널 동기화 —
 * 이 일어나 3D 모니터가 버벅였음.
 */

import { registerSelfCheck } from '../core/state.js';

/** Render scope of a live view frame: monitors only. / 라이브 보기 프레임의 렌더 범위: 모니터만 */
export const LIVE_VIEW = 'liveView';

const copy = (v) => (v === undefined ? undefined : structuredClone(v));

/**
 * @param {{ keys: string[], doc: () => object, commit: (fn: (draft: object) => void) => void, redraw: () => void, settleMs?: number }} o
 *   keys   — top-level document fields that hold the view (e.g. ['view', 'view3d']) / 보기를 담은 최상위 필드
 *   doc    — the document object the monitors draw from (mutated in place while live) / 모니터가 읽는 문서 (라이브 중 직접 변경)
 *   commit — writes a draft edit to the store (history: false) / 저장소에 기록
 *   redraw — asks for a LIVE_VIEW frame / LIVE_VIEW 프레임 요청
 */
export function createLiveView({ keys, doc, commit, redraw, settleMs = 250 }) {
  let snap = null; // the live view fields; null = nothing pending / 라이브 보기 값 (null = 없음)
  let timer = 0;
  const take = (d) => Object.fromEntries(keys.map((k) => [k, copy(d[k])]));
  const put = (d, s) => { for (const k of keys) if (s[k] !== undefined) d[k] = copy(s[k]); };
  const api = {
    /** A gesture is in progress (fields not written yet). / 제스처 진행 중 */
    active: () => !!snap,
    /**
     * One gesture step: `fn(doc)` edits the view fields; the monitors are drawn again. `{ settle: true }` (wheel)
     * writes the document by itself `settleMs` after the last step. / 제스처 한 단계 (settle: 마지막 단계 후 자동 기록)
     */
    set(fn, { settle = false } = {}) {
      const d = doc();
      if (!d) return;
      if (snap) put(d, snap); // the document was replaced meanwhile: carry on from the live values / 그새 문서가 바뀌었으면 라이브 값에서 이어감
      fn(d);
      snap = take(d);
      clearTimeout(timer);
      if (settle) timer = setTimeout(api.end, settleMs);
      redraw();
    },
    /** Put the live values back on a freshly read document (a full render during the gesture). / 새로 읽은 문서에 라이브 값 복원 */
    reapply(d) {
      if (snap && d) put(d, snap);
      return d;
    },
    /** End of the gesture: write the view once. / 제스처 끝: 보기를 한 번 기록 */
    end() {
      clearTimeout(timer);
      timer = 0;
      if (!snap) return;
      const s = snap;
      snap = null;
      commit((d) => put(d, s));
    },
    /** Drop a pending gesture without writing (studio unmounted). / 기록 없이 버림 */
    cancel() { clearTimeout(timer); timer = 0; snap = null; },
  };
  return api;
}

registerSelfCheck('Live view: steps change the drawn document only; one commit at the end; a replaced document keeps the live values', (a) => {
  let doc = { view: { az: 0, el: 10 }, other: 1 };
  const commits = [];
  let redraws = 0;
  const lv = createLiveView({ keys: ['view'], doc: () => doc, commit: (fn) => { const d = structuredClone(doc); fn(d); commits.push(d); }, redraw: () => { redraws++; } });
  lv.set((d) => { d.view.az = 5; });
  lv.set((d) => { d.view.az += 5; });
  a.equal(doc.view.az, 10, 'drawn document follows');
  a.equal(commits.length, 0, 'no commit while dragging');
  a.equal(redraws, 2, 'one redraw per step');
  doc = { view: { az: 0, el: 10 }, other: 2 }; // a full render read a new document / 새 문서
  a.equal(lv.reapply(doc).view.az, 10, 'reapply keeps live values');
  lv.set((d) => { d.view.el = 20; });
  lv.end();
  a.equal(commits.length, 1, 'one commit');
  a.equal(commits[0].view.az, 10);
  a.equal(commits[0].view.el, 20);
  a.equal(commits[0].other, 2, 'other fields untouched');
  lv.end();
  a.equal(commits.length, 1, 'second end is a no-op');
  a.ok(!lv.active());
});
