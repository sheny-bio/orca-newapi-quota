import { assert, mockHost, mountWorker, test } from 'orca/testing'
import activate, { deactivate, refresh } from './worker.mjs'

test('reads all New API groups and isolates credentials, errors and units', async () => {
  const names = ['78code', 'ikun', 'third', 'offline', 'bad', 'plain', 'auth', 'tls', 'other']
  const toml = '\uFEFF[unrelated]\nANTHROPIC_API_KEY = "unused"\n' + names.map(name => `
["${name}.profile"]
TQM_ACCOUNT_NAME = '${name}'
ANTHROPIC_BASE_URL = "https://${name}.invalid/" # base
TQM_USER_ID = ${name === 'ikun' ? 1 : '"1"'}
TQM_TOKEN = 'fake-${name}'
TQM_PROVIDER = "${name === 'other' ? 'sub2api' : ' NewAPI '}"
`).join('\n')
  const original = globalThis.fetch
  const requests = []
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input))
    const name = url.hostname.split('.')[0]
    const headers = new Headers(options?.headers)
    const user = url.pathname === '/api/user/self'
    if (options?.redirect !== 'error' || (options.method ?? 'GET') !== 'GET' ||
        (!user && url.pathname !== '/api/status') ||
        headers.get('authorization') !== (user ? 'Bearer fake-' + name : null) ||
        headers.get('new-api-user') !== (user ? '1' : null)) throw new Error()
    requests.push(name)
    if (name === 'offline') throw new Error('sensitive response')
    if (name === 'auth') return Response.json({ success: false, message: 'invalid token: sensitive' })
    if (name === 'tls') throw new Error('sensitive', { cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } })
    if (name === 'bad') return Response.json({ success: false, data: { id: 1, quota: 0 } })
    const type = { '78code': 'CNY', ikun: 'USD', third: 'CUSTOM' }[name]
    const data = user ? { id: 1, quota: name === 'ikun' ? 0 : 1000 } : {
      quota_per_unit: 100, quota_display_type: type, usd_exchange_rate: 7,
      custom_currency_symbol: '点', custom_currency_exchange_rate: 3
    }
    return Response.json({ success: true, data })
  }
  try {
    const host = mockHost({ results: { 'statusBar.update': { ok: true } } })
    const worker = await mountWorker({ default: orca => refresh(orca, () => toml) }, { host })
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
    const rows = host.callsOf('statusBar.update')
    assert.equal(requests.length, 16)
    assert.deepEqual(rows.filter(r => r.visible).map(r => r.text), [
      '78code ¥70.00', 'ikun 0.00 USD', 'third 30.00 点', 'offline 不可用',
      'bad 不可用', 'plain 1000 quota', 'auth 认证失败', 'tls 证书异常'
    ])
    assert.equal(rows.length, 8)
    assert.deepEqual(rows.map(r => r.tone), [
      'accent', 'accent', 'accent', 'danger', 'danger', 'accent', 'danger', 'danger'
    ])
    assert.equal(rows[7].icon, 'globe')
    assert(!JSON.stringify(rows).match(/fake-|sensitive/))
  } finally {
    globalThis.fetch = original
  }
})

test('never combines incomplete profiles or sends credentials to insecure URLs', async () => {
  const calls = []
  const original = globalThis.fetch
  let requested = false
  globalThis.fetch = () => { requested = true; throw new Error() }
  try {
    await refresh({ host: { call: (_, params) => calls.push(params) } }, () => `
[private]
ANTHROPIC_BASE_URL = "http://insecure.invalid"
TQM_USER_ID = "1"
TQM_TOKEN = "private"
[one]
ANTHROPIC_BASE_URL = "https://one.invalid"
TQM_USER_ID = "1"
[two]
TQM_TOKEN = "private"
[three]
ANTHROPIC_BASE_URL = "https://three.invalid"
TQM_USER_ID = nan
TQM_TOKEN = "private"
`)
    assert.equal(requested, false)
    assert.deepEqual(calls.filter(r => r.visible && r.icon !== 'refresh').map(r => r.text),
      ['站点1 不可用', 'one 不可用', 'two 不可用', 'three 不可用'])
  } finally {
    globalThis.fetch = original
  }
})

