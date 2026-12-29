# 采衡 3D · 通用版 2.6

在本机浏览器里打开三维装配，从选中一个零件开始，核对尺寸、装配间隙和 BOM，再用几何量估算材料与加工成本、比较报价。适合采购工程师和研发同事一起审图。

[交给 AI 部署](AI_DEPLOY.md) · [本机引擎构建](native/BUILD.md) · [回归测试](tests/README.md) · [前端依赖](vendor/README.md)

![DM-86 教学驱动模组的爆炸视图，左侧是零件树，右侧是尺寸与测算面板](assets/exploded.jpg)

仓库只提供源码和虚构的 DM-86 教学模组。依赖准备好后可以断网使用，无需安装商业 CAD 软件、数据库或云端服务。

## 交给 AI 部署

本仓库公开可读，克隆源码无需 GitHub 账号或令牌。把下面这段话发给能在目标电脑上执行命令的 AI 即可。

```text
请在这台电脑上从 https://github.com/ru-gong/caiheng-3d 部署采衡 3D。
若已有该仓库的工作副本，先检查并保留本地修改。阅读根目录 AI_DEPLOY.md，
优先完成完整模式，只监听 127.0.0.1。用自带 DM-86 教学件验收，不使用业务图纸。
若原生工具链暂不可用，先验证浏览器模式，说明缺少的能力及后续步骤。
请给出本机地址、实际模式、检查结果、停止和下次启动命令。不上传文件或发布版本。
```

## 自己快速启动

准备 Git、Python 3.8+ 和支持 WebGL 2 的桌面浏览器。下面先启动**浏览器模式**，无需 Node.js 或 C++ 编译器。Windows 可把每行的 `python3` 换成 `py -3`。

```sh
git clone https://github.com/ru-gong/caiheng-3d.git
cd caiheng-3d
python3 tools/check_source.py
python3 tools/prepare.py
python3 tools/prepare.py --check
python3 launcher/serve.py
```

首次准备会从 npm 官方源下载两个固定版本的归档并校验 SHA-256。网络受限时按 [AI 部署说明](AI_DEPLOY.md) 使用本地归档。`check_source.py` 只在未生成任何依赖的干净源码中执行。

浏览器会自动打开。若没有打开，复制终端打印的 `http://127.0.0.1:端口/index.html`，首选端口为 8712。保留终端，按 **Ctrl+C** 停止。下次直接执行最后一行。双击 `index.html` 无法加载完整应用。

## 选择运行模式

| 需要的能力 | 浏览器模式 | 完整模式 |
| --- | --- | --- |
| 打开 STEP、STP、自包含静态 GLB，查看部分 Creo 原件与装配目录 | 支持 | 支持 |
| 零件树、穿透选择、爆炸、剖切、测量、网格间隙与重叠检查 | 支持 | 支持 |
| 版本差异、三图核料、BOM 核对、工艺测算、询价与比价 | 支持 | 支持 |
| 本机 STEP 加速、大图按需选读 | 不提供 | 支持 |
| STEP 原件面积、体积与两件曲面距离复核 | 不提供 | 支持 |
| 启动命令 | `python3 launcher/serve.py` | `python3 launcher/start.py` |

**启用完整模式**时，先停止浏览器模式的服务，保留已经准备好的前端依赖。需要 64 位的 Go 1.24+、CMake 3.20+（Windows 3.21+）、C++17 工具链和 Open CASCADE 7.9.3 共享库。已有匹配 SDK 可按[构建说明](native/BUILD.md)跳过上游编译。首次从上游源码构建用以下命令。

```sh
python3 native/build_occt.py --download
python3 launcher/build.py
go -C launcher test -count=1 -v .
python3 launcher/start.py
```

确认测试输出包含 `PASS: TestStep`。macOS 也可使用 `启动采衡3D.command`，它优先启动已构建的本机引擎。

## 用教学件走一遍

1. 首页应显示 **DM-86 驱动模组，32 / 32 件**。切换「3D 外观」与「工程看图」，用滚轮缩放。
2. 在零件树中勾选 H01 和 H02，按 **F** 放大，按 **J** 查看原位网格间隙。用「爆炸」查看拆分关系。
3. 用「打开图纸」重新选择 [assets/drive.step](assets/drive.step)。初始示例走浏览器解析，完整模式还需验证本机接口。按[部署验收步骤](AI_DEPLOY.md)检查前两件的曲面间隙，预期为 **2 mm**。
4. 按 **L** 打开 BOM 核对，或用「找功能」搜索工艺、询价与导出工具。右上角「帮助」可进入完整图文手册。

## 使用自己的图纸

- Creo 可读范围取决于文件中保存的几何、版本和装配依赖。需要完整几何时，可补充同版本 STEP。选读大图时，清单只统计已加载项。
- 教学报价和工艺参数只供练习。核价前复核单位、材料、损耗和加工条件。按需导出评审底稿、询价单、交互讲图 HTML 或轻量 GLB。
- 图纸在当前电脑处理。开启快开缓存会在浏览器保留网格和零件名，共用电脑上请及时清除。讲图 HTML 与 GLB 含可提取的几何，外发前检查所选范围。工作图纸与导出文件请保存在仓库外。

## 技术栈与维护

前端使用原生 JavaScript、Three.js、Web Workers 和 WebAssembly。浏览器模式由 Python 标准库提供本地文件服务。完整模式由 Go 提供本机服务，调用 C++17 / Open CASCADE 工具读取 STEP 和复核几何。

- [本机部署与排错](AI_DEPLOY.md) · [平台工具链与 SDK](native/BUILD.md) · [自动化回归](tests/README.md)
- [服务文件清单](launcher/public-files.txt)限制浏览器可读取的文件。新增运行资源时同步更新清单并重编译 Go 启动器。
- [教学资源摘要](tools/assets.sha256)用于校验已审核的素材。分享前从干净副本运行 `python3 tools/check_source.py`，并人工复核新增内容。

第三方组件按各自许可使用，详见[第三方声明](THIRD-PARTY.html)和[依赖说明](vendor/README.md)。本项目自身的授权范围由权利人另行指定。
