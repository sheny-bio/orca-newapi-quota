import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const config = join(homedir(), '.claude', 'cc-switch.toml')

function sites(input) {
  const python = process.platform === 'win32' ? 'python.exe' : 'python3'
  const result = spawnSync(python, ['-I', '-S', '-B', 'groups.py'], {
    cwd: new URL('.', import.meta.url), windowsHide: true, timeout: 5000,
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore']
  })
  if (result.status === 65) throw new SyntaxError()
  if (result.status !== 0) throw new Error()
  return JSON.parse(result.stdout)
}

function balance(quota, status) {
  const raw = { text: quota + ' quota' }
  const { quota_display_type: type, quota_per_unit: scale } = status
  if (type === 'TOKENS') return { text: quota + ' tokens' }
  if (!(Number.isFinite(scale) && scale > 0)) return raw

  let unit = type
  let rate = 1
  if (type === 'CNY') rate = status.usd_exchange_rate
  else if (type === 'CUSTOM') {
    unit = status.custom_currency_symbol
    rate = status.custom_currency_exchange_rate
    if (typeof unit !== 'string' || unit.length > 8 || !/^[\p{L}\p{Sc}]+$/u.test(unit)) return raw
  } else if (type !== 'USD') return raw

  if (!(Number.isFinite(rate) && rate > 0)) return raw
  const amount = quota / scale * rate
  if (!Number.isFinite(amount) || (quota !== 0 && !amount)) return raw
  if (type === 'CNY') return { text: '¥' + amount.toFixed(2), low: amount < 50 }
  const value = amount && Math.abs(amount) < 0.01 ? Number(amount.toPrecision(3)) : amount.toFixed(2)
  return { text: value + ' ' + unit }
}

class AuthError extends Error {}

async function query({ base, uid, token }) {
  if (typeof base !== 'string' || !/^https:\/\//i.test(base) || /[\s\\]/.test(base)) throw new Error()
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !(typeof uid === 'string' || Number.isSafeInteger(uid)) || !/^[1-9]\d*$/.test(uid) ||
      typeof token !== 'string' || !token.trim()) throw new Error()

  const signal = AbortSignal.timeout(10000)
  async function get(path, headers) {
    const res = await fetch(url.href.replace(/\/+$/, '') + path, { headers, signal, redirect: 'error' })
    if (res.status === 401 || res.status === 403) throw new AuthError()
    if (!res.ok) throw new Error()
    const body = await res.json()
    if (body?.success === false && /token|令牌|auth|认证|登录|凭证/i.test(body.message)) throw new AuthError()
    if (body?.success !== true || !body.data) throw new Error()
    return body.data
  }
  // Finish both requests before letting a new refresh start, even on an auth error.
  const [account, status] = await Promise.allSettled([
    get('/api/user/self', { Authorization: 'Bearer ' + token.trim(), 'New-Api-User': String(uid) }),
    get('/api/status')
  ])
  if (account.status === 'rejected') throw account.reason
  const user = account.value
  if (!Number.isSafeInteger(user.quota) || String(user.id) !== String(uid)) throw new Error()
  return balance(user.quota, status.value ?? {})
}

export async function refresh(orca, read = () => readFileSync(config)) {
  let accounts = []
  let message = '未配置 New API 站点'
  try {
    accounts = sites(read())
  } catch (error) {
    message = error.code === 'ENOENT' ? '找不到 cc-switch.toml'
      : error instanceof SyntaxError ? 'TOML 格式错误'
      : error.code ? '无法读取 cc-switch.toml' : '请检查 Python 3.11+'
  }
  const rows = await Promise.all(accounts.map(async (site, index) => {
    const token = typeof site.token === 'string' && site.token.trim()
    const name = [site.label, site.name].find(s => typeof s === 'string' && s.length <= 24 &&
      /^[\p{L}\p{N} ._()-]+$/u.test(s) && s.trim() && !(token && s.includes(token)))
      ?.trim() || '站点' + (index + 1)
    try {
      const { text, low } = await query(site)
      return { text: (low ? '⚠ ' : '') + name + ' ' + text, tone: low ? 'warning' : 'accent' }
    } catch (error) {
      const reason = error instanceof AuthError ? '认证失败'
        : /CERT|SELF_SIGNED/.test(error?.cause?.code) ? '证书异常' : '不可用'
      return { text: name + ' ' + reason, tone: 'danger' }
    }
  }))
  if (!rows.length) rows.push({ text: message, tone: 'danger' })
  // Orca retains omitted icons, so always replace the refresh icon when slot 8 is reused.
  if (rows.length > 8) {
    const rest = rows.splice(7)
    const low = rest.some(r => r.tone === 'warning')
    rows.push({
      text: (low ? '⚠ ' : '') + '另 ' + rest.length + ' 站', icon: 'layers',
      tone: low ? 'warning' : rest.some(r => r.tone === 'danger') ? 'danger' : 'accent',
      tooltip: rest.map(r => r.text).join(' · ')
    })
  } else if (rows.length === 8) {
    rows[7].icon = 'globe'
  } else {
    rows[7] = { text: '', icon: 'refresh', tone: 'neutral' }
  }
  await Promise.all(Array.from({ length: 8 }, (_, i) => {
    const row = rows[i]
    const hint = row?.tone === 'warning' ? '低于 ¥50 · 点击刷新全部' : '点击刷新全部'
    const tooltip = row?.text ? hint + ' · ' + (row.tooltip ?? row.text) : hint
    return orca.host.call('statusBar.update', {
      id: 'site' + (i + 1), visible: !!row,
      ...(row && { ...row, tooltip: tooltip.length > 256 ? tooltip.slice(0, 255) + '…' : tooltip })
    })
  }))
}

let timer
export default function activate(orca, read) {
  let running
  const update = () => running ??= refresh(orca, read)
    .catch(() => console.warn('余额状态栏刷新失败'))
    .finally(() => { running = undefined })
  orca.commands.register('refresh', update)
  timer = setInterval(update, 5 * 60 * 1000)
  void update()
}

export function deactivate() {
  clearInterval(timer)
}
