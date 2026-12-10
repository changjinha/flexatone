/**
 * Flexatone — ui/formula-input.js
 * Shared input for user-typed formulas (Curve Engine 14 · curve slots · Field layer function · Chaos user system):
 * the text box with its live ✓ / error line, kept focused (caret and all) when a rack rebuilds because a new
 * variable appeared, and the small min / max boxes under a variable's slider.
 * 사용자 수식 공용 입력: 실시간 검사 줄이 붙은 입력칸 (새 변수로 랙이 다시 지어져도 포커스·커서 유지),
 * 변수 슬라이더 아래의 최소 / 최대 칸.
 *
 * The variables themselves are found by core/formula.js (detectFormulaVars / syncFormulaVars); each place keeps
 * its own list and builds its sliders with its own controls.
 * 변수 인식은 core/formula.js, 슬라이더는 각 자리의 컨트롤로 만듦.
 *
 * Imports: core/i18n.js only (no panels.js: panels imports this file).
 */

import { t } from '../core/i18n.js';

const INPUT_CLASS = 'w-full min-w-0 px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-[12px] text-sky-200';

/** Text of a compile error (core/formula.js FormulaError), or ✓. / 오류 문구 */
export function formulaErrorText(err) {
  if (!err) return t('formula.ok');
  if (err.code === 'unknown') return t('formula.err.unknown', err.arg);
  if (err.code === 'arity') return t('formula.err.arity', err.arg, err.arg2);
  if (err.code === 'empty') return t('formula.err.empty');
  return t('formula.err.syntax', err.pos);
}

// The input being typed in: a rack rebuilt while it had focus gives the focus back to the new input of the same key.
// 입력 중인 칸: 포커스가 있던 동안 랙이 다시 지어지면 같은 키의 새 입력칸에 포커스를 돌려줌
let typing = null; // { key, start, end, at }
const RESTORE_MS = 1500;

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/**
 * A formula text box.
 * @param {object} o
 * @param {string} o.key                    stable id of this box (focus restore, coalesce key)
 * @param {() => string} o.get              current text
 * @param {(text: string, coalesceKey: string) => void} o.set  live edit while typing (add new variables here)
 * @param {() => void} o.commit             Enter / leaving the box (prune unused variables, close the undo gesture);
 *   called on every real blur, so it should change nothing when nothing changed
 * @param {() => { ok: boolean, error: object|null }} o.check  compile result shown under the box
 * @param {(fn: () => void) => void} o.push registers a sync callback of the rack
 * @param {string} [o.label]                text before the box (e.g. "ẋ =")
 * @param {string} [o.help]                 Help-mode key
 * @param {boolean} [o.status=true]         show the ✓ / error line
 * @returns {{ root: HTMLElement, input: HTMLInputElement }}
 */
export function createFormulaInput({ key, get, set, commit, check, push, label = '', help = '', status: withStatus = true }) {
  const input = mk('input', INPUT_CLASS);
  input.type = 'text';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.value = get() ?? '';
  input.dataset.formulaKey = key;
  if (help) input.dataset.help = help;
  const note = () => { typing = { key, start: input.selectionStart, end: input.selectionEnd, at: performance.now() }; };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // no app shortcuts while typing / 입력 중엔 앱 단축키 없음
    if (e.key === 'Enter') input.blur();
  });
  input.addEventListener('input', () => { note(); set(input.value, `formula:${key}`); });
  input.addEventListener('keyup', note);
  input.addEventListener('click', note);
  // leaving the box (Enter blurs it) = commit; a box taken out by a rebuild is not left / 칸을 떠남 = 확정 (재구성으로 빠진 칸은 아님)
  input.addEventListener('blur', () => {
    if (!document.contains(input)) return;
    if (typing?.key === key) typing = null;
    commit();
  });
  // a rebuild while typing: take the focus back (after the new rack is in the page) / 입력 중 재구성: 포커스 복원
  if (typing?.key === key && performance.now() - typing.at < RESTORE_MS) {
    const sel = typing;
    requestAnimationFrame(() => {
      if (!document.contains(input)) return;
      const a = document.activeElement;
      if (a && a !== document.body && a.tagName !== 'BODY') return;
      input.focus();
      try { input.setSelectionRange(sel.start ?? input.value.length, sel.end ?? input.value.length); } catch { /* not a text input */ }
      typing = { ...sel, at: performance.now() };
    });
  }
  const statusLine = mk('div', 'text-[10px] font-mono');
  push(() => {
    if (document.activeElement !== input) {
      const v = get() ?? '';
      if (input.value !== v) input.value = v;
    }
    const r = check();
    input.classList.toggle('border-rose-500', !r.ok);
    if (withStatus) {
      statusLine.textContent = formulaErrorText(r.error);
      statusLine.className = `text-[10px] font-mono ${r.ok ? 'text-emerald-400' : 'text-rose-400'}`;
    }
  });
  let root = input;
  if (label) {
    root = mk('label', 'flex items-center gap-1.5 min-w-0');
    if (help) root.dataset.help = help;
    root.append(mk('span', 'shrink-0 font-mono text-[11px] text-slate-300', label), input);
  }
  if (withStatus) {
    const box = mk('div', 'flex flex-col gap-0.5 min-w-0');
    box.append(root, statusLine);
    root = box;
  }
  return { root, input };
}

/**
 * Min / max number boxes of one variable (shown under its slider). `edit(fn)` changes the variable in the
 * document: fn(v) gets { name, value, min, max }. The value is kept inside the new range.
 * 변수 하나의 최소 / 최대 칸 (슬라이더 아래). 값은 새 범위 안으로 맞춤.
 */
export function formulaVarRange({ get, edit, commit, push }) {
  const row = mk('div', 'flex items-center justify-end gap-1 text-[10px] text-slate-500');
  const box = (field) => {
    const b = mk('input', 'w-14 px-1 py-0.5 rounded bg-slate-950 border border-slate-700 text-right font-mono text-[10px]');
    b.type = 'number';
    b.step = 'any';
    b.title = t(`formula.${field}`);
    b.addEventListener('keydown', (e) => e.stopPropagation());
    b.addEventListener('change', () => {
      const val = Number(b.value);
      if (Number.isFinite(val)) {
        edit((v) => {
          if (field === 'min' && val < v.max) v.min = val;
          if (field === 'max' && val > v.min) v.max = val;
          v.value = Math.min(v.max, Math.max(v.min, Number(v.value) || 0));
        });
      }
      commit();
    });
    push(() => { const v = get(); if (v && document.activeElement !== b) b.value = String(v[field]); });
    return b;
  };
  row.append(mk('span', '', t('formula.min')), box('min'), mk('span', '', t('formula.max')), box('max'));
  return row;
}
