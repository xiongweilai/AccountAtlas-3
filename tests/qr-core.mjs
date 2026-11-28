/**
 * 测试辅助：把字符串生成二维码矩阵，再用 jsQR 解回来。
 * 不依赖图片文件与 canvas，纯像素数组。
 */
import QRCode from 'qrcode'
import jsQR from 'jsqr'

export function decodeQrMatrix(text, { scale = 6, quiet = 4 } = {}) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const size = qr.modules.size
  const dim = (size + quiet * 2) * scale
  const data = new Uint8ClampedArray(dim * dim * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255
    data[i + 1] = 255
    data[i + 2] = 255
    data[i + 3] = 255
  }
  const paint = (px, py) => {
    const x0 = (px + quiet) * scale
    const y0 = (py + quiet) * scale
    for (let y = 0; y < scale; y++) {
      for (let x = 0; x < scale; x++) {
        const idx = ((y0 + y) * dim + (x0 + x)) * 4
        data[idx] = 0
        data[idx + 1] = 0
        data[idx + 2] = 0
      }
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (qr.modules.get(x, y)) paint(x, y)
    }
  }
  return jsQR(data, dim, dim)?.data ?? null
}
