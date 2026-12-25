import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { DatabaseSync } from 'node:sqlite'
import { refresh, sites } from './worker.mjs'

test('discovers tqm rows, isolates errors and preserves site units', async () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE providers(name, settings_config, sort_index)')
  const insert = db.prepare('INSERT INTO providers VALUES(?, ?, ?)')
  const names = ['78code', 'ikun', 'third', 'offline', 'bad', 'plain', 'auth', 'tls', 'other']
  names.forEach((name, i) => insert.run(name, JSON.stringify({ env: {
    ANTHROPIC_BASE_URL: 'https://' + name + '.invalid',
    TQM_USER_ID: '1', TQM_TOKEN: 'fake-' + name,
    TQM_PROVIDER: name === 'other' ? 'sub2api' : 'newapi'
  }}), i))
  insert.run('broken', '{', 8)
  insert.run('unrelated', '{"env":{"TQM_USER_ID":"1"}}', 9)
  const accounts = sites(db)
  db.close()
  assert.equal(accounts.length, 8)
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
    const worker = await mountWorker({ default: orca => refresh(orca, () => accounts) }, { host })
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
    const rows = host.callsOf('statusBar.update')
    assert.equal(requests.length, 16)
    assert.deepEqual(rows.filter(r => r.visible).map(r => r.text), [
      '78code 70.00 CNY', 'ikun 0.00 USD', 'third 30.00 点', 'offline 不可用',
      'bad 不可用', 'plain 1000 quota', 'auth 认证失败', 'tls 证书异常'
    ])
    assert.equal(rows.length, 8)
    assert(!JSON.stringify(rows).match(/fake-|sensitive/))
  } finally {
    globalThis.fetch = original
  }
})

test('invalid settings are never sent, and removed sites disappear', async () => {
  const calls = []
  const orca = { host: { call: (_, params) => calls.push(params) } }
  const invalid = { base: 'http://insecure.invalid', uid: '1', token: 'private', name: 'private' }
  await refresh(orca, () => [invalid, { ...invalid, base: 'https://host.invalid', token: '' }])
  assert.equal(calls[0].text, '站点1 不可用')
  assert.equal(calls[1].visible, true)
  calls.length = 0
  await refresh(orca, () => [])
  assert.equal(calls[0].text, '未配置 tqm 站点')
  assert(calls.slice(1).every(row => !row.visible))
})
