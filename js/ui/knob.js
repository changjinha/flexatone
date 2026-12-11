/**
 * Flexatone — ui/knob.js
 * Layer 4 (ui): Controls — the sliders of the studios drawn as rotary knobs (the default), laid out as a compact grid
 * of tiles (label · knob · number). Settings → Display → Controls switches to the classic sliders. A browser
 * preference for every studio (localStorage), not part of the project; the Manager's faders stay sliders.
 *
 * How: each <input type="range"> stays in the DOM, transparent, on top of the knob drawing. Everything that
 * works with sliders keeps working unchanged: its `input` / `change` listeners, double-click → default
 * (slider-reset.js), MIDI learn, automation, help hover, keyboard arrows. Only the pointer gesture differs:
 * drag up / right = more, Shift = fine (×10 slower). Beside every knob a small ▲▼ steps it (held = repeats,
 * Shift = fine), and double-clicking a knob's value text opens a box to type the number (Enter / Esc).
 * Nothing in the studios knows about knobs: rack-layout
 * calls syncKnobs(workspace, on) after every render, and the conversion is undone the same way (off).
 *
 *   syncKnobs(root, on, skip)  every range under root → knob (on), or back to a slider (off); idempotent.
 *                              `skip`: selector of areas left alone (the Manager panel)
 *   knobsOn() / setKnobsOn(on) / onKnobsChange(fn)
 *
 * Layout / 배치 — the slider's surroundings are read as one of these shapes and turned into a tile:
 *   A  column [head (label … number), range]      → [head, knob, number]
 *   M  column [label, range, value?]              → same order, centred
 *   B  row    [label, range, value / number / ☐]  → label above, knob, the rest on one line below
 *   C  column [label, row [range, number, ☐]]     → as B (the inner row is flattened)
 *   Tiles next to each other flow into a grid: a box holding only tiles becomes the grid; otherwise each run of
 *   neighbouring tiles is wrapped in a grid row of its own and the other children keep their layout.
 *   A box that already has 4+ grid columns of tiles only (mixers, ADSR) keeps its columns, with upright tiles.
 *   Anything else (toolbar zooms, inline value chips, big cards) → the knob just takes the range's place.
 * 계층 4 (ui): 슬라이더를 노브(기본)로 그리고 라벨·노브·숫자 타일을 촘촘한 격자로 배치. 설정 → 화면 → 컨트롤에서
 * 슬라이더로 바꿀 수 있음. 모든 스튜디오에 적용되는 브라우저 설정 (매니저 페이더는 슬라이더 유지).
 * range 입력은 투명하게 노브 위에 남아 기존 기능이 그대로 동작. 끄면 원래 슬라이더로 되돌림.
 * 모든 노브 옆에 작은 ▲▼ (누르고 있으면 반복, Shift = 미세), 값 글자를 더블클릭하면 숫자를 직접 입력.
 */

const NS = 'http://www.w3.org/2000/svg';
const KEY = 'flexatone.controls'; // 'knobs' (default) | 'sliders'
const A0 = 135; // start angle (deg, clockwise from 3 o'clock) / 시작 각도
const SWEEP = 270;
const PX_FULL = 160; // pixels of drag for the whole range / 전체 범위 드래그 거리

const listeners = new Set();
/** Knobs instead of sliders? (default: yes) / 노브 사용? (기본 예) */
export function knobsOn() {
  try { return globalThis.localStorage?.getItem(KEY) !== 'sliders'; } catch { return true; }
}
export function setKnobsOn(on) {
  try { globalThis.localStorage?.setItem(KEY, on ? 'knobs' : 'sliders'); } catch { /* session only */ }
  globalThis.document?.documentElement.classList.toggle('fx-knobs', !!on);
  for (const fn of listeners) fn(!!on);
}
/** Called with the new value when the choice changes. / 바뀌면 호출 */
export function onKnobsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
globalThis.document?.documentElement.classList.toggle('fx-knobs', knobsOn());

const valueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

