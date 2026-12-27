import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, symlink, writeFile, rm } from 'node:fs/promises'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { Circuit, ResourceQueue, invalidate, newTurn, planWave, reserve, watch } from './scheduler.js'
import { Ledger, excerpt, usageOf, timeline } from './ledger.js'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import './dashboard.test.js'

test('legacy dashboard recovers Native from the same period without double counting', () => {
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
  const load = ({ factory }) => factory(() => ({}))
  const recover = runInNewContext(source.replace('factory(require) {', 'factory(require) { return recoverNative;'),
    { window: { __ModuleLoader__: { load } } })
  const period = '2026-12-25'
  const rows = [{ period, role: 'Native', tokens: 52327337 }, { period, role: 'Native', tokens: 1 },
    { period, role: 'Pilot', tokens: 53164122 }, { period: '2026-12-24', role: 'Native', tokens: 42 }]
  const bucket = { period, Native: null, Pilot: 53164122, Operator: 1151317, runs: 52 }
  const [fixed, zero, current, absent] = recover([bucket, { ...bucket, Native: 0 },
    { ...bucket, Native: 5 }, { period }], rows)
  assert.equal(fixed.Native + fixed.Pilot + fixed.Operator, 106642777)
  assert.equal(fixed.runs, 52)
  assert.equal(zero.Native, 0)
  assert.equal(current.Native, 5)
  assert.equal(absent.Native, 52327338)
  assert.equal(bucket.Native, null)
})

test('native turns are separate, scoped to Pilot, and counted once even on replay', () => {
  const l = new Ledger()
  const now = Date.now()
  const header = { id: 'child', origin: 'subagent', parentSession: 'p' }
  const start = { type: 'turn/start', time: now, seq: 6, data: { turn: 1 } }
  const message = { type: 'assistant/message', data: {
    message: { source: { provider: 'x', model: 'flash' } }, usage: { inputTokens: 7, outputTokens: 2 },
  } }
  function replay(parent, pending) {
    const session = { header }
    for (const event of [start, message, { type: 'assistant/attempt', data: {} },
      { type: 'turn/end', time: now + 1, data: { reason: { kind: 'completed' } } }])
      l.nativeEvent(session, event, parent, pending)
  }
  replay(false, false)
  replay(true, true)
  assert.equal(l.summary().history.length, 0)
  replay(true, false)
  replay(true, false)
  for (const period of ['day', 'week', 'month']) {
    const { history, timeline } = l.summary(period)
    assert.equal(history.length, 1)
    assert.equal(history[0].model, 'x/flash')
    assert.equal(timeline.at(-1).Native, 9)
    assert.equal(timeline.at(-1).missing, 1)
    assert.equal(timeline.at(-1).Operator, 0)
  }
  l.close()
})
test('calendar series includes empty intervals, partial usage and ISO cross-year weeks', () => {
  const now = new Date(2021, 0, 1)
  const row = {
    period: '2020-W53',
    role: 'Pilot',
    tokens: 5,
    runs: 1,
    missing: 1,
    accepted: 0,
    rework: 0,
    takeovers: 0,
  }
  const series = timeline([row, row], 'week', now)
  assert.equal(series.length, 8)
  assert.equal(series.at(-1).Pilot, 10)
  assert.equal(series.at(-1).missing, 2)
  assert.equal(series.at(-2).runs, 0)
  assert.equal(timeline([], 'month', now).at(-2).period, '2020-12')
  assert.equal(timeline([], 'day', now).at(-2).period, '2020-12-31')
})
import { workspace, preflight } from './workspace.js'
import { dashboard, register } from './dashboard.js'
import { parseReportOutput, prepare, report, writeTargets } from './protocol.js'
import { policy, modelFault, heartbeat } from './scheduler.js'

