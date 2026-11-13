const fonts=new Map();
export function themeFont(theme) {
  if(!theme.typography?.fontData) return theme.typography?.family || 'sans-serif';
  const data=theme.typography.fontData;
  if(!fonts.has(data)) {
    const name=`BookshelfImported${fonts.size}`;
    const face=new FontFace(name,`url("${data}")`);
    document.fonts.add(face);const ready=face.load();ready.catch(()=>{});fonts.set(data,{name,ready});
  }
  return `"${fonts.get(data).name}", ${theme.typography.family||'sans-serif'}`;
}

export async function prepareThemeFont(theme) {
  themeFont(theme);
  if(theme.typography?.fontData)await fonts.get(theme.typography.fontData).ready;
}
