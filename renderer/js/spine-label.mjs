// Display-only preferences. File identity and reading metadata stay unchanged.
export function spineLabel(book) {
  return typeof book.spineText === 'string' ? book.spineText : book.title || book.fileName || '';
}

export function spineLabelPatch(style) {
  const patch = {};
  if (Object.hasOwn(style, 'spineText')) {
    if (typeof style.spineText !== 'string') throw new Error('书脊文字必须是文本');
    patch.spineText = style.spineText;
  }
  if (Object.hasOwn(style, 'showExtension')) {
    if (typeof style.showExtension !== 'boolean') throw new Error('显示拓展名必须为勾选状态');
    patch.showExtension = style.showExtension;
  }
  return patch;
}
