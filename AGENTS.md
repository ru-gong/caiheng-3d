# 采衡 3D 的 AI 操作入口

- 接到本机部署任务时，先读 [AI_DEPLOY.md](AI_DEPLOY.md)。除非用户指定浏览器模式，优先完成完整模式，报告实际通过的检查和仍缺的条件。
- 用仓库内的 DM-86 教学件做验收。工作图纸、报价、日志和凭据留在源码树外，部署无需提交或推送任何文件。
- 维护源码时，页面和资源的服务清单见 `launcher/public-files.txt`。开发文档与工具仅列入 `tools/check_source.py` 的 `METADATA`。在干净副本校验源码，构建后的回归方法见 [tests/README.md](tests/README.md)。
