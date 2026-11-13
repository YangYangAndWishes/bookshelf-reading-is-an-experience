# PDF.js 固定构建

本目录是基于 Mozilla PDF.js 4.10.38 的项目修改发行物，原代码保留 Apache-2.0 等上游许可，不重新许可为 MIT。

- OpenJPEG 2.5.3 与 QuickJS 固定提交保持原算法源码；按 provenance.json 中的 Emscripten 3.1.74 镜像摘要离线重建。
- 现代、兼容、压缩版中的对应模块和源映射全部更新，Canvas 依赖统一为 1.0.8。
- 包内 BOOKSHELF_BUILD.json 记录改动；工具链通知随归档及 App 的 resources/legal 分发。
- 运行 `python scripts/rebuild-pdf-codecs.py --build` 与 `node scripts/package-pdf-codecs.mjs` 进行显式维护。普通安装直接使用固定 tgz。
- 改动归档必须同步锁文件、依赖运行清单、许可清单、PDF bundle，并通过 JPEG2000、QuickJS、原生阅读和发行包测试。