test('dispatch ceiling respects host and user; invalid preferences fall back', () => {
  const config = { parallel: { get: () => 7 }, strategy: { get: () => 'lean' } }
  assert.equal(policy(config, 8).limit, 7)
  assert.equal(policy(config, 8, 'balanced').mode, 'balanced')
  assert.equal(policy(config, 2).limit, 2)
  assert.equal(policy({}, 8).mode, 'save')
  assert.equal(policy({ parallel: { get: () => -1 } }, 8).limit, 5)
  const turn = newTurn()
  reserve(turn, {}, 'one', 1)
  assert.throws(() => reserve(turn, {}, 'two', 1), /limit 1/)
})
test('tool declarations are hints for every role, not permission rules', () => {
  for (const reviewer of [false, true]) {
    const job = prepare({ goal: 'inspect', plan: 'check', constraints: 'no changes', scope: ['READ_ONLY'],
      acceptance: 'ok', evidence: 'list', requiredTools: ['bash', 'custom_plugin'], browser: ['chrome_claim'] }, reviewer)
    assert.ok(job.prompt.includes('chrome_claim'))
    assert.ok(!('allowed' in job))
  }
})

test('nested review summaries preserve findings without forwarding full logs', async () => {
  const { briefReport } = await import('./protocol.js')
  const full = { evidence: 'x'.repeat(8000), reason: 'r'.repeat(1000), finding: 'MAJOR' }
  const brief = briefReport({ ...full, independent: [full, full] })
  assert.ok(JSON.stringify(brief).length < 3200)
  assert.equal(brief.independent[0].finding, 'MAJOR')
  assert.equal(brief.independent[0].moreEvidence, true)
  assert.equal(full.evidence.length, 8000)
})
const signal = new AbortController().signal
async function temporary(t, prefix) {
  const dir = await realpath(tmpdir()),
    root = await mkdtemp(join(dir, prefix))
  t.after(async () => {
    assert.equal(await realpath(root), root)
    assert.equal(dirname(root), dir)
    assert.ok(basename(root).startsWith(prefix))
    await rm(root, { recursive: true })
  })
  return root
}

test('context-only answers do not require ceremonial tool calls', () => {
  const job = prepare({
    goal: 'read',
    plan: 'inspect',
    constraints: 'local',
    scope: ['a'],
    acceptance: 'check',
    evidence: 'line',
    skills: ['example'],
  })
  assert.match(job.prompt, /example/)
  const data = { status: 'SUBMITTED', reason: 'from context', evidence: 'provided line 1' }
  assert.equal(
    report(job, { stopReason: 'completed', output: [{ type: 'text', text: JSON.stringify(data) }] }).status,
    'SUBMITTED',
  )
})

test('report JSON is read from final assistant text, including fenced or surrounded output', () => {
  const job = prepare({
    goal: 'inspect',
    plan: 'check',
    constraints: 'no changes',
    scope: ['READ_ONLY'],
    acceptance: 'ok',
    evidence: 'list',
  })
  const data = { status: 'SUBMITTED', reason: 'checked', evidence: 'file.js:1' }
  const output = (text) => ({ stopReason: 'completed', output: [{ type: 'text', text }] })
  for (const text of [
    JSON.stringify(data),
    '```json\n' + JSON.stringify(data) + '\n```',
    'Result follows:\n' + JSON.stringify(data) + '\nDone.',
  ]) {
    assert.equal(parseReportOutput(output(text)).status, 'SUBMITTED')
    assert.equal(report(job, output(text)).status, 'SUBMITTED')
  }
  assert.equal(parseReportOutput(output('not json')), undefined)
  assert.equal(report(job, output('not json')).status, 'BLOCKED')
  assert.equal(report(job, { stopReason: 'error', output: output(JSON.stringify(data)).output }).status, 'BLOCKED')
  assert.ok(job.prompt.includes('ONLY one JSON object'))
  assert.ok(!job.prompt.includes('structured_output'))
  assert.ok(prepare({ goal: 'review', scope: ['READ_ONLY'] }, true).prompt.includes('"finding"'))
})

test('restart preserves unresolved evidence and preferences without replay', async (t) => {
  const home = await temporary(t, 'duet-ledger-')
  const a = new Ledger(home)
  a.set('test', 'off')
  a.begin('id', 'test', 'Operator', { provider: 'test', model: 'test' }, 'read', 1)
  a.report('id', 'SUBMITTED', 'line 3')
  a.close()
  const b = new Ledger(home)
  assert.equal(b.mode('test'), 'off')
  assert.equal(b.unresolved('test')[0].evidence, 'line 3')
  b.close()
})

