import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { Ledger, usageOf } from './ledger.js'
import { dashboard } from './dashboard.js'

const route = { provider: 'test', model: 'local' }
test('token sums never overflow at the event, day, model or calendar boundaries', (t) => {
  const ledger = new Ledger(), max = Number.MAX_SAFE_INTEGER
  t.after(() => ledger.close())
  const now = new Date(2025, 0, 15, 12)
  function add(id, model, values, day = 15) {
    const time = new Date(2025, 0, day, 12).getTime()
    ledger.begin(id, 's', 'Pilot', { ...route, model }, '', time)
    for (const n of values) ledger.usage(id, n)
    ledger.finish(id, 'DONE', false, time + 1)
  }
  add('a', 'daily', [max])
  add('b', 'daily', [max])
  const day = ledger.summary('day', true, now)
  assert.equal(day.totals[0].runs, 2)
  assert.ok(day.totals[0].missing > 0)
  assert.ok(Number.isSafeInteger(day.totals[0].tokens))
  add('c', 'event', [max, 1])
  assert.equal(ledger.summary().history.find((r) => r.id === 'c').missing, 1)
  add('d', 'other', [2], 14)
  add('e', 'second', [max], 14)
  const bucket = ledger.summary('day', true, now).timeline.at(-2)
  assert.ok(bucket.missing > 0 && bucket.missing <= bucket.runs)
  assert.ok(Number.isSafeInteger(bucket.Pilot))
  add('f', 'second', [1], 13)
  for (const period of ['week', 'month']) {
    const row = ledger.summary(period, false, now).totals.find((r) => r.model === 'test/second')
    assert.ok(row.missing > 0 && row.missing <= row.runs)
    assert.ok(Number.isSafeInteger(row.tokens))
  }
  // Previously persisted unsafe integers must not break either SELECT or settlement.
  ledger.db.exec(`UPDATE totals SET tokens=9223372036854775807; UPDATE detail SET tokens=9223372036854775807`)
  const legacy = ledger.summary('month', false, now)
  assert.ok(legacy.history.every((r) => r.missing && !r.tokens))
  assert.ok(legacy.totals.every((r) => r.missing && !r.tokens))
})
test('malformed or overflowing usage stays unknown; last usage chunk wins', () => {
  const type = 'assistant/attempt'
  const chunk = (inputTokens) => ({ chunk: { type: 'usage', usage: { inputTokens, outputTokens: 1 } } })
  for (const data of [null, { stream: {} }, { stream: [null, chunk(Number.MAX_SAFE_INTEGER)] }])
    assert.equal(usageOf({ type, data }), null)
  assert.equal(usageOf({ type, data: { stream: [chunk(8), null, chunk(0)] } }), 1)
})

test('recent ranges match the local calendar including ISO Monday, leap day and DST', (t) => {
  const ledger = new Ledger()
  t.after(() => ledger.close())
  for (const [period, now, start] of [
    ['week', new Date(2021, 0, 1), '2020-11-09'],
    ['month', new Date(2024, 1, 29), '2023-09-01'],
    ['day', new Date(2024, 2, 12), '2024-03-06'],
  ]) {
    const first = new Date(start + 'T00:00:00').getTime()
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
    for (const time of [first - 1, first, tomorrow - 1, tomorrow]) {
      ledger.begin(String(time), 's', 'Pilot', route, 'test', time)
      ledger.usage(String(time), 1)
      ledger.finish(String(time), 'DONE', false, time + 10)
    }
    const { timeline, totals } = ledger.summary(period, true, now)
    assert.equal(timeline[0].start, start)
    assert.equal(timeline[0].Pilot, 1)
    assert.equal(timeline.at(-1).Pilot, 1)
    assert.equal(totals.length, 2)
  }
  assert.equal(ledger.summary().totals.length, 12)
})

test('invalid ranges cannot mutate; closing targets exact inactive session/id beyond the first 20', (t) => {
  const ledger = new Ledger()
  t.after(() => ledger.close())
  const runtime = { ledger, pending: new Map(), running: new Map(), ready: () => true }
  const call = (payload) => dashboard(runtime, { operator: { get: () => route } }, payload)
  for (let i = 0; i < 22; i++) ledger.begin(String(i), 's', 'Operator', route, 'test', i)
  ledger.finish('21', 'DONE')
  const close = { action: 'close', session: 's', id: '0' }
  assert.throws(() => call({ action: 'prune', period: ['day'] }), /period/)
  assert.throws(() => call({ ...close, recent: 0 }), /range/)
  assert.throws(() => call({ ...close, session: 'other' }), /interrupted/)
  runtime.pending.set('p', { record: '0' })
  assert.throws(() => call(close), /interrupted/)
  runtime.pending.clear()
  const { history } = call(close)
  assert.equal(history.length, 22)
  assert.equal(history.find((r) => r.id === '0').status, 'CLOSED')
  assert.throws(() => call(close), /interrupted/)
})

