import type http from 'node:http'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const BODY_LIMIT = 64 * 1024

export const readJsonBody = (req: http.IncomingMessage): Promise<any> => new Promise((resolve, reject) => {
  let size = 0
  let tooLarge = false
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => {
    if (tooLarge) return
    size += chunk.length
    if (size > BODY_LIMIT) {
      tooLarge = true
      chunks.length = 0
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => {
    if (tooLarge) return reject(new HttpError(413, '请求体过大'))
    if (!chunks.length) return resolve({})
    try {
      resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    } catch {
      reject(new HttpError(400, '请求体不是合法的 JSON'))
    }
  })
  req.on('error', reject)
})

export const isJsonRequest = (req: http.IncomingMessage) =>
  (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() == 'application/json'

export const parseCookies = (header: string | undefined): Record<string, string> => {
  const cookies: Record<string, string> = {}
  for (const part of header?.split(';') ?? []) {
    const index = part.indexOf('=')
    if (index < 0) continue
    try {
      cookies[part.substring(0, index).trim()] = decodeURIComponent(part.substring(index + 1).trim())
    } catch {}
  }
  return cookies
}

export const isHttps = (req: http.IncomingMessage) =>
  Boolean((req.socket as { encrypted?: boolean }).encrypted) || req.headers['x-forwarded-proto'] == 'https'

export const setSecurityHeaders = (res: http.ServerResponse) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Content-Security-Policy', "default-src 'self'")
  res.setHeader('Referrer-Policy', 'no-referrer')
}

export const sendJson = (res: http.ServerResponse, status: number, data: unknown) => {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}
