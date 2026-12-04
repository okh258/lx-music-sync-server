# LX Music Sync Server

LX Music 数据同步服务端。本项目目前用于收藏列表数据同步，类似桌面版的数据同步服务，只不过它现在是一个独立版的服务，可以将其部署到服务器上使用。

本项目需要有一些服务器操作经验的人使用，若遇到问题欢迎反馈。

**由于服务本身不提供 HTTPS 协议支持，若将服务部署在公网，请务必使用 Nginx 之类的服务做反向代理（SSL 证书需可信且[证书链完整](https://stackoverflow.com/a/60020493)），实现客户端到服务器之间的 HTTPS 连接。**

本分支在原版基础上增加了网页管理后台，可用于查看同步数据、管理同步账号，详见下文[管理后台](#管理后台)。


## 环境要求

- Node.js 16+

## 使用方法

### 安装 Node.js

Cent OS 可以运行以下命令安装：

```bash
sudo yum install -y gcc-c++ make
curl -sL https://rpm.nodesource.com/setup_16.x | sudo -E bash  -
sudo yum install nodejs -y
```

基于 Debian、Ubuntu 发行版的系统使用以下命令安装：

```bash
sudo apt-get install -y build-essential
curl -fsSL https://deb.nodesource.com/setup_16.x | sudo -E bash -
sudo apt-get install -y nodejs
```

安装完毕后输入以下命令，正常情况下会显示 Node.js 的版本号。

```bash
node -v
```

### 安装 PM2（非必须）

PM2 是一个 Node.js 服务管理工具，可以在服务崩溃时自动重启，更多使用方式请自行百度。

```bash
npm i -g pm2
```

*注：若安装失败，则可能需要以管理员权限安装。*

若没有安装 PM2，则后面 `pm2` 开头的命令都可以跳过。

### 安装依赖

*若安装依赖过程中出现因 `utf-8-validate` 包编译失败的错误，请尝试搜索相关错误解决。若实在无法解决，则可以编辑 `package.json` 文件删除`dependencies` 下的 `utf-8-validate` 后，重新运行 `npm ci --omit=dev` 或 `npm ci` 即可。*

如果你是在 GitHub Releases 下载的压缩包，则解压后在项目目录执行以下命令安装依赖：

```bash
npm ci --omit=dev
```

如果你是直接克隆的源码，则在本目录中运行以下命令：

```bash
npm ci
npm run build
```

### 配置 `config.js`

按照文件中的说明配置好本目录下的 `config.js` 文件

`config.js` 里的 `users` 只在服务**第一次启动**时用作初始账号，之后账号以 `data` 目录下的 `users.json` 为准，建议直接在[管理后台](#管理后台)里管理账号。

### 配置 `ecosystem.config.js` 中的 `env_production`

可以在这里配置 PM2 的启动配置，具体根据你的需求配置

### 启动服务器

```bash
npm run prd
```

若你没有安装 PM2，则可以用 `npm start` 启动。

### 查看启动日志

```bash
pm2 logs
```

若无报错相关的日志，则说明服务启动成功。

### 设置服务开机启动

***注意：该命令对 Windows 系统无效，Windows 需用批处理的方式设置。***

```bash
pm2 save
pm2 startup
```

到这里服务已搭建完成，但是为了你的数据安全，我们**强烈建议**使用 Nginx 之类的服务为同步服务添加 TLS 保护！

### 配置 Nginx

<!-- 看官网安装文档完成：<https://www.nginx.com/resources/wiki/start/topics/tutorials/install/> -->

#### 说明

代理需要配置两条规则：

1. 代理链接 URL 根路径下所有子路径的 **WebSocket** 请求到 LX Sync 服务；
2. 代理链接 URL 根路径下所有子路径的 **HTTP** 请求到 LX Sync 服务。

#### 配置

编辑 Nginx 配置文件，在 `server` 下添加代理规则，如果你当前 `server` 块下只打算配置 LX Sync 服务，那么可以使用以下配置：

```conf
map $http_upgrade $connection_upgrade{
    default upgrade;
    '' close;
}
server {
    # ...
    location / {
        proxy_set_header X-Real-IP $remote_addr;  # 该头部与config.js文件的 proxy.header 对应
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Host  $http_host;
        proxy_pass http://127.0.0.1:9527;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
    }
}
```

如果你当前 `server` 块下存在其他服务，那么可以配置路径前缀转发：

```conf
map $http_upgrade $connection_upgrade{
    default upgrade;
    '' close;
}
server {
    # ...
    location /xxx/ {
        proxy_set_header X-Real-IP $remote_addr;  # 该头部与config.js文件的 proxy.header 对应
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Host  $http_host;
        proxy_pass http://127.0.0.1:9527;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
    }
}
```

*注：上面的 `xxx` 是你想要代理的路径前缀（可以多级）。*

注意 `$remote_addr` 的转发名字与 `config.js` 中的 `proxy.header` 对应，并同时启用 `proxy.enabled`（或与环境变量的 `PROXY_HEADER` 对应），这用于校验相同 IP 多次使用错误连接码连接时的封禁。

## 管理后台

地址为 `http://<服务地址>/admin`，登录后可以：

- 查看服务信息，以及每个账号的设备（在线状态、最近连接时间）、各歌单的歌曲数（可分页查看歌曲）、快照与同步记录
- 新增、修改、删除同步账号及其连接密码，移除设备
- 查看账号连接密码的明文
- 管理 IP 黑名单，解封因认证失败次数过多被自动封禁的 IP
- 点右上角的「刷新」重新读取当前页面的数据；登录状态由管理密码签名，12 小时内有效，服务重启或运行多个实例时也不需要重新登录。修改管理密码后，已有的登录状态立即失效

### 配置管理密码

管理密码不写进 `config.js`，来源有以下两种；两者都未配置时管理后台关闭（`/admin` 返回 404），同步功能不受影响：

1. 在项目目录下新建 `config.local.js`（已被 `.gitignore` 忽略，不会提交到 Git）：

   ```js
   module.exports = {
     password: '你的管理密码',
     // 可选：初始同步账号，在数据目录里没有 users.json 时（如容器重启后）用它初始化
     users: [{ name: 'user1', password: '同步账号的连接密码' }],
   }
   ```

2. 或者设置环境变量 [`ADMIN_PASSWORD`](#可用的环境变量)，优先级高于 `config.local.js`。使用 Docker 时请用这种方式，或者自行挂载 `config.local.js`。

管理密码只在启动时读取，修改后需要重启服务；它不能在后台里修改。

### 账号的存储

同步账号统一保存在 `DATA_PATH` 下的 `users.json`，它是账号的唯一来源：

- 服务第一次启动时（`users.json` 不存在），用 `config.js` 或 `LX_USER_` 环境变量里的用户初始化并写入该文件；之后请在后台里增删改账号，`config.js` 里的 `users` 不再生效
- 修改账号的连接密码后，已配对的设备会继续连接，直到服务端丢失设备记录（见下一节），之后这些设备需要用新密码重新配对
- 删除账号会立即断开该账号的所有设备，可以选择同时删除它的同步数据

升级或迁移服务时，除了 `data` 目录，还要保留 `config.local.js`。

### 重启后自动重连

设备配对时，服务端为它生成连接密钥。密钥由账号的连接密码和设备 ID 推导得出，而不是随机生成，所以即使服务重启后 `data` 目录里的设备记录丢失，只要账号和连接密码不变，设备凭原来的凭据就能自动重新连上，不需要重新输入连接码。

- 只对账号仍然存在的设备有效。在数据不持久的部署环境里，服务重启后只有会自动初始化的账号（`config.js`、`config.local.js` 或 `LX_USER_` 环境变量里的账号）能自动重连
- 在后台移除设备后，该设备不能自动重连。移除记录只保存在内存中，服务重启后失效
- 设备记录丢失不影响重连；歌单的备份快照和同步记录在数据目录丢失后无法恢复
- 平台同时运行多个实例、各实例数据互不相通时同样有效：设备在一个实例上配对后，连到其他实例也能被识别。但歌单数据仍按实例各存一份，两台设备只有连在同一个实例上时才能互相同步

### 安全相关

- 部署在公网时请使用 HTTPS 反向代理，并设置足够强的管理密码
- 同一 IP 在 15 分钟内管理密码错误 10 次会被锁定 15 分钟
- 同一 IP 连接码或连接认证累计失败 10 次会被自动封禁，首次失败 2 天后自动解除，可在后台「IP 黑名单」里提前解封
- 黑名单保存在 `DATA_PATH` 下的 `blacklist.json`，其中的 IP 既不能连接同步服务，也不能访问管理后台；后台不允许把当前使用的 IP 加入黑名单
- 通过反向代理访问时，需要配置 `proxy.enabled` 与 `proxy.header`（或环境变量 `PROXY_HEADER`），否则服务端取到的是代理的地址，所有访客会共用同一个失败计数

## 升级新版本

若更新日志无特别说明，注意保留**你修改过**的 `config.js`、`config.local.js`、`ecosystem.config.js` 或 `Dockerfile` 之类的配置文件，以及 `data`、`logs` 目录即可，其他的都可以删除后再将新版本的文件复制进去，以下是更新日志无特别说明的更新流程：

使用在 GitHub Releases 下载的压缩包运行的服务：

1. 删除项目目录下的 `server`、`node_modules` 目录以及 `index.js`、`package.json`、`package-lock.json` 文件；
2. 将新版本的 `server` 目录以及 `index.js`、`package.json`、`package-lock.json` 文件复制进去；
3. 执行 `npm ci --omit=dev`；
4. 重启服务，执行 `pm2 restart <服务名称/ID>` 重启服务（可以先执行 `pm2 list` 查看服务 ID 或名称）。

使用源码编译运行的服务：

1. 重新下载源码或使用 Git 将代码更新到最新版本；
2. 执行 `npm ci` 与 `npm run build`；
3. 重启你的服务。

使用 `docker:` 将代码更新到最新后，再打包镜像即可。

## 从快照文件恢复数据

方式一：

使用快照文件转换工具将其转换成列表备份文件后再导入备份：https://lyswhut.github.io/lx-music-sync-snapshot-transform/

方式二：

1. 停止同步服务；
2. 修改 `data/users/<用户名>/list/snapshotInfo.json` 里面的 `latest` 为你那个备份文件的 key 名（即 `snapshot` 文件夹下去掉 `snapshot_` 前缀后的名字）；
3. 删除 `snapshotInfo.json` 文件内 `clients` 内的所有设备信息，删除后的内容类似于：`{...其他内容,"clients":{}}`；
4. 启用同步服务，连接后勾选「完全覆盖」，选择「远程覆盖本地」。

## 附录

### 可用的环境变量

| 变量名称 | 说明 |
| --- | --- |
| `PORT` | 绑定的端口号，默认为 `9527`。 |
| `BIND_IP` | 绑定的 IP 地址，默认为 `127.0.0.1`，使用 `0.0.0.0` 将接受所有 IPv4 请求，使用 `::` 将接受所有 IP 请求。 |
| `PROXY_HEADER` | 代理转发的请求头 原始 IP，如果设置，则自动启用。 |
| `CONFIG_PATH` | 配置文件路径，默认使用项目目录下的 `config.js`。 |
| `LOG_PATH` | 服务日志保存路径，默认保存在服务目录下的 `logs` 文件夹内。 |
| `DATA_PATH` | 同步数据保存路径，默认保存在服务目录下的 `data` 文件夹内。 |
| `MAX_SNAPSHOT_NUM` | 公共最大备份快照数。 |
| `SERVER_NAME` | 同步服务名称。 |
| `ADMIN_PASSWORD` | [管理后台](#管理后台)的登录密码，优先级高于 `config.local.js`，未配置时后台关闭。 |
| `LIST_ADD_MUSIC_LOCATION_TYPE` | 公共添加歌曲到我的列表时的方式，可用值为 `top` 和 `bottom`。 |
| `LX_USER_` | 以 `LX_USER_` 开头的环境变量将被识别为用户配置，可用的配置语法为：<br />1. `LX_USER_user1='xxx'`；<br />2. `LX_USER_user1='{"password":"xxx"}'`。<br />其中 `LX_USER_` 会被去掉，剩下的 `user1` 为用户名，`xxx` 为用户密码（**连接码**）。<br />配置方式 1 为简写模式，只指定用户名及密码（链接码），其他配置使用公共配置。<br />配置方式 2 为 JSON 字符串格式，配置内容参考 `config.js`，由于该方式在变量名指定了用户名，所以 JSON 里的用户名是可选的。 |

### PM2 常用命令

- 查看服务列表：`pm2 list`。
- 服务控制台的输出日志：`pm2 logs`。
- 重启服务：`pm2 restart <服务名称/ID>`。
- 停止服务：`pm2 stop <服务名称/ID>`。

### Docker

可以使用以下方式构建 docker 镜像（Dockerfile 用的是源码构建）：

```bash
docker build -t lx-music-sync-server .
```

或者使用已发布到 Docker Hub 的镜像：<https://hub.docker.com/r/lyswhut/lx-music-sync-server>

也可以看此 Issue 提供的解决方案：<https://github.com/lyswhut/lx-music-sync-server/issues/4>
