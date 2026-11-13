# 第三方许可说明 / Third-party notices

书架、可选阅读器和书脊编辑器的自有代码采用根目录 MIT 许可证。第三方代码、字体和资源保持各自许可，本说明不改变其授权条件。

完整材料位于源码的 `legal/` 或安装目录的 `resources/legal/`；从其中的 `README.md` 查阅分类索引。下表路径以该目录为起点。汇编保留完整原文，仅将字节完全相同的文本合并，并保留全部来源及组件对应关系。官方 HTML、FFmpeg 源码和构建说明保持独立。

| 分类 | 组件与材料位置 |
| --- | --- |
| JavaScript 与编辑器界面 | adm-zip、fast-xml-parser 及其实体／数值解析依赖、Canvas 包本身，以及 React、React DOM、Scheduler 的原许可：`notices/javascript.txt` |
| PDF 及配套资源 | PDF.js 4.10.38-bookshelf.1（Apache-2.0）、Adobe CMaps、Foxit/PDFium 标准字体、Liberation Sans（SIL OFL 1.1）、OpenJPEG、QuickJS 及集成代码：`notices/pdf.txt` |
| 图像与文字引擎 | Canvas 1.0.8 对应的 Skia、FreeType、HarfBuzz、ICU、JPEG、PNG、WebP、JXL、Brotli、Highway、Wuffs、zlib、Expat 等：`notices/skia.txt` |
| Rust 组件 | Canvas 原生构建中的 Rust crates、AVIF、AOM、mimalloc 等的许可、版权、NOTICE 和专利授权文本：`notices/rust-crates.txt` |
| 编译后运行库 | Rust 1.98.0、Emscripten 3.1.74 及其系统运行库：`notices/runtime.txt`；官方 HTML 原件见分类索引 |
| Electron / Chromium | 当前运行时原附带的 `electron/LICENSE`、`electron/LICENSES.chromium.html`；程序目录中的官方原件亦保留 |
| FFmpeg | LGPL-2.1-or-later、致谢、对应源码及构建和替换说明：`ffmpeg/` |

具体版本、来源和完整原文的校验映射见 `manifest.json`，原生组件记录集中在 `reference/`。材料保留原有收集范围，包括部分构建期依赖；不表示每一项均链接进入应用。维护脚本自动收录已核实的上游材料，不自行改写许可证。

## 图像组件致谢

This software is based in part on the work of the Independent JPEG Group.

This product uses the FreeType Project. Portions of this software are copyright © 1996-2026 The FreeType Project (https://freetype.org). All rights reserved.

FreeType 采用其可选许可中的 FreeType License（FTL）。汇编同时完整保留上游提供的 GPLv2 文本，不表示本项目选择 GPLv2；其具有独立声明的代码继续遵循对应条款。其他双重许可组件保留上游原始文本与许可表达式。

## 源码与本地集成

以下未修改组件的可修改源文件和许可按 MPL-2.0 提供：[cssparser 0.37.0](https://static.crates.io/crates/cssparser/cssparser-0.37.0.crate)、[cssparser-color 0.5.0](https://static.crates.io/crates/cssparser-color/cssparser-color-0.5.0.crate)、[dtoa-short 0.3.5](https://static.crates.io/crates/dtoa-short/dtoa-short-0.3.5.crate)。固定版本、摘要及上游提交见 `reference/native-components.json`。本项目 MIT 许可不限制接收者依据 MPL 获取、修改和分发这些源码的权利。

PDF.js 本地包基于上游 4.10.38，用固定 Emscripten 3.1.74 工具链重新编译对应 OpenJPEG / QuickJS，替换内嵌模块并统一 Canvas 1.0.8。来源及构建摘要见源码 `third_party/pdfjs-dist/provenance.json`，随包对应记录为 `reference/native-extra.json`。宿主及阅读器的 PDF bundle 由项目入口重新打包；这些集成修改由 Bookshelf 提供，不代表 Mozilla 原始发行物。原版权及许可头保留。书脊编辑器的自有集成源码与生成物统一位于源码 `modules/bookspine-maker/`，不属于 React 官方发行物。

Electron 45.3.1 对应的完整 FFmpeg 源码、4 个 Electron 补丁、Opus 源码及构建材料随安装包提供在 `ffmpeg/ffmpeg-electron-45.3.1-source.tar.xz`，源码仓库亦保留同一归档。接收者可以离线解包、修改，按 `ffmpeg/README.md` 重建并替换程序旁的 `ffmpeg.dll`。本项目不限制为调试库修改而进行的逆向工程，也不对替换后的库增加运行时签名或摘要限制。版本、原始来源和校验值见 `ffmpeg/source.json`，归档内各文件保留自身许可。

## 字体与用户素材

系统字体仅按名称请求操作系统提供，不随应用复制这些字体文件。PDF.js 配套字体实际随包提供，原许可完整保存在 PDF 分类汇编中。用户导入字体、图片或电子书并再次导出分发时，仍须具备相应权利；应用的 MIT 许可不授予外部素材的权利。
