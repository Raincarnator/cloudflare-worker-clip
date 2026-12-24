// Keep secrets off the command line, out of source control, and out of stdout.
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../worker/', import.meta.url))
const vars = parseEnv(readFileSync(new URL('../worker/.dev.vars', import.meta.url), 'utf8'))
const keys = ['TURN_KEY_ID', 'TURN_API_TOKEN', 'TURN_ANALYTICS_TOKEN', 'TURN_ACCESS_CODE']
const missing = keys.filter(k => !vars[k]?.trim())
if (missing.length) throw Error('请填写 worker/.dev.vars 中的 ' + missing.join(', '))
if (vars.TURN_ACCESS_CODE.length < 16 || vars.TURN_ACCESS_CODE.length > 256)
  throw Error('中继访问码长度应为 16 至 256 个字符')
if (new Set(keys.map(k => vars[k])).size !== keys.length)
  throw Error('各项密钥必须独立设置')
const secrets = Object.fromEntries(keys.map(k => [k, vars[k]]))
if (vars.TURN_ACCOUNT_ID) secrets.TURN_ACCOUNT_ID = vars.TURN_ACCOUNT_ID
const result = spawnSync('wrangler secret bulk', {
  cwd, shell: true, input: JSON.stringify(secrets), stdio: ['pipe', 'inherit', 'inherit'],
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
