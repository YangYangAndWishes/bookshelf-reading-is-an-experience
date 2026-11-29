# 书架阅读器模块

本模块与书架、书脊编辑器属于作者一起开发的同一项目，自有代码采用根目录 [MIT 许可证](../../LICENSE)。第三方 PDF.js、字体和解码器按根目录 [第三方声明](../../THIRD_PARTY_NOTICES.md) 保留原许可。

`renderer/`、`src/services/` 是可编辑的阅读器源码，`integration/` 提供宿主接入、数据隔离和经过校验的渲染调整。宿主在启用阅读器后显示为“书架 Plus”，支持 PDF、EPUB、TXT、MOBI 和 Markdown。阅读器默认关闭，用户导入的电子书不随项目分发。

维护和构建统一从仓库根目录执行，不需要另一份本机工程：

```
npm ci
npm run build:pdf
npm run test:reader-ui
```

`renderer/pdf/entry.js` 是 PDF bundle 入口；`pdf-lib.js` 由根项目锁定的 PDF 依赖生成，生成物由 `check:generated` 检查。`integration/source-manifest.json` 保留接入时的基准摘要，`rendering-patch.mjs` 明确应用宿主所需的修改；基准中的旧 PDF 摘要不作为当前依赖版本，实际版本由根目录锁文件与生成物检查确定。

宿主只通过 `integration/reader-module.mjs` 加载本模块。目录内保留实际使用的阅读器源码、集成层及生成物，不含旧独立应用的启动器、安装配置、重复编辑器或私人数据。

阅读器构建通过 [build-pdf.mjs](../../scripts/build-pdf.mjs) 将[旧字体字形转换](../../scripts/pdf-legacy-glyphs.mjs)接入固定版本 PDF.js 的绘制和提取入口。修改后运行 `npm run build:pdf`、`npm run test:pdf-encoding` 和 `npm run check:generated`。原页只绘制一次，选择与高亮复用透明文字层。
