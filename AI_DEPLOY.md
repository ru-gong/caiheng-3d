# 采衡 3D · AI 本机部署指南

目标是在使用者的电脑上启动采衡 3D，给出可访问的本机地址，并用仓库自带的 DM-86 教学件验证实际能力。默认优先部署**完整模式**。若只需试用，直接走**浏览器模式**。两种模式都只监听 `127.0.0.1`。

> 请在目标电脑的本地终端工作。在云端沙盒或远程机器启动的回环地址，只能在对应机器访问。若只能远程验证代码，交付时说明尚未在使用者电脑启动。无需配置反向代理、公网端口、数据库或云服务。

[项目首页](README.md) · [原生构建细节](native/BUILD.md) · [依赖清单](vendor/README.md) · [回归测试](tests/README.md)

## 1. 取得源码并确认环境

在可写的本地目录操作。下方 HTTPS 地址支持匿名克隆，无需登录 GitHub 或提供访问令牌。部署时无需申请仓库写入权限。

```sh
git clone https://github.com/ru-gong/caiheng-3d.git
cd caiheng-3d
git rev-parse --short HEAD
git status --short
```

已在仓库内时跳过克隆，用 `git remote -v` 在本机确认来源，保留已有修改。若要验证一个干净版本，另选空目录克隆。所有命令均从同时包含 `index.html`、`tools/` 和 `launcher/` 的根目录执行。按行检查退出码，失败时先处理原因。

| 预检项 | macOS / Linux | Windows x64 |
| --- | --- | --- |
| Python 3.8+ | `python3 --version` | `py -3 --version` |
| 浏览器 | 支持 WebGL 2 的桌面浏览器 | 支持 WebGL 2 的桌面浏览器 |
| 完整模式额外检查 | `go version`、`cmake --version`、`c++ --version` | 在 VS 2022 x64 开发人员命令提示符检查 `go version`、`cmake --version` 和 `cl` |

Windows 下文所有 `python3` 均可换为 `py -3`。建议使用较短的工作路径。运行应用不需要 `npm install`，也不需要安装 Node.js。只做浏览器部署时可跳过原生工具链检查。

## 2. 准备前端依赖

首次在干净源码上运行以下命令。

```sh
python3 tools/check_source.py
python3 tools/prepare.py
python3 tools/prepare.py --check
```

- `check_source.py` 校验源码文件范围、页面引用和教学资源摘要。它会拒绝生成物，**仅在首次准备前运行**。复用已部署的目录时从 `prepare.py --check` 开始，缺文件再运行 `prepare.py`。
- `prepare.py` 从 npm 官方源获取锁定归档，校验后补齐五个 Draco 和 OCCT 浏览器引擎文件。看到 `前端依赖已就绪。` 且退出码为 0 后继续。
- 校验失败时保留现场，先检查版本和来源。脚本不会覆盖内容不同的现有文件。不要关闭校验、改摘要或清空用户目录。

### 离线准备

若目标电脑不能连接 npm，先准备源码和以下两个原始归档。保持文件名不变，将它们放在同一目录，例如仓库外的同级目录 `../archives/`。

