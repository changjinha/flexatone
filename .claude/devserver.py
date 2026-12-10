"""Static dev server for Flexatone with caching disabled (so edited ES modules always reload).
Same as `python3 -m http.server 8000`, plus `Cache-Control: no-store`.

It also stores the user's own presets in the project folder: `PUT /user-presets/<name>.json` writes that file
(the folder is in .gitignore). Only JSON, only that folder, only from this computer.
사용자 프리셋을 프로젝트 폴더에 저장: `PUT /user-presets/<이름>.json` (JSON만, 그 폴더만, 이 컴퓨터에서만).
"""
import http.server
import json
import os
import re
import sys
from urllib.parse import urlsplit

PRESET_DIR = "user-presets"
PRESET_PATH = re.compile(r"^/user-presets/([A-Za-z0-9_-]{1,64}\.json)$")
PRESET_MAX = 4 * 1024 * 1024
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Expires", "0")
        super().end_headers()

    def do_PUT(self):
        m = PRESET_PATH.match(urlsplit(self.path).path)
        if not m:
            return self.send_error(403, "Only user-presets/<name>.json can be written")
        # this computer only, and only pages of this server (not another site calling localhost)
        if self.client_address[0] not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
            return self.send_error(403, "Local requests only")
        origin = self.headers.get("Origin")
        if origin and (urlsplit(origin).hostname or "") not in LOCAL_HOSTS:
            return self.send_error(403, "Local pages only")
        try:
            size = int(self.headers.get("Content-Length") or "")
        except ValueError:
            return self.send_error(411, "Content-Length required")
        if size < 0 or size > PRESET_MAX:
            return self.send_error(413, "Too large")
        body = self.rfile.read(size)
        try:
            json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return self.send_error(400, "Not JSON")
        folder = os.path.join(os.getcwd(), PRESET_DIR)
        os.makedirs(folder, exist_ok=True)
        target = os.path.join(folder, m.group(1))
        tmp = target + ".tmp"
        with open(tmp, "wb") as f:
            f.write(body)
        os.replace(tmp, target)
        self.send_response(204)
        self.end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    http.server.ThreadingHTTPServer(("", port), NoCacheHandler).serve_forever()
