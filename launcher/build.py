"""Build the local launcher and the two native STEP helpers for this host."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
HOSTS = {"darwin": "macos", "linux": "linux", "win32": "windows"}
SUFFIX = ".exe" if os.name == "nt" else ""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--occt-prefix", type=Path, help="OCCT 7.9.3 shared SDK install prefix")
    args = parser.parse_args()
    if sys.platform not in HOSTS:
        parser.error("本机模式支持 macOS、Linux、Windows。可用 launcher/serve.py 启动静态模式。")
    for tool in ("go", "cmake"):
        if not shutil.which(tool):
            parser.error(f"找不到 {tool}，请参照 native/BUILD.md 安装本机构建依赖。")
    host = HOSTS[sys.platform]
    out = ROOT / "native" / host
    build = ROOT / ".build" / "native" / host
    prefix = args.occt_prefix
    if prefix is None and (ROOT / ".build" / "occt" / "sdk").is_dir():
        prefix = ROOT / ".build" / "occt" / "sdk"
    configure = ["cmake", "-S", str(ROOT / "native"), "-B", str(build),
                 "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_RUNTIME_OUTPUT_DIRECTORY=" + out.as_posix(),
                 "-DCMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE=" + out.as_posix()]
    if prefix:
        prefix = prefix.resolve()
        config = next((f for f in prefix.rglob("OpenCASCADEConfig.cmake") if f.is_file()), None)
        if not config:
            parser.error(f"没有在 {prefix} 内找到 OpenCASCADEConfig.cmake，请指定 SDK 安装目录。")
        configure.append("-DOpenCASCADE_DIR=" + config.parent.as_posix())
    subprocess.run(configure, check=True)
    subprocess.run(["cmake", "--build", str(build), "--config", "Release", "--parallel", "2"], check=True)
    reader = out / ("chstep" + SUFFIX)
    if b'"version":1' not in subprocess.check_output([str(reader), "--version"], timeout=30):
        raise SystemExit("原生读取器版本不匹配。")
    env = dict(os.environ, CGO_ENABLED="0", GOWORK="off", GOPROXY="off", GOTOOLCHAIN="local")
    subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-o", "viewer" + SUFFIX, "."],
                   cwd=ROOT / "launcher", env=env, check=True)
    print("本机程序已构建。请在源码根目录运行 python3 launcher/start.py（Windows 用 py -3 launcher/start.py）。")


if __name__ == "__main__":
    main()
