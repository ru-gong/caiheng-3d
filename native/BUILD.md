# 构建本机 STEP 读取器与几何复核工具

请在通用源码根目录运行以下命令。以下示例使用 `python3`，Windows 可改用 `py -3`。构建只面向当前电脑，不生成发布包。

## 1. 先准备浏览器依赖

```sh
python3 tools/prepare.py
python3 tools/prepare.py --check
```

若仅需浏览器模式，直接运行 `python3 launcher/serve.py`。它使用 WebAssembly，缺少大图选读、原生 STEP 加速、实体属性及两件曲面复核。完整模式继续下列步骤。

## 2. 准备工具链

| 系统 | 工具 |
| --- | --- |
| macOS | Python 3.8+、Go 1.24+、CMake 3.20+、Xcode 命令行工具 |
| Linux | Python 3.8+、Go 1.24+、CMake 3.20+、支持 C++17 的 GCC 或 Clang、Make 或 Ninja |
| Windows x64 | Python 3.8+、Go 1.24+、CMake 3.21+、Visual Studio 2022 的 C++ 桌面开发组件和 Windows SDK |

使用 64 位工具链。Windows 建议从 x64 开发人员命令提示符执行。Windows 编译上游 OCCT 时，请选用较短的工作路径，避免路径长度限制。

## 3. 选择共享库版 OCCT 7.9.3

### 直接编译公开源码

```sh
python3 native/build_occt.py --download
python3 launcher/build.py
```

第一条命令下载并校验 [Open CASCADE Technology V7_9_3 源码归档](https://codeload.github.com/Open-Cascade-SAS/OCCT/tar.gz/refs/tags/V7_9_3)，只构建本应用需要的工具包和依赖。默认使用最多 4 个并行任务，可加 `--jobs 2` 降低占用。源码、缓存和 SDK 在 `.build/occt/` 内，不写入系统安装目录。启动时不会下载依赖。

如果已获取该归档，则可使用本地文件代替下载。以下示例假设归档在当前工作目录。

```sh
python3 native/build_occt.py --archive V7_9_3.tar.gz
python3 launcher/build.py
```

对应 SHA-256 为 `5ecf094ec6b12d5413dfb851d8c3590c354058aee556e32e408bdfbf8c357d57`。若需短路径或独立构建目录，可为第一条命令添加 `--work-dir C:/occt`，并为第二条添加 `--occt-prefix C:/occt/sdk`。

### 使用本地已有的 SDK

如已有同架构的共享库版 OCCT 7.9.3 开发环境，可以跳过上游编译。CMake 可自动找到已安装的 SDK 时，运行 `python3 launcher/build.py` 即可。也可以用 `--occt-prefix` 指定包含 `OpenCASCADEConfig.cmake` 的 SDK 安装前缀。

```sh
# macOS 已通过 Homebrew 安装对应版本时
python3 launcher/build.py --occt-prefix "$(brew --prefix opencascade)"
```

构建使用 `native/CMakeLists.txt` 与 Go 标准库。Go 构建使用本地工具链，关闭代理和工作区继承。输出为 `launcher/viewer` 和 `native/macos/`、`native/linux/` 或 `native/windows/` 中的 `chstep`、`chverify`。Windows 程序带 `.exe` 后缀。保留 SDK 及动态库所在目录，移动源码或切换 SDK 后重新构建。更换 SDK 工具链时建议使用干净工作目录，避免复用旧 CMake 缓存。

## 4. 本机验证和运行

```sh
go -C launcher test -count=1 -v .
python3 launcher/start.py
```

测试输出应显示 `PASS: TestStep`。如该测试被跳过，请检查本机程序是否已构建。运行后打开终端给出的本机网址，示例应显示 32 件。启动器默认只绑定 `127.0.0.1`，首选端口 8712，按 Ctrl+C 停止。自动化验证可加 `--no-browser --port 0`。

静态和本机启动器共用 `launcher/public-files.txt`，只提供列入清单的页面、脚本、样式和资源。增加面向用户的资源时需更新清单，随后重新编译 Go 启动器。图纸、询报价及评审记录请保存在源码目录以外。

依赖来源、许可和替换说明见 [第三方组件与许可](../THIRD-PARTY.html)。OCCT 的上游源码与本地修改可在独立 SDK 目录内重新构建和调试，通过 `--occt-prefix` 重新链接。
