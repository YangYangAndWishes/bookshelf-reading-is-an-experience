# 书脊编辑器模块

书架同一项目体系内的图库、透视还原、图层绘制及书脊输出模块。自有代码采用 [MIT](LICENSE)，React、React DOM 和 Scheduler 的原声明统一收录在根目录 `legal/notices/javascript.txt`。

源码、构建工具和生成物均在本目录内维护，不再保留另一份分发工程：

| 目录 | 用途 |
| --- | --- |
| `src/renderer/`、`src/shared/` | TypeScript / TSX / CSS 界面与共享算法 |
| `src/main/`、`src/preload/` | 维护中的 CommonJS 主进程与隔离接口源码 |
| `tools/` | 构建及单元验证 |
| `out/` | 由上述源码生成、由宿主实际加载的模块 |
| `source-provenance.json` | 源码与分发文件的校验记录 |

先在仓库根目录执行 `npm ci`，再执行 `npm ci --prefix modules/bookspine-maker`。本模块复用根项目锁定的 esbuild 和 Electron。

```
npm run typecheck --prefix modules/bookspine-maker
npm run test:unit --prefix modules/bookspine-maker
npm run build --prefix modules/bookspine-maker
npm run check:editor-source -- --rebuild
```

构建直接更新本目录的 `out/`，无需向另一目录同步。变更经审查后更新来源记录和内嵌第三方代码摘要；普通校验与打包不会自动接受新的摘要。重建校验使用临时目录，逐文件比较实际分发的生成物。

开发运行从根项目 `npm start` 进入“制作书脊”。发行时仅把 `out/`、模块元数据、许可、说明及来源记录复制到 `resources/bookspine-maker/`，不携带开发依赖或源码缓存。本目录的 `package.json` 保留独立包作用域，主进程文件按 CommonJS 加载；界面生成物已包含 React，无需在安装目录执行 npm 安装。

宿主通过 `out/main/embed.js` 的注册、窗口和上传接口管理编辑器。窗口及文件授权、隔离图片解码、工程草稿校验、目标绑定和有序上传行为由现有源码实现。关闭编辑器不会退出书架。
