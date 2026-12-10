/**
 * Flexatone — ui/video-encode.js
 * Layer 4 (ui): frame-exact OFFLINE video rendering — WebCodecs (H.264 + AAC) and a small MP4 writer.
 * Used by the studio video export (ui/studio-video.js) and the Manager video (ui/manager-video.js) instead
 * of real-time MediaRecorder capture, which loses the picture when the tab is in the background (no frames
 * are painted) and, on a plain 'video/mp4' fallback, writes VP9 / Opus that QuickTime cannot show.
 *   - Every frame is drawn for its own time t = i / fps, then encoded; nothing depends on the wall clock, so
 *     the render may be slower or faster than real time and the tab may be hidden.
 *   - The sound is an AudioBuffer rendered offline beforehand (the same mix as the WAV export).
 *   - MP4 (ISO BMFF, moov at the end): avc1 (avcC from the encoder) + mp4a (AAC-LC). If AAC cannot be
 *     encoded, the sound is written as 16-bit PCM ('sowt') in a .mov, which QuickTime plays.
 *   - Saving: pickSaveTarget() is called on the click (a save window where the browser has one), the file
 *     is written when the render is done; otherwise a download.
 * 계층 4 (ui): 프레임 단위 오프라인 동영상 렌더 — WebCodecs(H.264 + AAC) + 작은 MP4 작성기. 실시간 녹화
 * (백그라운드 탭에서 화면이 빠지고, 'video/mp4' 대체 시 QuickTime이 못 여는 VP9/Opus)를 대신함.
 */

import { triggerDownload, encodeWav } from '../audio/audio-engine.js';
import { createOfflineOutput } from '../audio/output-bus.js';
import { serializeProject } from '../core/state.js';
import { t, I18N } from '../core/i18n.js';
import { sha256Hex, cacheRead, cacheWrite, cachePrune } from '../core/opfs-cache.js';

Object.assign(I18N.en, {
  'vidEnc.stopTitle': 'Stop the video render?',
  'vidEnc.stopBody': 'The frames rendered so far are discarded. The sound (WAV) already rendered is kept and used again by the next render of the same document.',
  'vidEnc.stopYes': 'Stop and discard',
  'vidEnc.stopNo': 'Keep rendering',
  'vidEnc.soundReuse': 'Using the sound rendered before (same document)…',
  'vidEnc.soundSaved': (f) => `Sound saved as ${f} — rendering the frames…`,
});
Object.assign(I18N.ko, {
  'vidEnc.stopTitle': '동영상 렌더를 멈출까요?',
  'vidEnc.stopBody': '지금까지 렌더한 프레임은 버려집니다. 이미 렌더한 소리(WAV)는 남아서, 같은 문서를 다시 렌더할 때 그대로 쓰입니다.',
  'vidEnc.stopYes': '멈추고 버리기',
  'vidEnc.stopNo': '계속 렌더',
  'vidEnc.soundReuse': '전에 렌더한 소리 사용 중 (같은 문서)…',
  'vidEnc.soundSaved': (f) => `소리를 ${f}로 저장 — 프레임 렌더 중…`,
});

// ==========================================================================
// Output sizes (shared by the studio and Manager video exports) / 출력 크기 (스튜디오·매니저 공용)
// ==========================================================================

