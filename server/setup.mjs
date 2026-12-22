import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

const env = 'SITEAGENT_ADMIN_TOKEN=' + randomUUID() + '\nSITEAGENT_READ_TOKEN=' + randomUUID() + '\n'
const zh = (process.env.SITEAGENT_LANGUAGE || Intl.DateTimeFormat().resolvedOptions().locale).startsWith('zh')
try {
  await writeFile('.env', env, { flag: 'wx', mode: 0o600 })
  console.log(
    zh
      ? '已生成 .env。管理员使用 ADMIN_TOKEN，插件使用 READ_TOKEN。运行 npm start 启动配置中心。'
      : 'Created .env. Keep the admin and read tokens separate. Run npm start to launch the configuration center.',
  )
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.error(zh ? '.env 已存在，未更改。' : 'Existing .env left unchanged.')
  process.exitCode = 1
}