- [three-0.165.0.tgz](https://registry.npmjs.org/three/-/three-0.165.0.tgz)
- [occt-import-js-0.0.23.tgz](https://registry.npmjs.org/occt-import-js/-/occt-import-js-0.0.23.tgz)

用下列命令替代在线准备。完整模式还需要本地工具链和 SDK 或第 3 步的 OCCT 源码归档。

```sh
python3 tools/prepare.py --archives "../archives"
python3 tools/prepare.py --check
```

## 3. 选择模式并启动

### 完整模式

需要 Go 1.24+、CMake 3.20+（Windows 3.21+）、64 位 C++17 编译器及 **Open CASCADE 7.9.3 共享库版 SDK**。macOS 使用 Xcode 命令行工具，Linux 需要 GCC 或 Clang 和 Make 或 Ninja，Windows 需要 VS 2022 的 C++ 桌面开发组件和 Windows SDK。

下面三条路径选一条。SDK 版本、架构或库类型有疑问时，优先在新的工作目录从固定版本源码构建。具体参数见 [native/BUILD.md](native/BUILD.md)。

**A. 已有匹配的 SDK**。将下方路径换成实际安装前缀，目录内应能找到 `OpenCASCADEConfig.cmake`。可由 CMake 自动定位时省略 `--occt-prefix` 及其值。

```sh
python3 launcher/build.py --occt-prefix "SDK安装前缀"
```

**B. 在线构建 SDK**。脚本从 GitHub 下载指定版本，校验后在 `.build/occt/` 内编译和安装。资源受限时可在第一条后加 `--jobs 2`。

```sh
python3 native/build_occt.py --download
python3 launcher/build.py
```

**C. 离线构建 SDK**。预先将 [OCCT V7_9_3 原始归档](https://codeload.github.com/Open-Cascade-SAS/OCCT/tar.gz/refs/tags/V7_9_3) 保存为 `../archives/V7_9_3.tar.gz`。

```sh
python3 native/build_occt.py --archive "../archives/V7_9_3.tar.gz"
python3 launcher/build.py
```

完成任一路径后，运行 Go 集成测试并启动。先看输出，确认 `PASS: TestStep` 且没有 `FAIL` 或 `SKIP: TestStep`。只看到末尾的 `ok` 仍可能跳过原生解析。

```sh
go -C launcher test -count=1 -v .
python3 launcher/start.py --no-browser --port 0
```

### 浏览器模式

准备好前端依赖后即可启动。若因工具链缺失选择此路径，明确告知使用者当前用 WASM 解析 STEP，缺少本机 STEP 加速、大图按需选读、原件面积与体积复核及两件曲面距离复核。

```sh
python3 launcher/serve.py --no-browser --port 0
```

## 4. 验收正在运行的实例

**保留启动进程**，从输出读取 `http://127.0.0.1:实际端口/index.html`。`--port 0` 会让系统分配空闲端口。另开一个位于仓库根目录的终端，按启动模式选一行，将示例中的 `8712` 换成刚才的实际端口。

```sh
python3 tools/verify_deploy.py --mode full --port 8712
python3 tools/verify_deploy.py --mode browser --port 8712
```

| 检查 | 成功条件 |
| --- | --- |
| 两种模式 | 退出码为 0。页面、脚本与 WASM 匹配当前目录，教学件摘要匹配，部署文档未作为网页提供。 |
| `full` | 检出 STEP、实体属性与两件复核接口。将已验证的教学件送回同一本机服务，实测共 32 件，前两件曲面间隙为 2 mm。 |
| `browser` | 服务可用，且未声明原生能力。 |

**浏览器验收**另行进行。打开实际地址，确认模型可见、状态栏为 `32 / 32`。切换「3D 外观」和「工程看图」，选 H01 与 H02，按 F 放大、按 J 核对网格间隙。再用「打开图纸」重读 `assets/drive.step`，核对文件名和件数。首页教学件默认走浏览器路径，单凭首页不能判断本机引擎是否工作。

无法使用图形界面时，将浏览器交互标为未验证。需要开发回归时再参考 [tests/README.md](tests/README.md) 运行 `node tests/run.mjs`，分别记录通过、失败和跳过数量。无需导入任何业务文件做验收。

## 5. 交付与下次启动

日常运行可去掉 `--no-browser --port 0`，启动器会尝试 8712 并打开浏览器。端口占用时以实际输出为准。保留终端，按 **Ctrl+C** 停止。若测试进程会随 AI 会话退出，向使用者明确说明，给出能在本机重新运行的命令。

| 实际模式 | 在仓库根目录重新启动 |
| --- | --- |
| 完整模式 | `python3 launcher/start.py` |
| 浏览器模式 | `python3 launcher/serve.py` |

交付时用下面的格式填写实测结果，未执行的项写明原因。

```text
工作目录与提交    <本地目录>  <短提交号>
运行状态与模式    <运行中或已停止>  <完整或浏览器>
本机网址          <运行时的实际地址>
验收结果          <依赖校验、Go TestStep、服务检查、浏览器交互>
未验证或缺失      <具体限制和恢复方法>
停止与重启        Ctrl+C  /  <对应系统和模式的命令>
```

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| 克隆提示找不到仓库或要求登录 | 核对上方 HTTPS 地址，用 `git ls-remote https://github.com/ru-gong/caiheng-3d.git HEAD` 检查连接。若失败，检查网络、代理或 Git 地址重写配置，无需提供令牌。 |
| 源码检查报告额外文件 | 如果已准备依赖或构建，改在新克隆中检查源码。对现有目录使用依赖校验和服务验收。 |
| 找不到 OCCT 配置或启动时报动态库错误 | 核对 7.9.3、共享库、64 位架构和 SDK 路径。保留 SDK，换目录、切换 SDK 或换电脑后在新目录重建。 |
| `TestStep` 跳过，或完整模式检测失败 | 检查当前平台的 `chstep`、`chverify` 与 `launcher/viewer` 是否齐全，Windows 带 `.exe`。核对是否连到了 `serve.py` 的端口。 |
| 页面空白或访问被拒绝 | 使用终端给出的完整 HTTP 地址和 `127.0.0.1`。不要双击 HTML 或改成其他主机名。检查 WebGL 2、浏览器硬件加速以及依赖校验结果。 |
| 需要升级 | 先记录当前提交并保留原工作目录。用新目录检出目标提交、重新准备依赖及构建，验收后再切换。若失败，可重新启动原目录的实例。 |

只在仓库外保存工作图纸、报价、导出底稿和部署日志。将来再次交付源码时，从干净检出开始，勿附带本机工具链、编译结果或浏览器缓存。