/** Landscape, square and portrait sizes; portrait 9:16 is the Reels / Shorts / TikTok frame. / 가로·정사각·세로 */
export const VIDEO_SIZES = [
  { id: '720p', w: 1280, h: 720, group: 'land', ratio: '16:9' },
  { id: '1080p', w: 1920, h: 1080, group: 'land', ratio: '16:9' },
  { id: '4k', w: 3840, h: 2160, group: 'land', ratio: '16:9' },
  { id: 'square', w: 1080, h: 1080, group: 'square', ratio: '1:1' },
  { id: 'portrait45', w: 1080, h: 1350, group: 'port', ratio: '4:5', use: 'feed' },
  { id: 'vertical720', w: 720, h: 1280, group: 'port', ratio: '9:16', use: 'shorts' },
  { id: 'vertical', w: 1080, h: 1920, group: 'port', ratio: '9:16', use: 'shorts' },
  { id: 'vertical4k', w: 2160, h: 3840, group: 'port', ratio: '9:16', use: 'shorts' },
];
Object.assign(I18N.en, {
  'vidSize.land': 'Landscape',
  'vidSize.square': 'Square',
  'vidSize.port': 'Portrait',
  'vidSize.shorts': 'Reels · Shorts · TikTok',
  'vidSize.feed': 'Instagram feed',
});
Object.assign(I18N.ko, {
  'vidSize.land': '가로',
  'vidSize.square': '정사각',
  'vidSize.port': '세로',
  'vidSize.shorts': '릴스 · 쇼츠 · 틱톡',
  'vidSize.feed': '인스타그램 피드',
});
export const videoSizeOf = (id, fallback = '1080p') => VIDEO_SIZES.find((z) => z.id === id) || VIDEO_SIZES.find((z) => z.id === fallback);
/** <option>s grouped by orientation, for a size <select>. / 방향별로 묶은 크기 옵션 */
export function videoSizeOptions(selected) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return ['land', 'square', 'port'].map((g) => `<optgroup label="${esc(t(`vidSize.${g}`))}">${VIDEO_SIZES.filter((z) => z.group === g)
    .map((z) => `<option value="${z.id}" ${selected === z.id ? 'selected' : ''}>${esc(`${z.w} × ${z.h} · ${z.ratio}${z.use ? ` · ${t(`vidSize.${z.use}`)}` : ''}`)}</option>`).join('')}</optgroup>`).join('');
}

// ==========================================================================
// Stop confirmation (shared by the studio and Manager video exports) / 정지 확인 (스튜디오·매니저 공용)
// ==========================================================================

let stopAsk = null;

