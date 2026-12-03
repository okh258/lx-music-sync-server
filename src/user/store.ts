import fs from 'node:fs'
import path from 'node:path'
import { WebSocket } from 'ws'
import { File } from '@/constants'
import { checkAndCreateDirSync } from '@/utils'
import { getUserDirname, deleteUserName } from './data'
import { getUserSpace, hasUserSpace, releaseUserSpace } from './index'

export class UserValidationError extends Error {}

let usersFilePath = ''
const getUsersFilePath = () => {
  usersFilePath ||= path.join(global.lx.dataPath, File.usersJSON)
  return usersFilePath
}

const toUserConfig = (user: LX.User): LX.UserConfig => ({
  ...user,
  dataPath: path.join(global.lx.userPath, getUserDirname(user.name)),
})

export const findUser = (name: string) => global.lx.config.users.find(user => user.name == name)

const validate = (name: string, password: string, excludeName?: string) => {
  const users = global.lx.config.users.filter(user => user.name != excludeName)
  if (!name) throw new UserValidationError('用户名不能为空')
  if (!password) throw new UserValidationError('密码不能为空')
  if (users.some(user => user.name == name)) throw new UserValidationError(`用户名已存在：${name}`)
  if (users.some(user => user.password == password)) throw new UserValidationError('密码已被其他用户使用')
}

export const persist = () => {
  const filePath = getUsersFilePath()
  const tmpPath = `${filePath}.tmp`
  // dataPath 由用户名推导，不落盘
  fs.writeFileSync(tmpPath, JSON.stringify(global.lx.config.users.map(({ dataPath: _dataPath, ...user }) => user), null, 2))
  fs.renameSync(tmpPath, filePath)
}

/**
 * 数据目录里的 users.json 是同步账号的唯一来源：
 * 文件不存在时用 config.js 和环境变量里的用户初始化并写入，存在时只用文件里的
 */
export const initUserStore = () => {
  const filePath = getUsersFilePath()
  if (!fs.existsSync(filePath)) {
    persist()
    return
  }
  try {
    global.lx.config.users = (JSON.parse(fs.readFileSync(filePath, 'utf8')) as LX.User[]).map(toUserConfig)
  } catch (err: any) {
    console.warn('Read users file error: ' + (err.message as string))
  }
}

export const addUser = (user: LX.User) => {
  validate(user.name, user.password)
  const newUser = toUserConfig(user)
  checkAndCreateDirSync(newUser.dataPath)
  global.lx.config.users.push(newUser)
  persist()
  return newUser
}

export const updateUser = (name: string, patch: Partial<Omit<LX.User, 'name'>>) => {
  const user = findUser(name) as LX.UserConfig
  if (patch.password != null) {
    validate(name, patch.password, name)
    user.password = patch.password
  }
  if (patch.maxSnapshotNum != null) user.maxSnapshotNum = patch.maxSnapshotNum
  if (patch['list.addMusicLocationType'] != null) user['list.addMusicLocationType'] = patch['list.addMusicLocationType']
  persist()
  return user
}

export const removeUser = async(name: string, deleteData: boolean, getSockets: () => Set<LX.Socket> | undefined) => {
  findUser(name)
  const sockets = [...getSockets() ?? []].filter(socket => socket.userInfo?.name == name)
  await Promise.all(sockets.map(socket => new Promise<void>(resolve => {
    if (socket.readyState == WebSocket.CLOSED) return resolve()
    socket.once('close', () => resolve())
    setTimeout(resolve, 2000).unref()
    socket.terminate()
  })))
  getUserSpace(name).dataManage.getAllClientKeyInfo().forEach(info => deleteUserName(info.clientId))
  releaseUserSpace(name, true)
  global.lx.config.users = global.lx.config.users.filter(user => user.name != name)
  persist()
  if (deleteData) {
    // 等待仍在节流中的写入落盘后再删除
    const userDir = path.join(global.lx.userPath, getUserDirname(name))
    setTimeout(() => {
      try {
        fs.rmSync(userDir, { recursive: true, force: true })
      } catch (err) {
        console.error(err)
      }
    }, 500)
  }
}
