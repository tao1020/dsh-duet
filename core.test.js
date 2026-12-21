import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, symlink, writeFile, rm } from 'node:fs/promises'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { Circuit, ResourceQueue, invalidate, newTurn, reserve, trackCall, watch } from './scheduler.js'
import { Ledger, excerpt, usageOf, timeline } from './ledger.js'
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
import { prepare, guardOperator, observe, writeTargets } from './protocol.js'
import { policy, modelFault, heartbeat } from './scheduler.js'

test('dispatch ceiling respects host and user; invalid preferences fall back', () => {
  const config = { parallel: { get: () => 7 }, strategy: { get: () => 'lean' } }
  assert.equal(policy(config, 8).limit, 7)
  assert.equal(policy(config, 8).direct, 0)
  assert.equal(policy(config, 8, 'balanced').direct, 5)
  assert.equal(policy({ strategy: { get: () => 'balanced' } }, 8, 'save').direct, 0)
  assert.equal(policy(config, 2).limit, 2)
  assert.equal(policy({}, 8).mode, 'save')
  assert.equal(policy({ parallel: { get: () => -1 } }, 8).limit, 5)
  const turn = newTurn()
  reserve(turn, {}, 'one', 1)
  assert.throws(() => reserve(turn, {}, 'two', 1), /limit 1/)
})
test('coding receives scoped writes, contradictory read-only dispatch fails before activation', () => {
  const o = {
    goal: 'edit',
    plan: 'update',
    constraints: 'local',
    scope: ['READ_ONLY'],
    acceptance: 'test',
    evidence: 'line',
  }
  for (const name of ['edit', 'write', 'bash'])
    assert.throws(() => prepare({ ...o, requiredTools: [name] }), /READ_ONLY/)
  const j = prepare({ ...o, scope: ['a.js'] })
  assert.ok(j.allowed.has('write') && j.allowed.has('edit'))
  assert.equal(guardOperator(j, { name: 'write', arguments: { file_path: 'a.js' } }), undefined)
  assert.match(guardOperator(j, { name: 'write', arguments: { file_path: 'b.js' } }), /outside scope/)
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

test('required skills block execution until actually loaded; no general command list', () => {
  const job = prepare({
    goal: 'read',
    plan: 'inspect',
    constraints: 'local',
    scope: ['a'],
    acceptance: 'check',
    evidence: 'line',
    skills: ['example'],
  })
  const cmd = { name: 'bash', arguments: { command: 'npm test' } }
  assert.match(guardOperator(job, cmd), /skills/)
  observe(job, { name: 'skill', arguments: { name: 'example' } }, { isError: false })
  assert.equal(guardOperator(job, cmd), undefined)
  assert.match(guardOperator(job, { name: 'bash', arguments: { command: 'git commit' } }), /Pilot/)
  assert.match(guardOperator(job, { name: 'bash', arguments: { command: 'git push' } }), /Pilot/)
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
test('watchdog and identical-call breaker', () => {
  const job = { started: 0, progress: 0 }
  watch(job, 180000)
  assert.ok(job.checking)
  assert.match(watch(job, 300000), /progress/)
  job.longRunning = true
  assert.equal(watch(job, 300000), undefined)
  assert.match(watch(job, 1800000), /deadline/)
  for (let i = 0; i < 4; i++) trackCall(job, { name: 'read', arguments: { file_path: 'a' } })
  assert.match(job.failure, /Repeated/)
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
  const parent = { ctx: { get: () => ({ host: () => undefined, ensure: () => root }) } }
  const ws = await workspace(parent, { scope: ['a'] }, signal)
  await preflight(ws, signal)
  const other = { ctx: { get: () => ({ host: () => undefined, ensure: () => dirname(root) }) } }
  const sub = await mkdtemp(join(root, 'child-'))
  const nested = { ctx: { get: () => ({ host: () => undefined, ensure: () => sub }) } }
  const external = await workspace(nested, { scope: ['../a', join(root, 'a')] }, signal, true)
  assert.deepEqual(external.files, [join(root, 'a')])
  assert.deepEqual(external.keys, ws.keys)
  assert.ok((await preflight(external, signal)).has(join(root, 'a')))
  await writeFile(join(root, 'a'), 'user edit')
  await assert.rejects(preflight(external, signal), /Existing changes/)
  const fromOutside = await workspace(other, { scope: [join(root, 'a')] }, signal, true)
  await assert.rejects(preflight(fromOutside, signal), /Existing changes/)
  await assert.rejects(preflight(ws, signal), /Existing changes/)
  await symlink('a', join(root, 'alias'))
  await assert.rejects(preflight({ ...ws, files: ['alias'] }, signal), /Symlink/)
  git('worktree', 'add', '--detach', 'linked', 'HEAD')
  const isolated = await workspace(parent, { scope: ['a'], worktree: join(root, 'linked') }, signal)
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

test('Full Access coding tracks extra files and both move targets; reads stay read-only', () => {
  const order = { goal: 'a', plan: 'b', scope: ['a'], constraints: 'c', acceptance: 'd', evidence: 'e' }
  const job = prepare({ ...order, requiredTools: ['apply_patch'] }, false, true)
  job.cwd = '/project'
  const edit = (file_path) => ({ name: 'edit', arguments: { file_path } })
  const patch = (header) => ({ name: 'apply_patch', arguments: { input: `*** Begin Patch\n${header}\n*** End Patch` } })
  assert.equal(guardOperator(job, edit('/project/a')), undefined)
  assert.deepEqual(writeTargets(job, edit('./src/new')), ['src/new'])
  const change = patch('*** Update File: a\n*** Move to: b\n@@\n-x\n+y\n*** Delete File: old\n*** Add File: new\n+x')
  assert.equal(guardOperator(job, change), undefined)
  assert.deepEqual(writeTargets(job, change), ['a', 'b', 'old', 'new'])
  const cmd = (workdir) => ({ name: 'bash', arguments: { command: 'pwd', workdir } })
  for (const dir of ['.', '/project', '../sibling', '/another/component'])
    assert.equal(guardOperator(job, cmd(dir)), undefined)
  const limited = { ...prepare(order), cwd: job.cwd }
  assert.equal(guardOperator(limited, cmd('.')), undefined)
  assert.ok(guardOperator(limited, cmd('/another')))
  assert.ok(guardOperator(job, { name: 'bash', arguments: { command: 'pwd', run_in_background: true } }))
  assert.deepEqual(writeTargets(job, edit('/project2/a')), ['/project2/a'])
  assert.deepEqual(writeTargets(job, edit('../x')), ['/x'])
  assert.deepEqual(writeTargets(job, patch('*** Update File: a\n*** Move to: ../out')), ['a', '/out'])
  const tree = { ...prepare({ ...order, worktree: '/project' }, false, true), cwd: job.cwd }
  assert.ok(guardOperator(tree, edit('../out')))
  assert.ok(guardOperator(tree, cmd('/other')))
  for (const bad of [edit('symlink/../x'), edit('.Git/config'), patch('*** Delete File: /tmp/x'),
    patch('*** Update File: a\n*** Move to: ../.git/out'), patch('*** Add File: a\n+x\n*** Delete File: .git/config')])
    assert.ok(guardOperator(job, bad))
  for (const restricted of [prepare(order), prepare(order, true, true), prepare({ ...order, scope: ['READ_ONLY'] }, false, true)]) {
    assert.ok(guardOperator(restricted, change))
    assert.ok(guardOperator(restricted, edit('/project/b')))
  }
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
