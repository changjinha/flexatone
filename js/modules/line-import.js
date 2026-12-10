/**
 * Flexatone — modules/line-import.js
 * Layer 1 (modules, pure): pitch lines from files that already hold pitches — a Standard MIDI File and a
 * table of numbers (CSV / TSV). The result is the common line form { name, pts: [{ t (s), m (MIDI), w? }] }
 * that the Draw Studio takes as strokes. (Recordings go through modules/pitch-track.js.)
 * 계층 1 (순수): 이미 음고가 들어 있는 파일(표준 MIDI 파일, 숫자 표 CSV/TSV)에서 음고 선을 만듦.
 * 결과는 드로잉 스튜디오가 획으로 받는 공통 선 형식.
 *
 * Imports core/* only. No DOM.
 */

import { clamp } from '../core/math-utils.js';
import { freqToMidi } from '../core/units.js';
import { registerSelfCheck } from '../core/state.js';

const EDGE = 0.004; // seconds a step takes (a stroke cannot jump at one instant) / 계단 한 칸의 시간

// --------------------------------------------------------------------------
// Standard MIDI File / 표준 MIDI 파일
// --------------------------------------------------------------------------

/** Notes of a Standard MIDI File in seconds: [{ t0, t1, note, vel, track, ch }]. Throws on a non-MIDI file. / MIDI 파일의 음표 (초) */
export function parseMidiNotes(buffer) {
  const b = new Uint8Array(buffer);
  const str = (o, n) => String.fromCharCode(...b.subarray(o, o + n));
  const u32 = (o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const u16 = (o) => (b[o] << 8) | b[o + 1];
  if (b.length < 14 || str(0, 4) !== 'MThd') throw new Error('Not a Standard MIDI File');
  const nTracks = u16(10);
  const div = u16(12);
  if (div & 0x8000) throw new Error('SMPTE time division is not supported');
  const events = []; // { tick, kind: 'on'|'off'|'tempo', ... }
  let o = 8 + u32(4);
  for (let tr = 0; tr < nTracks && o + 8 <= b.length; tr++) {
    if (str(o, 4) !== 'MTrk') break;
    const end = o + 8 + u32(o + 4);
    let p = o + 8;
    let tick = 0;
    let status = 0;
    const vlq = () => { let v = 0; for (let k = 0; k < 4; k++) { const c = b[p++]; v = (v << 7) | (c & 0x7f); if (!(c & 0x80)) break; } return v; };
    while (p < end && p < b.length) {
      tick += vlq();
      let s = b[p];
      if (s & 0x80) { p++; if (s < 0xf0) status = s; } else s = status; // running status / 러닝 스테이터스
      if (s === 0xff) {
        const type = b[p++];
        const len = vlq();
        if (type === 0x51 && len === 3) events.push({ tick, kind: 'tempo', us: (b[p] << 16) | (b[p + 1] << 8) | b[p + 2] });
        p += len;
      } else if (s === 0xf0 || s === 0xf7) { p += vlq(); } else {
        const hi = s & 0xf0;
        const ch = s & 0x0f;
        const d1 = b[p++];
        const d2 = hi === 0xc0 || hi === 0xd0 ? 0 : b[p++];
        if (hi === 0x90 && d2 > 0) events.push({ tick, kind: 'on', note: d1, vel: d2, track: tr, ch });
        else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) events.push({ tick, kind: 'off', note: d1, track: tr, ch });
      }
    }
    o = end;
  }
  events.sort((x, y) => x.tick - y.tick || (x.kind === 'tempo' ? -1 : y.kind === 'tempo' ? 1 : x.kind === 'off' ? -1 : 1));
  let us = 500000;
  let lastTick = 0;
  let sec = 0;
  const open = new Map();
  const notes = [];
  for (const e of events) {
    sec += ((e.tick - lastTick) * us) / div / 1e6;
    lastTick = e.tick;
    if (e.kind === 'tempo') { us = e.us; continue; }
    const key = `${e.track}:${e.ch}:${e.note}`;
    if (e.kind === 'on') { if (!open.has(key)) open.set(key, { t0: sec, note: e.note, vel: e.vel, track: e.track, ch: e.ch }); } else if (open.has(key)) {
      const n = open.get(key);
      open.delete(key);
      if (sec - n.t0 > 1e-4) notes.push({ ...n, t1: sec });
    }
  }
  return notes.sort((x, y) => x.t0 - y.t0 || x.note - y.note);
}

