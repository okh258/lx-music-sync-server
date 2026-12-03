// tsc 不会复制静态文件，构建时把管理后台的静态资源复制到输出目录
const fs = require('node:fs')
const path = require('node:path')

fs.cpSync(
  path.join(__dirname, '../src/admin/static'),
  path.join(__dirname, '../server/admin/static'),
  { recursive: true },
)