test('dashboard: local authenticated owner only, stale updates rejected, independent session overrides', async () => {
  const ledger = new Ledger(),
    runtime = {
      ledger,
      running: new Map(),
      pending: new Map(),
      enabled: (a) => ['balanced', 'save', 'on'].includes(ledger.mode(a.id)),
      ready: () => true,
      releasePilots() {},
    }
  const config = {
    operator: { get: () => ({ provider: 'demo', model: 'model' }) },
    enabled: { get: () => true },
  }
  const req = { action: 'mode', session: 'a', previous: 'inherit', mode: 'on' }
  let handler
  const connection = {
    rpc: {
      handle(path, callback) {
        assert.equal(path, '/dsh-duet')
        handler = callback
      },
    },
  }
  register(connection, runtime, config)
  const send = (kind = 'owner') => handler('api', req, signal, { principal: { kind } })
  assert.equal((await send('guest')).error.code, 'forbidden')
  connection.allowsRemoteAuthorities = true
  assert.equal((await send()).error.code, 'forbidden')
  connection.allowsRemoteAuthorities = false
  runtime.ready = () => false
  assert.equal((await send()).error.code, 'models')
  runtime.ready = () => true
  assert.equal((await send()).value.enabled, true)
  assert.equal((await send()).error.code, 'stale')
  req.previous = 'on'
  req.action = 'stop'
  config.enabled.get = () => false
  assert.equal((await send()).value.mode, 'inherit')
  req.action = 'mode'
  req.previous = 'inherit'
  req.mode = 'balanced'
  runtime.ready = () => false
  assert.equal((await send()).error.code, 'models')
  runtime.ready = () => true
  assert.equal((await send()).value.strategy, 'balanced')
  req.previous = 'balanced'
  req.mode = 'save'
  assert.equal((await send()).value.strategy, 'save')
  assert.equal(ledger.mode('a'), 'save')
  assert.equal(dashboard(runtime, config, { action: 'status', session: 'b' }).enabled, false)
  req.action = 'stop'
  req.previous = 'save'
  assert.equal((await send()).value.enabled, false)
  ledger.close()
})

