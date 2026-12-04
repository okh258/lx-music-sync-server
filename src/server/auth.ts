import type http from 'http'
import { SYNC_CODE } from '@/constants'
import {
  aesEncrypt,
  aesDecrypt,
  rsaEncrypt,
  getIP,
} from '@/utils/tools'
import querystring from 'node:querystring'
import { getUserSpace, getUserName, setUserName, createClientKeyInfo, deriveDeviceKey, revokedClientIds } from '@/user'
import { toMD5 } from '@/utils'
import { isBlocked, recordFailure } from './ipBlock'

// 服务重启后设备记录会丢失。这里用每个账号的密码为该设备重新推导连接密钥，
// 能解密成功就说明设备属于这个账号，于是把设备记录补回来
const restoreKeyInfo = (encryptMsg: string, clientId: string, users: LX.Config['users']): { keyInfo: LX.Sync.KeyInfo, userSpace: ReturnType<typeof getUserSpace> } | null => {
  if (revokedClientIds.has(clientId)) return null
  for (const userInfo of users) {
    for (const isMobile of [false, true]) {
      let text
      try {
        text = aesDecrypt(encryptMsg, deriveDeviceKey(userInfo.password, clientId, isMobile))
      } catch { continue }
      if (!text.startsWith(SYNC_CODE.authMsg)) continue
      const keyInfo = createClientKeyInfo(text.replace(SYNC_CODE.authMsg, '') || 'Unknown', isMobile, userInfo.password, clientId)
      const userSpace = getUserSpace(userInfo.name)
      userSpace.dataManage.saveClientKeyInfo(keyInfo)
      setUserName(clientId, userInfo.name)
      return { keyInfo, userSpace }
    }
  }
  return null
}

const verifyByKey = (encryptMsg: string, userId: string, users: LX.Config['users']) => {
  const userName = getUserName(userId)
  let userSpace = userName ? getUserSpace(userName) : null
  let keyInfo = userSpace?.dataManage.getClientKeyInfo(userId) ?? null
  if (!userSpace || !keyInfo) {
    const restored = restoreKeyInfo(encryptMsg, userId, users)
    if (!restored) return null
    keyInfo = restored.keyInfo
    userSpace = restored.userSpace
  }
  let text
  try {
    text = aesDecrypt(encryptMsg, keyInfo.key)
  } catch (err) {
    return null
  }
  // console.log(text)
  if (text.startsWith(SYNC_CODE.authMsg)) {
    const deviceName = text.replace(SYNC_CODE.authMsg, '') || 'Unknown'
    if (deviceName != keyInfo.deviceName) {
      keyInfo.deviceName = deviceName
      userSpace.dataManage.saveClientKeyInfo(keyInfo)
    }
    return aesEncrypt(SYNC_CODE.helloMsg, keyInfo.key)
  }
  return null
}

const verifyByCode = (encryptMsg: string, users: LX.Config['users']) => {
  for (const userInfo of users) {
    let key = toMD5(userInfo.password).substring(0, 16)
    // const iv = Buffer.from(key.split('').reverse().join('')).toString('base64')
    key = Buffer.from(key).toString('base64')
    // console.log(req.headers.m, authCode, key)
    let text
    try {
      text = aesDecrypt(encryptMsg, key)
    } catch { continue }
    // console.log(text)
    if (text.startsWith(SYNC_CODE.authMsg)) {
      const data = text.split('\n')
      const publicKey = `-----BEGIN PUBLIC KEY-----\n${data[1]}\n-----END PUBLIC KEY-----`
      const deviceName = data[2] || 'Unknown'
      const isMobile = data[3] == 'lx_music_mobile'
      const keyInfo = createClientKeyInfo(deviceName, isMobile, userInfo.password)
      const userSpace = getUserSpace(userInfo.name)
      userSpace.dataManage.saveClientKeyInfo(keyInfo)
      setUserName(keyInfo.clientId, userInfo.name)
      return rsaEncrypt(Buffer.from(JSON.stringify({
        clientId: keyInfo.clientId,
        key: keyInfo.key,
        serverName: global.lx.config.serverName,
      })), publicKey)
    }
  }
  return null
}

export const authCode = async(req: http.IncomingMessage, res: http.ServerResponse, users: LX.Config['users']) => {
  let code = 401
  let msg: string = SYNC_CODE.msgAuthFailed

  let ip = getIP(req)
  if (ip && !isBlocked(ip)) {
    if (typeof req.headers.m == 'string' && req.headers.m) {
      const userId = req.headers.i
      const _msg = typeof userId == 'string' && userId
        ? verifyByKey(req.headers.m, userId, users)
        : verifyByCode(req.headers.m, users)
      if (_msg != null) {
        msg = _msg
        code = 200
      }
    }

    if (code != 200) recordFailure(ip)
  } else {
    code = 403
    msg = SYNC_CODE.msgBlockedIp
  }
  // console.log(req.headers)

  res.writeHead(code)
  res.end(msg)
}

const verifyConnection = (encryptMsg: string, userId: string) => {
  const userName = getUserName(userId)
  // console.log(userName)
  if (!userName) return false
  const userSpace = getUserSpace(userName)
  const keyInfo = userSpace.dataManage.getClientKeyInfo(userId)
  if (!keyInfo) return false
  let text
  try {
    text = aesDecrypt(encryptMsg, keyInfo.key)
  } catch (err) {
    return false
  }
  // console.log(text)
  return text == SYNC_CODE.msgConnect
}
export const authConnect = async(req: http.IncomingMessage) => {
  let ip = getIP(req)
  if (ip && !isBlocked(ip)) {
    const query = querystring.parse((req.url as string).split('?')[1])
    const i = query.i
    const t = query.t
    if (typeof i == 'string' && typeof t == 'string' && verifyConnection(t, i)) return

    recordFailure(ip)
  }
  throw new Error('failed')
}

