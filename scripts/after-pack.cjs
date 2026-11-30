// Fixed official build tool; clean builds do not depend on a private cache.
// Missing inputs, integrity errors or resource-editing failures stop the build.
const path = require('node:path');
const { access, copyFile, mkdir, readFile, unlink } = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName === 'darwin') {
    const { toolkitFiles } = await import('../src/theme-maker-kit.mjs');
    const source = path.join(context.packager.projectDir, 'theme_maker');
    const target = path.join(context.packager.getResourcesDir(context.appOutDir), 'theme_maker');
    for (const file of await toolkitFiles(source)) {
      const output = path.join(target, file);
      await mkdir(path.dirname(output), { recursive: true });
      await copyFile(path.join(source, file), output);
    }
    return;
  }
  // The custom-icon step only applies to Windows executables (rcedit). On
  // macOS the icon is embedded by electron-builder from build/icon.icns.
  if (process.platform !== 'win32') {
    console.log('[afterPack] skipping rcedit (not Windows)');
    return;
  }
  const root = context.packager?.projectDir || path.resolve(__dirname, '..');
  const icon = path.join(root, 'build', 'icon.ico');
  // 可执行文件名跟随 electron-builder 的 productName（现在是 "Bookshelf"），
  // 不再写死旧名字。
  const product =
    context.packager?.appInfo?.productFilename ||
    context.packager?.appInfo?.productName ||
    'Bookshelf';
  const exe = path.join(context.appOutDir, `${product}.exe`);
  await access(icon);
  await access(exe);
  const { ensureRcedit } = await import('./ensure-rcedit.mjs');
  const rcedit = await ensureRcedit();
  await promisify(execFile)(rcedit, [exe, '--set-icon', icon], {windowsHide:true,timeout:60000});
  if (context.electronPlatformName === 'win32') {
    const notices = [
      ['LICENSE.electron.txt', 'LICENSE'],
      ['LICENSES.chromium.html', 'LICENSES.chromium.html'],
    ];
    for (const [rootName, indexedName] of notices) {
      const duplicate = path.join(context.appOutDir, rootName);
      const indexed = path.join(context.appOutDir, 'resources', 'legal', 'electron', indexedName);
      const [bundled, retained] = await Promise.all([readFile(duplicate), readFile(indexed)]);
      if (!bundled.length || !bundled.equals(retained)) throw new Error(rootName + ' differs from the indexed copy');
    }
    for (const [rootName] of notices) await unlink(path.join(context.appOutDir, rootName));
  }
  console.log('[afterPack] custom icon applied to', exe);
};
