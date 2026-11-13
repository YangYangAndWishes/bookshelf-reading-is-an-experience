// 自检工具：把 `electron . --smoke-ui` 注入渲染进程的那段脚本抽出来做语法检查。
//
// 注入脚本一旦有语法错误（例如重复声明 const），executeJavaScript 会以
// 「Script failed to execute」失败，而且渲染进程 console 里什么都没有，很难定位。
// 这里在跑 Electron 之前先编译一遍，几毫秒就能报出具体行号。
//
// 用法：node scripts/check-smoke.mjs
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = await readFile(join(root, 'scripts', 'smoke-harness.mjs'), 'utf8');

const stop = src.indexOf('SMOKE_UI renderer console');
if (stop < 0) throw new Error('未找到 SMOKE_UI renderer console 日志（注入脚本的结束标记）');
// 注入脚本是「SMOKE_UI renderer console」之前的那次 executeJavaScript(`...`)：
// 主进程里还有别处会调 executeJavaScript（边缘自动隐藏的小窗），所以不能从头找第一个。
const at = src.lastIndexOf('executeJavaScript(', stop);
if (at < 0) throw new Error('未找到 executeJavaScript 调用');
const start = src.indexOf('`', at) + 1;
const end = src.lastIndexOf('`', stop);

// 运行时的模板插值换成 (0)：既有值、又不含引号/反斜杠，便于独立编译。
const body = src.slice(start, end).replace(/\$\{[^}]*\}/g, '(0)');
const lineOffset = src.slice(0, start).split('\n').length - 1;

function compile(text, label) {
  try {
    // 只编译不执行：语法错误会带出相对行号。
    new Function(text);
  } catch (err) {
    console.error(`check:smoke FAIL (${label}):`, err.message);
    const m = /(\d+)/.exec(String(err.stack || ''));
    if (m) console.error(`大致位置：scripts/smoke-harness.mjs 第 ${lineOffset + Number(m[1])} 行附近`);
    process.exit(1);
  }
}

compile(body, '原始文本');

// 注入脚本本身是个模板字面量：运行时会先处理转义序列（例如源码里的 \/ 到运行时就是 /）。
// 只在原始文本上编译发现不了「正则被转义吃掉」这种只有跑起来才炸的错，所以按模板字面量的
// 规则再过一遍转义，用运行时真正拿到的文本再编译一次。过不了一遍（比如文本里本来就有
// 反引号）就跳过这层，不影响结论。
let runtimeBody = null;
try {
  runtimeBody = new Function('return `' + body + '`;')();
} catch {
  runtimeBody = null;
}
if (typeof runtimeBody === 'string' && runtimeBody !== body) compile(runtimeBody, '模板转义后');

console.log(`check:smoke ok (注入脚本 ${body.split('\n').length} 行)`);