test('refresh shares pending work, re-reads groups and reuses the eighth slot', async () => {
  const original = globalThis.fetch
  const host = mockHost({ results: { 'statusBar.update': { ok: true } } })
  let count = 5
  let reads = 0
  const read = () => {
    reads++
    return Array.from({ length: count }, (_, i) => `
[s${i}]
ANTHROPIC_BASE_URL = "https://s${i}.invalid"
TQM_USER_ID = 1
TQM_TOKEN = "fake"`).join('\n')
  }
  let release
  const pending = new Promise(resolve => { release = resolve })
  globalThis.fetch = async input => {
    await pending
    const i = Number(new URL(input).hostname.split('.')[0].slice(1))
    const data = input.endsWith('/self') ? { id: 1, quota: [239340, 49990, 50000, 5, 49999][i] ?? 0 } : {
      quota_display_type: i === 3 ? 'TOKENS' : 'CNY', quota_per_unit: 1000, usd_exchange_rate: 1
    }
    return Response.json({ success: true, data })
  }
  let worker
  try {
    worker = await mountWorker({ default: orca => activate(orca, read), deactivate },
      { host, commands: ['refresh'] })
    const clicks = [worker.command('refresh'), worker.command('refresh')]
    release()
    await Promise.all(clicks)
    assert.equal(reads, 1)
    const rows = host.callsOf('statusBar.update')
    assert.equal(rows.length, 8)
    assert.deepEqual(rows.filter(r => r.visible).map(r => [r.text, r.tone]), [
      ['s0 ¥239.34', 'accent'], ['⚠ s1 ¥49.99', 'warning'], ['s2 ¥50.00', 'accent'],
      ['s3 5 tokens', 'accent'], ['⚠ s4 ¥50.00', 'warning'], ['', 'neutral']
    ])
    assert.equal(rows[7].icon, 'refresh')
    for (const [size, icon, text] of [[8, 'globe', '⚠ s7 ¥0.00'], [9, 'layers', '⚠ 另 2 站'],
      [40, 'layers', '⚠ 另 33 站'], [1, 'refresh', '']]) {
      count = size
      await worker.command('refresh')
      const last = host.callsOf('statusBar.update').at(-1)
      assert.equal(last.icon, icon)
      assert.equal(last.text, text)
      assert(last.tooltip.includes('点击刷新全部') && last.tooltip.length <= 256)
      if (size === 9) assert(last.tooltip.includes('⚠ s7 ¥0.00 · ⚠ s8 ¥0.00'))
    }
    assert.equal(reads, 5)
    assert.deepEqual(worker.refusals, [])
  } finally {
    release()
    globalThis.fetch = original
    await worker?.deactivate()
  }
})

test('re-reads edits, clears stale balances and recovers after missing or malformed TOML', async () => {
  const items = new Map()
  const orca = { host: { call: (_, row) => items.set(row.id, row) } }
  const original = globalThis.fetch
  globalThis.fetch = async () => Response.json({ success: true, data: { id: 1, quota: 37 } })
  let file = `["测试"]
ANTHROPIC_BASE_URL = "https://test.invalid"
TQM_USER_ID = "1"
TQM_TOKEN = 'example#value'
[other]
TQM_USER_ID = "2"`
  const read = () => {
    if (file === null) throw Object.assign(new Error('sensitive'), { code: 'ENOENT' })
    return file
  }
  try {
    for (const [source, text] of [
      [file, '测试 37 quota'], [null, '找不到 cc-switch.toml'],
      ['[bad\nTQM_TOKEN = "sensitive"', 'TOML 格式错误'], ['', '未配置 New API 站点'],
      [file.split('[other]')[0].replace('测试', '新站'), '新站 37 quota']
    ]) {
      file = source
      await refresh(orca, read)
      assert.equal(items.get('site1').text, text)
      assert.equal(items.get('site2').visible, text === '测试 37 quota')
      assert(!JSON.stringify([...items]).match(/sensitive|example/))
    }
  } finally {
    globalThis.fetch = original
  }
})
