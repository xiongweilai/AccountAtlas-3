import jsQR from 'jsqr'
import { parseOtpauth, type TotpParams } from './totp'

/** 从图片文件里识别二维码，返回 otpauth 参数 */
export async function decodeQrFromFile(file: File): Promise<TotpParams> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas')
  ctx.drawImage(bitmap, 0, 0)
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const result = jsQR(data.data, data.width, data.height)
  if (!result) throw new Error('图片里没有识别到二维码')
  const params = parseOtpauth(result.data)
  if (!params) throw new Error('二维码不是 otpauth 格式')
  return params
}

export interface CameraScanner {
  stop: () => void
}

/**
 * 摄像头扫码：优先 BarcodeDetector，回退到 jsQR 逐帧识别。
 * 调用前需要 HTTPS 或 localhost（安全上下文）。
 */
export async function startCameraScan(video: HTMLVideoElement, onResult: (params: TotpParams) => void): Promise<CameraScanner> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持摄像头')
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
  video.srcObject = stream
  await video.play()

  const detector = 'BarcodeDetector' in window ? new (window as unknown as { BarcodeDetector: new (o: object) => { detect: (s: unknown) => Promise<{ rawValue: string }[]> } }).BarcodeDetector({ formats: ['qr_code'] }) : null

  let stopped = false
  let timer = 0
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')

  const tick = async () => {
    if (stopped) return
    try {
      let raw = ''
      if (detector) {
        const found = await detector.detect(video)
        raw = found[0]?.rawValue ?? ''
      } else if (ctx && video.videoWidth) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        ctx.drawImage(video, 0, 0)
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
        raw = jsQR(data.data, data.width, data.height)?.data ?? ''
      }
      if (raw) {
        const params = parseOtpauth(raw)
        if (params) {
          onResult(params)
          stop()
          return
        }
      }
    } catch {
      /* 单帧失败继续 */
    }
    timer = window.setTimeout(tick, 350)
  }

  const stop = () => {
    stopped = true
    window.clearTimeout(timer)
    stream.getTracks().forEach((t) => t.stop())
  }

  tick()
  return { stop }
}
