/**
 * Flexatone — ui/monitor-bg.js
 * Layer 4 (ui): one background colour for every studio monitor. Normally each monitor keeps its own dark
 * background; while the Export video dialog is open a chosen colour replaces it (the preview and the recording
 * show it), and it is cleared again when the dialog closes.
 *   monitorBg(def)   → the canvas background (def = the monitor's own colour)
 *   monitorPlot(def) → the plot area / panel fill: the chosen colour a shade away, so plots stay readable
 *   monitorKeyRow(def) → the black-key rows of a piano-roll plot
 * 계층 4 (ui): 모든 스튜디오 모니터 배경색. 평소엔 각자의 어두운 배경, 동영상 내보내기 창이 열려 있는 동안
 * 고른 색으로 바뀜 (미리보기·녹화). 창을 닫으면 원래대로.
 *
 * Imports: core/state.js (self-check only).
 */

import { registerSelfCheck } from '../core/state.js';

const HEX = /^#[0-9a-f]{6}$/i;
let override = null; // { bg, plot } | null

/** Light colour (relative luminance > 0.5)? / 밝은 색인가 */
export function isLightColor(hex) {
  if (!HEX.test(hex || '')) return false;
  const n = parseInt(hex.slice(1), 16);
  const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.5;
}

/** `hex` moved toward white (k > 0) or black (k < 0). / 색을 밝게(+)·어둡게(−) */
export function shadeColor(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (c) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k));
  const r = ch((n >> 16) & 255); const g = ch((n >> 8) & 255); const b = ch(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** Set the monitors' background (`#rrggbb`), or null for each monitor's own. / 모니터 배경 지정 (null = 원래) */
export function setMonitorBg(hex) {
  if (!HEX.test(hex || '')) { override = null; return; }
  const bg = hex.toLowerCase();
  const light = isLightColor(bg);
  override = { bg, plot: shadeColor(bg, light ? -0.04 : 0.05), keyRow: shadeColor(bg, light ? -0.07 : -0.35) };
}

export function getMonitorBg() { return override ? override.bg : null; }
export function monitorBg(def = '#0b0d11') { return override ? override.bg : def; }
export function monitorPlot(def = '#12151b') { return override ? override.plot : def; }
/** Black-key rows of a piano-roll plot: a little darker than the plot. / 피아노 롤의 검은 건반 줄 */
export function monitorKeyRow(def = '#070d1a') { return override ? override.keyRow : def; }

registerSelfCheck('Monitor background: override, plot shade, clear', (a) => {
  const prev = getMonitorBg();
  setMonitorBg('#FFFFFF');
  a.equal(monitorBg('#0b0d11'), '#ffffff', 'override used');
  a.ok(monitorPlot() !== '#ffffff' && monitorPlot() < '#ffffff', 'light plot is a shade darker');
  setMonitorBg('#000000');
  a.ok(monitorPlot() > '#000000', 'dark plot is a shade lighter');
  setMonitorBg(null);
  a.equal(monitorBg('#0b0d11'), '#0b0d11', 'cleared → own colour');
  a.equal(monitorBg('bad'), 'bad', 'no override, default passes through');
  setMonitorBg(prev);
});
