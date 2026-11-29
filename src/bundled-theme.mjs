import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeAtomic} from './atomic-file.mjs';

const source = fileURLToPath(new URL('./assets/simple-hd/', import.meta.url));

// Called inside the shelf restore transaction. Record the installation alongside
// the files so a failed startup can retry and a user can later delete the preset.
export async function installBundledTheme(store, preferences) {
  if (preferences.simpleHdInstalled === true) return;
  const config = await readFile(join(source, 'theme.json'));
  const {id, name} = JSON.parse(config);
  const {list} = await store.catalog();
  if (!list.some(entry => entry.id === id || (!entry.damaged && entry.name === name))) {
    const directory = store.directory(id);
    for (const file of await readdir(source)) {
      if (file === 'theme.json') continue;
      if (!/^[a-f0-9]{64}\.png$/.test(file)) throw new Error('简洁HD 的预置资源名称无效');
      await writeAtomic(join(directory, file), await readFile(join(source, file)));
    }
    await writeAtomic(join(directory, 'theme.json'), config);
    await store.remember(id, config);
    await store.writeApplied(id, config);
  }
  await writeAtomic(join(store.root, 'preferences.json'),
    JSON.stringify({...preferences, simpleHdInstalled: true}, null, 2));
}
