/**
 * Flexatone — ui/knob.js
 * Layer 4 (ui): Controls — the sliders of the studios drawn as rotary knobs (the default), laid out as a compact grid
 * of tiles (label · knob · number). Settings → Display → Controls switches to the classic sliders. A browser
 * preference for every studio (localStorage), not part of the project; the Manager's faders stay sliders.
 *
 * How: each <input type="range"> stays in the DOM, transparent, on top of the knob drawing. Everything that
 * works with sliders keeps working unchanged: its `input` / `change` listeners, double-click → default
 * (slider-reset.js), MIDI learn, automation, help hover, keyboard arrows. Only the pointer gesture differs:
 * drag up / right = more, Shift = fine (×10 slower). Nothing in the studios knows about knobs: rack-layout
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
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-16 -16 32 32');
  svg.setAttribute('aria-hidden', 'true');
  const mk = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.appendChild(n); return n; };
  mk('path', { d: arcPath(12.5, A0, A0 + SWEEP), class: 'fx-knob-track' });
  const val = mk('path', { class: 'fx-knob-val' });
  mk('circle', { r: 9, class: 'fx-knob-cap' });
  const tick = mk('line', { class: 'fx-knob-tick' });
  wrap.append(svg);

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
  st = { on: false, wrap, draw, undo: null };
  states.set(range, st);
  range.addEventListener('input', draw);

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
  st.wrap.append(range);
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
