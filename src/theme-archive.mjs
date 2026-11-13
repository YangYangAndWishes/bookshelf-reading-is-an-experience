// Archive parsing/decompression stays outside the application host.
import AdmZip from 'adm-zip';
import {THEME_RESOURCE_POLICY,assertThemeImageInput} from '../renderer/js/theme-resource-limits.mjs';
const assetName = /^[a-f0-9]{64}\.(png|ttf|otf|woff2)$/;
const fontName = /^[a-f0-9]{64}\.(ttf|otf|woff2)$/;
export function readThemeArchive(bytes) {
    const budget=THEME_RESOURCE_POLICY.archive;
    if (bytes.length > budget.maxBytes) throw new Error('主题包不能超过 256 MiB');
    const zip = new AdmZip(bytes);
    const entries = zip.getEntries();
    if (entries.length > budget.maxEntries || entries.reduce((n, e) => n + e.header.size, 0) > budget.maxExpandedBytes) throw new Error('主题包资源过多或解压总量超过 512 MiB');
    const config = zip.getEntry('theme.json');
    if (!config || config.header.size > budget.maxConfigBytes) throw new Error('主题包缺少有效配置');
    const theme = JSON.parse(config.getData().toString('utf8'));
    if (theme.version !== 1) throw new Error('不支持这个主题包版本');
    const hydrate = value => {
      if (!value || typeof value !== 'object') return;
      delete value.image;delete value.fontData;
      if(value.fontAsset) {
        if(!fontName.test(value.fontAsset)) throw new Error('字体路径无效');
        const entry=zip.getEntry(value.fontAsset);if(!entry)throw new Error('主题包字体不完整');
        value.fontData=`data:font/${value.fontAsset.split('.').at(-1)};base64,${entry.getData().toString('base64')}`;
      }
      if (value.asset) {
        if (!assetName.test(value.asset)) throw new Error('主题资源路径无效');
        const entry = zip.getEntry(value.asset);
        if (!entry) throw new Error('主题包资源不完整');
        assertThemeImageInput(entry.header.size);
        const image=entry.getData();assertThemeImageInput(image.length);
        value.image = `data:image/png;base64,${image.toString('base64')}`;
      }
      for (const child of Object.values(value)) if (typeof child === 'object') hydrate(child);
    };
    hydrate(theme);
    return theme;
  }
