/**
 * 极简 PNG 编码器（纯 Node，无第三方依赖）。
 *
 * 只支持 8bit RGBA、无隔行、filter 0 —— 对生成测试图片和应用图标来说足够了。
 * 自己写而不用现成库，是为了让测试图片的生成过程完全确定、不引入额外依赖。
 */
const zlib = require('node:zlib')

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/** 把 RGBA 原始像素编码成 8bit RGBA PNG */
function encodePNG(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // 位深
  ihdr[9] = 6 // 颜色类型 RGBA
  ihdr[10] = 0 // deflate
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // 无隔行

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter type 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }

  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * 把 PNG 包进 ICO 容器（Vista+ 支持 PNG 载荷）。
 * electron-builder 的 Windows 图标要求 .ico，且建议含 256×256。
 */
function encodeICO(pngBuffers) {
  const count = pngBuffers.length
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(count, 4)

  const entries = Buffer.alloc(16 * count)
  let offset = 6 + 16 * count
  const payloads = []

  pngBuffers.forEach((png, i) => {
    const size = png.readUInt32BE(16) // IHDR width
    const base = i * 16
    entries[base] = size >= 256 ? 0 : size
    entries[base + 1] = size >= 256 ? 0 : size
    entries[base + 2] = 0 // 调色板数
    entries[base + 3] = 0 // reserved
    entries.writeUInt16LE(1, base + 4) // color planes
    entries.writeUInt16LE(32, base + 6) // bits per pixel
    entries.writeUInt32LE(png.length, base + 8) // 图像数据长度
    entries.writeUInt32LE(offset, base + 12) // 数据偏移
    offset += png.length
    payloads.push(png)
  })

  return Buffer.concat([header, entries, ...payloads])
}

module.exports = { encodePNG, encodeICO, crc32 }
