"""Check an already running local viewer using only the bundled teaching model."""
import argparse
import hashlib
import http.client
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
STEP = "/.caiheng-step"
DEMO = "assets/drive.step"


def request(port, method, path, status, headers=None, body=None):
    # A numeric loopback target only. Do not use proxies or follow redirects.
    conn = http.client.HTTPConnection(HOST, port, timeout=60)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        response = conn.getresponse()
        if response.status != status:
            raise ValueError(f"{method} {path} 返回 {response.status}，预期 {status}")
        return response.headers, response.read(8 * 1024 * 1024)
    finally:
        conn.close()


def check(port, mode):
    for name in ("index.html", "app.js", "vendor/occt/occt-import-js.wasm",
                 "vendor/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm"):
        headers, data = request(port, "GET", "/" + name, 200)
        if not data or data != (ROOT / name).read_bytes():
            raise ValueError(f"服务中的 {name} 与当前目录不一致，请核对端口和依赖")
        if name.endswith(".wasm") and headers.get_content_type() != "application/wasm":
            raise ValueError(f"{name} 类型错误")
    request(port, "GET", "/AI_DEPLOY.md", 404)
    _, demo = request(port, "GET", "/" + DEMO, 200)
    digest = hashlib.sha256(demo).hexdigest()
    if digest + "  " + DEMO not in (ROOT / "tools/assets.sha256").read_text(encoding="utf-8").splitlines():
        raise ValueError("服务返回的教学件与审核清单不一致")

    headers = {"Origin": f"http://{HOST}:{port}", "X-Caiheng-Step": "1"}
    caps, _ = request(port, "HEAD", STEP, 204, headers)
    keys = ("X-Caiheng-Step", "X-Caiheng-Properties", "X-Caiheng-Pair")
    if mode == "browser":
        if any(key in caps for key in keys):
            raise ValueError("检测到本机引擎，请核对启动方式和端口")
        print("browser 通过。页面、WASM 和教学件可用，未启用本机引擎。")
        return
    if not all(caps.get(key) == "1" for key in keys):
        raise ValueError("本机能力不完整，请用 launcher/start.py 启动并核对端口")
    headers.update({"Content-Type": "application/octet-stream", "X-Caiheng-Detail": "normal",
                    "X-Caiheng-Pair": "0,1"})
    result, payload = request(port, "POST", STEP, 200, headers, demo)
    if result.get("X-Caiheng-Source") != digest or result.get("X-Caiheng-Pair") != "1":
        raise ValueError("未收到对应教学件的本机曲面复核结果")
    pair = json.loads(payload)
    if (not isinstance(pair, dict) or pair.get("count") != 32
            or not math.isclose(pair.get("distance", -1), 2, abs_tol=1e-6)):
        raise ValueError("教学件的装配数量或曲面间隙与预期不符")
    print("full 通过。页面、WASM 和本机接口可用，教学件共 32 件，前两件曲面间隙 2 mm。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("browser", "full"), required=True)
    parser.add_argument("--port", type=int, required=True, help="启动器输出的本机端口")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("请传入实际端口号，范围为 1 至 65535")
    try:
        check(args.port, args.mode)
    except (OSError, http.client.HTTPException, ValueError, TypeError) as exc:
        raise SystemExit(f"验收失败，{exc}")