// Run the shipped factory with synthetic hooks and a controlled transport. No browser or profile.
function panel() {
  let Dashboard, index, effect, reset, tick, locale, cleanup, deps
  const hooks = [], calls = [], document = new EventTarget()
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
    useState(initial) {
      const i = index++
      if (!(i in hooks)) hooks[i] = initial
      return [hooks[i], (value) => { hooks[i] = value }]
    },
    useRef: () => hooks[index++] ??= { current: null },
    useEffect(fn, next) {
      if (!deps || next.some((v, i) => v !== deps[i])) effect = fn
      deps = next
    },
  }
  const ctx = {
    slots: { inject(name, fn) { if (name === 'main') fn() }, register(_, component) { Dashboard = component } },
    effect: (fn) => fn(), configForms: { get() {} },
    locale: { register(_, dict) { locale = dict.en }, bind: () => (key) => locale[key] },
    on(name, fn) { assert.equal(name, 'connection/reset'); reset = fn; return () => { reset = null } },
    connection: { rpc: { call(path, method, payload, signal) {
      assert.equal(path, '/dsh-duet')
      assert.equal(method, 'api')
      const job = Promise.withResolvers()
      calls.push({ payload, signal, ...job })
      return job.promise
    } } },
  }
  const load = ({ factory }) => factory(() => react).apply(ctx)
  runInNewContext(readFileSync(new URL('./client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load } }, document, AbortController, AbortSignal,
    setInterval(fn) { tick = fn }, clearInterval() { tick = null },
  })
  function render() {
    index = 0
    const nodes = []
    function visit(node) {
      if (!node?.type) return
      if (typeof node.type === 'function') return visit(node.type(node.props))
      nodes.push(node)
      node.children.forEach(visit)
    }
    visit(Dashboard())
    if (effect) {
      cleanup?.()
      cleanup = effect()
      effect = null
    }
    return nodes
  }
  render()
  return { calls, render, cleanup: () => cleanup(), document, reset: () => reset(), tick: () => tick() }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))
