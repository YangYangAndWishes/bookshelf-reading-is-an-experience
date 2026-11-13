# GitHub 发布说明

书架是 MIT 开源项目。书架、可挂载阅读器和书脊编辑器属于同一项目体系；有权授权的自有代码和文档使用根目录 [LICENSE](../LICENSE)。第三方代码、字体和其他资源保留各自的原许可证，见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。

在 GitHub 提供项目源码及 Release 安装包即可，无需为开源本身搭建额外服务。MIT 允许使用、修改、分发和商业利用，分发时须保留版权和许可声明。GitHub 仓库的 MIT 标识表示项目自有部分的许可，不替代第三方授权。

## 随源码及安装包提供的文件

- 源码仓库保留 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`legal/`、必要构建脚本及锁文件。
- 公开内容为最终项目源码和必要的构建／验证文件；`evaluation/`、主题制作输出及参考素材、QA 数据、文案工作记录仅在本地保留，不随源码或安装包发布。`.gitignore` 是误提交防护；发布前仍须核对最终提交及其历史。
- 安装包保留原附带的运行时法律文件，并在 `resources/legal` 提供可直接阅读的项目与第三方许可材料。
- `npm run check:licenses` 检查现有许可材料是否缺失、被改动或落后于依赖版本；它不是对所有版权事实的保证。
- `npm run dist` 构建安装包，`npm run audit:release` 核对实际安装器内容并执行现有运行验证；该审计会提取安装器并运行 App，不操作系统安装登记或快捷方式。首次发布还需在干净 Windows 用户环境检查一次实际安装、启动和卸载，后续存在公开旧版本时再安排升级兼容验证。
- Windows 图标编辑使用 Electron 官方 rcedit 2.0.0；构建脚本固定下载地址、字节数和 SHA256，并在执行前检查缓存或下载结果。工具仅存于本地构建缓存，其 MIT 文本保存在 `scripts/license-inputs/build-tools/`；缺失、校验失败或编辑失败会中止构建。

## 整理最终源码

运行 `npm run export:source -- release/public-source-<版本或时间>`，得到可直接作为新仓库内容的 `source/`、源码 ZIP、文件摘要清单及 ZIP 校验值。目标目录必须尚不存在。导出按明确的文件范围读取当前工作区，包含未跟踪但必要的最终源码，避免仅推送旧提交或整个工作目录。

源码包括主应用、阅读器源码、`modules/bookspine-maker` 的编辑器开发源码、配套集成产物、主题工具、构建与测试脚本、锁文件、固定 PDF 依赖、第三方声明和 FFmpeg 对应源码。测试样本由脚本生成，不是同名商业电子书正文。旧独立应用的安装配置、重复模块和私人资料不进入此集合。

在导出的源码目录运行 `npm ci`、`npm ci --prefix modules/bookspine-maker` 和 `npm run check:editor-source -- --rebuild`，再运行检查与打包。在目标 GitHub 仓库提交 `source/` 里面的内容，并为实际发布版本建立标签；安装器和源码 ZIP 放入该版本的 Release。不要把父目录的本地审计结果、开发历史或整个 `release/` 加入源码仓库。导出不会自动提交、推送或发布。复用现有仓库时，先备份并检查旧历史、分支、标签和 Actions 产物；普通覆盖提交仍保留旧历史。若只公开最终快照，应在明确确认后另行准备全新提交历史，并在发布前完成远程 CI。

编辑器开发和重建方式见 [模块说明](../modules/bookspine-maker/README.md)。阅读器已在 `modules/bookshelf` 提供源码，无需依赖作者电脑上的另一份工程。

## 素材与字体

作者确认默认主题和图标由 GPT 生成；仓库另有 `scripts/make-icon.mjs` 的程序绘制与导出实现。该记录说明来源，不代表第三方服务商背书或对生成内容排他权利的保证。

