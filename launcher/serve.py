"""Optional source launcher for an existing local Python 3 installation."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
import threading
import webbrowser

ROOT = Path(__file__).resolve().parent.parent
# Match the Go launcher's explicit list. Do not expose arbitrary drawings,
# screenshots, JSON documents or other source-tree files on the local server.
FILES = set((ROOT / "launcher" / "public-files.txt").read_text(encoding="utf-8").split())
REQUIRED = (
    "index.html", "app.js", "assets/drive.step", "vendor/three/build/three.module.js",
    "vendor/occt/occt-import-js.js", "vendor/occt/occt-import-js.wasm",
    "vendor/three/examples/jsm/libs/draco/gltf/draco_decoder.js",
    "vendor/three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js",
    "vendor/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm",
)


class LocalViewer(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm",
        ".js": "text/javascript", ".mjs": "text/javascript", ".step": "application/step",
        ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml",
    }

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "private, no-cache")
        super().end_headers()

    def send_head(self):
        host = "127.0.0.1:" + str(self.server.server_port)
        if self.headers.get("Host") != host:
            self.send_error(403)
            return None
        name = unquote(urlsplit(self.path).path).lstrip("/") or "index.html"
        if self.headers.get("Sec-Fetch-Site") not in {None, "none", "same-origin"} and name != "index.html":
            self.send_error(403)
            return None
        # Answer the viewer's local capability check without advertising native
        # support. The browser will use its WASM reader without a failed request.
        if self.command == "HEAD" and self.path == "/.caiheng-step":
            if (self.headers.get("Origin") not in (None, "http://" + host)
                    or self.headers.get("X-Caiheng-Step") != "1"):
                self.send_error(403)
                return None
            self.send_response(204)
            self.end_headers()
            return None
        if name not in FILES or any(c in name for c in ("\\", ":", "\x00")) or any(
                part.startswith(".") or not part for part in name.split("/")):
            self.send_error(404)
            return None
        target = (ROOT / name).resolve()
        if ROOT not in target.parents or not target.is_file():
            self.send_error(404)
            return None
        self.path = "/" + name
        return super().send_head()

    def translate_path(self, path):
        # send_head has already decoded and validated this exact relative name.
        return str(ROOT / path.lstrip("/"))

    def guess_type(self, path):
        if Path(path).suffix in {"", ".txt"}:
            return "text/plain; charset=utf-8"
        return super().guess_type(path)

    def list_directory(self, path):
        self.send_error(404)
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--port", type=int, default=8712)
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("端口编号应在 0 至 65535 之间。")
    for name in REQUIRED:
        if not (ROOT / name).is_file() or not (ROOT / name).stat().st_size:
            parser.error(f"资源缺失 {name}，请确认源码完整并在源码根目录运行 python3 tools/prepare.py（Windows 用 py -3 tools/prepare.py）。")
    handler = partial(LocalViewer, directory=str(ROOT))
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    except OSError:
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    with server:
        url = "http://127.0.0.1:" + str(server.server_port) + "/index.html"
        print(url, flush=True)
        print("静态模式，使用浏览器 WASM。保留窗口，按 Ctrl+C 停止。", flush=True)
        if not args.no_browser:
            threading.Timer(0.2, webbrowser.open, args=(url,)).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
