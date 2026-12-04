(() => {
  'use strict'

  const app = document.getElementById('app')
  const toastEl = document.getElementById('toast')
  const state = {
    view: 'login', // login | overview | detail | ip
    overview: null,
    ip: null, // { currentIP, blacklist, autoBlocked }
    detailName: '',
    detail: null,
    showPassword: false,
    songs: null, // { listId, listName, page, data }
  }
  let toastTimer = null

  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag)
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null) continue
      if (key.startsWith('on') && typeof value == 'function') node.addEventListener(key.substring(2).toLowerCase(), value)
      else if (key == 'class') node.className = value
      else if (key == 'text') node.textContent = value
      else if (key == 'value') node.value = value
      else if (key == 'checked' || key == 'disabled' || key == 'selected') node[key] = Boolean(value)
      else node.setAttribute(key, value)
    }
    // children 可以嵌套数组，也允许 null / undefined
    for (const child of [].concat(children).flat(Infinity)) {
      if (child == null) continue
      node.append(child instanceof Node ? child : document.createTextNode(String(child)))
    }
    return node
  }

  const toast = (message, isError = false) => {
    toastEl.textContent = message
    toastEl.className = 'toast' + (isError ? ' error' : '')
    toastEl.hidden = false
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { toastEl.hidden = true }, 3000)
  }

  const api = async(path, { method = 'GET', body } = {}) => {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body == null ? {} : { 'Content-Type': 'application/json' },
      body: body == null ? undefined : JSON.stringify(body),
    })
    let data = {}
    try { data = await res.json() } catch {}
    if (!res.ok) {
      const err = new Error(data.message || `请求失败（${res.status}）`)
      err.status = res.status
      throw err
    }
    return data
  }

  const run = async(fn) => {
    try {
      await fn()
    } catch (err) {
      if (err.status == 401 && state.view != 'login') {
        state.view = 'login'
        render()
      }
      toast(err.message, true)
    }
  }

  const pad = n => String(n).padStart(2, '0')
  const formatTime = ms => {
    if (!ms) return '从未'
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }
  const formatUptime = seconds => {
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor(seconds % 86400 / 3600)
    const minutes = Math.floor(seconds % 3600 / 60)
    return (days ? `${days} 天 ` : '') + `${hours} 小时 ${minutes} 分 ${seconds % 60} 秒`
  }

  const button = (label, onClick, className = '') => el('button', { type: 'button', class: className, onClick }, label)

  // 单元格可以传字符串，也可以直接传一个 td 节点
  const table = (headers, rows) => {
    if (!rows.length) return el('div', { class: 'empty' }, '暂无数据')
    return el('table', {}, [
      el('thead', {}, el('tr', {}, headers.map(h => el('th', { text: h })))),
      el('tbody', {}, rows.map(row => el('tr', {}, row.map(value => value instanceof Node ? value : el('td', { text: String(value ?? '') }))))),
    ])
  }

  const openDialog = (title, content, onSubmit, submitLabel = '确定') => {
    const dialog = el('dialog', { class: 'dialog' }, [
      el('form', {
        onSubmit: event => {
          event.preventDefault()
          run(async() => {
            await onSubmit()
            dialog.close()
          })
        },
      }, [
        el('h2', { text: title }),
        content,
        el('div', { class: 'actions' }, [
          button('取消', () => dialog.close()),
          el('button', { type: 'submit', class: 'primary' }, submitLabel),
        ]),
      ]),
    ])
    dialog.addEventListener('close', () => dialog.remove())
    document.body.append(dialog)
    dialog.showModal()
  }

  const renderLayout = content => el('div', {}, [
    el('header', { class: 'header' }, [
      el('h1', { text: state.overview ? state.overview.server.name : '同步服务管理' }),
      el('div', { class: 'row' }, [
        button('刷新', () => run(refresh)),
        button('退出登录', () => run(async() => {
          await api('/admin/api/logout', { method: 'POST', body: {} })
          state.view = 'login'
          state.overview = null
          render()
        })),
      ]),
    ]),
    content,
  ])

  const renderLogin = () => {
    const input = el('input', { id: 'admin-password', type: 'password', placeholder: '管理密码', autocomplete: 'current-password', required: true })
    return el('form', {
      class: 'card login',
      onSubmit: event => {
        event.preventDefault()
        run(async() => {
          await api('/admin/api/login', { method: 'POST', body: { password: input.value } })
          await loadOverview()
        })
      },
    }, [
      el('h1', { text: '同步服务管理' }),
      el('label', { for: 'admin-password', text: '管理密码' }),
      input,
      el('button', { type: 'submit', class: 'primary' }, '登录'),
    ])
  }

  const loadOverview = async() => {
    state.overview = await api('/admin/api/overview')
    state.view = 'overview'
    render()
  }

  const reload = () => state.view == 'detail' ? loadDetail(state.detailName) : loadOverview()

  // 重新读取当前页面的数据，不需要刷新整个浏览器
  const refresh = async() => {
    if (state.view == 'ip') return loadIp()
    if (state.view == 'detail') {
      const songs = state.songs
      await loadDetail(state.detailName)
      if (songs) await loadSongs(songs.listId, songs.listName, songs.page)
      return
    }
    await loadOverview()
  }

  const loadIp = async() => {
    state.ip = await api('/admin/api/ip')
    state.view = 'ip'
    render()
  }

  const renderIp = () => {
    const { currentIP, blacklist, autoBlocked } = state.ip
    const input = el('input', { type: 'text', placeholder: '如 203.0.113.5' })
    return renderLayout([
      el('div', { class: 'card' }, [
        el('div', { class: 'toolbar' }, [
          el('h2', { text: `IP 黑名单（${blacklist.length}）` }),
          button('返回', () => run(loadOverview)),
        ]),
        el('p', { text: `你当前的 IP：${currentIP || '未知'}` }),
        el('p', { text: '黑名单中的 IP 无法连接同步服务，也无法访问管理后台。' }),
        el('div', { class: 'toolbar' }, [
          input,
          button('加入黑名单', () => run(async() => {
            await api('/admin/api/ip/blacklist', { method: 'POST', body: { ip: input.value } })
            await loadIp()
          })),
        ]),
        table(['IP', '操作'], blacklist.map(ip => [
          ip,
          button('移除', () => run(async() => {
            await api(`/admin/api/ip/blacklist?ip=${encodeURIComponent(ip)}`, { method: 'DELETE' })
            await loadIp()
          })),
        ])),
      ]),
      el('div', { class: 'card' }, [
        el('h2', { text: `自动封禁（${autoBlocked.length}）` }),
        el('p', { text: '同一 IP 认证失败 10 次后会被自动封禁，首次失败 2 天后自动解除。' }),
        table(['IP', '失败次数', '操作'], autoBlocked.map(item => [
          item.ip,
          String(item.count),
          button('解封', () => run(async() => {
            await api('/admin/api/ip/unblock', { method: 'POST', body: { ip: item.ip } })
            await loadIp()
          })),
        ])),
      ]),
    ])
  }

  const settingsDialog = user => {
    const maxSnapshotNum = el('input', { type: 'number', min: '1', value: user.maxSnapshotNum })
    const select = el('select', {}, [
      el('option', { value: '', selected: true, text: '默认' }),
      el('option', { value: 'top', text: '顶部（top）' }),
      el('option', { value: 'bottom', text: '底部（bottom）' }),
    ])
    select.value = user['list.addMusicLocationType']
    openDialog(`设置：${user.name}`, [
      el('label', {}, ['最大备份快照数', maxSnapshotNum]),
      el('label', {}, ['添加歌曲到列表的位置', select]),
    ], async() => {
      const max = Number(maxSnapshotNum.value)
      if (!Number.isInteger(max) || max < 1) throw new Error('最大备份快照数必须是正整数')
      await api('/admin/api/user', {
        method: 'PATCH',
        body: { name: user.name, maxSnapshotNum: max, ...(select.value ? { 'list.addMusicLocationType': select.value } : {}) },
      })
      toast('设置已保存')
      await reload()
    })
  }

  const deleteUserDialog = user => {
    const checkbox = el('input', { type: 'checkbox' })
    openDialog(`删除账号：${user.name}`, [
      el('p', { text: '删除后该账号的所有设备会立即断开，需要重新配对才能连接。' }),
      el('label', { class: 'checkbox' }, [checkbox, '同时删除这个账号的同步数据（歌单、快照、设备记录）']),
    ], async() => {
      await api(`/admin/api/user?name=${encodeURIComponent(user.name)}${checkbox.checked ? '&deleteData=true' : ''}`, { method: 'DELETE' })
      toast('账号已删除')
      await loadOverview()
    }, '删除')
  }

  const renderAddUser = () => {
    const name = el('input', { required: true, autocomplete: 'off' })
    const password = el('input', { type: 'password', required: true, autocomplete: 'new-password' })
    const maxSnapshotNum = el('input', { type: 'number', min: '1', placeholder: '默认' })
    const select = el('select', {}, [
      el('option', { value: '', text: '默认' }),
      el('option', { value: 'top', text: '顶部（top）' }),
      el('option', { value: 'bottom', text: '底部（bottom）' }),
    ])
    return el('div', { class: 'card' }, [
      el('h2', { text: '新建账号' }),
      el('form', {
        class: 'inline-form',
        onSubmit: event => {
          event.preventDefault()
          run(async() => {
            const max = Number(maxSnapshotNum.value)
            await api('/admin/api/user', {
              method: 'POST',
              body: {
                name: name.value.trim(),
                password: password.value,
                ...(maxSnapshotNum.value ? { maxSnapshotNum: max } : {}),
                ...(select.value ? { 'list.addMusicLocationType': select.value } : {}),
              },
            })
            toast('账号已创建')
            await loadOverview()
          })
        },
      }, [
        el('label', {}, ['用户名', name]),
        el('label', {}, ['连接密码', password]),
        el('label', {}, ['最大备份快照数', maxSnapshotNum]),
        el('label', {}, ['添加歌曲位置', select]),
        el('button', { type: 'submit', class: 'primary' }, '创建'),
      ]),
    ])
  }

  const renderOverview = () => {
    const { server, users } = state.overview
    const rows = users.map(user => [
      user.name,
      state.showPassword ? user.password : '••••••',
      `${user.onlineDevices} 在线 / ${user.deviceCount} 台`,
      formatTime(user.lastConnectDate),
      el('td', { class: 'actions' }, [
        button('详情', () => run(() => loadDetail(user.name)), 'link'),
        button('改密码', () => {
          const input = el('input', { type: 'password', required: true, autocomplete: 'new-password' })
          openDialog(`修改密码：${user.name}`, el('label', {}, ['新密码', input]), async() => {
            await api('/admin/api/user', { method: 'PATCH', body: { name: user.name, password: input.value } })
            toast('密码已更新')
            await reload()
          })
        }, 'link'),
        button('设置', () => settingsDialog(user), 'link'),
        button('删除', () => deleteUserDialog(user), 'link danger'),
      ]),
    ])
    return renderLayout([
      el('div', { class: 'card' }, [
        el('dl', { class: 'info-grid' }, [
          el('div', {}, [el('dt', { text: '版本' }), el('dd', { text: server.version })]),
          el('div', {}, [el('dt', { text: '已运行' }), el('dd', { text: formatUptime(server.uptime) })]),
          el('div', {}, [el('dt', { text: '启动时间' }), el('dd', { text: formatTime(server.startTime) })]),
          el('div', {}, [el('dt', { text: '账号数' }), el('dd', { text: String(users.length) })]),
          el('div', {}, [el('dt', { text: '在线设备' }), el('dd', { text: String(users.reduce((sum, user) => sum + user.onlineDevices, 0)) })]),
          el('div', {}, [el('dt', { text: 'Node' }), el('dd', { text: server.nodeVersion })]),
          el('div', {}, [el('dt', { text: '数据目录' }), el('dd', { text: server.dataPath })]),
        ]),
      ]),
      el('div', { class: 'card' }, [
        el('div', { class: 'toolbar' }, [
          el('h2', { text: `同步账号（${users.length}）` }),
          el('div', { class: 'row' }, [
            button('IP 黑名单', () => run(loadIp)),
            button(state.showPassword ? '隐藏密码' : '显示密码', () => { state.showPassword = !state.showPassword; render() }),
          ]),
        ]),
        table(['用户名', '密码', '设备', '最近连接', '操作'], rows),
      ]),
      renderAddUser(),
    ])
  }

  const loadDetail = async name => {
    state.detail = await api(`/admin/api/user?name=${encodeURIComponent(name)}`)
    state.detailName = name
    state.songs = null
    state.view = 'detail'
    render()
  }

  const loadSongs = async(listId, listName, page) => {
    const query = `name=${encodeURIComponent(state.detailName)}&listId=${encodeURIComponent(listId)}&page=${page}&limit=50`
    state.songs = { listId, listName, page, data: await api(`/admin/api/user/list?${query}`) }
    render()
  }

  const renderSongs = () => {
    const { listId, listName, page, data } = state.songs
    const totalPages = Math.max(1, Math.ceil(data.total / data.limit))
    return el('div', { class: 'card' }, [
      el('div', { class: 'row' }, [
        el('h2', { text: `${listName}（${data.total} 首）` }),
        el('div', {}, [
          el('button', { type: 'button', disabled: page <= 1, onClick: () => run(() => loadSongs(listId, listName, page - 1)) }, '上一页'),
          el('span', { class: 'muted', text: ` 第 ${page} / ${totalPages} 页 ` }),
          el('button', { type: 'button', disabled: page >= totalPages, onClick: () => run(() => loadSongs(listId, listName, page + 1)) }, '下一页'),
        ]),
      ]),
      table(['#', '歌名', '歌手', '专辑', '来源', '时长'], data.items.map((music, index) => [
        (page - 1) * data.limit + index + 1,
        music.name,
        music.singer,
        music.albumName,
        music.source,
        music.interval,
      ])),
    ])
  }

  const renderDetail = () => {
    const { user, devices, lists, snapshots, dislikeRulesCount } = state.detail
    const deviceRows = devices.map(device => [
      device.deviceName,
      device.isMobile ? '移动端' : '桌面端',
      device.online ? el('span', { class: 'badge online', text: '在线' }) : el('span', { class: 'badge', text: '离线' }),
      formatTime(device.lastConnectDate),
      el('td', { class: 'actions' }, button('移除', () => {
        openDialog(`移除设备：${device.deviceName}`, el('p', { text: '移除后这台设备需要重新配对才能连接。' }), async() => {
          await api(`/admin/api/device?name=${encodeURIComponent(user.name)}&clientId=${encodeURIComponent(device.clientId)}`, { method: 'DELETE' })
          toast('设备已移除')
          await loadDetail(user.name)
        }, '移除')
      }, 'link danger')),
    ])
    const listRows = lists.map(list => [
      list.name,
      list.count,
      el('td', { class: 'actions' }, button('查看歌曲', () => run(() => loadSongs(list.id, list.name, 1)), 'link')),
    ])
    return renderLayout([
      button('← 返回账号列表', () => run(() => loadOverview())),
      el('div', { class: 'card' }, [
        el('div', { class: 'row' }, [
          el('h2', { text: user.name }),
          el('div', {}, [
            button('改密码', () => {
              const input = el('input', { type: 'password', required: true, autocomplete: 'new-password' })
              openDialog(`修改密码：${user.name}`, el('label', {}, ['新密码', input]), async() => {
                await api('/admin/api/user', { method: 'PATCH', body: { name: user.name, password: input.value } })
                toast('密码已更新')
                await loadDetail(user.name)
              })
            }),
            ' ',
            button('设置', () => settingsDialog(user)),
            ' ',
            button('删除账号', () => deleteUserDialog(user), 'danger'),
          ]),
        ]),
        el('dl', { class: 'info-grid' }, [
          el('div', {}, [el('dt', { text: '密码' }), el('dd', { text: user.password })]),
          el('div', {}, [el('dt', { text: '最大备份快照数' }), el('dd', { text: String(user.maxSnapshotNum) })]),
          el('div', {}, [el('dt', { text: '添加歌曲位置' }), el('dd', { text: user['list.addMusicLocationType'] })]),
          el('div', {}, [el('dt', { text: '屏蔽规则数' }), el('dd', { text: String(dislikeRulesCount) })]),
          el('div', {}, [el('dt', { text: '快照数' }), el('dd', { text: String(snapshots.count) })]),
          el('div', {}, [el('dt', { text: '最近同步' }), el('dd', { text: formatTime(snapshots.latestTime) })]),
        ]),
      ]),
      el('div', { class: 'card' }, [el('h2', { text: `设备（${devices.length}）` }), table(['设备名', '类型', '状态', '最近连接', '操作'], deviceRows)]),
      el('div', { class: 'card' }, [el('h2', { text: '歌单' }), table(['歌单', '歌曲数', '操作'], listRows)]),
      state.songs ? renderSongs() : null,
      el('div', { class: 'card' }, [
        el('h2', { text: '各设备同步记录' }),
        table(['设备', '最近同步'], snapshots.clients.map(client => [client.deviceName, formatTime(client.lastSyncDate)])),
      ]),
    ].filter(Boolean))
  }

  const render = () => {
    app.replaceChildren()
    if (state.view == 'login') app.append(renderLogin())
    else if (state.view == 'overview') app.append(renderOverview())
    else if (state.view == 'ip') app.append(renderIp())
    else app.append(renderDetail())
  }

  const boot = async() => {
    const session = await api('/admin/api/session')
    if (!session.loggedIn) return render()
    await loadOverview()
  }
  run(boot)
})()