const button = (nodes, text) => nodes.find((n) => n.type === 'button' && n.children.includes(text))
const bars = (nodes) => nodes.find((n) => n.props.className === 'bars').children
test('unsafe role totals do not render as exact numbers and old period responses are ignored', async (t) => {
  const p = panel(), ledger = new Ledger()
  t.after(() => { p.cleanup(); ledger.close() })
  const now = new Date(2025, 0, 15, 12)
  for (const [model, role, tokens] of [['a', 'Pilot', 1], ['b', 'Native', Number.MAX_SAFE_INTEGER], ['c', 'Native', 1]]) {
    ledger.begin(model, 's', role, { ...route, model }, '', +now)
    ledger.usage(model, tokens)
    ledger.finish(model, 'DONE', false, +now + 10)
  }
  const value = ledger.summary('day', true, now)
  const reply = { ok: true, value }
  p.calls[0].resolve(reply)
  await flush()
  assert.match(bars(p.render()).at(-1).props.title, /Tokens: Unknown.*Native subagent: .*\*/)
  const legacy = ledger.summary('day', true, now)
  Object.assign(legacy.timeline.at(-1), { Native: null, partialRoles: undefined, missing: 0 })
  p.tick()
  p.calls[1].resolve({ ok: true, value: legacy })
  await flush()
  assert.match(bars(p.render()).at(-1).props.title, /Tokens: Unknown.*Native subagent: .*\*/)
  p.tick()
  button(p.render(), 'Week').props.onClick()
  p.render()
  assert.ok(p.calls[2].signal.aborted)
  assert.equal(p.calls[3].payload.period, 'week')
  p.calls[3].reject(Error('timeout'))
  p.calls[2].resolve(reply)
  await flush()
  assert.ok(p.render().some((n) => n.children.includes('Refresh failed. Showing previous data.')))
})
test('diagnostics never clear the stale summary warning; a new summary does', async (t) => {
  const p = panel()
  t.after(p.cleanup)
  const reply = { ok: true, value: { history: [], totals: [], period: 'day' } }
  const stale = () => p.render().some((n) => n.children.includes('Refresh failed. Showing previous data.'))
  p.calls[0].resolve(reply)
  await flush()
  p.tick()
  p.calls[1].reject(Error('timeout'))
  await flush()
  assert.ok(stale())
  const check = button(p.render(), 'Read-only check').props.onClick()
  p.calls[2].resolve({ ok: true, value: { locks: [], sessions: [] } })
  await check
  assert.ok(stale())
  p.tick()
  p.calls[3].resolve(reply)
  await flush()
  assert.ok(!stale())
})
test('dashboard shows partial sums, switches metrics, navigates and narrows model and record views', async (t) => {
  const p = panel(), l = new Ledger()
  t.after(() => { p.cleanup(); l.close() })
  const now = new Date(2024, 2, 12, 12).getTime()
  for (const [role, tokens, offset] of [['Pilot', 0, 0], ['Native', 5, 0], ['Operator', 7, 86400000]]) {
    l.begin(role, 's', role, route, 'test', now - offset)
    l.usage(role, tokens)
    if (role === 'Native') l.usage(role, null)
    l.finish(role, 'DONE', false, now - offset + 2000)
  }
  assert.equal(p.calls[0].payload.recent, true)
  const value = l.summary('day', true, new Date(now))
  value.timeline.at(-1).Native = null // pre-Native host
  p.calls[0].resolve({ ok: true, value })
  await flush()
  let nodes = p.render()
  assert.match(bars(nodes).at(-1).props.title, /Tokens: 5\*.*Pilot: 0.*Native subagent: 5\*/)
  assert.ok(nodes.some((n) => n.children.includes('2.0')))
  button(nodes, 'Runs').props.onClick()
  nodes = p.render()
  assert.match(bars(nodes).at(-1).props.title, /Runs: 2.*Pilot: 1/)
  let focused
  const children = bars(nodes).map((_, i) => ({ focus() { focused = i } }))
  bars(nodes).at(-1).props.onKeyDown({ key: 'ArrowLeft', preventDefault() {}, currentTarget: { parentElement: { children } } })
  assert.equal(focused, 5)
  nodes = p.render()
  assert.equal(bars(nodes)[5].props.tabIndex, 0)
  button(nodes, 'Selected period · 2024-03-11').props.onClick()
  assert.equal(p.render().filter((n) => n.type === 'tr').length, 2)
  for (const [key, target] of [['Home', 0], ['End', 6]]) {
    bars(nodes)[5].props.onKeyDown({ key, preventDefault() {}, currentTarget: { parentElement: { children } } })
    assert.equal(focused, target)
    assert.equal(bars(p.render())[target].props.tabIndex, 0)
  }
  button(nodes, 'Incomplete usage').props.onClick()
  assert.equal(p.render().filter((n) => n.props.className === 'entry').length, 1)
  button(p.render(), 'Clear filters').props.onClick()
  assert.equal(p.render().filter((n) => n.props.className === 'entry').length, 3)
})

test('dashboard drops stale responses, stops hidden polling and clears sensitive rows on disconnect', async () => {
  const p = panel()
  const reply = { ok: true, value: { history: [], totals: [], period: 'day' } }
  p.reset()
  assert.ok(p.calls[0].signal.aborted)
  p.calls[1].resolve(reply)
  p.calls[0].resolve({ ok: false, error: { code: 'forbidden' } })
  await flush()
  assert.ok(button(p.render(), 'Refresh'))
  assert.ok(!p.render().some((n) => n.props.role === 'alert'))
  p.document.hidden = true
  p.tick()
  assert.equal(p.calls.length, 2)
  p.document.hidden = false
  p.document.dispatchEvent(new Event('visibilitychange'))
  p.tick()
  assert.equal(p.calls.length, 3)
  p.calls[2].reject(Error('timeout'))
  await flush()
  assert.ok(p.render().some((n) => n.children.includes('Refresh failed. Showing previous data.')))
  p.tick()
  p.calls[3].resolve({ ok: false, error: { code: 'forbidden' } })
  await flush()
  assert.ok(!p.render().some((n) => n.type === 'details'))
  p.tick()
  p.cleanup()
  assert.ok(p.calls[4].signal.aborted)
  p.document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(p.calls.length, 5)
})
