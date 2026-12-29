"""Check a source-only tree before sharing. No downloads or file changes."""
import hashlib
from html.parser import HTMLParser
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = set((ROOT / "launcher/public-files.txt").read_text(encoding="utf-8").split())
GENERATED = {
    "vendor/occt/occt-import-js.js",
    "vendor/occt/occt-import-js.wasm",
    *("vendor/three/examples/jsm/libs/draco/gltf/" + filename for filename in
      ("draco_decoder.js", "draco_decoder.wasm", "draco_wasm_wrapper.js")),
}
METADATA = {
    ".gitignore", ".gitattributes", "README.md", "启动采衡3D.command",
    "AGENTS.md", "AI_DEPLOY.md", "tools/verify_deploy.py",
    "tools/prepare.py", "tools/check_source.py", "tools/assets.sha256",
    "native/CMakeLists.txt", "native/BUILD.md", "native/build_occt.py",
    "native/reader.cpp", "native/verify.cpp", "vendor/README.md",
    "vendor/three/examples/jsm/libs/draco/README.md",
    "launcher/serve.py", "launcher/start.py", "launcher/build.py",
    "launcher/public-files.txt", "launcher/main.go", "launcher/native.go",
    "launcher/native_test.go", "launcher/child_unix.go", "launcher/child_windows.go",
    "launcher/go.mod", "tests/README.md",
}
ASSETS = {line.split("  ", 1)[1]: line.split("  ", 1)[0]
          for line in (ROOT / "tools/assets.sha256").read_text(encoding="utf-8").splitlines()}
errors = []


class Links(HTMLParser):
    def __init__(self, name):
        super().__init__()
        self.name = name

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key not in {"src", "href"} or not value:
                continue
            link = urlsplit(value)
            if link.scheme or link.netloc:
                if key == "src" and link.scheme != "data":
                    errors.append(f"{self.name} 引用了远程资源 {value}")
            elif link.path:
                check_link(self.name, unquote(link.path))


def check_link(name, ref):
    if ref.startswith("./"):
        ref = ref[2:]
    if ref not in PUBLIC:
        errors.append(f"{name} 的资源未列入服务清单 {ref}")


def collect(path):
    for child in path.iterdir():
        name = child.relative_to(ROOT).as_posix()
        if name == ".git":
            continue
        if child.is_symlink():
            errors.append(f"不应包含符号链接 {name}")
        elif child.is_dir():
            if child.name in {".build", "node_modules", "__pycache__", ".venv"}:
                errors.append(f"请使用无构建产物的源码副本，发现 {name}")
            else:
                yield from collect(child)
        elif child.is_file():
            yield name


def main():
    files = set(collect(ROOT))
    expected = (PUBLIC - GENERATED) | METADATA
    for name in sorted(expected - files):
        errors.append(f"缺少源码或资源 {name}")
    for name in sorted(files - expected):
        if not re.fullmatch(r"tests/[a-zA-Z0-9._-]+[.]mjs", name):
            errors.append(f"源码目录含额外文件 {name}")
    if not GENERATED <= PUBLIC or PUBLIC & METADATA:
        errors.append("服务清单缺少引擎文件或包含开发文件")
    if ASSETS.keys() != {name for name in PUBLIC if name.startswith("assets/")}:
        errors.append("教学资源与审核清单不一致")
    for name, digest in ASSETS.items():
        if name in files and hashlib.sha256((ROOT / name).read_bytes()).hexdigest() != digest:
            errors.append(f"教学资源内容已变化，请重新审核 {name}")
    for name in sorted(PUBLIC & files):
        if "/" in name:
            continue
        text = (ROOT / name).read_text(encoding="utf-8")
        if name.endswith(".html"):
            Links(name).feed(text)
        if name.endswith(".js"):
            for ref in re.findall(r"""(?:from\s*|import\s*\(|new (?:URL|Worker)\(|importScripts\()\s*['"](\./[^'"]+\.m?js)['"]""", text):
                check_link(name, ref)
    if errors:
        print("\n".join(errors[:40]), file=sys.stderr)
        raise SystemExit(f"发现 {len(errors)} 项需要复核。")
    print(f"通过。源码目录 {len(files)} 个文件，已审核教学资源 {len(ASSETS)} 个，服务清单 {len(PUBLIC)} 项。")


if __name__ == "__main__":
    main()