test('FIFO for conflicting resources only, cancellation and timeout do not evict holder', async () => {
  const queue = new ResourceQueue(),
    abort = new AbortController()
  const release = await queue.acquire('one', ['file', 'port'], signal)
  const blocked = queue.acquire('two', ['port'], abort.signal)
  const other = await queue.acquire('other', ['unrelated'], signal)
  assert.deepEqual(queue.snapshot().at(-1).blockers, ['one'])
  abort.abort()
  await assert.rejects(blocked, /abort/i)
  await assert.rejects(queue.acquire('waiting', ['file'], signal, 5), /timed out/)
  assert.equal(queue.snapshot().length, 2)
  other()
  release()
  release()
  assert.deepEqual(queue.snapshot(), [])
})
test('5 per turn, dependency gate and transitive version invalidation', () => {
  const t = newTurn()
  for (let i = 0; i < 5; i++) reserve(t, {}, String(i))
  assert.throws(() => reserve(t, {}, '6'), /limit/)
  assert.ok(reserve(newTurn(), {}, '6'))
  const a = t.active.get('0')
  t.active.delete('0')
  t.history.set('0', a)
  assert.throws(() => reserve(t, { dependsOn: ['0'] }, 'x'), /dependency/)
  a.decision = 'ACCEPT'
  const b = reserve(t, { dependsOn: ['0'] }, 'b')
  assert.equal(invalidate(t, '0', 2).size, 2)
  assert.equal(b.stop.signal.aborted, true)
  assert.equal(t.active.get('1').stop.signal.aborted, false)
})
test('cancelled plan nodes block descendants without replay or deadlock', () => {
  const t = newTurn()
  const root = { key: 'a', goal: 'check a' }
  const tasks = [{ key: 'c', goal: 'check c', after: ['b'] }, { key: 'b', goal: 'check b', after: ['a'] }, root]
  const [{ node }] = planWave(t, tasks).ready
  reserve(t, { taskKey: 'a', scope: ['READ_ONLY'] }, 'order', 1, node)
  assert.deepEqual(planWave(t, []).waiting, ['b', 'c'])
  t.active.delete('order')
  assert.deepEqual(planWave(t, []), { ready: [], waiting: [], blocked: ['a', 'b', 'c'] })
  assert.equal(planWave(t, [{ ...root, key: 'fresh' }]).ready.length, 1)
  assert.throws(() => planWave(t, Array(13).fill(root)), /large/)
})
test('transient retry budget, no replay after effects, quota not retried', async () => {
  let now = 0,
    tries = 0
  const circuit = new Circuit(
    async (n) => {
      now += n
    },
    () => now,
  )
  const fail = async () => {
    tries++
    throw Error('502')
  }
  await circuit.run('p', {}, signal, fail)
  assert.equal(tries, 3)
  assert.equal(now, 3000)
  await circuit.run('p', { effects: true }, signal, fail)
  assert.equal(tries, 4)
  await circuit.run('other', {}, signal, async () => {
    tries++
    throw Error('429 quota exhausted')
  })
  assert.equal(tries, 5)
})
test('watchdog tracks inactivity and deadline', () => {
  const job = { started: 0, progress: 0 }
  watch(job, 180000)
  assert.ok(job.checking)
  assert.match(watch(job, 300000), /progress/)
  job.longRunning = true
  assert.equal(watch(job, 300000), undefined)
  assert.match(watch(job, 1800000), /deadline/)
})
test('unknown usage is not zero, retention preserves totals and unfinished work', () => {
  const l = new Ledger(),
    model = { provider: 'a', model: 'b' }
  l.set('a', 'off')
  assert.equal(l.mode('a'), 'off')
  assert.equal(l.mode('b'), 'inherit')
  l.begin('1', 'a', 'Pilot', model, 'example', 10)
  l.begin('2', 'b', 'Reviewer', model, 'unfinished', 10)
  l.usage(
    '1',
    usageOf({
      type: 'assistant/message',
      data: { usage: { inputTokens: 10, cacheReadTokens: 5, outputTokens: 3, reasoningTokens: 2 } },
    }),
  )
  l.finish('1', 'ACCEPT', false, 20)
  l.finish('1', 'ACCEPT', false, 21)
  l.prune(30)
  for (const period of ['day', 'week', 'month']) {
    const s = l.summary(period)
    assert.equal(s.totals[0].tokens, 18)
    assert.equal(s.totals[0].runs, 1)
    assert.equal(s.history.length, 1)
  }
  assert.equal(l.unresolved('b').length, 1)
  assert.equal(l.summary().history[0].tokens, null)
  assert.ok(!excerpt('token=abcdef').includes('abcdef'))
  l.close()
})
function localParent(path) {
  const wd = { host: () => undefined, get: () => path, ensure: () => path }
  return { ctx: { get: () => wd } }
}
test('never inherit history implicitly or fall back to another workspace', async () => {
  assert.equal(prepare({ goal: 'inspect', history: 'false' }).history, false)
  await assert.rejects(workspace({ ctx: { get: () => undefined } }, {}, signal), /unavailable/)
  await assert.rejects(workspace(localParent('relative'), {}, signal), /invalid/)
  const parent = localParent('/original/child')
  const wd = parent.ctx.get()
  wd.ensure = () => '/original'
  await assert.rejects(workspace(parent, {}, signal), /recovered/)
  wd.host = () => ({ id: 'remote' })
  await assert.rejects(workspace(parent, {}, signal), /remote/)
})
test('temporary real Git checkout: sibling worktree, target collisions and symlink protection', async (t) => {
  const root = await temporary(t, 'duet-test-')
  function git(...args) {
    execFileSync(
      'git',
      [
        '-C',
        root,
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        ...args,
      ],
      { stdio: 'pipe' },
    )
  }
  git('init')
  await writeFile(join(root, 'a'), 'original')
  git('add', 'a')
  git('commit', '-m', 'test')
  const parent = localParent(root)
  const ws = await workspace(parent, { scope: ['a'] }, signal)
  await preflight(ws, signal)
  const other = localParent(dirname(root))
  const sub = await mkdtemp(join(root, 'child-'))
  const nested = localParent(sub)
  const external = await workspace(nested, { scope: ['../a', join(root, 'a')] }, signal)
  assert.equal(external.cwd, sub)
  assert.deepEqual(external.files, [join(root, 'a')])
  assert.deepEqual(external.keys, ws.keys)
  assert.equal((await preflight(external, signal)).size, 0)
  await writeFile(join(root, 'a'), 'user edit')
  assert.equal((await preflight(external, signal)).size, 0)
  const fromOutside = await workspace(other, { scope: [join(root, 'a')] }, signal)
  await assert.rejects(preflight(fromOutside, signal), /Existing changes/)
  await assert.rejects(preflight(ws, signal), /Existing changes/)
  await symlink('a', join(root, 'alias'))
  await assert.rejects(preflight({ ...ws, files: ['alias'] }, signal), /Symlink/)
  git('worktree', 'add', '--detach', 'linked', 'HEAD')
  const isolated = await workspace(parent, { scope: ['a'], worktree: join(root, 'linked') }, signal)
  await symlink('linked', join(root, 'indirect'))
  await assert.rejects(preflight({ ...isolated, cwd: join(root, 'indirect') }, signal), /redirected/)
  for (const path of ['indirect', 'missing', 'child/../linked'])
    await assert.rejects(workspace(parent, { worktree: `${root}/${path}` }, signal), /not registered/)
  assert.equal(isolated.repo, ws.repo)
  await preflight(isolated, signal)
  await assert.rejects(workspace(parent, { scope: ['a'], worktree: root }, signal), /separate/)
})