/**
 * Notes → lines. Notes of one track / channel that do not overlap share a voice; inside a voice, notes closer
 * than `joinGap` seconds are chained into one stepped line (the pitch is held across the short gap); a longer
 * rest starts a new line. `glide` > 0 turns each step into a glide of that many seconds before the next note.
 * 음표 → 선. 겹치지 않는 음표는 같은 성부, 성부 안에서 joinGap보다 가까운 음표는 한 계단형 선으로 잇고, 긴 쉼표는 새 선.
 */
export function midiNotesToLines(notes, { joinGap = 0.12, glide = 0, maxLines = 64 } = {}) {
  const voices = []; // { key, end, lines: [...] }
  for (const n of notes) {
    const key = `${n.track}:${n.ch}`;
    let v = voices.find((q) => q.key === key && q.end <= n.t0 + 1e-6);
    if (!v) { v = { key, end: 0, cur: null, lines: [] }; voices.push(v); }
    const w = clamp(n.vel / 127, 0.05, 1);
    if (v.cur && n.t0 - v.end <= joinGap) {
      const last = v.cur.pts[v.cur.pts.length - 1];
      const g = Math.min(glide, Math.max(0, n.t0 - (v.cur.pts[v.cur.pts.length - 2]?.t ?? last.t) - EDGE));
      if (g > 0) last.t = Math.max(last.t - g, (v.cur.pts[v.cur.pts.length - 2]?.t ?? 0) + EDGE);
      else last.t = Math.max(last.t, n.t0 - EDGE); // hold until just before the next note / 다음 음표 직전까지 유지
      v.cur.pts.push({ t: Math.max(n.t0, last.t + EDGE), m: n.note, w }, { t: Math.max(n.t1, n.t0 + 2 * EDGE), m: n.note, w });
    } else {
      v.cur = { name: `MIDI ${n.track + 1}.${n.ch + 1}`, pts: [{ t: n.t0, m: n.note, w }, { t: Math.max(n.t1, n.t0 + 0.03), m: n.note, w }] };
      v.lines.push(v.cur);
    }
    v.end = n.t1;
  }
  const lines = voices.flatMap((v) => v.lines).sort((a, b) => a.pts[0].t - b.pts[0].t);
  return { lines: lines.slice(0, maxLines), dropped: Math.max(0, lines.length - maxLines) };
}

// --------------------------------------------------------------------------
// Table of numbers / 숫자 표
// --------------------------------------------------------------------------

/**
 * A table → lines. The first column is time in seconds when it only rises; otherwise rows are `rowSec` apart.
 * Every other numeric column is one line. Values are read as MIDI when they all lie in 21…127 (A0 and up), as Hz when they
 * all lie in 20…20000, and are otherwise spread over `range` (the smallest value → range[0], the largest →
 * range[1]). Returns how the values were read in `how`.
 * 표 → 선. 첫 열이 오르기만 하면 시간(초), 아니면 행 간격 rowSec. 나머지 숫자 열마다 선 하나. 값은 21…127이면 MIDI,
 * 20…20000이면 Hz, 그 밖에는 range에 펼침.
 */
