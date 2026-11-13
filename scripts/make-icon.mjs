// Generates build/icon.ico (multi-size Windows icon) for the app.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';

const __dirname = dirname(fileURLToPath(import.meta.url));

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawIcon(ctx, s) {
  // Cream rounded-square background.
  const grad = ctx.createLinearGradient(0, 0, 0, s);
  grad.addColorStop(0, '#fffdf6');
  grad.addColorStop(1, '#f0e6d0');
  ctx.fillStyle = grad;
  roundRect(ctx, 0, 0, s, s, s * 0.2);
  ctx.fill();

  // Soft outline.
  ctx.strokeStyle = 'rgba(101, 101, 101, 0.3)';
  ctx.lineWidth = Math.max(1, s * 0.015);
  roundRect(ctx, ctx.lineWidth / 2, ctx.lineWidth / 2, s - ctx.lineWidth, s - ctx.lineWidth, s * 0.2);
  ctx.stroke();

  // Shelf plank.
  const plankY = s * 0.9;
  ctx.fillStyle = '#656565';
  roundRect(ctx, s * 0.08, plankY, s * 0.84, s * 0.08, s * 0.025);
  ctx.fill();

  // Five book spines of varied palette colors standing on the shelf.
  const colors = ['#965454', '#8696a7', '#7b8b6f', '#c9a24b', '#6b5152'];
  const widths = [s * 0.105, s * 0.12, s * 0.095, s * 0.11, s * 0.105];
  const bookH = s * 0.5;
  const baseY = plankY - s * 0.008;
  let x = s * 0.15;
  for (let i = 0; i < colors.length; i++) {
    const w = widths[i];
    ctx.fillStyle = colors[i];
    roundRect(ctx, x, baseY - bookH, w, bookH, w * 0.2);
    ctx.fill();
    // Left highlight to mimic a rounded book edge.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    roundRect(ctx, x + w * 0.07, baseY - bookH * 0.9, w * 0.12, bookH * 0.82, w * 0.05);
    ctx.fill();
    x += w + s * 0.06;
  }
}

function makePng(size) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  drawIcon(ctx, size);
  return canvas.toBuffer('image/png');
}

function buildIco() {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = sizes.map((sz) => ({ size: sz, data: makePng(sz) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4); // count

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const img of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(img.size === 256 ? 0 : img.size, 0); // width (0 == 256)
    e.writeUInt8(img.size === 256 ? 0 : img.size, 1); // height
    e.writeUInt8(0, 2); // color count
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // color planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(img.data.length, 8); // bytes in resource
    e.writeUInt32LE(offset, 12); // image data offset
    entries.push(e);
    offset += img.data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

// macOS .icns container: 'icns' header + per-size (OSType, length, PNG data).
function buildIcns() {
  const sizes = [
    ['icp4', 16],
    ['icp5', 32],
    ['icp6', 64],
    ['ic07', 128],
    ['ic08', 256],
    ['ic09', 512],
    ['ic10', 1024],
  ];
  const chunks = sizes.map(([ostype, size]) => {
    const data = makePng(size);
    const entry = Buffer.alloc(8);
    entry.write(ostype, 0, 4, 'ascii');
    entry.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([entry, data]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

const outDir = join(__dirname, '..', 'build');
mkdirSync(outDir, { recursive: true });
const ico = buildIco();
const icoFile = join(outDir, 'icon.ico');
writeFileSync(icoFile, ico);
console.log('wrote', icoFile, ico.length, 'bytes');

const icns = buildIcns();
const icnsFile = join(outDir, 'icon.icns');
writeFileSync(icnsFile, icns);
console.log('wrote', icnsFile, icns.length, 'bytes');

// 托盘图标：放在 src/assets/ 下才会被打进安装包（package.json 的 files 只含 src/renderer），
// 托盘自身会缩到 16×16 显示。
const assetDir = join(__dirname, '..', 'src', 'assets');
mkdirSync(assetDir, { recursive: true });
const trayFile = join(assetDir, 'tray.png');
const trayPng = makePng(32);
writeFileSync(trayFile, trayPng);
console.log('wrote', trayFile, trayPng.length, 'bytes');
