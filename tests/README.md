# 通用版回归测试

从源码根目录运行下列命令。测试使用 Node.js 内置测试框架、虚构的 DM-86 教学模组和程序生成的几何体。日常看图无需安装 Node.js。

```sh
python3 tools/prepare.py
node tests/run.mjs
```

Windows 可将 `python3` 换为 `py -3`。测试需要支持 `module.registerHooks` 的 Node.js，已用 Node.js 26.12 验证。首次准备浏览器依赖的离线方式见[AI 部署说明](../AI_DEPLOY.md)。

## 可选测试

运行器自动检测以下条件。缺少相关依赖时，只跳过对应测试。检查测试汇总中的 `pass`、`fail` 和 `skipped`。

| 覆盖内容 | 启用方法 |
| --- | --- |
| 界面交互、评审、询价与导出范围 | 使用兼容的 Node.js 安装 `npm install --prefix tests --no-save --no-package-lock --ignore-scripts jsdom@31.3.0`，或将 `INSPECT_JSDOM` 指向已安装的 jsdom 模块入口绝对路径。 |
| 本机 STEP 解析、实体复核、GLB 回读 | 依照[本机构建说明](../native/BUILD.md)生成当前平台的 `chstep` 和 `chverify`。 |
| 独立的 CAD 曲面面积与距离复算 | 将 `CLEARANCE_OCP_PYTHON` 设为已安装 OCP 的 Python 解释器绝对路径，已用 `cadquery-ocp-novtk==7.9.3.1.1` 验证。 |

准备后重新运行 `node tests/run.mjs`。完整回归应无失败和跳过项。可在桌面浏览器中补做实际显卡与渲染检查，打开教学模组并核对 32 个位置，切换「3D 外观」和「工程看图」，选择两个零件后按 J 检查间隙。
