# 许可材料索引

本目录随书架源码及安装包提供。项目自有代码采用 [MIT](LICENSE)；第三方材料保持原有许可。组件用途与适用说明见 [第三方许可说明](THIRD_PARTY_NOTICES.md)。

| 分类 | 材料 |
| --- | --- |
| JavaScript 依赖与编辑器界面 | [原文汇编](notices/javascript.txt) |
| PDF.js、字符映射、字体和解码器 | [原文汇编](notices/pdf.txt) |
| Canvas / Skia 图像及文字组件 | [原文汇编](notices/skia.txt) |
| Rust 组件 | [原文汇编](notices/rust-crates.txt) |
| Rust / Emscripten 运行库 | [原文汇编](notices/runtime.txt) |
| Electron / Chromium | [Electron 原许可](electron/LICENSE)、[官方第三方许可汇总](electron/LICENSES.chromium.html) |
| FFmpeg | [源码、构建及替换说明](ffmpeg/README.md)、[LGPL](ffmpeg/COPYING.LGPLv2.1) |

官方 HTML 原件保持原格式：

- [1.98.0/COPYRIGHT-library.html](notices/original-html/native-components/rust-runtime/1.98.0/COPYRIGHT-library.html)
- [1.98.0/COPYRIGHT.html](notices/original-html/native-components/rust-runtime/1.98.0/COPYRIGHT.html)
- [d578f2e8b7bd5938e21cfb6bf15c079e0aa5b738/license.html](notices/original-html/native-components/skia/icu/d578f2e8b7bd5938e21cfb6bf15c079e0aa5b738/license.html)

## 来源与维护

[manifest.json](manifest.json) 将每份原材料对应到合并后的文件和完整原文，并保存摘要。合并只复用字节完全相同的文本，保留全部组件及作者对应关系；不会把不同作者的 MIT 声明合成一个通用 MIT 授权。

版本、来源和构建资料集中在 reference/；原始维护输入位于源码 scripts/license-inputs/。运行 npm run update:licenses 重新生成，运行 npm run check:licenses 验证原文覆盖、完整性与版本对应。正常打包不会自动更新许可基线。