function arcPath(r, a, b) {
  const p = (deg) => { const t = (deg * Math.PI) / 180; return [r * Math.cos(t), r * Math.sin(t)]; };
  const [x0, y0] = p(a);
  const [x1, y1] = p(b);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const roundStr = (v) => (Math.abs(v) >= 100 ? String(Math.round(v * 10) / 10) : String(Math.round(v * 1000) / 1000));

/** range input → its knob state (drawing, listeners, how to undo the layout). / range → 노브 상태 */
const states = new WeakMap();

/** The knob drawing + pointer gesture of one range (made once, reused when switched on again). */
function knobState(range) {
  let st = states.get(range);
  if (st) return st;
  const wrap = document.createElement('span');
  wrap.className = 'fx-knob';
  const dial = document.createElement('span'); // the round part; the range lies on it / 둥근 부분 (range가 위에 놓임)
  dial.className = 'fx-knob-dial';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-16 -16 32 32');
  svg.setAttribute('aria-hidden', 'true');
  const mk = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.appendChild(n); return n; };
  mk('path', { d: arcPath(12.5, A0, A0 + SWEEP), class: 'fx-knob-track' });
  const val = mk('path', { class: 'fx-knob-val' });
  mk('circle', { r: 9, class: 'fx-knob-cap' });
  const tick = mk('line', { class: 'fx-knob-tick' });
  dial.append(svg);
  // ▲▼ beside the knob: one step per click, held = repeats, Shift = fine / 노브 옆 ▲▼: 한 칸씩, 누르고 있으면 반복, Shift = 미세
  const stepper = document.createElement('span');
  stepper.className = 'fx-knob-step';
  const arrow = (dir) => {
    const b = document.createElement('span');
    b.className = dir > 0 ? 'fx-knob-up' : 'fx-knob-down';
    b.setAttribute('role', 'button');
    b.setAttribute('aria-label', dir > 0 ? 'Increase' : 'Decrease');
    b.dataset.dir = String(dir);
    stepper.append(b);
  };
  arrow(1); arrow(-1);
  wrap.append(dial, stepper);

  const lo = () => Number(range.min || 0);
  const hi = () => Number(range.max || 100);
  const draw = () => {
    if (!st.on) return;
    const a = lo(); const b = hi();
    const v = Number(valueDesc.get.call(range));
    const f = b > a ? Math.min(1, Math.max(0, (v - a) / (b - a))) : 0;
    // bipolar range: the arc starts at zero / 양극 범위: 0에서 시작
    const f0 = a < 0 && b > 0 ? -a / (b - a) : 0;
    const d0 = A0 + SWEEP * Math.min(f, f0);
    const d1 = A0 + SWEEP * Math.max(f, f0);
    val.setAttribute('d', d1 - d0 > 0.5 ? arcPath(12.5, d0, d1) : '');
    const ta = ((A0 + SWEEP * f) * Math.PI) / 180;
    tick.setAttribute('x1', (3.5 * Math.cos(ta)).toFixed(2)); tick.setAttribute('y1', (3.5 * Math.sin(ta)).toFixed(2));
    tick.setAttribute('x2', (8.5 * Math.cos(ta)).toFixed(2)); tick.setAttribute('y2', (8.5 * Math.sin(ta)).toFixed(2));
    const c = getComputedStyle(range).accentColor;
    wrap.style.setProperty('--knob', c && c !== 'auto' ? c : 'var(--fx-accent)');
    wrap.classList.toggle('is-disabled', range.disabled);
    wrap.title = roundStr(v);
  };
  st = { on: false, wrap, dial, draw, undo: null };
  states.set(range, st);
  range.addEventListener('input', draw);

  let hold = null;
  const stopHold = () => {
    if (!hold) return;
    clearTimeout(hold.t);
    const moved = hold.moved;
    hold = null;
    if (moved) range.dispatchEvent(new Event('change', { bubbles: true }));
  };
  stepper.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b || !st.on || e.button !== 0 || range.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    stopHold();
    const dir = Number(b.dataset.dir);
    hold = { moved: false, t: 0 };
    const tick1 = (first) => {
      if (!hold) return;
      if (nudge(range, dir, e.shiftKey)) hold.moved = true;
      hold.t = setTimeout(() => tick1(false), first ? 380 : 55);
    };
    tick1(true);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) stepper.addEventListener(ev, stopHold);
  stepper.addEventListener('dblclick', (e) => e.stopPropagation()); // fast clicks are steps, not a reset / 빠른 클릭은 리셋이 아님

  let drag = null;
  range.addEventListener('pointerdown', (e) => {
    if (!st.on || e.button !== 0 || range.disabled) return;
    e.preventDefault(); // no native slider jump / 기본 슬라이더 점프 막기
    range.focus({ preventScroll: true });
    range.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, v: Number(range.value), moved: false };
    wrap.classList.add('is-drag');
  });
  range.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const a = lo(); const b = hi();
    const px = (drag.y - e.clientY) + (e.clientX - drag.x) * 0.5;
    const per = (b - a) / PX_FULL / (e.shiftKey ? 10 : 1);
    const step = Number(range.step) || 0;
    let v = Math.min(b, Math.max(a, drag.v + px * per));
    if (step > 0) v = a + Math.round((v - a) / step) * step;
    const before = range.value;
    range.value = String(v);
    if (range.value === before) return;
    drag.moved = true;
    range.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    wrap.classList.remove('is-drag');
    if (moved) range.dispatchEvent(new Event('change', { bubbles: true }));
  };
  range.addEventListener('pointerup', end);
  range.addEventListener('pointercancel', end);
  return st;
}

