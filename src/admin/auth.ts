import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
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

const sessions = new Map<string, number>()

export const createSession = () => {
  const token = randomBytes(32).toString('base64url')
  sessions.set(token, Date.now() + SESSION_MAX_AGE * 1000)
  return token
}

export const getSession = (token: string | undefined) => {
  if (!token) return false
  const expiresAt = sessions.get(token)
  if (expiresAt == null) return false
  if (expiresAt < Date.now()) {
    sessions.delete(token)
    return false
  }
  return true
}

export const destroySession = (token: string) => sessions.delete(token)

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
