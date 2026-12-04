import fs from 'node:fs'
import path from 'node:path'
import { File } from '@/constants'
import store from '@/utils/cache'

/** 同一 IP 认证失败累计达到该次数后自动封禁 */
export const MAX_FAILURES = 10

let blacklist: string[] = []

const getFilePath = () => path.join(global.lx.dataPath, File.blacklistJSON)

const persist = () => {
  const filePath = getFilePath()
  fs.writeFileSync(`${filePath}.tmp`, JSON.stringify(blacklist, null, 2))
  fs.renameSync(`${filePath}.tmp`, filePath)
}

/**
 * 启动时读取数据目录里的 blacklist.json，文件不存在或无法读取时黑名单为空
 */
export const initIpBlock = () => {
  try {
    blacklist = JSON.parse(fs.readFileSync(getFilePath(), 'utf8'))
  } catch (err: any) {
    if (err.code != 'ENOENT') console.warn('Read blacklist file error: ' + (err.message as string))
    blacklist = []
  }
}

export const isBlacklisted = (ip: string) => blacklist.includes(ip)
export const getBlacklist = () => [...blacklist]

export const addToBlacklist = (ip: string) => {
  if (isBlacklisted(ip)) return
  blacklist.push(ip)
  persist()
}

export const removeFromBlacklist = (ip: string) => {
  if (!isBlacklisted(ip)) return
  blacklist = blacklist.filter(item => item != ip)
  persist()
}

export const getFailureCount = (ip: string) => store.get<number>(ip) ?? 0
export const recordFailure = (ip: string) => store.set(ip, getFailureCount(ip) + 1)
export const isAutoBlocked = (ip: string) => getFailureCount(ip) >= MAX_FAILURES
/** 在黑名单中，或因认证失败次数过多被自动封禁 */
export const isBlocked = (ip: string) => isBlacklisted(ip) || isAutoBlocked(ip)
export const unblock = (ip: string) => store.delete(ip)

/** 因认证失败次数过多被自动封禁的 IP 及其失败次数 */
export const getAutoBlockedIPs = () => {
  const list: Array<{ ip: string, count: number }> = []
  store.store.forEach((value, key) => {
    if (typeof key == 'string' && typeof value == 'number' && value >= MAX_FAILURES) list.push({ ip: key, count: value })
  })
  return list
}
