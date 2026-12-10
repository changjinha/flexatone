/**
 * Flexatone — ui/line-import.js
 * Layer 4 (ui): File → Import lines. A MIDI file, a table of numbers (CSV / TSV / TXT) or a recording becomes
 * pitch lines, and the lines arrive in the Draw Studio as editable strokes (studios/draw-studio.js
 * addLineStrokes). Nothing else of the project changes; the import is one undo step of the Draw document.
 * 계층 4 (ui): 파일 → 선 가져오기. MIDI 파일, 숫자 표, 녹음을 음고 선으로 바꿔 드로잉 스튜디오의 편집 가능한 획으로 넣음.
 *
 *   .mid / .midi      notes → stepped lines (modules/line-import.js)
 *   .csv / .tsv / .txt columns of numbers → one line per column
 *   audio             monophonic pitch tracking (modules/pitch-track.js, YIN); the first TRACK_MAX_SECONDS only
 *
 * Imports: core/*, modules/line-import.js, modules/pitch-track.js, studios/draw-studio.js, ui/option-inspector.js.
 */

import { I18N, t } from '../core/i18n.js';
import { parseMidiNotes, midiNotesToLines, tableToLines } from '../modules/line-import.js';
import { trackPitch, pitchFramesToLines, TRACK_MAX_SECONDS } from '../modules/pitch-track.js';
import { addLineStrokes } from '../studios/draw-studio.js';
import { HELP_DB } from './option-inspector.js';

Object.assign(I18N.en, {
  'limp.button': 'Import lines…',
  'limp.tip': 'MIDI file, table of numbers (CSV) or a recording → strokes in the Draw Studio',
  'limp.working': (name) => `Reading ${name}…`,
  'limp.done': (n, name) => `${n} line${n === 1 ? '' : 's'} from ${name} added to the Draw Studio as strokes.`,
  'limp.doneMore': (n, name, dropped) => `${n} lines from ${name} added to the Draw Studio; ${dropped} more did not fit (64 strokes at most).`,
  'limp.none': (name) => `No pitch line found in ${name}.`,
  'limp.fail': (name, msg) => `Could not read ${name}: ${msg}`,
  'limp.how.hz': ' Values were read as Hz.',
  'limp.how.scaled': ' Values were spread over MIDI 48–84.',
  'limp.how.rows': ' Rows are 0.1 s apart (no time column).',
  'limp.audioCut': (s) => ` Only the first ${s} s were analysed.`,
});
Object.assign(I18N.ko, {
  'limp.button': '선 가져오기…',
  'limp.tip': 'MIDI 파일, 숫자 표(CSV), 녹음 → 드로잉 스튜디오의 획',
  'limp.working': (name) => `${name} 읽는 중…`,
  'limp.done': (n, name) => `${name}에서 선 ${n}개를 드로잉 스튜디오에 획으로 추가했습니다.`,
  'limp.doneMore': (n, name, dropped) => `${name}에서 선 ${n}개를 드로잉 스튜디오에 추가했습니다. ${dropped}개는 들어가지 못했습니다(획은 최대 64개).`,
  'limp.none': (name) => `${name}에서 음고 선을 찾지 못했습니다.`,
  'limp.fail': (name, msg) => `${name}을(를) 읽지 못했습니다: ${msg}`,
  'limp.how.hz': ' 값을 Hz로 읽었습니다.',
  'limp.how.scaled': ' 값을 MIDI 48–84 범위에 펼쳤습니다.',
  'limp.how.rows': ' 행 간격은 0.1초입니다(시간 열 없음).',
  'limp.audioCut': (s) => ` 처음 ${s}초만 분석했습니다.`,
});

