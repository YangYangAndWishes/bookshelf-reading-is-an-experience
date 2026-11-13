// Book colors and generated cover artwork; independent of dialogs and shelf state.
export function typeLabel(type) {
  return String(type || '').toUpperCase();
}

function colorFor(seed) {
  let h = 0;
  const s = String(seed || 'unknown');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  const sat = 34 + (h % 22);
  const light = 24 + (h % 14);
  return {
    light: `hsl(${hue}, ${sat}%, ${light + 9}%)`,
    base: `hsl(${hue}, ${sat}%, ${light}%)`,
    dark: `hsl(${hue}, ${sat}%, ${Math.max(8, light - 10)}%)`,
  };
}

// Fixed palette the spine colors are picked from.
export const SPINE_PALETTE = [
  '#c1cbd7', '#afb0b2', '#939391', '#bfbfbf', '#e0e5df', '#b5c4b1',
  '#8696a7', '#9ca8b8', '#ececea', '#fffff4', '#96a48b', '#7b8b6f',
  '#dfd7d7', '#656565', '#d8caaf', '#c5b8a5', '#fdf9ee', '#f0ebe5',
  '#d3d4cc', '#e0cdcf', '#b7b1a5', '#a29988', '#dadad8', '#f8ebd8',
  '#965454', '#6b5152', '#f0ebe5', '#cac3bb', '#a6a6a8', '#7a7281',
  '#a27e7e', '#ead0d1', '#faead3', '#c7b8a1', '#c9c0d3', '#eee5f8',
];

export function spineColor(seed) {
  let h = 0;
  const s = String(seed || 'unknown');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return SPINE_PALETTE[h % SPINE_PALETTE.length];
}

// Pick a readable text color (dark or light) for a given background hex.
export function spineTextColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#3a3428' : '#ffffff';
}

// Generate a simple image cover (PNG) that displays the file name, used when
// the real cover cannot be read from the file.
export function generateCoverImage(book) {
  const name = book.title || book.fileName;
  const c = colorFor(name);
  const W = 600;
  const H = 852; // A5 ratio ≈ 0.704
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, c.light);
  grad.addColorStop(0.5, c.base);
  grad.addColorStop(1, c.dark);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 5;
  ctx.strokeRect(36, 36, W - 72, H - 72);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const maxWidth = W - 140;
  let fs = Math.max(30, Math.min(64, Math.floor((maxWidth / Math.max(1, name.length)) * 1.9)));
  const lines = wrapCanvasText(ctx, name, maxWidth, fs);
  const lineHeight = fs * 1.28;
  const startY = H / 2 - ((lines.length - 1) * lineHeight) / 2;
  ctx.font = `700 ${fs}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  lines.forEach((line, i) => ctx.fillText(line, W / 2, startY + i * lineHeight));

  ctx.font = '400 26px "Microsoft YaHei", "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(`${typeLabel(book.type)} · ${book.pageCount || '?'} 页`, W / 2, H - 80);

  return canvas.toDataURL('image/png');
}

function wrapCanvasText(ctx, text, maxWidth, fs) {
  ctx.font = `700 ${fs}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  const words = text.split(' ').filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    let part = word;
    while (part && ctx.measureText(part).width > maxWidth) {
      let i = part.length;
      while (i > 1 && ctx.measureText(part.slice(0, i)).width > maxWidth) i--;
      const seg = part.slice(0, i);
      const candidate = current ? current + ' ' + seg : seg;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = seg;
      } else {
        current = candidate;
      }
      part = part.slice(i);
    }
    const candidate = current ? current + ' ' + part : part;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = part;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [text];
}