test('model outages, blocked permissions and configurable progress window', () => {
  for (const m of [
    'quota exceeded',
    '余额不足',
    'HTTP 402',
    'ECONNRESET',
    '503',
    'rate_limit',
    'model not found',
    'fetch failed',
    'timed out',
  ])
    assert.ok(modelFault(m), m)
  for (const m of ['permission denied', 'sandbox timeout', 'cancelled', 'refusal', 'malformed report'])
    assert.equal(modelFault(m), undefined)
  const job = { started: 0, progress: 0, idleMs: 10000 }
  heartbeat(job, 9000)
  assert.equal(watch(job, 10000), undefined)
  assert.match(watch(job, 19000), /timeout/)
})
test('a failover keeps separate model usage and original review id', () => {
  const l = new Ledger()
  l.begin('id', 's', 'Operator', { provider: 'old', model: 'a' }, 'task')
  l.usage('id', 2)
  l.switchRoute('id', { provider: 'new', model: 'b' }, 'quota')
  l.usage('id', 3)
  l.finish('id', 'ACCEPT')
  const rows = l.summary('day').history
  assert.equal(rows.length, 2)
  assert.equal(rows.find((r) => r.id === 'id').tokens, 3)
  assert.equal(rows.find((r) => r.status === 'FAILOVER').tokens, 2)
  l.close()
})

test('track both move targets independent of host preset', () => {
  const order = { goal: 'a', plan: 'b', scope: ['a'], constraints: 'c', acceptance: 'd', evidence: 'e' }
  const job = prepare({ ...order, requiredTools: ['apply_patch'] })
  job.cwd = '/project'
  const edit = (file_path) => ({ name: 'edit', arguments: { file_path } })
  const patch = (header) => ({ name: 'apply_patch', arguments: { input: `*** Begin Patch\n${header}\n*** End Patch` } })
  assert.deepEqual(writeTargets(job, edit('./src/new')), ['src/new'])
  const change = patch('*** Update File: a\n*** Move to: b\n@@\n-x\n+y\n*** Delete File: old\n*** Add File: new\n+x')
  assert.deepEqual(writeTargets(job, change), ['a', 'b', 'old', 'new'])
  assert.deepEqual(writeTargets(job, edit('/project2/a')), ['/project2/a'])
  assert.deepEqual(writeTargets(job, edit('../x')), ['/x'])
  assert.deepEqual(writeTargets(job, patch('*** Update File: a\n*** Move to: ../out')), ['a', '/out'])
  assert.throws(() => writeTargets(job, edit('.Git/config')), /protected/)
})

test('extra file reservation refuses active conflict and releases with its owner', async () => {
  const queue = new ResourceQueue(), signal = new AbortController().signal
  const a = await queue.acquire('a', ['first'], signal)
  const b = await queue.acquire('b', ['second'], signal)
  queue.extend('a', ['extra'])
  assert.throws(() => queue.extend('b', ['extra']), /reserved/)
  a()
  queue.extend('b', ['extra'])
  b()
  assert.equal(queue.snapshot().length, 0)
})