export function tableToLines(text, { rowSec = 0.1, range = [48, 84], maxLines = 64 } = {}) {
  const rows = String(text).split(/\r?\n/).map((r) => r.trim()).filter(Boolean).map((r) => r.split(/[,;\t]|\s{2,}/).map((c) => c.trim()));
  if (!rows.length) return { lines: [], how: 'empty', time: 'none' };
  const isNum = (c) => c !== '' && Number.isFinite(Number(c));
  const header = rows[0].some((c) => !isNum(c)) ? rows.shift() : null;
  const cols = Math.max(0, ...rows.map((r) => r.length));
  const col = (k) => rows.map((r) => (isNum(r[k] ?? '') ? Number(r[k]) : NaN));
  const first = col(0);
  const rising = cols >= 2 && first.every((v, i) => Number.isFinite(v) && (i === 0 || v > first[i - 1]));
  const time = rising ? first.map((v) => v - first[0]) : first.map((_, i) => i * rowSec);
  const lines = [];
  let how = 'midi';
  for (let k = rising ? 1 : 0; k < cols && lines.length < maxLines; k++) {
    const vals = col(k);
    const ok = vals.filter(Number.isFinite);
    if (ok.length < 2) continue;
    const lo = Math.min(...ok);
    const hi = Math.max(...ok);
    let map;
    if (lo >= 21 && hi <= 127) map = (v) => v;
    else if (lo >= 20 && hi <= 20000) { map = (v) => freqToMidi(v); how = 'hz'; } else { map = (v) => range[0] + ((v - lo) / Math.max(1e-12, hi - lo)) * (range[1] - range[0]); how = 'scaled'; }
    const pts = [];
    vals.forEach((v, i) => { if (Number.isFinite(v)) pts.push({ t: time[i], m: clamp(map(v), 0, 135) }); });
    lines.push({ name: header?.[k] || `Column ${k + 1}`, pts });
  }
  return { lines, how, time: rising ? 'column' : 'rows' };
}

registerSelfCheck('Line import: MIDI notes become stepped lines, tables become lines (MIDI / Hz / scaled)', (a) => {
  // format 0, 480 ticks per quarter, 120 bpm: C4 for a quarter, E4 for a quarter (legato), rest, G4
  const trk = [0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0x90, 64, 100, 0x83, 0x60, 0x80, 64, 0, 0x87, 0x40, 0x90, 67, 100, 0x83, 0x60, 0x80, 67, 0, 0x00, 0xff, 0x2f, 0x00];
  const file = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, ...trk]);
  const notes = parseMidiNotes(file.buffer);
  a.equal(notes.length, 3, 'three notes');
  a.near(notes[1].t0, 0.5, 1e-9, 'second note at 0.5 s (120 bpm)');
  a.near(notes[2].t0, 2, 1e-9, 'third note after a two-beat rest');
  const { lines } = midiNotesToLines(notes);
  a.equal(lines.length, 2, 'legato pair = one line, the note after the rest = another');
  a.equal(lines[0].pts.map((p) => p.m).join(','), '60,60,64,64', 'a step from C4 to E4');
  a.ok(lines[0].pts.every((p, i) => i === 0 || p.t > lines[0].pts[i - 1].t), 'time runs forward');
  let bad = false;
  try { parseMidiNotes(new Uint8Array(20).buffer); } catch { bad = true; }
  a.ok(bad, 'a non-MIDI file is refused');
  const t1 = tableToLines('time,a,b\n0,60,440\n1,62,880\n2,64,220');
  a.equal(t1.lines.length, 2, 'two value columns');
  a.equal(t1.time, 'column', 'first column is time');
  a.near(t1.lines[1].pts[1].m, 81, 1e-6, '880 Hz → A5');
  const t2 = tableToLines('3.5\n9\n-2\n400000', { rowSec: 0.5, range: [40, 80] });
  a.equal(t2.how, 'scaled', 'other numbers are spread over the range');
  a.near(t2.lines[0].pts[2].m, 40, 1e-9, 'smallest → bottom of the range');
  a.near(t2.lines[0].pts[3].t, 1.5, 1e-9, 'rows are rowSec apart');
});
