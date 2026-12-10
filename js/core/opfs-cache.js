/**
 * Flexatone — core/opfs-cache.js
 * Layer 1 (core): a small file cache in the browser's private file system (OPFS, `navigator.storage.getDirectory()`),
 * used by the video export to keep what it already rendered (the sound as a WAV, the emphasis level envelopes) so a
 * cancelled or repeated render does not render them again. Large files are fine here (no localStorage limit).
 *   - Every call is wrapped: no OPFS (old browser, private mode, blocked storage) simply means "not cached".
 *   - Names are content hashes (`sha256Hex`), so a changed document never reads a stale file.
 * 계층 1 (core): 브라우저 전용 파일 공간(OPFS)의 작은 파일 캐시 — 동영상 내보내기가 이미 렌더한 것(소리 WAV, 강조 엔벨로프)을
 * 보관해, 취소하거나 다시 렌더할 때 다시 렌더하지 않도록 함. 저장소가 없으면 "캐시 없음"으로 동작. 파일 이름은 내용 해시.
 */

const ROOT = 'flexatone-cache';

async function dirOf(path, create) {
  const getDir = globalThis.navigator?.storage?.getDirectory;
  if (typeof getDir !== 'function') return null;
  let dir = await globalThis.navigator.storage.getDirectory();
  for (const part of [ROOT, ...path.split('/').filter(Boolean)]) dir = await dir.getDirectoryHandle(part, { create });
  return dir;
}

function split(path) {
  const i = path.lastIndexOf('/');
  return i < 0 ? ['', path] : [path.slice(0, i), path.slice(i + 1)];
}

/** SHA-256 of a string as hex. / 문자열의 SHA-256 (16진수) */
export async function sha256Hex(str) {
  const data = new TextEncoder().encode(String(str));
  const buf = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** File contents as an ArrayBuffer, or null (missing / no OPFS). / 파일 내용 (없으면 null) */
export async function cacheRead(path) {
  try {
    const [d, name] = split(path);
    const dir = await dirOf(d, false);
    if (!dir) return null;
    const file = await (await dir.getFileHandle(name)).getFile();
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

/** Write a file (Blob / ArrayBuffer / typed array). Returns true when written. / 파일 쓰기 */
export async function cacheWrite(path, data) {
  try {
    const [d, name] = split(path);
    const dir = await dirOf(d, true);
    if (!dir) return false;
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(data);
    await w.close();
    return true;
  } catch (err) {
    console.warn('[Flexatone] cache write failed:', err);
    return false;
  }
}

/** Keep only the `keep` most recently written files of a folder. / 폴더에서 최근 파일 `keep`개만 남김 */
export async function cachePrune(dirPath, keep) {
  try {
    const dir = await dirOf(dirPath, false);
    if (!dir) return;
    const files = [];
    for await (const [name, h] of dir.entries()) if (h.kind === 'file') files.push({ name, t: (await h.getFile()).lastModified });
    files.sort((a, b) => b.t - a.t);
    for (const f of files.slice(keep)) await dir.removeEntry(f.name);
  } catch { /* nothing to prune */ }
}

/** Files of a folder: [{ name, bytes, t }] (t = last written, ms). Empty when there is none. / 폴더의 파일 목록 */
export async function cacheList(dirPath) {
  try {
    const dir = await dirOf(dirPath, false);
    if (!dir) return [];
    const files = [];
    for await (const [name, h] of dir.entries()) {
      if (h.kind !== 'file') continue;
      const f = await h.getFile();
      files.push({ name, bytes: f.size, t: f.lastModified });
    }
    return files;
  } catch {
    return [];
  }
}

/** Remove one file. Returns true when it was removed. / 파일 하나 삭제 */
export async function cacheRemove(path) {
  try {
    const [d, name] = split(path);
    const dir = await dirOf(d, false);
    if (!dir) return false;
    await dir.removeEntry(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * Keep a folder under `maxBytes`: files are removed oldest first, by `usedAt(name)` when given (ms, e.g. the
 * last time a file was read), else by the time they were written. Returns { bytes, removed }.
 * 폴더를 maxBytes 이하로 유지 — 오래된 것부터 삭제 (usedAt이 있으면 마지막 사용 시각 기준).
 */
export async function cachePruneBytes(dirPath, maxBytes, usedAt = null) {
  const files = await cacheList(dirPath);
  let bytes = files.reduce((n, f) => n + f.bytes, 0);
  let removed = 0;
  if (bytes <= maxBytes) return { bytes, removed };
  const age = (f) => Math.max(f.t, (usedAt && Number(usedAt(f.name))) || 0);
  files.sort((a, b) => age(a) - age(b));
  for (const f of files) {
    if (bytes <= maxBytes) break;
    if (await cacheRemove(`${dirPath}/${f.name}`)) { bytes -= f.bytes; removed++; }
  }
  return { bytes, removed };
}
