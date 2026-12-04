import fs from 'node:fs'
import path from 'node:path'
import type http from 'node:http'
import {
  COOKIE_NAME,
  SESSION_MAX_AGE,
  clearLoginFailures,
  createSession,
  destroySession,
  getSession,
  isAdminEnabled,
  isLoginLocked,
  recordLoginFailure,
  verifyAdminPassword,
} from './auth'
import { HttpError, isJsonRequest, isHttps, parseCookies, readJsonBody, sendJson, setSecurityHeaders } from './http'
import { File, LIST_IDS } from '@/constants'
import { getIP } from '@/utils/tools'
import { isIP } from 'node:net'
import { addToBlacklist, getAutoBlockedIPs, getBlacklist, isBlacklisted, removeFromBlacklist, unblock } from '@/server/ipBlock'
import { findUser, addUser, updateUser, removeUser, UserValidationError } from '@/user/store'
import { getUserSpace, hasUserSpace, releaseUserSpace, type UserSpace } from '@/user'

export interface AdminContext {
  getSockets: () => Set<LX.Socket> | undefined
  removeDevice: (userName: string, clientId: string) => Promise<void>
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const version: string = require('../../package.json').version

const staticDir = path.join(__dirname, 'static')
const staticFiles: Record<string, [string, string]> = {
  '/admin': ['index.html', 'text/html; charset=utf-8'],
  '/admin/': ['index.html', 'text/html; charset=utf-8'],
  '/admin/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/admin/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/admin/style.css': ['style.css', 'text/css; charset=utf-8'],
}

const handleStatic = (req: http.IncomingMessage, res: http.ServerResponse, pathname: string) => {
  const entry = staticFiles[pathname]
  if (!entry) throw new HttpError(404, 'Not Found')
  if (req.method != 'GET' && req.method != 'HEAD') throw new HttpError(405, 'Method Not Allowed')
  const content = fs.readFileSync(path.join(staticDir, entry[0]))
  res.writeHead(200, { 'Content-Type': entry[1], 'Content-Length': content.length })
  res.end(req.method == 'HEAD' ? undefined : content)
}

const handleLogin = async(req: http.IncomingMessage, res: http.ServerResponse) => {
  if (!isJsonRequest(req)) throw new HttpError(415, '需要 application/json')
  const ip = getIP(req) ?? ''
  if (isLoginLocked(ip)) throw new HttpError(429, '登录失败次数过多，请 15 分钟后再试')
  const body = await readJsonBody(req)
  if (typeof body.password != 'string' || !verifyAdminPassword(body.password)) {
    recordLoginFailure(ip)
    throw new HttpError(401, '密码错误')
  }
  clearLoginFailures(ip)
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${createSession()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE}${isHttps(req) ? '; Secure' : ''}`)
  sendJson(res, 200, { ok: true })
}

const runStore = <T>(fn: () => T): T => {
  try {
    return fn()
  } catch (err) {
    if (err instanceof UserValidationError) throw new HttpError(400, err.message)
    throw err
  }
}

const requireUser = (name: string) => {
  const user = findUser(name)
  if (!user) throw new HttpError(404, '用户不存在')
  return user
}

const parseName = (value: any) => {
  if (typeof value != 'string' || !value) throw new HttpError(400, '用户名不能为空')
  return value
}

const parsePassword = (value: any) => {
  if (typeof value != 'string' || !value) throw new HttpError(400, '密码不能为空')
  return value
}

const parseSettings = (body: any): LX.Admin.UserPatch => {
  const patch: LX.Admin.UserPatch = {}
  if (body.maxSnapshotNum != null) {
    if (!Number.isInteger(body.maxSnapshotNum) || body.maxSnapshotNum < 1) throw new HttpError(400, '最大备份快照数必须是正整数')
    patch.maxSnapshotNum = body.maxSnapshotNum
  }
  if (body['list.addMusicLocationType'] != null) {
    const type = body['list.addMusicLocationType']
    if (type != 'top' && type != 'bottom') throw new HttpError(400, '添加歌曲的位置只能是 top 或 bottom')
    patch['list.addMusicLocationType'] = type
  }
  return patch
}

const parsePositiveInt = (value: string | null, defaultValue: number, max = Infinity) => {
  const num = Number(value)
  return Number.isInteger(num) && num > 0 ? Math.min(num, max) : defaultValue
}

const toUserView = (user: LX.User) => ({
  name: user.name,
  password: user.password,
  maxSnapshotNum: user.maxSnapshotNum ?? global.lx.config.maxSnapshotNum,
  'list.addMusicLocationType': user['list.addMusicLocationType'] ?? global.lx.config['list.addMusicLocationType'],
})

const getOnlineSockets = (ctx: AdminContext) => [...ctx.getSockets() ?? []].filter(socket => socket.isReady)

const readDevices = (userDir: string): LX.Sync.KeyInfo[] => {
  try {
    return Object.values((JSON.parse(fs.readFileSync(path.join(userDir, File.userDevicesJSON), 'utf8')) as {
      clients: Record<string, LX.Sync.KeyInfo>
    }).clients)
  } catch {
    return []
  }
}

const getOverview = (ctx: AdminContext) => {
  const sockets = getOnlineSockets(ctx)
  return {
    server: {
      name: global.lx.config.serverName,
      version,
      nodeVersion: process.version,
      startTime: Date.now() - process.uptime() * 1000,
      uptime: Math.floor(process.uptime()),
      dataPath: global.lx.dataPath,
    },
    users: global.lx.config.users.map(user => {
      const devices = readDevices(user.dataPath)
      return {
        ...toUserView(user),
        deviceCount: devices.length,
        onlineDevices: sockets.filter(socket => socket.userInfo.name == user.name).length,
        lastConnectDate: Math.max(0, ...devices.map(device => device.lastConnectDate ?? 0)) || null,
      }
    }),
  }
}

/**
 * 管理端读取数据：这个用户的内存空间原本不存在时，读完就安排释放，避免长期占用内存；
 * 原本存在说明有设备在线，不能动，否则在线设备会切到还没加载完的新空间
 */
const withUserSpace = async<T>(name: string, read: (space: UserSpace) => Promise<T>): Promise<T> => {
  const existed = hasUserSpace(name)
  try {
    return await read(getUserSpace(name))
  } finally {
    if (!existed) releaseUserSpace(name)
  }
}

const getUserDetail = async(name: string, ctx: AdminContext) => withUserSpace(name, async(space) => {
  const onlineIds = new Set(getOnlineSockets(ctx).filter(socket => socket.userInfo.name == name).map(socket => socket.keyInfo.clientId))
  const deviceNames = new Map<string, string>()
  const devices = space.dataManage.getAllClientKeyInfo().map(info => {
    deviceNames.set(info.clientId, info.deviceName)
    return {
      clientId: info.clientId,
      deviceName: info.deviceName,
      isMobile: Boolean(info.isMobile),
      lastConnectDate: info.lastConnectDate || null,
      online: onlineIds.has(info.clientId),
    }
  })
  const snapshotInfo = await space.listManage.snapshotDataManage.getSnapshotInfo()
  await space.listManage.listDataManage.ready
  const listData = await space.listManage.getListData()
  const lists = [
    { id: LIST_IDS.DEFAULT, name: '试听列表', count: listData.defaultList.length },
    { id: LIST_IDS.LOVE, name: '我的收藏', count: listData.loveList.length },
    ...listData.userList.map(list => ({ id: list.id, name: list.name, count: list.list.length })),
  ]
  await space.dislikeManage.dislikeDataManage.ready
  const dislikeRules = await space.dislikeManage.getDislikeRules()
  return {
    user: toUserView(requireUser(name)),
    devices,
    lists,
    snapshots: {
      count: snapshotInfo.list.length,
      latestTime: snapshotInfo.time || null,
      clients: Object.entries(snapshotInfo.clients).map(([clientId, client]) => ({
        deviceName: deviceNames.get(clientId) ?? '未知设备',
        lastSyncDate: client.lastSyncDate || null,
      })),
    },
    dislikeRulesCount: dislikeRules ? dislikeRules.split('\n').filter(Boolean).length : 0,
  }
})

const getUserListSongs = async(name: string, listId: string, page: number, limit: number) => withUserSpace(name, async(space) => {
  await space.listManage.listDataManage.ready
  const listData = await space.listManage.getListData()
  const list = listId == LIST_IDS.DEFAULT
    ? listData.defaultList
    : listId == LIST_IDS.LOVE
      ? listData.loveList
      : listData.userList.find(l => l.id == listId)?.list
  if (!list) throw new HttpError(404, '歌单不存在')
  const start = (page - 1) * limit
  return {
    total: list.length,
    page,
    limit,
    items: list.slice(start, start + limit).map(music => ({
      id: music.id,
      name: music.name,
      singer: music.singer,
      source: music.source,
      interval: music.interval,
      albumName: music.meta?.albumName,
    })),
  }
})

const parseIP = (value: unknown) => {
  const ip = typeof value == 'string' ? value.trim() : ''
  if (!isIP(ip)) throw new HttpError(400, 'IP 地址格式不正确')
  return ip
}

const handleApi = async(req: http.IncomingMessage, res: http.ServerResponse, ctx: AdminContext, url: URL, token: string | undefined) => {
  const route = `${req.method} ${url.pathname}`
  if (route == 'GET /admin/api/session') return sendJson(res, 200, { enabled: true, loggedIn: getSession(token) })
  if (route == 'POST /admin/api/login') return handleLogin(req, res)
  if (route == 'POST /admin/api/logout') {
    if (token) destroySession(token)
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
    return sendJson(res, 200, { ok: true })
  }
  if (!getSession(token)) throw new HttpError(401, '未登录')

  if (route == 'GET /admin/api/ip') {
    return sendJson(res, 200, { currentIP: getIP(req) ?? '', blacklist: getBlacklist(), autoBlocked: getAutoBlockedIPs() })
  }
  if (route == 'POST /admin/api/ip/unblock') {
    if (!isJsonRequest(req)) throw new HttpError(415, '需要 application/json')
    unblock(parseIP((await readJsonBody(req)).ip))
    return sendJson(res, 200, { ok: true })
  }
  if (route == 'POST /admin/api/ip/blacklist') {
    if (!isJsonRequest(req)) throw new HttpError(415, '需要 application/json')
    const ip = parseIP((await readJsonBody(req)).ip)
    if (ip == getIP(req)) throw new HttpError(400, '不能把当前 IP 加入黑名单，否则将无法访问管理后台')
    addToBlacklist(ip)
    return sendJson(res, 200, { ok: true })
  }
  if (route == 'DELETE /admin/api/ip/blacklist') {
    removeFromBlacklist(parseIP(url.searchParams.get('ip')))
    return sendJson(res, 200, { ok: true })
  }

  const name = url.searchParams.get('name') ?? ''
  if (route == 'GET /admin/api/overview') return sendJson(res, 200, getOverview(ctx))
  if (route == 'GET /admin/api/user') return sendJson(res, 200, await getUserDetail(requireUser(name).name, ctx))
  if (route == 'GET /admin/api/user/list') {
    requireUser(name)
    const songs = await getUserListSongs(name, url.searchParams.get('listId') ?? '', parsePositiveInt(url.searchParams.get('page'), 1), parsePositiveInt(url.searchParams.get('limit'), 50, 200))
    return sendJson(res, 200, songs)
  }
  if (route == 'DELETE /admin/api/device') {
    const clientId = url.searchParams.get('clientId') ?? ''
    if (!clientId) throw new HttpError(400, '缺少 clientId')
    await ctx.removeDevice(requireUser(name).name, clientId)
    return sendJson(res, 200, { ok: true })
  }
  if (route == 'DELETE /admin/api/user') {
    requireUser(name)
    await removeUser(name, url.searchParams.get('deleteData') == 'true', ctx.getSockets)
    return sendJson(res, 200, { ok: true })
  }

  // 以下的写操作只接受 JSON
  if (route != 'POST /admin/api/user' && route != 'PATCH /admin/api/user') throw new HttpError(404, 'Not Found')
  if (!isJsonRequest(req)) throw new HttpError(415, '需要 application/json')
  const body = await readJsonBody(req)
  if (route == 'POST /admin/api/user') {
    const user = runStore(() => addUser({ name: parseName(body.name), password: parsePassword(body.password), ...parseSettings(body) }))
    return sendJson(res, 200, { user: toUserView(user) })
  }
  requireUser(body.name)
  const patch: LX.Admin.UserPatch = body.password != null ? { password: parsePassword(body.password), ...parseSettings(body) } : parseSettings(body)
  const user = runStore(() => updateUser(body.name, patch))
  return sendJson(res, 200, { user: toUserView(user) })
}

/**
 * 处理管理后台的请求，不是 /admin 路径时返回 false
 */
export const handleAdminRequest = async(req: http.IncomingMessage, res: http.ServerResponse, ctx: AdminContext): Promise<boolean> => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname != '/admin' && !url.pathname.startsWith('/admin/')) return false
  setSecurityHeaders(res)
  try {
    if (!isAdminEnabled()) {
      sendJson(res, 404, { message: 'Not Found' })
      return true
    }
    const ip = getIP(req)
    if (ip && isBlacklisted(ip)) {
      sendJson(res, 403, { message: '当前 IP 已被加入黑名单' })
      return true
    }
    if (url.pathname.startsWith('/admin/api/')) {
      await handleApi(req, res, ctx, url, parseCookies(req.headers.cookie)[COOKIE_NAME])
    } else {
      handleStatic(req, res, url.pathname)
    }
  } catch (err) {
    if (res.headersSent) return true
    if (err instanceof HttpError) sendJson(res, err.status, { message: err.message })
    else {
      console.error(err)
      sendJson(res, 500, { message: '服务器内部错误' })
    }
  }
  return true
}
