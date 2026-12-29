"""Build the shared OCCT SDK from its upstream release, with no system install."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
VERSION = "V7_9_3"
SOURCE = "https://codeload.github.com/Open-Cascade-SAS/OCCT/tar.gz/refs/tags/" + VERSION
DIGEST = "5ecf094ec6b12d5413dfb851d8c3590c354058aee556e32e408bdfbf8c357d57"


def verify(archive):
    h = hashlib.sha256()
    with archive.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    if h.hexdigest() != DIGEST:
        raise SystemExit("OCCT 源码校验失败，请检查归档来源和版本。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument("--archive", type=Path, help="Path to OCCT V7_9_3.tar.gz")
    inputs.add_argument("--download", action="store_true", help="Fetch the pinned source from GitHub")
    parser.add_argument("--work-dir", type=Path, default=ROOT / ".build" / "occt")
    parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1))
    args = parser.parse_args()
    if not shutil.which("cmake") or args.jobs < 1:
        parser.error("需要 CMake 且 --jobs 必须为正整数。")
    work = args.work_dir.resolve()
    work.mkdir(exist_ok=True, parents=True)
    archive = args.archive.resolve() if args.archive else work / (VERSION + ".tar.gz")
    if args.download and not archive.exists():
        with tempfile.TemporaryDirectory(dir=work) as temp:
            local = Path(temp) / archive.name
            with urllib.request.urlopen(SOURCE, timeout=90) as data, local.open("wb") as f:
                shutil.copyfileobj(data, f)
            verify(local)
            local.replace(archive)
    if not archive.is_file():
        parser.error(f"找不到源码归档 {archive}")
    verify(archive)
    source = work / "OCCT-7_9_3"
    if not source.exists():
        with tempfile.TemporaryDirectory(dir=work) as temp:
            subprocess.run(["cmake", "-E", "tar", "xzf", str(archive)], cwd=temp, check=True)
            (Path(temp) / source.name).rename(source)
    build, prefix = work / "cmake", work / "sdk"
    # Resolve only STEP and mesh dependencies. Keep exceptions and dynamic linking.
    modules = ("FoundationClasses", "ModelingData", "ModelingAlgorithms", "Visualization",
               "ApplicationFramework", "DataExchange", "DETools", "Draw")
    options = ["-DBUILD_MODULE_" + module + "=OFF" for module in modules]
    options.extend("-DUSE_" + item + "=OFF" for item in ("TK", "TBB", "FREETYPE", "FREEIMAGE", "RAPIDJSON"))
    options.extend(["-DCMAKE_POLICY_VERSION_MINIMUM=3.5", "-DCMAKE_BUILD_TYPE=Release",
                    "-DBUILD_ADDITIONAL_TOOLKITS=TKDESTEP TKMesh TKBO",
                    "-DBUILD_RELEASE_DISABLE_EXCEPTIONS=OFF", "-DBUILD_LIBRARY_TYPE=Shared",
                    "-DBUILD_USE_PCH=ON", "-DINSTALL_DIR_LAYOUT=Unix", "-DINSTALL_DIR_LIB=lib",
                    "-DINSTALL_DIR_BIN=bin", "-DINSTALL_DIR_INCLUDE=include",
                    "-DINSTALL_DIR=" + prefix.as_posix(), "-DCMAKE_INSTALL_PREFIX=" + prefix.as_posix()])
    if sys.platform == "darwin":
        options.append("-DCMAKE_INSTALL_RPATH=@loader_path")
    elif sys.platform.startswith("linux"):
        options.extend(["-DCMAKE_INSTALL_RPATH=$ORIGIN", "-DUSE_XLIB=OFF"])
    if os.name != "nt" and shutil.which("ninja") and not os.getenv("CMAKE_GENERATOR"):
        options += ["-G", "Ninja"]
    subprocess.run(["cmake", "-S", str(source), "-B", str(build), *options], check=True)
    subprocess.run(["cmake", "--build", str(build), "--config", "Release", "--parallel", str(args.jobs)], check=True)
    subprocess.run(["cmake", "--install", str(build), "--config", "Release"], check=True)
    print(f'OCCT SDK 位置为 "{prefix}"')


if __name__ == "__main__":
    main()
