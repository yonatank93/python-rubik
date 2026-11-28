"""Zero-dependency local HTTP server for the 3D Rubik's Cube Web UI.

Serves static assets from rubik_solver/web/ and exposes JSON endpoints backed
by rubik_solver.web_api using native CPython.
"""

from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import threading
import webbrowser

from . import web_api
from .CoordCube import CoordCube

WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")


class RubikRequestHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".zip": "application/zip",
    }

    def __init__(self, *args, directory=None, **kwargs):
        super().__init__(*args, directory=directory or WEB_DIR, **kwargs)

    def end_headers(self):
        # Ensure clean ES module & JSON handling and disable aggressive local caching
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/health":
            self._send_json(
                {
                    "status": "ok",
                    "mode": "native",
                    "kociemba_loaded": CoordCube._loaded,
                }
            )
            return
        super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        try:
            data = self._read_json_body()
        except Exception as exc:
            self._send_json(
                {"ok": False, "error": f"Invalid JSON body: {exc}"},
                status=HTTPStatus.BAD_REQUEST,
            )
            return

        if path == "/api/validate":
            result = web_api.validate_cube(data.get("cube", ""))
            self._send_json(result)
            return

        if path == "/api/infer-bottom":
            result = web_api.infer_bottom(data.get("faces", ""))
            self._send_json(result)
            return

        if path == "/api/scramble":
            result = web_api.scramble_cube(
                seed=data.get("seed"),
                length=data.get("length", 20),
            )
            self._send_json(result)
            return

        if path == "/api/solve":
            result = web_api.solve_cube(
                cube_str=data.get("cube", ""),
                method=data.get("solver", "Kociemba"),
                simplify=bool(data.get("simplify", True)),
            )
            self._send_json(result)
            return

        self._send_json(
            {"ok": False, "error": f"Unknown endpoint: {path}"},
            status=HTTPStatus.NOT_FOUND,
        )

    def log_message(self, format, *args):
        # Keep terminal output quiet unless debugging
        pass


def create_server(host="127.0.0.1", port=8000):
    handler = partial(RubikRequestHandler, directory=WEB_DIR)
    return ThreadingHTTPServer((host, port), handler)


def run_server(host="127.0.0.1", port=8000, open_browser=True):
    server = create_server(host=host, port=port)
    actual_port = server.server_address[1]
    url = f"http://{host}:{actual_port}/"
    print(f"Rubik's Cube 3D Web UI running at {url}")
    print("Press Ctrl+C to stop.")

    if open_browser:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        server.server_close()
