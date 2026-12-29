"""Fetch only the five generated browser engine files. Standard library, Python 3.8+."""
import argparse
import hashlib
import io
import json
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT / "vendor"
DRACO = "examples/jsm/libs/draco/gltf/"
ENGINES = (
    ("manifest.json", "three", "package/", DRACO),
    ("occt/manifest.json", "occt", "package/dist/", "occt-import-js."),
)


def checksum(data):
    return hashlib.sha256(data).hexdigest()


def verify(data, item, label):
    if len(data) != item["bytes"] or checksum(data) != item["sha256"]:
        raise ValueError(f"{label} 校验失败。请核对版本和本地修改。")


def archive(manifest, folder):
    url = manifest["source"]
    filename = url.rsplit("/", 1)[1]
    if folder:
        data = (folder / filename).read_bytes()
    else:
        if not url.startswith("https://registry.npmjs.org/"):
            raise ValueError("仅允许清单中固定的 npm 官方源")
        print(f"下载 {filename}", flush=True)
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read(16 * 1024 * 1024)
    if checksum(data) != manifest["archive_sha256"]:
        raise ValueError(f"{filename} 归档校验失败，已停止。")
    return tarfile.open(fileobj=io.BytesIO(data), mode="r:gz")


def check_or_install(manifest, base, prefix, generated, args):
    pending = {}
    for rel, info in manifest["files"].items():
        path = base / rel
        if path.is_file():
            verify(path.read_bytes(), info, rel)
        elif args.check or not rel.startswith(generated):
            raise ValueError(f"缺少 {path.relative_to(ROOT)}，请恢复源码或执行 tools/prepare.py")
        else:
            pending[rel] = info
    for item in manifest.get("additional_licenses", []):
        verify((VENDOR / item["path"]).read_bytes(), item, item["path"])
    if not pending:
        return
    # Read only named regular files. Never run package scripts or unpack an entire tar.
    with archive(manifest, args.archives) as package:
        for rel, info in pending.items():
            entry = package.getmember(prefix + rel)
            if not entry.isfile() or entry.size != info["bytes"]:
                raise ValueError(f"归档内容异常 {rel}")
            data = package.extractfile(entry).read()
            verify(data, info, rel)
            path = base / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=path.parent) as work:
                temporary = Path(work) / path.name
                temporary.write_bytes(data)
                temporary.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, help="只读取本地上游 .tgz 文件所在目录")
    parser.add_argument("--check", action="store_true", help="仅在本地校验，不下载、不改动文件")
    args = parser.parse_args()
    for filename, name, prefix, target in ENGINES:
        manifest = json.loads((VENDOR / filename).read_text(encoding="utf-8"))
        check_or_install(manifest, VENDOR / name, prefix, target, args)
        print(f"{manifest['package']} {manifest['version']} 校验通过")
    print("前端依赖已就绪。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, tarfile.TarError) as exc:
        raise SystemExit(f"准备失败，{exc}\n网络受限时可使用 --archives 指定归档目录，详见 README.md。")