/** "Really stop?" — resolves true to stop. A second call while it is open reuses it. / 정말 멈출지 확인 */
export function confirmVideoStop() {
  if (stopAsk) return stopAsk.promise;
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  const el = document.createElement('div');
  el.className = 'fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4';
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div class="w-full max-w-md rounded-2xl bg-slate-900 border border-rose-500/50 shadow-2xl p-5 flex flex-col gap-3">
      <h3 class="text-base font-bold text-rose-200"></h3>
      <p class="text-[13px] leading-relaxed text-slate-300"></p>
      <div class="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" data-a="no" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition bg-sky-600 hover:bg-sky-500 text-white"></button>
        <button type="button" data-a="yes" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition bg-rose-700 hover:bg-rose-600 text-white"></button>
      </div></div>`;
  el.querySelector('h3').textContent = t('vidEnc.stopTitle');
  el.querySelector('p').textContent = t('vidEnc.stopBody');
  el.querySelector('[data-a="no"]').textContent = t('vidEnc.stopNo');
  el.querySelector('[data-a="yes"]').textContent = t('vidEnc.stopYes');
  const done = (v) => { el.remove(); stopAsk = null; resolve(v); };
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a) done(a === 'yes');
    else if (e.target === el) done(false);
  });
  el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); done(false); } });
  document.body.append(el);
  el.querySelector('[data-a="no"]').focus(); // the safe choice has the focus / 안전한 쪽에 포커스
  stopAsk = { promise };
  return promise;
}

// ==========================================================================
// Sound first: render → save as WAV → reuse (shared) / 소리 먼저: 렌더 → WAV 저장 → 재사용 (공용)
// ==========================================================================

const SOUND_DIR = 'video-sound';
const VIEW_ONLY = new Set(['view3d', 'viewport']); // view settings that never change the sound / 소리와 무관한 보기 설정

/** JSON with sorted keys and view-only settings left out. / 키 정렬 + 보기 설정 제외 JSON */
function soundJson(v) {
  return JSON.stringify(v, (k, x) => {
    if (VIEW_ONLY.has(k)) return undefined;
    return x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x;
  });
}

/** Content key of the document's sound (+ what is rendered: `what`). / 문서 소리의 내용 키 */
export async function videoSoundKey(what) {
  const p = serializeProject({ samples: false });
  const { open, focus, ...manager } = p.manager || {};
  return sha256Hex(soundJson({ v: 1, what, voices: p.voices, studioParams: p.studioParams, manager, prefs: { output: p.prefs?.output, legatoJoin: p.prefs?.legatoJoin, sampleJoin: p.prefs?.sampleJoin, joinGlideMs: p.prefs?.joinGlideMs } }));
}

/** Our own WAV (16 / 24-bit PCM, 32-bit float) → AudioBuffer, without resampling. / WAV → AudioBuffer */
export function parseWav(ab) {
  const dv = new DataView(ab);
  if (ab.byteLength < 44 || dv.getUint32(0) !== 0x52494646 || dv.getUint32(8) !== 0x57415645) return null; // RIFF / WAVE
  let p = 12;
  let fmt = null;
  while (p + 8 <= ab.byteLength) {
    const id = dv.getUint32(p);
    const len = dv.getUint32(p + 4, true);
    const body = p + 8;
    if (id === 0x666d7420) fmt = { format: dv.getUint16(body, true), ch: dv.getUint16(body + 2, true), sr: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) }; // 'fmt '
    else if (id === 0x64617461 && fmt) { // 'data'
      const bytes = fmt.bits / 8;
      const frames = Math.floor(Math.min(len, ab.byteLength - body) / (bytes * fmt.ch));
      const buf = new AudioBuffer({ length: Math.max(1, frames), numberOfChannels: fmt.ch, sampleRate: fmt.sr });
      const chans = Array.from({ length: fmt.ch }, (_, c) => buf.getChannelData(c));
      let o = body;
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < fmt.ch; c++) {
          let v;
          if (fmt.format === 3) v = dv.getFloat32(o, true);
          else if (bytes === 2) v = dv.getInt16(o, true) / 32768;
          else { const x = dv.getUint8(o) | (dv.getUint8(o + 1) << 8) | (dv.getInt8(o + 2) << 16); v = x / 8388608; }
          chans[c][i] = v;
          o += bytes;
        }
      }
      return buf;
    }
    p = body + len + (len & 1);
  }
  return null;
}

/**
 * The sound of a video, rendered at most once per document: first look for the sound of the same document in the
 * cache (OPFS); otherwise render it, save it as a WAV next to the video (download) and keep a copy in the cache, so
 * a stopped / repeated render starts straight with the frames.
 * 동영상 소리 — 같은 문서의 소리가 캐시에 있으면 그대로 쓰고, 없으면 렌더해서 WAV로 저장(다운로드)하고 캐시에 보관.
 * @param {{ key: string, render: () => Promise<AudioBuffer|null>, wavName: string, onStatus?: (text: string) => void }} o
 * @returns {Promise<{ buffer: AudioBuffer|null, reused: boolean, wav: string|null }>}
 */
export async function soundForVideo({ key, render, wavName, onStatus = () => {} }) {
  const path = `${SOUND_DIR}/${key}.wav`;
  const hit = await cacheRead(path);
  const parsed = hit ? parseWav(hit) : null;
  if (parsed) {
    onStatus(t('vidEnc.soundReuse'));
    return { buffer: parsed, reused: true, wav: null };
  }
  const buffer = await render();
  if (!buffer) return { buffer: null, reused: false, wav: null };
  const bytes = encodeWav(buffer); // same 16-bit file as "Export WAV" / "WAV 내보내기"와 같은 16비트
  triggerDownload(new Blob([bytes], { type: 'audio/wav' }), wavName);
  onStatus(t('vidEnc.soundSaved', wavName));
  if (await cacheWrite(path, bytes)) cachePrune(SOUND_DIR, 4);
  return { buffer, reused: false, wav: wavName };
}

/** Yield to the event loop without timers (timers are throttled in a background tab). / 타이머 없이 양보 */
const channel = typeof MessageChannel === 'function' ? new MessageChannel() : null;
const waiting = [];
if (channel) channel.port1.onmessage = () => { const fn = waiting.shift(); if (fn) fn(); };
export function yieldNow() {
  if (!channel) return new Promise((r) => setTimeout(r, 0));
  return new Promise((r) => { waiting.push(r); channel.port2.postMessage(0); });
}

/** A raw buffer through the output stage (output fader + limiter), offline. / 출력 단계 적용 */
export async function applyOutputStage(buffer) {
  if (!buffer) return null;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const ctx = new Offline(Math.max(2, buffer.numberOfChannels), buffer.length, buffer.sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(createOfflineOutput(ctx));
  src.start(0);
  return ctx.startRendering();
}

// ==========================================================================
// Support / 지원 확인
// ==========================================================================

function avcLevel(w, h, fps) {
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16);
  const rate = mbs * fps;
  if (mbs <= 8192 && rate <= 245760) return '28'; // 4.0: 1080p30
  if (mbs <= 8704 && rate <= 522240) return '2a'; // 4.2: 1080p60
  if (mbs <= 22080 && rate <= 589824) return '32'; // 5.1… 5.2 below / 4K30
  if (mbs <= 36864 && rate <= 983040) return '33';
  return '34'; // 5.2
}

/** Video encoder config that this browser accepts for W × H at fps, or null. / 지원되는 비디오 설정 */
export async function findVideoConfig(W, H, fps, bitrate) {
  if (typeof globalThis.VideoEncoder !== 'function') return null;
  const lv = avcLevel(W, H, fps);
  for (const profile of ['6400', '4d00', '4200']) {
    const config = { codec: `avc1.${profile}${lv}`, width: W, height: H, bitrate, framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality' };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return config; } catch { /* next */ }
  }
  return null;
}

/** AAC config, or null (then PCM in a .mov). / AAC 설정 (없으면 PCM .mov) */
export async function findAudioConfig(sampleRate, channels) {
  if (typeof globalThis.AudioEncoder !== 'function') return null;
  const config = { codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate: 256000 };
  try { if ((await AudioEncoder.isConfigSupported(config)).supported) return config; } catch { /* none */ }
  return null;
}

export const offlineVideoAvailable = () => typeof globalThis.VideoEncoder === 'function' && typeof globalThis.VideoFrame === 'function';

// ==========================================================================
// Saving / 저장
// ==========================================================================

/**
 * Ask where to save (must run inside the click). Returns a handle, null (no save window in this browser:
 * download later) or 'cancel'. / 저장 위치 묻기 (클릭 안에서 호출)
 */
export async function pickSaveTarget(filename, { mov = false } = {}) {
  if (typeof globalThis.showSaveFilePicker !== 'function') return null;
  try {
    return await globalThis.showSaveFilePicker({
      suggestedName: filename,
      startIn: 'downloads',
      id: 'flexatone-video',
      types: [mov ? { description: 'QuickTime movie', accept: { 'video/quicktime': ['.mov'] } } : { description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
    });
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancel';
    return null; // not allowed here: fall back to a download / 다운로드로 대체
  }
}

/** Write the blob to the picked file, or download it. Returns where it went. / 저장 */
export async function saveBlob(blob, filename, handle) {
  if (handle && handle !== 'cancel') {
    try {
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return handle.name || filename;
    } catch (err) { console.error('[Flexatone] save:', err); }
  }
  triggerDownload(blob, filename);
  return filename;
}

// ==========================================================================
// MP4 writer / MP4 작성기
// ==========================================================================

const enc = new TextEncoder();

function box(type, ...parts) {
  const body = parts.flat().filter(Boolean);
  const len = 8 + body.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, len);
  out.set(enc.encode(type), 4);
  let o = 8;
  for (const p of body) { out.set(p, o); o += p.length; }
  return out;
}
const full = (type, version, flags, ...parts) => box(type, u8(version), u24(flags), ...parts);
function u8(v) { return new Uint8Array([v & 255]); }
function u16(v) { const a = new Uint8Array(2); new DataView(a.buffer).setUint16(0, v); return a; }
function u24(v) { return new Uint8Array([(v >> 16) & 255, (v >> 8) & 255, v & 255]); }
function u32(v) { const a = new Uint8Array(4); new DataView(a.buffer).setUint32(0, v >>> 0); return a; }
function u64(v) { const a = new Uint8Array(8); const dv = new DataView(a.buffer); dv.setUint32(0, Math.floor(v / 2 ** 32)); dv.setUint32(4, v >>> 0); return a; }
const zeros = (n) => new Uint8Array(n);
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32);

function runs(values) {
  const out = [];
  for (const v of values) { const last = out[out.length - 1]; if (last && last[1] === v) last[0]++; else out.push([1, v]); }
  return out;
}

function stbl(tr) {
  const sizes = tr.samples.map((s) => s.size);
  const stts = runs(tr.samples.map((s) => s.dur));
  const stscRows = [];
  tr.chunks.forEach((c, i) => { const last = stscRows[stscRows.length - 1]; if (!last || last[1] !== c.n) stscRows.push([i + 1, c.n]); });
  const constSize = tr.constSize || 0;
  const parts = [
    full('stsd', 0, 0, u32(1), tr.entry),
    full('stts', 0, 0, u32(stts.length), ...stts.map(([n, d]) => [u32(n), u32(d)])),
    full('stsc', 0, 0, u32(stscRows.length), ...stscRows.map(([first, n]) => [u32(first), u32(n), u32(1)])),
    constSize ? full('stsz', 0, 0, u32(constSize), u32(tr.sampleCount)) : full('stsz', 0, 0, u32(0), u32(sizes.length), ...sizes.map(u32)),
    full('co64', 0, 0, u32(tr.chunks.length), ...tr.chunks.map((c) => u64(c.offset))),
  ];
  if (tr.kind === 'video') {
    const keys = [];
    tr.samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
    parts.push(full('stss', 0, 0, u32(keys.length), ...keys.map(u32)));
  }
  return box('stbl', ...parts);
}

function trak(tr, id, movieDur) {
  const isV = tr.kind === 'video';
  const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(movieDur), zeros(8), u16(0), u16(0), u16(isV ? 0 : 0x0100), u16(0), ...MATRIX, u32(isV ? tr.w * 65536 : 0), u32(isV ? tr.h * 65536 : 0));
  const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(tr.timescale), u32(tr.duration), u16(0x55c4), u16(0));
  const hdlr = full('hdlr', 0, 0, u32(0), enc.encode(isV ? 'vide' : 'soun'), zeros(12), enc.encode(isV ? 'VideoHandler\0' : 'SoundHandler\0'));
  const mh = isV ? full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)) : full('smhd', 0, 0, u16(0), u16(0));
  const dinf = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
  return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', mh, dinf, stbl(tr))));
}

function avc1Entry(w, h, avcC) {
  return box('avc1', zeros(6), u16(1), zeros(16), u16(w), u16(h), u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x0018), u16(0xffff), box('avcC', avcC));
}

function descLen(n) { return n < 128 ? [n] : [0x80 | ((n >> 21) & 127), 0x80 | ((n >> 14) & 127), 0x80 | ((n >> 7) & 127), n & 127]; }
function desc(tag, ...parts) { const body = parts.flat(); const len = body.reduce((a, p) => a + p.length, 0); return [new Uint8Array([tag, ...descLen(len)]), ...body]; }

function mp4aEntry(sr, ch, asc, bitrate) {
  const dcd = desc(4, u8(0x40), u8(0x15), u24(0), u32(bitrate), u32(bitrate), ...desc(5, asc));
  const esd = desc(3, u16(0), u8(0), ...dcd, ...desc(6, u8(2)));
  return box('mp4a', zeros(6), u16(1), zeros(8), u16(ch), u16(16), u16(0), u16(0), u32(sr * 65536), full('esds', 0, 0, ...esd));
}

function sowtEntry(sr, ch) {
  return box('sowt', zeros(6), u16(1), zeros(8), u16(ch), u16(16), u16(0), u16(0), u32(Math.min(65535, sr) * 65536));
}

/** Bytes of a BufferSource (ArrayBuffer, typed array or DataView). / BufferSource 바이트 */
function bytesOf(src) {
  if (!src) return null;
  if (src instanceof ArrayBuffer) return new Uint8Array(src.slice(0));
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength));
  return null;
}

/**
 * The raw AudioSpecificConfig from an encoder's AAC description. Chrome gives the ASC itself (2+ bytes, first
 * byte 0x10–0x17 for AAC-LC); Safari gives a whole MPEG-4 ES_Descriptor (the 'esds' payload: tag 3 → tag 4 →
 * tag 5 = ASC). Wrapping that descriptor again as the ASC made the sound track undecodable (object type 0).
 * 인코더의 AAC description에서 ASC만 꺼냄 — Safari는 ES_Descriptor 전체를 줌 (그대로 넣으면 소리가 디코딩 안 됨)
 */
function rawAsc(src) {
  const b = bytesOf(src);
  if (!b || !b.length) return null;
  if (b[0] !== 0x03 && b[0] !== 0x04 && b[0] !== 0x05) return b; // already an ASC / 이미 ASC
  const find = (from, to) => {
    let p = from;
    while (p + 2 <= to) {
      const tag = b[p++];
      let len = 0;
      for (let k = 0; k < 4 && p < to; k++) { const v = b[p++]; len = (len << 7) | (v & 127); if (!(v & 128)) break; }
      const end = Math.min(to, p + len);
      if (tag === 0x05) return b.slice(p, end);
      if (tag === 0x03) { // ES_ID(2) + flags(1) [+ dependsOn(2)] [+ URL] [+ OCR_ES_Id(2)]
        const flags = b[p + 2];
        let q = p + 3;
        if (flags & 0x80) q += 2;
        if (flags & 0x40) q += 1 + b[q];
        if (flags & 0x20) q += 2;
        const r = find(q, end); if (r) return r;
      } else if (tag === 0x04) { const r = find(p + 13, end); if (r) return r; } // objectType … avgBitrate = 13 bytes
      p = end;
    }
    return null;
  };
  const asc = find(0, b.length);
  return asc && asc.length >= 2 ? asc : null;
}

/** AudioSpecificConfig for AAC-LC when the encoder gives none. / AAC-LC ASC */
function ascFor(sr, ch) {
  const idx = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000].indexOf(sr);
  const i = idx < 0 ? 3 : idx;
  return new Uint8Array([(2 << 3) | (i >> 1), ((i & 1) << 7) | (ch << 3)]);
}

// ==========================================================================
// Render / 렌더
// ==========================================================================

/**
 * Render a video offline.
 * @param {object} o
 * @param {number} o.W @param {number} o.H @param {number} o.fps @param {number} o.duration seconds
 * @param {HTMLCanvasElement} o.canvas  surface the frames are drawn on (W × H)
 * @param {(i:number, t:number) => (void|Promise<void>)} o.draw  draw frame i (time t) on the canvas
 * @param {AudioBuffer|null} o.audio
 * @param {(frac:number, phase:string) => void} [o.onProgress]
 * @param {() => boolean} [o.cancelled]
 * @returns {Promise<{ blob: Blob, ext: 'mp4'|'mov', frames: number, audio: 'aac'|'pcm'|'none' } | null>} null = cancelled
 */
export async function renderVideoOffline({ W, H, fps, duration, canvas, draw, audio = null, onProgress = () => {}, cancelled = () => false }) {
  const bitrate = Math.round(Math.min(60e6, Math.max(3e6, W * H * fps * 0.14)));
  const vcfg = await findVideoConfig(W, H, fps, bitrate);
  if (!vcfg) throw new Error(`H.264 ${W}×${H} @ ${fps} fps is not supported by this browser`);
  const sr = audio?.sampleRate || 48000;
  const ch = audio ? Math.min(2, Math.max(1, audio.numberOfChannels)) : 2;
  const acfg = audio ? await findAudioConfig(sr, ch) : null;
  const pcm = !!audio && !acfg;

  const chunks = []; // mdat payload parts / mdat 내용
  let offset = 0; // within mdat payload / mdat 안의 위치
  const put = (data) => { const o = offset; chunks.push(data); offset += data.length; return o; };
  const VTS = 90000;
  const frameDur = Math.round(VTS / fps);
  const video = { kind: 'video', w: W, h: H, timescale: VTS, samples: [], chunks: [], duration: 0, entry: null };
  const sound = audio ? { kind: 'audio', timescale: sr, samples: [], chunks: [], duration: 0, entry: null } : null;
  let error = null;

  const venc = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description && !video.entry) video.entry = avc1Entry(W, H, bytesOf(meta.decoderConfig.description));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const o = put(data);
      video.samples.push({ size: data.length, dur: frameDur, key: chunk.type === 'key' });
      video.chunks.push({ offset: o, n: 1 });
    },
    error: (e) => { error = e; },
  });
  venc.configure(vcfg);

  // ---- audio first (fast; all of it is known) / 오디오 먼저
  if (audio) {
    const total = Math.min(audio.length, Math.round(duration * sr));
    const chans = Array.from({ length: ch }, (_, c) => audio.getChannelData(Math.min(c, audio.numberOfChannels - 1)));
    if (pcm) {
      const block = sr; // one chunk per second / 초당 청크 하나
      for (let s = 0; s < total; s += block) {
        const n = Math.min(block, total - s);
        const data = new Uint8Array(n * ch * 2);
        const dv = new DataView(data.buffer);
        for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c][s + i] || 0)); dv.setInt16((i * ch + c) * 2, Math.round(v < 0 ? v * 32768 : v * 32767), true); }
        const o = put(data);
        sound.chunks.push({ offset: o, n });
      }
      sound.sampleCount = total;
      sound.constSize = ch * 2;
      sound.samples = [{ size: ch * 2, dur: 1 }];
      sound.sttsOverride = total;
      sound.entry = sowtEntry(sr, ch);
      sound.duration = total;
    } else {
      let asc = null;
      const aenc = new AudioEncoder({
        output: (chunk, meta) => {
          if (meta?.decoderConfig?.description && !asc) asc = rawAsc(meta.decoderConfig.description);
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          const o = put(data);
          sound.samples.push({ size: data.length, dur: 1024 });
          sound.chunks.push({ offset: o, n: 1 });
        },
        error: (e) => { error = e; },
      });
      aenc.configure(acfg);
      const step = 4096;
      for (let s = 0; s < total; s += step) {
        const n = Math.min(step, total - s);
        const planar = new Float32Array(n * ch);
        for (let c = 0; c < ch; c++) planar.set(chans[c].subarray(s, s + n), c * n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round((s / sr) * 1e6), data: planar });
        aenc.encode(ad);
        ad.close();
        if (aenc.encodeQueueSize > 32) await yieldNow();
      }
      await aenc.flush();
      aenc.close();
      sound.entry = mp4aEntry(sr, ch, asc || ascFor(sr, ch), acfg.bitrate);
      sound.duration = sound.samples.length * 1024;
    }
    if (error) throw error;
  }

  // ---- video frames / 비디오 프레임
  const frames = Math.max(1, Math.round(duration * fps));
  const keyEvery = Math.max(1, Math.round(fps * 2));
  for (let i = 0; i < frames; i++) {
    if (cancelled()) { try { venc.close(); } catch { /* closed */ } return null; }
    if (error) throw error;
    await draw(i, i / fps);
    const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    venc.encode(vf, { keyFrame: i % keyEvery === 0 });
    vf.close();
    while (venc.encodeQueueSize > 6) await yieldNow();
    if (i % 4 === 0) { onProgress(i / frames, 'video'); await yieldNow(); }
  }
  await venc.flush();
  venc.close();
  if (error) throw error;
  if (!video.entry) throw new Error('the video encoder gave no H.264 configuration');
  video.duration = video.samples.length * frameDur;
  onProgress(1, 'mux');

  // ---- file / 파일
  const mov = pcm;
  const movieTs = 1000;
  const movieDur = Math.round(Math.max(video.duration / VTS, sound ? sound.duration / sound.timescale : 0) * movieTs);
  const ftyp = mov
    ? box('ftyp', enc.encode('qt  '), u32(0x200), enc.encode('qt  '))
    : box('ftyp', enc.encode('isom'), u32(0x200), enc.encode('isom'), enc.encode('iso2'), enc.encode('avc1'), enc.encode('mp41'));
  const mdatHead = new Uint8Array(16);
  const mdv = new DataView(mdatHead.buffer);
  mdv.setUint32(0, 1);
  mdatHead.set(enc.encode('mdat'), 4);
  const mdatLen = 16 + offset;
  mdv.setUint32(8, Math.floor(mdatLen / 2 ** 32));
  mdv.setUint32(12, mdatLen >>> 0);
  const base = ftyp.length + 16; // payload starts here / 내용 시작 위치
  for (const tr of [video, sound]) if (tr) for (const c of tr.chunks) c.offset += base;
  const traks = [trak(video, 1, movieDur)];
  if (sound) traks.push(sound.sttsOverride ? pcmTrak(sound, movieDur) : trak(sound, 2, movieDur)); // PCM: constant 1-frame samples / PCM
  const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(movieTs), u32(movieDur), u32(0x00010000), u16(0x0100), zeros(10), ...MATRIX, zeros(24), u32(sound ? 3 : 2));
  const moov = box('moov', mvhd, ...traks);
  const blob = new Blob([ftyp, mdatHead, ...chunks, moov], { type: mov ? 'video/quicktime' : 'video/mp4' });
  return { blob, ext: mov ? 'mov' : 'mp4', frames, audio: !audio ? 'none' : pcm ? 'pcm' : 'aac' };
}

/** PCM ('sowt') track: constant 1-frame samples, chunks of up to one second. / PCM 트랙 */
function pcmTrak(sound, movieDur) {
  const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(2), u32(0), u32(movieDur), zeros(8), u16(0), u16(0), u16(0x0100), u16(0), ...MATRIX, u32(0), u32(0));
  const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(sound.timescale), u32(sound.duration), u16(0x55c4), u16(0));
  const hdlr = full('hdlr', 0, 0, u32(0), enc.encode('soun'), zeros(12), enc.encode('SoundHandler\0'));
  const stscRows = [];
  sound.chunks.forEach((c, i) => { const last = stscRows[stscRows.length - 1]; if (!last || last[1] !== c.n) stscRows.push([i + 1, c.n]); });
  const st = box('stbl',
    full('stsd', 0, 0, u32(1), sound.entry),
    full('stts', 0, 0, u32(1), u32(sound.sampleCount), u32(1)),
    full('stsc', 0, 0, u32(stscRows.length), ...stscRows.map(([first, n]) => [u32(first), u32(n), u32(1)])),
    full('stsz', 0, 0, u32(sound.constSize), u32(sound.sampleCount)),
    full('co64', 0, 0, u32(sound.chunks.length), ...sound.chunks.map((c) => u64(c.offset))));
  const minf = box('minf', full('smhd', 0, 0, u16(0), u16(0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), st);
  return box('trak', tkhd, box('mdia', mdhd, hdlr, minf));
}
