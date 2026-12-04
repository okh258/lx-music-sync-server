import fs from 'node:fs'
import path from 'node:path'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { getIP } from '@/utils/tools'

const WINDOW = 15 * 60 * 1000
const MAX_FAILURES = 10
export const COOKIE_NAME = 'lx_admin'
export const SESSION_MAX_AGE = 12 * 60 * 60

let adminPassword = ''

/**
 * 管理密码来源：环境变量 ADMIN_PASSWORD 优先，其次是项目目录下的 config.local.js，都没有则关闭管理后台
 */
export const initAdmin = () => {
  adminPassword = process.env.ADMIN_PASSWORD ?? ''
  if (!adminPassword) {
    const filePath = path.join(__dirname, '../../config.local.js')
    if (fs.existsSync(filePath)) {
      try {
        adminPassword = require(filePath).password ?? ''
      } catch (err: any) {
        console.warn('Read admin config error: ' + (err.message as string))
      }
    }
  }
  console.log(adminPassword ? 'Admin UI enabled at /admin' : 'Admin UI disabled: no admin password configured')
}

export const isAdminEnabled = () => Boolean(adminPassword)

// 登录凭证 = 过期时间 + 用管理密码算出的签名，不保存在内存里。
// 平台同时运行多个实例时，每个实例都能认出同一个登录状态
const sign = (expiresAt: string) => createHmac('sha256', sha256(`lx-music-sync-admin-session:${adminPassword}`)).update(expiresAt).digest('base64url')

export const createSession = () => {
  const expiresAt = String(Date.now() + SESSION_MAX_AGE * 1000)
  return `${expiresAt}.${sign(expiresAt)}`
}

export const getSession = (token: string | undefined) => {
  if (!token || !adminPassword) return false
  const dot = token.indexOf('.')
  const expiresAt = token.substring(0, dot)
  const signature = token.substring(dot + 1)
  if (!/^\d+$/.test(expiresAt) || Number(expiresAt) < Date.now()) return false
  const expected = sign(expiresAt)
  return signature.length == expected.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
}

const loginAttempts = new Map<string, { count: number, firstAt: number, lockedUntil: number }>()

export const isLoginLocked = (ip: string) => {
  const record = loginAttempts.get(ip)
  if (!record) return false
  if (record.lockedUntil > Date.now()) return true
  if (Date.now() - record.firstAt > WINDOW) {
    loginAttempts.delete(ip)
    return false
  }
  return false
}

export const recordLoginFailure = (ip: string) => {
  const now = Date.now()
  let record = loginAttempts.get(ip)
  if (!record || now - record.firstAt > WINDOW) {
    record = { count: 0, firstAt: now, lockedUntil: 0 }
    loginAttempts.set(ip, record)
  }
  record.count++
  if (record.count >= MAX_FAILURES) record.lockedUntil = now + WINDOW
}

export const clearLoginFailures = (ip: string) => loginAttempts.delete(ip)

const sha256 = (text: string) => createHash('sha256').update(text).digest()

export const verifyAdminPassword = (input: string) => timingSafeEqual(sha256(input), sha256(adminPassword))