/** One stepper click: the range's step, at least 1/100 of the range (fine: 1/1000). / ▲▼ 한 번의 크기 */
function stepOf(range, fine) {
  const a = Number(range.min || 0); const b = Number(range.max || 100);
  const step = Number(range.step) || 0; // "any" → 0
  const want = (b - a) / (fine ? 1000 : 100);
  if (step <= 0) return want;
  return Math.max(step, Math.round(want / step) * step);
}
/** Move a range by one stepper click; true if it changed (an input event was sent). / 한 칸 움직임 */
function nudge(range, dir, fine) {
  const a = Number(range.min || 0); const b = Number(range.max || 100);
  const step = Number(range.step) || 0;
  const cur = Number(range.value);
  let v = Math.min(b, Math.max(a, cur + dir * stepOf(range, fine)));
  if (step > 0) v = a + Math.round((v - a) / step) * step;
  v = Number(v.toPrecision(12)); // no 0.30000000000000004 / 부동소수 꼬리 제거
  const before = range.value;
  range.value = String(v);
  if (range.value === before) return false;
  range.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

/**
 * Double-click a knob's value text → type a number. When the text shows the range's own value it is set
 * directly; when it shows a mapped value (Hz, %, dB …) the range position giving that text is searched
 * (the display only has to rise or fall with the knob). / 값 글자 더블클릭 → 숫자 입력. 표시가 range 값과
 * 다르면(Hz·%·dB 등) 그 표시가 나오는 위치를 찾음.
 */
const parseNum = (t) => {
  const m = String(t).replace(/[−–]/g, '-').replace(/,/g, '').match(/-?\d*\.?\d+(e-?\d+)?/i);
  return m ? Number(m[0]) : NaN;
};
/** The knob a value text belongs to (its tile, or the one knob beside it). / 값 글자의 노브 */
function rangeOfText(el) {
  if (!el || el.matches(CONTROL) || el.querySelector(CONTROL) || el.closest('.fx-knob, .fx-knob-label')) return null;
  const t = el.textContent.trim();
  if (!t || t.length > 24 || !/\d/.test(t)) return null;
  const cell = el.closest('.fx-knob-cell');
  const box = cell || el.parentElement;
  if (!box) return null;
  const rs = box.querySelectorAll(':scope > .fx-knob input.fx-knob-input, :scope > .fx-knob-flat > .fx-knob input.fx-knob-input');
  return rs.length === 1 ? rs[0] : null;
}
function typeValue(el, range) {
  const shown = parseNum(el.textContent);
  const r = el.getBoundingClientRect();
  const box = document.createElement('input');
  box.type = 'text';
  box.inputMode = 'decimal';
  box.className = 'fx-knob-type';
  box.value = Number.isFinite(shown) ? String(shown) : range.value;
  Object.assign(box.style, { left: `${r.left}px`, top: `${r.top + r.height / 2 - 9}px`, width: `${Math.max(56, r.width + 12)}px` });
  document.body.append(box);
  box.focus();
  box.select();
  let done = false;
  const finish = (ok) => {
    if (done) return;
    done = true;
    const want = parseNum(box.value);
    box.remove();
    if (ok && Number.isFinite(want)) setShown(el, range, want, shown);
  };
  box.addEventListener('keydown', (e) => {
    e.stopPropagation(); // no studio shortcuts while typing / 입력 중 단축키 없음
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  box.addEventListener('blur', () => finish(true));
}
/** Wait until the studio has redrawn (its value text may follow a frame later). / 스튜디오가 다시 그릴 때까지 */
const settle = () => new Promise((res) => {
  const t = setTimeout(res, 60); // a hidden page has no frames / 숨은 페이지는 프레임이 없음
  requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); res(); }));
});
async function setShown(el, range, want, shown) {
  const a = Number(range.min || 0); const b = Number(range.max || 100);
  const step = Number(range.step) || 0;
  const cell = el.closest('.fx-knob-cell');
  const idx = cell ? [...cell.querySelectorAll('.fx-knob-v')].indexOf(el) : -1;
  const put = (v) => {
    if (step > 0) v = a + Math.round((v - a) / step) * step;
    range.value = String(Number(Math.min(b, Math.max(a, v)).toPrecision(12)));
    range.dispatchEvent(new Event('input', { bubbles: true }));
  };
  // the text may be redrawn as a new element: find it again by its place in the tile / 다시 그려지면 같은 자리에서 다시 찾음
  const read = () => {
    let e = el;
    if (!e.isConnected && cell?.isConnected && idx >= 0) e = cell.querySelectorAll('.fx-knob-v')[idx];
    return e?.isConnected ? parseNum(e.textContent) : NaN;
  };
  const cur = Number(range.value);
  const same = Number.isFinite(shown) && Math.abs(shown - cur) <= Math.max(1e-9, Math.abs(cur) * 0.02, (step || 0) + 1e-9);
  if (!same && Number.isFinite(shown)) {
    // mapped display (Hz, %, dB …): bisect the knob position that shows the typed number
    // 변환된 표시: 입력한 숫자가 보이는 노브 위치를 이분 탐색
    put(a); await settle(); const da = read();
    put(b); await settle(); const db = read();
    if (Number.isFinite(da) && Number.isFinite(db) && da !== db) {
      const up = db > da;
      let lo = a; let hi = b;
      for (let i = 0; i < 32 && hi - lo > Math.max(step, (b - a) * 1e-6); i++) {
        const m = (lo + hi) / 2;
        put(m); await settle();
        const d = read();
        if (!Number.isFinite(d)) break;
        if (d === want) { lo = m; hi = m; break; }
        if ((d < want) === up) lo = m; else hi = m;
      }
      put((lo + hi) / 2);
      range.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    put(cur); // the text does not follow the knob: take the number as the knob's own value / 표시가 안 따라오면 range 값으로
  }
  put(want);
  range.dispatchEvent(new Event('change', { bubbles: true }));
}
let typing = false;
function installTyping() {
  if (typing) return;
  typing = true;
  document.addEventListener('dblclick', (e) => {
    if (!knobsOn()) return;
    const el = e.target instanceof Element ? e.target : null;
    const range = rangeOfText(el);
    if (!range || range.disabled) return;
    e.preventDefault();
    getSelection()?.removeAllRanges();
    typeValue(el, range);
  });
}

const CONTROL = 'input, select, button, textarea';
/** A caption: an element with text and no controls inside. / 컨트롤 없는 글자 요소 */
const isLabel = (e) => !!e && !e.matches(CONTROL) && !e.querySelector(CONTROL) && !e.classList.contains('fx-knob') && e.textContent.trim().length > 0;
/** What may sit under the knob: a value, a number box, a check box, a small button. / 노브 아래에 올 수 있는 것 */
const isSmall = (e) => {
  if (e.matches('input[type="number"], input[type="checkbox"], input[type="text"], output, button')) return true;
  return !e.matches(CONTROL) && !e.querySelector(CONTROL) && e.textContent.trim().length < 24;
};
const isCol = (e) => e instanceof HTMLElement && /(^|\s)flex-col(\s|$)/.test(e.className);
const isRow = (e) => e instanceof HTMLElement && /(^|\s)(inline-)?flex(\s|$)/.test(e.className) && !isCol(e);
/** Element children, the knob's wrap standing for the range. / 요소 자식들 */
const kids = (e) => [...e.children];

/**
 * Read the shape around a range (before it is wrapped) → a plan for the tile, or null.
 * range 주변 모양을 읽어 타일 계획을 돌려줌 (없으면 null).
 */
function tilePlan(range) {
  const p = range.parentElement;
  if (!p) return null;
  const ch = kids(p);
  const i = ch.indexOf(range);
  // A / M: column [head, range, small…] / 세로 [머리, range, 작은 것…]
  if (isCol(p) && i === 1 && ch.length <= 4 && ch.slice(2).every(isSmall)) {
    const h = ch[0];
    if (isLabel(h)) return { cell: p, label: h, tail: ch.slice(2) };
    const num = h.querySelector('input[type="number"]');
    if (num && kids(h).every((c) => c === num || isLabel(c) || c.matches('button'))) {
      return { cell: p, head: h, label: kids(h).find(isLabel) || null, num, tail: ch.slice(2) };
    }
    return null;
  }
  // B: row [label, range, small…] / 가로 [라벨, range, 작은 것…]
  if (isRow(p) && i === 1 && ch.length <= 4 && isLabel(ch[0]) && ch.slice(2).every(isSmall)) {
    return { cell: p, label: ch[0], tail: ch.slice(2) };
  }
  // C: column [label, row [range, small…]] / 세로 [라벨, 가로 [range, 작은 것…]]
  const g = p.parentElement;
  if (isRow(p) && i === 0 && ch.length <= 3 && ch.slice(1).every(isSmall) && g && (isCol(g) || g.tagName === 'LABEL')) {
    const gc = kids(g);
    if (gc.length === 2 && gc[1] === p && isLabel(gc[0])) return { cell: g, label: gc[0], flat: p, tail: ch.slice(1) };
  }
  return null;
}

/** Switch one range to a knob, fitting the layout around it; remembers how to undo it. / range 하나를 노브로 */
function adopt(range) {
  const parent = range.parentNode;
  if (!parent) return;
  const st = knobState(range);
  const plan = tilePlan(range);
  const oldClass = range.className;
  st.on = true;
  // value set from code (document sync, undo) → redraw / 코드에서 값을 넣어도 다시 그림
  Object.defineProperty(range, 'value', { configurable: true, get() { return valueDesc.get.call(this); }, set(v) { valueDesc.set.call(this, v); st.draw(); } });
  range.className = `${oldClass.split(/\s+/).filter((c) => c.startsWith('accent-')).join(' ')} fx-knob-input`;
  parent.insertBefore(st.wrap, range);
  st.dial.append(range);
  installTyping();
  let undoTile = null;
  if (plan) {
    const { cell, head, label, num, flat, tail } = plan;
    const marks = []; // [element, class] pairs to take off again / 되돌릴 클래스
    const mark = (e, c) => { if (e && !e.classList.contains(c)) { e.classList.add(c); marks.push([e, c]); } };
    mark(cell, 'fx-knob-cell');
    mark(head, 'fx-knob-head');
    mark(flat, 'fx-knob-flat');
    for (const e of tail) if (!e.matches('input, button')) mark(e, 'fx-knob-v');
    let titled = false;
    if (label) { mark(label, 'fx-knob-label'); if (!label.title) { label.title = label.textContent.trim(); titled = true; } }
    let numBack = null;
    if (num) {
      // the number box of the head goes under the knob / 머리의 숫자 상자를 노브 아래로
      const np = num.parentNode; const nn = num.nextSibling;
      st.wrap.after(num);
      numBack = () => np.insertBefore(num, nn && nn.parentNode === np ? nn : null);
    }
    undoTile = () => {
      numBack?.();
      for (const [e, c] of marks) e.classList.remove(c);
      if (titled) label.removeAttribute('title');
    };
  }
  st.undo = () => {
    st.on = false;
    undoTile?.();
    delete range.value; // back to the prototype accessor / 프로토타입 접근자로
    range.className = oldClass;
    st.wrap.replaceWith(range);
  };
  requestAnimationFrame(st.draw); // accent colour is known once attached / 붙은 뒤 색을 읽음
  st.draw();
}

/** The tile, or a thin wrapper around it (a tile with a ∿ button, a one-child box). / 타일 또는 얇은 감싸개 */
function tileItem(cell, root) {
  let item = cell;
  for (let i = 0; i < 3; i++) {
    const p = item.parentElement;
    if (!p || p === root || p.dataset.rack || p.classList.contains('fx-knob-grid') || p.children.length > 2 || p.querySelectorAll('.fx-knob-cell').length !== 1) break;
    item = p;
  }
  return item;
}

/**
 * A field row of a toolbox — [caption, select / number / text box] — next to tiles is laid out as a tile too
 * (caption above, box below), so knobs and fields share one grid. / 툴박스의 [라벨, 선택·숫자 상자] 줄도 타일로
 */
const seen = new WeakSet(); // controls already looked at / 이미 본 컨트롤
function fieldRow(c, fieldOK) {
  const r = c.parentElement;
  if (!r || !isRow(r) || r.closest('.fx-knob-cell, .fx-knob-item') || isRow(r.parentElement) || r.parentElement?.tagName === 'SPAN') return null;
  const rack = r.closest('[data-rack]');
  if (!rack || !fieldOK(rack)) return null;
  const ch = kids(r);
  if (ch.length === 2 && ch[1] === c && isLabel(ch[0])) return { row: r, label: ch[0] };
  if (ch.length === 1) { // "Caption<select>" with a bare text caption / 글자만 있는 라벨
    const txt = [...r.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (txt && r.firstChild && [...r.childNodes].indexOf(txt) < [...r.childNodes].indexOf(c)) return { row: r, text: txt };
  }
  return null;
}
function makeField(f) {
  const { row, text } = f;
  let label = f.label;
  let span = null;
  if (text) { span = document.createElement('span'); text.replaceWith(span); span.append(text); label = span; }
  row.classList.add('fx-knob-cell', 'fx-field-cell');
  const had = label.classList.contains('fx-knob-label');
  label.classList.add('fx-knob-label');
  const titled = !label.title;
  if (titled) label.title = label.textContent.trim();
  fieldUndo.set(row, () => {
    row.classList.remove('fx-knob-cell', 'fx-field-cell');
    if (!had) label.classList.remove('fx-knob-label');
    if (titled) label.removeAttribute('title');
    if (span && span.parentNode) span.replaceWith(...span.childNodes);
  });
}
const fieldUndo = new WeakMap();

/**
 * Tiles next to each other → one grid. A box holding only tiles becomes the grid; in a mixed box each run of
 * neighbouring tiles is wrapped in a grid row of its own (.fx-knob-run). A field row joins only next to another
 * tile or field (alone it stays a row: shorter). / 이웃 타일 → 격자. 필드 줄은 다른 타일 옆에서만 합류.
 */
function groupTiles(root, fields) {
  const boxes = new Set();
  for (const cell of root.querySelectorAll('.fx-knob-cell')) {
    if (cell.closest('.fx-knob-item')) continue;
    const item = tileItem(cell, root);
    const box = item.parentElement;
    if (!box || box === root || box.classList.contains('fx-knob-cell')) continue;
    item.classList.add('fx-knob-item');
    boxes.add(box);
  }
  const cand = new Map(); // field row → plan / 필드 줄 후보
  for (const f of fields) {
    const box = f.row.parentElement;
    if (!box || box === root || box.closest('.fx-knob-item')) continue;
    cand.set(f.row, f);
    boxes.add(box);
  }
  const isItem = (c) => c.classList.contains('fx-knob-item') || cand.has(c);
  const take = (run) => { // fields join only beside another tile / 다른 타일 옆일 때만
    if (run.length === 1 && cand.has(run[0])) return false;
    for (const c of run) if (cand.has(c)) { makeField(cand.get(c)); c.classList.add('fx-knob-item'); }
    return true;
  };
  for (const box of boxes) {
    if (box.classList.contains('fx-knob-cols')) continue;
    if (box.classList.contains('fx-knob-grid')) {
      for (const c of kids(box)) if (cand.has(c)) { makeField(cand.get(c)); c.classList.add('fx-knob-item'); } // joins a grid that is already there / 이미 있는 격자에 합류
      continue;
    }
    const ch = kids(box);
    // a toolbox itself is never turned into a grid, only its runs of tiles / 툴박스 자체는 격자로 바꾸지 않음
    if (!box.dataset.rack && ch.every(isItem)) {
      // a mixer / ADSR row that already has 4+ columns keeps them, with upright tiles / 이미 4칸 이상인 믹서·ADSR 줄은 칸 수 유지, 세로 타일
      if (/(^|\s)grid-cols-([4-9]|1\d)(\s|$)/.test(box.className) && !ch.some((c) => cand.has(c))) { box.classList.add('fx-knob-cols'); continue; }
      if (take(ch)) box.classList.add('fx-knob-grid');
      continue;
    }
    let run = [];
    const flush = () => {
      if (run.length && take(run)) {
        const g = document.createElement('div');
        g.className = 'fx-knob-grid fx-knob-run';
        run[0].before(g);
        g.append(...run);
      }
      run = [];
    };
    for (const c of ch) {
      if (isItem(c)) run.push(c);
      else flush();
    }
    flush();
  }
}

/**
 * Every range under `root` → knob (on), or every knob back to a slider (off). Cheap when nothing changed.
 * `fieldOK(rack)`: may field rows of this toolbox join the tile grid (not in monitors).
 * root 아래 모든 range → 노브(켜기) 또는 슬라이더로 되돌리기(끄기).
 */
export function syncKnobs(root, on, skip = '', fieldOK = () => true) {
  if (!root) return;
  if (on) {
    let fresh = [...root.querySelectorAll('input[type="range"]:not(.fx-knob-input):not([data-no-knob])')];
    if (skip) fresh = fresh.filter((r) => !r.closest(skip));
    for (const r of fresh) adopt(r); // first: a tile takes its number box out of its head row / 먼저: 타일이 머리 줄의 숫자 상자를 가져감
    const fields = [];
    for (const c of root.querySelectorAll('select, input[type="number"], input[type="text"]')) {
      if (seen.has(c)) continue;
      seen.add(c);
      if (skip && c.closest(skip)) continue;
      const f = fieldRow(c, fieldOK);
      if (f) fields.push(f);
    }
    if (fresh.length || fields.length) groupTiles(root, fields);
    return;
  }
  const knobs = root.querySelectorAll('input[type="range"].fx-knob-input');
  if (!knobs.length) return;
  for (const g of root.querySelectorAll('.fx-knob-run')) g.replaceWith(...g.childNodes);
  for (const g of root.querySelectorAll('.fx-knob-grid')) g.classList.remove('fx-knob-grid');
  for (const g of root.querySelectorAll('.fx-knob-cols')) g.classList.remove('fx-knob-cols');
  for (const it of root.querySelectorAll('.fx-knob-item')) it.classList.remove('fx-knob-item');
  for (const f of root.querySelectorAll('.fx-field-cell')) { fieldUndo.get(f)?.(); fieldUndo.delete(f); }
  for (const r of knobs) states.get(r)?.undo?.();
  for (const c of root.querySelectorAll('select, input[type="number"], input[type="text"]')) seen.delete(c); // looked at again next time / 다음에 다시 봄
}