HELP_DB['app.lineImport'] = {
  en: {
    title: 'Import lines',
    summary: 'Brings pitch lines from outside into the Draw Studio: a MIDI file, a table of numbers, or a recording.',
    detail: 'MIDI: the notes of each track become stepped lines; notes that follow each other closely are one line, a rest starts a new one. Table (CSV, TSV, TXT): each column of numbers is a line; a first column that only rises is taken as time in seconds, otherwise rows are 0.1 s apart; values in 21–127 are read as MIDI, larger values up to 20000 as Hz, anything else is spread over MIDI 48–84. Recording: the pitch of a single melodic line is followed (YIN); unvoiced parts and silence split it into several lines, and the loudness becomes the stroke width. Chords and dense textures do not give usable lines. The strokes arrive in direct mode: their points are anchors you can move with the Node tool. At most 64 strokes.',
    formula: '',
  },
  ko: {
    title: '선 가져오기',
    summary: '바깥의 음고 선을 드로잉 스튜디오로 들여옵니다: MIDI 파일, 숫자 표, 녹음.',
    detail: 'MIDI: 트랙의 음표가 계단형 선이 됩니다. 바로 이어지는 음표는 한 선, 쉼표 뒤는 새 선입니다. 표(CSV·TSV·TXT): 숫자 열마다 선 하나. 첫 열이 오르기만 하면 시간(초)으로 보고, 아니면 행 간격을 0.1초로 둡니다. 값이 21–127이면 MIDI, 그보다 크고 20000 이하면 Hz로 읽고, 그 밖에는 MIDI 48–84에 펼칩니다. 녹음: 단선율의 음고를 따라갑니다(YIN). 무성 구간과 묵음에서 여러 선으로 나뉘고, 음량은 획의 굵기가 됩니다. 화음이나 빽빽한 음향에서는 쓸 만한 선이 나오지 않습니다. 획은 직접 모드로 들어와 노드 도구로 점을 옮길 수 있습니다. 획은 최대 64개.',
    formula: '',
  },
};

let hooks = { showToast: () => {} };

async function decodeAudio(file) {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const n = Math.min(buf.length, Math.floor(TRACK_MAX_SECONDS * buf.sampleRate));
    const mono = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels;
    }
    return { mono, sampleRate: buf.sampleRate, cut: buf.duration > TRACK_MAX_SECONDS };
  } finally {
    ctx.close?.();
  }
}

/** Lines of one file. / 파일 하나의 선 */
export async function linesFromFile(file) {
  const name = file.name || 'file';
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'mid' || ext === 'midi' || file.type === 'audio/midi' || file.type === 'audio/mid') {
    const { lines, dropped } = midiNotesToLines(parseMidiNotes(await file.arrayBuffer()));
    return { lines, dropped, note: '' };
  }
  if (['csv', 'tsv', 'txt'].includes(ext) || file.type.startsWith('text/')) {
    const r = tableToLines(await file.text());
    return { lines: r.lines, dropped: 0, note: `${r.how === 'hz' ? t('limp.how.hz') : r.how === 'scaled' ? t('limp.how.scaled') : ''}${r.time === 'rows' ? t('limp.how.rows') : ''}` };
  }
  const { mono, sampleRate, cut } = await decodeAudio(file);
  const all = pitchFramesToLines(trackPitch(mono, sampleRate));
  const lines = all.slice(0, 64).map((l, i) => ({ name: `${name.replace(/\.[^.]+$/, '').slice(0, 24)} ${i + 1}`, pts: l.pts }));
  return { lines, dropped: Math.max(0, all.length - 64), note: cut ? t('limp.audioCut', TRACK_MAX_SECONDS) : '' };
}

async function onFile(file) {
  const name = file.name || 'file';
  hooks.showToast(t('limp.working', name));
  try {
    await new Promise((r) => setTimeout(r, 30)); // let the toast paint before the analysis / 분석 전에 토스트 표시
    const { lines, dropped, note } = await linesFromFile(file);
    const n = lines.length ? addLineStrokes(lines, { prefix: name.replace(/\.[^.]+$/, '').slice(0, 24) }) : 0;
    if (!n) { hooks.showToast(t('limp.none', name), 'error'); return; }
    document.querySelector('#studioTabs [data-studio="draw"]')?.click();
    const more = dropped + (lines.length - n);
    hooks.showToast((more > 0 ? t('limp.doneMore', n, name, more) : t('limp.done', n, name)) + note);
  } catch (err) {
    console.error(err);
    hooks.showToast(t('limp.fail', name, String(err.message || err)), 'error');
  }
}

export function initLineImport(h) {
  hooks = { ...hooks, ...h };
  const btn = document.getElementById('btnImportLines');
  const input = document.getElementById('fileImportLines');
  if (!btn || !input) return;
  btn.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    input.value = '';
    if (f) onFile(f);
  });
}
