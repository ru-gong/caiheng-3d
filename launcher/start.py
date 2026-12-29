"""Run the already-built local Go and OCCT viewer. Never download dependencies."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
HOSTS = {"darwin": "macos", "linux": "linux", "win32": "windows"}
SUFFIX = ".exe" if os.name == "nt" else ""


def main():
    if sys.platform not in HOSTS:
        raise SystemExit("本机模式支持 macOS、Linux、Windows。可用 launcher/serve.py 启动静态模式。")
    viewer = ROOT / "launcher" / ("viewer" + SUFFIX)
    native = ROOT / "native" / HOSTS[sys.platform]
    for tool in (viewer, native / ("chstep" + SUFFIX), native / ("chverify" + SUFFIX)):
        if not tool.is_file() or not os.access(tool, os.X_OK):
            raise SystemExit(f"找不到可执行的 {tool.name}，请先按 native/BUILD.md 构建，或用 launcher/serve.py 启动静态模式。")
    command = [str(viewer), *sys.argv[1:]]
    if os.name == "nt":
        try:
            return subprocess.call(command)
        except KeyboardInterrupt:
            return 130
    os.execv(command[0], command)


if __name__ == "__main__":
    sys.exit(main())