界面与编辑器按字体族名称调用系统字体，没有随 App 复制所列商业系统字体文件。PDF.js 实际附带 Liberation Sans 与 Foxit 标准替代字体，保留各自许可。用户导入字体并随主题包再分发时，需要具备相应授权。

## 原生与内嵌组件的许可材料

原生组件是编译后的机器代码，例如 Canvas 的 `.node` 文件；内嵌组件是合并进其他文件的第三方代码，例如编辑器中的 React 和 PDF.js 中的解码器。它们即使不作为独立 npm 依赖出现，也可能需要保留各自的版权和许可声明。

现有材料已覆盖已识别的 npm 许可、React、PDF 字体／CMap、Electron／Chromium、Skia 的已识别字体与图像组件、已识别 Rust crates 与运行时，以及已核实版本的 OpenJPEG／QuickJS。FreeType 使用可选的 FTL 许可，保留 IJG 与 FreeType 致谢。具体来源、版本、哈希和文本见 `legal/` 内的清单。

`legal/reference/native-review.json` 记录 N01—N05 的完成状态。Canvas 已统一为 1.0.8；PDF 解码器从固定源码和工具链重建，实际运行库声明已保留。项目内的 `third_party/pdfjs-dist/4.10.38-bookshelf.1.tgz` 是安装及 CI 使用的固定依赖，必须与源码一起提交，不能仅保留 npm 锁文件。

N01—N05 只覆盖已登记的 Canvas／PDF 声明事项。Electron 45.3.1 对应的 FFmpeg 完整源码、Electron 补丁、Opus 及构建材料现直接随安装包放在 `resources/legal/ffmpeg/`，无需另行请求源码或依赖网站可用性。解包、构建、替换和校验说明见同目录 README；源码仓库也保留同一归档。MPL 组件的固定源码入口与权利说明见 `THIRD_PARTY_NOTICES.md`。

许可材料按 JavaScript、PDF、图像引擎、Rust、运行库分类汇编。`legal/README.md` 是统一入口；`manifest.json` 保存每份完整原文与合并文件的对应关系。官方 HTML 和 FFmpeg 对应源码保持独立，所有原声明均保留，只有字节完全相同的文本共用一节。来源与构建记录集中于 `legal/reference/`。

许可维护时，`scripts/fetch-license-inputs.mjs` 刷新固定的 React／Skia 基础材料；Python 3.11 或以上可运行 `scripts/collect-native-notices.py`、`scripts/collect-runtime-notices.py` 收集固定来源。收集命令只读取远端资料，不执行远端构建脚本。检查收集结果及版本来源后，执行 `npm run update:licenses` 和 `npm run check:licenses`。普通检查及打包不会自动刷新许可基线，不能通过刷新哈希来代替审查版本变化。

解决顺序：从实际分发文件确定组件及版本；优先使用对应上游版本的第三方通知和构建依赖记录；补齐缺少的许可、版权及适用 NOTICE；必要时询问上游或改用来源与通知更明确的版本；最后更新清单并核对发行物。开源许可已授予的使用权，不需要逐个向原作者再次申请。通常也不需要为了整理许可重新编译全部上游组件。

参考：[MIT](https://choosealicense.com/licenses/mit/) · [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) · [字体分发 FAQ](https://learn.microsoft.com/en-us/typography/fonts/font-faq)。

## 固定 PDF 构建的维护

普通使用与 CI 通过 `npm ci` 安装已校验的本地产物，不需要 Docker。维护解码器时，运行 `python scripts/rebuild-pdf-codecs.py --build`，再运行 `node scripts/package-pdf-codecs.mjs`；所需 Docker 镜像按 SHA256 固定，编译阶段禁用网络。脚本校验源码归档哈希。构建后审核 provenance 与通知，安装新的本地归档，更新依赖运行清单、两套 PDF bundle 和许可清单，并运行回归和发行审计。不可用更改哈希来跳过内容审查。
