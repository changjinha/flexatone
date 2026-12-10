/**
 * Flexatone — ui/selfcheck-page.js
 * Layer 4 (ui): the unattended self-check. Opening the app as `index.html?selfcheck` runs every registered
 * check once the app has started and leaves the outcome where a script can read it without a console:
 *   document.title            "SELFCHECK PASS 259/259"  |  "SELFCHECK FAIL 257/259"
 *   <pre id="fxSelfCheck">    JSON { ok, passed, failed, total, failures: [{ group, check, detail }], ms }
 * `?selfcheck=<text>` runs only the checks whose "group/name" contains the text.
 * The same JSON is POSTed to `/__selfcheck` on the serving host (tools/selfcheck.py answers it).
 * Used by tools/selfcheck.py (headless Chrome) and the CI workflow; by hand, runSelfCheck() in the console
 * stays the same.
 * 무인 자가진단: `index.html?selfcheck`로 열면 등록된 검사를 모두 실행하고 결과를 제목과 <pre id="fxSelfCheck">에 남김.
 */

import { runSelfCheck } from '../core/state.js';

export const SELFCHECK_PARAM = 'selfcheck';

/** True when this page was opened to run the self-check. / 자가진단용으로 열린 페이지인가 */
export function isSelfCheckPage(search = globalThis.location?.search || '') {
  return new URLSearchParams(search).has(SELFCHECK_PARAM);
}

function report(summary) {
  let pre = document.getElementById('fxSelfCheck');
  if (!pre) {
    pre = document.createElement('pre');
    pre.id = 'fxSelfCheck';
    pre.style.cssText = 'position:fixed;inset:auto 8px 8px auto;z-index:99999;max-width:60vw;max-height:50vh;overflow:auto;margin:0;padding:8px 10px;border-radius:8px;background:#12151b;color:#e5e7eb;font:11px ui-monospace,monospace;white-space:pre-wrap';
    document.body.appendChild(pre);
  }
  pre.textContent = JSON.stringify(summary, null, 1);
  document.title = `SELFCHECK ${summary.ok ? 'PASS' : 'FAIL'} ${summary.passed}/${summary.total}`;  // tools/selfcheck.py listens here on its own server; any other server answers 404, which is ignored
  // tools/selfcheck.py의 서버가 받는 주소 (다른 서버에서는 404, 무시)
  try { fetch('/__selfcheck', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(summary) }).catch(() => {}); } catch { /* ignore */ }
}

/** Run the checks and publish the outcome (never throws). / 검사를 실행하고 결과를 게시 */
export async function runSelfCheckPage() {
  const filter = new URLSearchParams(location.search).get(SELFCHECK_PARAM) || '';
  const t0 = performance.now();
  document.title = 'SELFCHECK RUNNING';
  try {
    const res = await runSelfCheck({ verbose: false, filter });
    report({
      ok: res.ok && res.total > 0, passed: res.passed, failed: res.failed, total: res.total,
      failures: res.results.filter((r) => r.status !== 'PASS').map((r) => ({ group: r.group, check: r.check, detail: r.detail })),
      ms: Math.round(performance.now() - t0),
    });
  } catch (err) {
    report({ ok: false, passed: 0, failed: 1, total: 0, failures: [{ group: 'runner', check: 'runSelfCheck threw', detail: String(err?.stack || err) }], ms: Math.round(performance.now() - t0) });
  }
}
