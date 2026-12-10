#!/usr/bin/env python3
"""
Flexatone — tools/selfcheck.py
Run the app's self-checks without opening a browser window: serve the project folder on a free local port,
open `index.html?selfcheck` in headless Chrome / Chromium with a throw-away profile, and wait for the
outcome the page POSTs back to `/__selfcheck` (js/ui/selfcheck-page.js).

    python3 tools/selfcheck.py                 # all checks; exit code 0 = all passed
    python3 tools/selfcheck.py --filter audio  # only checks whose "group/name" contains the text
    python3 tools/selfcheck.py --json          # print the JSON result only
    CHROME=/path/to/chrome python3 tools/selfcheck.py

Exit codes: 0 all passed · 1 a check failed · 2 the run did not finish (no browser, timeout, page error).
Python standard library only. The user's own browser profile and autosaved session are not touched.

무인 자가진단 실행기: 프로젝트 폴더를 임시 포트로 서빙하고 헤드리스 Chrome으로 `index.html?selfcheck`를 열어 결과를 읽음.
종료 코드 0 = 모두 통과, 1 = 실패한 검사 있음, 2 = 실행이 끝나지 않음.
"""

import argparse
import functools
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CANDIDATES = [
    os.environ.get('CHROME'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome', 'msedge',
]


def find_browser():
    for c in CANDIDATES:
        if not c:
            continue
        path = c if os.path.isabs(c) else shutil.which(c)
        if path and os.path.exists(path):
            return path
    return None


RESULT = {'data': None}
DONE = threading.Event()


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm'}

    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != '/__selfcheck':
            self.send_error(404)
            return
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        try:
            RESULT['data'] = json.loads(body.decode('utf-8'))
        except ValueError:
            RESULT['data'] = None
        self.send_response(204)
        self.end_headers()
        DONE.set()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def serve():
    handler = functools.partial(Quiet, directory=ROOT)
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main():
    ap = argparse.ArgumentParser(description='Run the Flexatone self-checks in headless Chrome.')
    ap.add_argument('--filter', default='', help='only checks whose "group/name" contains this text')
    ap.add_argument('--timeout', type=int, default=300, help='seconds to wait for the run (default 300)')
    ap.add_argument('--json', action='store_true', help='print the JSON result only')
    args = ap.parse_args()

    browser = find_browser()
    if not browser:
        print('selfcheck: no Chrome / Chromium / Edge found (set CHROME=/path/to/browser)', file=sys.stderr)
        return 2

    srv = serve()
    port = srv.server_address[1]
    url = f'http://127.0.0.1:{port}/index.html?selfcheck' + (f'={urllib.parse.quote(args.filter)}' if args.filter else '')
    profile = tempfile.mkdtemp(prefix='flexatone-selfcheck-')
    cmd = [
        browser, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--mute-audio',
        '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', f'--user-data-dir={profile}', url,
    ]
    if os.environ.get('CI') or (hasattr(os, 'geteuid') and os.geteuid() == 0):
        cmd.insert(1, '--no-sandbox')
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        finished = DONE.wait(args.timeout)
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
        srv.shutdown()
        shutil.rmtree(profile, ignore_errors=True)
    res = RESULT['data']
    if not finished or not isinstance(res, dict):
        print(f'selfcheck: no result from the page within {args.timeout} s', file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
    else:
        print(f"Flexatone self-check: {res['passed']}/{res['total']} passed in {res['ms'] / 1000:.1f} s")
        for f in res['failures']:
            print(f"  FAIL [{f['group']}] {f['check']}\n       {f['detail']}")
    return 0 if res['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
