const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { join } = require('node:path')
if (!process.versions.electron && process.env.DSH_NODE_EXECUTABLE) {
  const run = spawnSync(process.env.DSH_NODE_EXECUTABLE, [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
    timeout: 15000,
  })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}
const host = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
delete process.env.DSH_PROFILE_DIR
const { Context } = host('@deepseek-ai/cordis')
const { createScope, scopeTarget } = host('@deepseek-ai/dsh-scope')
const { defineTool } = host('@deepseek-ai/dsh-tools')
const duet = host(join(__dirname, 'index.js'))
const pilot = { provider: 'first', model: 'planner', reasoningEffort: 'high' }
const operator = { provider: 'second', model: 'flash' }
const label = 'duet_delegate'
const review = 'duet_review'
const takeover = 'duet_takeover'
const why = { reason: 'Operator unavailable' }
const work = {
  goal: 'Read entry',
  plan: 'Use read on index.js',
  scope: ['READ_ONLY'],
  constraints: 'No edits',
  acceptance: 'Return exact text',
  evidence: 'First line',
}
const submitted = { status: 'SUBMITTED', reason: 'Read entry', evidence: 'index.js:1 checked' }
const resultOutput = (data) => ({
  stopReason: 'completed',
  output: data === undefined ? [] : [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }],
})
const complete = (data) => ({
  result: Promise.resolve(resultOutput(data)),
})
const text = (result) => result.content[0].text
function unpack(result) {
  assert.equal(result.isError, false, JSON.stringify(result).slice(0, 500))
  return JSON.parse(text(result).split('\n')[1])
}
const verdict = (r, decision = 'ACCEPT') => ({
  orderId: r.orderId,
  decision,
  quote: r.evidence.slice(0, 60),
  assessment: 'Compared line and expected text',
})

async function test() {
  const c = new Context()
  const provide = (key, value) => {
    c.provide(key)
    c.set(key, value)
  }
  let offer
  provide('systemPrompt', {
    tools(fn) {
      offer = fn
    },
  })
  provide('settings', {
    configure() {
      return () => {}
    },
  })
  let preset = 'auto'
  provide('permissionPresets', { current: () => { throw Error('Duet must not inspect host permissions') } })
  provide('jobs', {
    get: (id, owner) => ({ owner }),
    kill: () => 'requested',
    wait: async () => ({ status: 'killed' }),
  })
  let launch
  let forkAvailable = false
  let directory = () => __dirname
  provide('workingDirectory', { host: () => null, get: () => directory(), ensure: async () => directory() })
  provide('subagents', { resolveMaxDepth: () => 1, startActivation: (spec) => launch(spec),
    getProvider: name => name === 'fork' && forkAvailable ? { inheritsParentContext: true } : undefined })
  await c.plugin(host('@deepseek-ai/dsh-tools').default)
  await c.plugin(host('@deepseek-ai/dsh-tool-registry-native'))
  let runs = 0
  const read = (name) =>
    defineTool({
      name,
      description: 'Inspection',
      parameters: {},
      host: 'independent',
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      async execute() {
        runs++
        return 'checked'
      },
    })
  c.tools.register(read('read'))
  c.tools.register(read('subagent'))
  function agent(id, depth = 0) {
    let route = depth ? operator : pilot
    const a = {
      id,
      options: {},
      session: { header: { delegationDepth: depth } },
      model: {
        current: () => route,
        select: (r) => {
          route = r
        },
      },
    }
    const scope = createScope(c, a)
    a.ctx = scope.ctx
    a.dispose = scope.dispose
    a.status = (status) => c.emit(scopeTarget(a), 'agent/status', { agent: a, status })
    a.end = () => c.emit(scopeTarget(a), 'session/event', a.session, { type: 'turn/end' })
    a.notices = []
    a.steer = (message) => a.notices.push(message)
    a.stop = () =>
      c.serial(scopeTarget(a), 'agent/turn-stopping', { agent: a, signal: new AbortController().signal })
    a.step = () =>
      c.waterfall(scopeTarget(a), 'agent/pre-step', { agent: a, modelSelection: route }, async () => true)
    a.names = () => offer({ scope: a }).schemas.map((t) => t.name)
    a.call = async (name, args = {}, signal = new AbortController().signal) => {
      const calls = [{ type: 'tool-call', id: 'test', name, arguments: JSON.stringify(args) }]
      const batch = await c.tools.execute({ calls, signal, agent: a })
      return batch.results[0].result
    }
    return a
  }
  const a = agent('pilot'),
    other = agent('other', 1)
  const off = await c.plugin(duet, {})
  a.status('running')
  assert.deepEqual(a.names(), ['read', 'subagent'])
  a.status('idle')
  await off.dispose()
  const invalid = await c.plugin(duet, { enabled: true, pilot })
  a.status('running')
  assert.equal(await a.step(), true)
  assert.deepEqual(a.names(), ['read', 'subagent'])
  a.status('idle')
  await invalid.dispose()
  let backups = []
  let enabled = true,
    strategy = 'balanced'
  const plugin = await c.plugin({
    inject: duet.inject,
    apply(ctx) {
      duet.apply(ctx, {
        enabled: { get: () => enabled },
        strategy: { get: () => strategy },
        pilot: { get: () => pilot },
        operator: { get: () => operator },
        backups: { get: () => backups },
        idleSeconds: { get: () => 10 },
      })
    },
  })
  for (const [mode, n] of [
    ['lean', 0],
    ['save', 0],
    ['balanced', 5],
  ]) {
    strategy = mode
    a.status('running')
    for (let i = 0; i < n; i++) assert.equal((await a.call('read')).isError, false)
    for (let i = 0; i < 12; i++) assert.equal((await a.call('read')).isError, false)
    a.status('idle')
  }
  strategy = 'balanced'
  runs = 0
  a.model.select({ ...operator, reasoningEffort: 'high' })
  a.status('running')
  assert.equal(a.model.current().model, operator.model)
  assert.deepEqual(a.names(), ['read', 'subagent'])
  await a.step()
  assert.ok(!a.names().includes(label))
  a.model.select(pilot)
  await a.step()
  assert.ok(a.names().includes(label))
  a.status('idle')
  const alternate = { provider: 'different', model: operator.model }
  a.model.select(alternate)
  a.status('running')
  assert.deepEqual(a.model.current(), pilot, 'Use the selected Pilot, not the previous session model')
  assert.ok(a.names().includes(label))
  a.status('idle')
  assert.deepEqual(a.model.current(), alternate, 'Restore the prior session selection')
  console.log('PASS same model pauses before fixed Pilot selection and resumes without changing preferences')
  a.model.select(pilot)
  for (const event of ['app-boot/config-reload', 'settings/document-updated', null]) {
    a.status('running')
    assert.ok(a.names().includes(label))
    enabled = false
    if (event) {
      c.emit(event, 'dsh-duet', 2)
      assert.deepEqual(a.names(), ['read', 'subagent'])
    }
    await a.step()
    assert.deepEqual(a.names(), ['read', 'subagent'])
    const fresh = agent('fresh')
    fresh.status('running')
    assert.deepEqual(fresh.names(), ['read', 'subagent'])
    await fresh.dispose()
    a.status('idle')
    a.status('running')
    assert.deepEqual(a.names(), ['read', 'subagent'])
    a.status('idle')
    enabled = true
  }
  console.log('PASS live disable, reload, missed notification, fresh and reused sessions')
  a.status('running')
  other.status('running')
  assert.deepEqual(a.model.current(), pilot)
  assert.equal(await a.step(), true)
  const strict = ['read', 'subagent', label, review, takeover, 'duet_verify', 'duet_revise', 'duet_evidence']
  assert.deepEqual(new Set(a.names()), new Set(strict))
  assert.deepEqual(other.names(), ['read', 'subagent'])
  c.tools.register(read('future'))
  const removeLocal = a.ctx.get('tools').register(read('local'))
  strict.push('future')
  for (const key of ['local', 'future', 'subagent']) assert.equal((await a.call(key)).isError, false)
  for (let i = 0; i < 7; i++) assert.equal((await a.call('read')).isError, false)
  assert.equal(runs, 10)
  runs = 0
  a.end()
  assert.equal(runs, 0)
  console.log('PASS Pilot retains host tools and late registrations without quotas')
  let count = 0
  assert.ok((await a.call(label, {})).isError)
  assert.ok((await a.call(label, { goal: ' ' })).isError)
  for (const scope of [['READ_ONLY', 'a'], ['*']])
    assert.ok((await a.call(label, { ...work, scope })).isError)
  assert.ok((await a.call(label, { goal: 'continue', history: true })).isError)
  forkAvailable = true
  const longGoal = 'a'.repeat(12500) + 'END'
  for (const args of [{ goal: 'summarize' }, { goal: longGoal, history: true, scope: ['../outside'], references: ['/ref'] }]) {
    let request
    launch = async spec => { request = spec; return complete({ ...submitted, evidence: 'x'.repeat(9100) }) }
    const r = unpack(await a.call(label, args))
    assert.equal(request.provider, args.history ? 'fork' : 'spawn')
    assert.ok(request.prompt[0].text.includes(args.goal))
    assert.equal(request.parent, a)
    assert.deepEqual(request.agentOptions, operator)
    assert.equal(r.status, 'SUBMITTED')
    assert.equal(JSON.parse(text(await a.call('duet_evidence', { orderId: r.orderId }))).evidence.length, 9100)
    assert.match(text(await a.call(review, { orderId: r.orderId, decision: 'ACCEPT' })), /^ACCEPT/)
    a.end()
  }
  assert.equal(a.notices.length, 0)
  await a.stop()
  assert.equal(a.notices.length, 0)
  console.log('PASS single-field orders, optional fork, long context and compact review')
  const ask = { status: 'CLARIFY', reason: 'Which branch? ' + 'x'.repeat(240) + 'Which tests?', evidence: 'Found scripts: unit, integration' }
  const answer = (agent, r, assessment = 'Use main and unit tests') =>
    agent.call(review, { orderId: r.orderId, decision: 'ANSWER', assessment })
  const promptsQA = []
  const ids = new Set()
  const { Ledger } = host(join(__dirname, 'ledger.js'))
  const usage = Ledger.prototype.usage
  const charges = []
  Ledger.prototype.usage = function (id, n) {
    charges.push([id, n])
    return usage.call(this, id, n)
  }
  launch = async spec => {
    assert.equal(spec.provider, 'fork')
    assert.equal(spec.agentPreset, undefined)
    ids.add(spec.childId)
    const child = agent(spec.childId, 1)
    // rc.1 seeds (including an unfinished first turn) never publish on session/event.
    Object.assign(child.session, {
      header: { id: child.id, origin: 'subagent', parentSession: a.id, delegationDepth: 1 },
      inheritedEventCount: 2, firstLiveSeq: 4,
      events: [{ type: 'turn/start' }, { type: 'assistant/message', data: {
        usage: { inputTokens: 100, outputTokens: 100 }, message: resultOutput(submitted),
      } }, { type: 'turn/end' }, { type: 'subagent/descriptor' }],
    })
    child.status('running')
    const emit = (event) => c.emit(scopeTarget(child), 'session/event', child.session, event)
    emit({ type: 'turn/start', seq: 4, data: { turn: 2 } })
    emit({ type: 'assistant/message', seq: 5, data: { usage: { inputTokens: 3, outputTokens: 2 } } })
    child.end()
    child.status('idle')
    await child.dispose()
    promptsQA.push(spec.prompt[0].text)
    assert.equal(spec.outputSchema, undefined)
    assert.match(spec.prompt[0].text, /ONLY one JSON object/)
    assert.ok(spec.prompt[0].text.includes('"CLARIFY"'))
    return complete(promptsQA.length === 1 ? ask : submitted)
  }
  const question = unpack(await a.call(label, { ...work, history: true }))
  assert.equal(question.status, 'CLARIFY')
  assert.equal(question.reason, ask.reason)
  assert.ok((await a.call(review, verdict(question))).isError)
  assert.ok((await answer(a, question, ' ')).isError)
  const resumed = unpack(await answer(a, question))
  Ledger.prototype.usage = usage
  assert.equal(ids.size, 2)
  assert.deepEqual(charges, [[question.orderId, 5], [question.orderId, 5]])
  assert.equal(resumed.orderId, question.orderId)
  assert.equal(resumed.status, 'SUBMITTED')
  for (const fragment of [work.goal, work.constraints, ask.reason, ask.evidence, 'Use main and unit tests'])
    assert.ok(promptsQA[1].includes(fragment))
  assert.ok((await answer(a, question)).isError)
  assert.equal(promptsQA.length, 2)
  assert.match(text(await a.call(review, verdict(resumed))), /^ACCEPT/)
  a.end()
  launch = async () => complete(ask)
  const moved = unpack(await a.call(label, work))
  directory = () => join(__dirname, 'docs')
  const blocked = unpack(await answer(a, moved))
  assert.equal(blocked.status, 'BLOCKED')
  assert.match(blocked.reason, /working directory changed/)
  directory = () => __dirname
  await a.call(review, verdict(blocked, 'INVESTIGATE'))
  a.end()
  const twice = unpack(await a.call(label, work))
  const stillMissing = unpack(await answer(a, twice))
  assert.equal(stillMissing.status, 'BLOCKED')
  assert.ok((await answer(a, twice)).isError)
  assert.match(text(await a.call(review, verdict(stillMissing, 'INVESTIGATE'))), /not accepted/)
  a.end()
  console.log('PASS one bundled clarification, original context, no duplicate answer or question loop')
  launch = async (spec) => {
    count++
    assert.equal(spec.provider, 'spawn')
    assert.equal(spec.maxDepth, 1)
    assert.equal(spec.delivery, 'caller')
    assert.equal(spec.prompt.length, 1)
    assert.equal(spec.outputSchema, undefined)
    assert.match(spec.prompt[0].text, /ONLY one JSON object/)
    assert.ok(spec.prompt[0].text.includes('"SUBMITTED"'))
    assert.ok(spec.prompt[0].text.includes('"evidence"'))
    assert.deepEqual(spec.agentOptions, operator)
    assert.match(spec.prompt[0].text, /Return exact text/)
    const child = agent(spec.childId, 1)
    child.status('running')
    assert.equal(await child.step(), true)
    assert.deepEqual(child.names(), ['read', 'subagent', 'future'])
    const response = await child.call('read')
    assert.equal(runs, 1)
    child.status('idle')
    await child.dispose()
    return complete({ ...submitted, evidence: `index.js:1 ${text(response)}` })
  }
  const result = unpack(await a.call(label, work))
  assert.ok((await a.call(takeover, why)).isError)
  assert.equal(result.status, 'SUBMITTED', JSON.stringify(result))
  assert.ok((await a.call(label, work)).isError)
  for (const bad of [{ decision: 'DONE' }, { orderId: 'wrong' }, { quote: 'made up' }, { assessment: ' ' }]) {
    assert.ok((await a.call(review, { ...verdict(result), ...bad })).isError)
  }
  const neighbor = agent('neighbor')
  neighbor.status('running')
  assert.ok((await neighbor.call(review, verdict(result))).isError)
  neighbor.status('idle')
  await neighbor.dispose()
  await a.stop()
  assert.equal(a.notices.length, 1)
  assert.match(a.notices[0].content[0].text, /duet_review/)
  a.model.select(operator)
  assert.equal(await a.step(), true)
  assert.ok(a.names().includes(review))
  assert.ok((await a.call(label, work)).isError)
  assert.match(text(await a.call(review, verdict(result))), /^ACCEPT/)
  await a.step()
  assert.ok(!a.names().includes(label))
  a.model.select(pilot)
  await a.step()
  assert.ok(a.names().includes(label))
  assert.ok((await a.call(review, verdict(result))).isError)
  await a.stop()
  assert.equal(a.notices.length, 1)
  assert.equal(count, 1)
  console.log(
    'PASS schema, real registry dispatch, mandatory review, stale/foreign decisions and evidence checks',
  )
  let failures = 0
  launch = async () => {
    failures++
    throw Error('Operator unavailable')
  }
  const failed = unpack(await a.call(label, work))
  assert.match(failed.reason, /Operator unavailable/)
  assert.equal(failures, 1)
  assert.deepEqual(a.model.current(), pilot)
  async function reject(r, decision = 'INVESTIGATE') {
    assert.equal(r.status, 'BLOCKED')
    assert.ok((await a.call(review, verdict(r))).isError)
    assert.match(text(await a.call(review, verdict(r, decision))), /not accepted/)
  }
  await reject(failed, 'REDESIGN')
  assert.ok((await a.call(label, work)).isError)
  assert.ok((await a.call(takeover, { reason: ' ' })).isError)
  const veto = c.on('tools/post-execute', (exec, res, next) => {
    if (exec.name === takeover) throw Error('Denied')
    return next()
  })
  assert.ok((await a.call(takeover, why)).isError)
  veto()
  assert.equal((await a.call('local')).isError, false)
  removeLocal()
  assert.deepEqual(new Set(a.names()), new Set(strict))
  assert.match(text(await a.call(takeover, why)), /Pilot takeover/)
  assert.equal(await a.step(), true)
  assert.ok(a.names().includes('read'))
  assert.ok(a.names().includes('subagent'))
  assert.equal(text(await a.call('read')), 'checked')
  assert.equal(a.model.current().model, pilot.model)
  other.end()
  assert.ok(a.names().includes('read'))
  a.end()
  assert.deepEqual(new Set(a.names()), new Set(strict))
  console.log('PASS takeover after failure, review gate, host veto and queued turn reset')
  for (const [start, end] of [
    ['danger-full-access', 'danger-full-access'],
    ['danger-full-access', 'auto'],
    ['auto', 'auto'],
  ]) {
    preset = start
    let request
    launch = async (spec) => {
      request = spec
      return complete({ ...submitted, status: 'BLOCKED', reason: 'approval required' })
    }
    const r = unpack(await a.call(label, work))
    preset = end
    assert.equal(request.parent, a)
    assert.deepEqual(request.agentOptions, operator)
    assert.doesNotMatch(request.prompt[0].text, /Full Access/)
    const reply = text(await a.call(review, verdict(r, 'INVESTIGATE')))
    assert.doesNotMatch(reply, /Full Access/)
    a.end()
  }
  for (let i = 0; i < 2; i++) await reject(unpack(await a.call(label, { ...work, taskKey: 'fix' })), 'REWORK')
  assert.ok((await a.call(label, { ...work, taskKey: 'fix' })).isError)
  await reject(unpack(await a.call(label, { ...work, taskKey: 'unrelated' })))
  assert.match(text(await a.call(takeover, why)), /Pilot takeover/)
  a.status('idle')
  a.status('running')
  assert.deepEqual(new Set(a.names()), new Set(strict))
  console.log('PASS host-only permissions and repeated rework')
  for (const data of [
    undefined,
    { ...submitted, status: 'ACCEPT' },
    { ...submitted, evidence: '  ' },
    { ...submitted, reason: 'infeasible', status: 'BLOCKED' },
  ]) {
    launch = async () => complete(data)
    const r = unpack(await a.call(label, work))
    await reject(r, 'REWORK')
    a.end()
  }
  for (const stopReason of ['error', 'refusal', 'aborted', 'max-tokens', 'unknown']) {
    launch = async () => ({
      result: Promise.resolve({ stopReason, output: [{ type: 'text', text: JSON.stringify(submitted) }] }),
    })
    await reject(unpack(await a.call(label, work)))
    a.end()
  }
  console.log('PASS BLOCKED, unsupported claims, partial reports and no automatic retries')
  for (const name of ['chrome_claim', 'workflow', 'send_message', 'ask_user_question', 'plugin_manager', 'subagent_fork'])
    c.tools.register(read(name))
  const actions = []
  c.tools.register(
    defineTool({
      name: 'edit',
      description: 'test',
      parameters: { file_path: { type: 'string', required: true } },
      host: 'independent',
      output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
      async execute(args) {
        actions.push(args.file_path)
        return 'ok'
      },
    }),
  )
  c.tools.register(
    defineTool({
      name: 'bash',
      description: 'test',
      parameters: { command: { type: 'string', required: true }, workdir: { type: 'string' } },
      host: 'independent',
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true },
            exitCode: { type: 'integer' },
            timedOut: { type: 'boolean' },
            jobId: { type: 'string' },
          },
        },
        render: () => [{ type: 'text', text: 'ok' }],
      },
      async execute({ command, workdir }) {
        if (command === 'pwd') {
          assert.equal(workdir, scratch)
          const actual = require('node:child_process').execFileSync('/bin/pwd', [], { cwd: workdir, encoding: 'utf8' })
          assert.equal(actual.trim(), scratch)
        }
        actions.push(command)
        if (command === 'slow') return { kind: 'promoted', jobId: 'job123' }
        return { kind: 'foreground', exitCode: command === 'fail' ? 1 : 0, timedOut: command === 'timeout' }
      },
    }),
  )
  const order = { ...work, scope: ['target.js'] }
  for (const [name, args] of [
    ['subagent'],
    ['workflow'],
    ['send_message'],
    ['ask_user_question'],
    ['plugin_manager'],
    ['subagent_fork'],
    ['late'],
    ['edit', { file_path: 'other.js' }],
    ['bash', { command: 'git push' }],
  ]) {
    launch = async (spec) => {
      const child = agent(spec.childId, 1)
      child.status('running')
      child.ctx.get('tools').register(read('late'))
      assert.equal((await child.call('chrome_claim')).isError, false)
      assert.equal((await child.call(name, args)).isError, false)
      assert.equal((await child.call('read')).isError, false)
      child.status('idle')
      await child.dispose()
      return complete(submitted)
    }
    const r = unpack(await a.call(label, order))
    assert.equal(r.status, 'SUBMITTED', JSON.stringify(r))
    await a.call(review, verdict(r))
  }
  assert.deepEqual(actions, ['other.js', 'git push'])
  actions.length = 0
  launch = async (spec) => {
    const child = agent(spec.childId, 1)
    child.status('running')
    await child.call('edit', { file_path: 'target.js' })
    await child.call('bash', { command: 'check' })
    child.status('idle')
    await child.dispose()
    return complete(submitted)
  }
  const valid = unpack(await a.call(label, order))
  assert.equal(valid.status, 'SUBMITTED')
  assert.deepEqual(actions, ['target.js', 'check'])
  await a.call(review, verdict(valid))
  launch = async (spec) => {
    const child = agent(spec.childId, 1)
    child.status('running')
    await child.call('bash', { command: 'fail' })
    await child.call('bash', { command: 'check' })
    child.status('idle')
    await child.dispose()
    return complete(submitted)
  }
  const exit = unpack(await a.call(label, order))
  assert.match(exit.reason, /exit code: 1/)
  await reject(exit)
  assert.deepEqual(actions, ['target.js', 'check', 'fail', 'check'])
  launch = async (spec) => {
    const child = agent(spec.childId, 1)
    child.status('running')
    await child.call('bash', { command: 'check' })
    child.status('idle')
    await child.dispose()
    return complete(ask)
  }
  const lateQuestion = unpack(await a.call(label, order))
  assert.ok((await answer(a, lateQuestion)).isError)
  await reject(lateQuestion)
  assert.equal(actions.length, 5)
  for (const command of ['slow', 'timeout']) {
    launch = async (spec) => {
      const child = agent(spec.childId, 1)
      child.status('running')
      await child.call('bash', { command })
      child.status('idle')
      await child.dispose()
      return complete(submitted)
    }
    const stalled = unpack(await a.call(label, order))
    assert.match(stalled.reason, command === 'slow' ? /job123/ : /timed out/)
    await reject(stalled)
  }
  console.log(
    'PASS native and late tools remain usable after failures; reports retain errors',
  )
  c.tools.register(
    defineTool({
      name: 'chrome_screenshot',
      description: 'test',
      parameters: {},
      host: 'independent',
      output: {
        schema: { type: 'string' },
        render: () => [
          {
            type: 'image',
            attachment: {
              attachmentId: 'sha256:' + '1'.repeat(64),
              mediaType: 'image/png',
              bytes: 128,
              width: 2,
              height: 2,
            },
          },
        ],
      },
      async execute() {
        return 'shot'
      },
    }),
  )
  launch = async (spec) => {
    const child = agent(spec.childId, 1)
    child.status('running')
    assert.equal((await child.call('chrome_claim')).isError, false)
    await child.call('chrome_screenshot')
    child.status('idle')
    await child.dispose()
    return complete(submitted)
  }
  for (const images of [false, true]) {
    const shot = await a.call(label, { ...work, images })
    const r = unpack(shot)
    assert.equal(r.status, 'SUBMITTED', JSON.stringify(r))
    assert.equal(shot.content.length, images ? 2 : 1)
    const off = c.on('tools/post-execute', (exec, res, next) => {
      if (exec.name === review) throw Error('policy denied verdict')
      return next()
    })
    assert.ok((await a.call(review, verdict(r))).isError)
    off()
    assert.ok((await a.call(label, work)).isError)
    assert.match(text(await a.call(review, verdict(r))), /^ACCEPT/)
  }
  console.log('PASS requested images only and authoritative host veto of acceptance')
  a.end()
  let live = 0,
    peak = 0
  const barrier = Promise.withResolvers()
  launch = async (spec) => {
    live++
    peak = Math.max(peak, live)
    if (live === 5) barrier.resolve()
    await barrier.promise
    const child = agent(spec.childId, 1)
    child.status('running')
    await child.call('read')
    child.status('idle')
    await child.dispose()
    live--
    return complete(submitted)
  }
  const calls = Array.from({ length: 6 }, (_, i) => ({
    type: 'tool-call',
    id: `call-${i}`,
    name: label,
    arguments: JSON.stringify({ ...work, taskKey: `task${i}` }),
  }))
  const batch = await c.tools.execute({ calls, agent: a, signal: new AbortController().signal })
  assert.equal(peak, 5)
  assert.equal(batch.results.filter((r) => r.result.isError).length, 1)
  for (const r of batch.results.filter((r) => !r.result.isError))
    assert.match(text(await a.call(review, verdict(unpack(r.result)))), /^ACCEPT/)
  console.log('PASS native six-call batch, five simultaneous mock activations and five independent verdicts')
  a.end()
  const scout = agent('scout')
  strategy = 'save'
  scout.status('running')
  assert.ok(scout.names().includes('duet_plan'))
  strategy = 'balanced'
  const step = (agent) => c.waterfall(scopeTarget(agent), 'agent/pre-step',
    { agent, modelSelection: pilot }, async () => ({ kind: 'enter', messages: [], startsRequestSeries: true }))
  assert.equal((await step(scout)).messages.length, 0)
  await scout.call('read')
  assert.equal((await step(scout)).messages.length, 0)
  await scout.call('read')
  const hint = await step(scout)
  assert.equal(hint.startsRequestSeries, true)
  assert.match(hint.messages[0]?.content[0].text ?? '', /duet_plan/)
  assert.equal((await step(scout)).messages.length, 0)
  assert.ok(!a.names().includes('duet_plan'))
  const plan = (tasks) => scout.call('duet_plan', { tasks })
  const x = { key: 'x', goal: 'Inspect index.js:1' }
  const y = { key: 'y', goal: 'Inspect scheduler.js:1' }
  const z = { key: 'z', goal: 'Cross-check results', after: ['x'] }
  forkAvailable = false
  assert.ok((await plan([x, { ...z, history: true }])).isError)
  forkAvailable = true
  for (const invalid of [[x, x], [z], [{ ...x, after: ['z'] }, z], [{ ...x, goal: ' ' }]])
    assert.ok((await plan(invalid)).isError)
  peak = 0
  const start = launch
  const seenPrompts = []
  launch = async (spec) => {
    seenPrompts.push(spec.prompt[0].text)
    const activation = await start(spec)
    if (spec.provider === 'fork') return complete({ ...submitted, reason: 'r'.repeat(210) + 'Risk: untested', evidence: 'x'.repeat(400) + submitted.evidence })
    return activation
  }
  const wave = unpack(await plan([z, { ...x, history: true }, y, { ...z, key: 'w', after: ['y'] }]))
  assert.deepEqual(wave.results.map(r => r.key), ['x', 'y'])
  const compact = wave.results[0]
  assert.equal(compact.evidence.length, 96)
  assert.equal(compact.moreEvidence, true)
  assert.match(compact.reason, /Risk: untested/)
  const search = async query => JSON.parse(text(await scout.call('duet_evidence', { orderId: compact.orderId, query })))
  assert.match((await search('index.js')).matches[0].excerpt, /index.js:1 checked/)
  assert.deepEqual((await search('no such file')).matches, [])
  assert.equal((await search('x')).more, true)
  assert.equal(seenPrompts.length, 2)
  assert.match(text(await scout.call(review, verdict(wave.results[0]))), /^ACCEPT/)
  const next = unpack(await plan([]))
  assert.deepEqual(next.results.map(r => r.key), ['z'])
  assert.ok((await scout.call(label, { ...work, taskKey: 'x', version: 2 })).isError)
  assert.match(seenPrompts[2], /x{400}index.js:1 checked/)
  assert.match(text(await scout.call(review, verdict(wave.results[1], 'REWORK'))), /not accepted/)
  assert.match(text(await scout.call(review, verdict(next.results[0]))), /^ACCEPT/)
  assert.deepEqual(unpack(await plan([])).blocked, ['y', 'w'])
  assert.equal(seenPrompts.length, 3)
  const many = Array.from({ length: 6 }, (_, i) => ({ ...x, key: `p${i}` }))
  const first = unpack(await plan(many))
  assert.deepEqual(first.queued, ['p5'])
  assert.equal(first.results.length, 5)
  const accept = acceptKeys => scout.call(review, { decision: 'ACCEPT', acceptKeys })
  const keys = first.results.map(r => r.key)
  for (const invalid of [[], ['p0', 'p0'], ['p0', 'p5'], ['p0', 'missing']]) assert.ok((await accept(invalid)).isError)
  const vetoBatch = c.on('tools/post-execute', (exec, res, next) => {
    if (exec.name === review) throw Error('deny batch')
    return next()
  })
  assert.ok((await accept(keys)).isError)
  vetoBatch()
  assert.equal(text(await accept(keys)), 'ACCEPT: 5')
  assert.ok((await accept(keys)).isError)
  await scout.stop()
  await scout.stop()
  assert.equal(scout.notices.length, 1)
  assert.ok((await plan([{ ...x, key: 'replace' }])).isError)
  const last = unpack(await plan([]))
  assert.deepEqual(last.results.map(r => r.key), ['p5'])
  assert.match(text(await scout.call(review, verdict(last.results[0]))), /^ACCEPT/)
  assert.equal(unpack(await plan([])).results.length, 0)
  launch = async () => complete(ask)
  const pending = unpack(await plan([{ ...x, key: 'qa' }, { ...z, key: 'afterQA', after: ['qa'] }])).results[0]
  assert.ok((await accept(['qa'])).isError)
  assert.deepEqual(unpack(await plan([])).waiting, ['afterQA'])
  launch = async () => complete(submitted)
  const clarified = unpack(await answer(scout, pending))
  assert.deepEqual(unpack(await plan([])).waiting, ['afterQA'])
  assert.match(text(await scout.call(review, verdict(clarified))), /^ACCEPT/)
  const dependent = unpack(await plan([])).results[0]
  assert.equal(dependent.key, 'afterQA')
  assert.match(text(await scout.call(review, verdict(dependent))), /^ACCEPT/)
  scout.end()
  assert.ok((await plan([])).isError)
  await scout.call('subagent')
  await scout.call('read')
  await scout.call('read')
  assert.match((await step(scout)).messages[0].content[0].text, /duet_delegate.*do not duplicate/i)
  assert.equal((await step(scout)).messages.length, 0)
  scout.status('idle')
  await scout.dispose()
  console.log('PASS Save nudge once, DAG validation, gated steps, independent progress and reset')
  const prompts = []
  launch = async (spec) => {
    prompts.push(spec.prompt[0].text)
    const child = agent(spec.childId, 1)
    child.status('running')
    assert.ok(child.names().includes('bash'))
    assert.equal((await a.call('future')).isError, false)
    for (let i = 0; i < 6; i++) assert.equal((await child.call('chrome_claim')).isError, false)
    await child.call('read')
    child.status('idle')
    await child.dispose()
    return complete({
      ...submitted,
      ...(prompts.length > 1 ? { finding: 'CLEAR' } : {}),
      evidence: prompts.length === 1 ? 'execution-marker' : 'independent findings',
    })
  }
  const reviewLaunch = launch
  launch = async () => complete(ask)
  const highQuestion = unpack(await a.call(label, { ...work, risk: 'high' }))
  launch = reviewLaunch
  const high = unpack(await answer(a, highQuestion))
  assert.equal(prompts.length, 3)
  assert.ok(prompts.every(p => p.includes('Use main and unit tests')))
  assert.ok(!prompts[1].includes('execution-marker'))
  assert.ok(prompts[2].includes('execution-marker'))
  assert.equal(high.degraded, false)
  assert.ok((await a.call(review, verdict(high))).isError)
  assert.equal((await a.call('duet_verify', { orderId: high.orderId })).isError, false)
  assert.equal((await a.call('edit', { file_path: 'target.js' })).isError, false)
  assert.equal((await a.call('read')).isError, false)
  assert.match(text(await a.call(review, verdict(high))), /^ACCEPT/)
  console.log('PASS blind Reviewer, compare, read-only verification and mandatory Pilot check')
  const clear = launch
  launch = async (spec) => {
    const result = await clear(spec)
    return complete({ ...submitted, ...(spec.prompt[0].text.includes('"finding"') ? { finding: 'MAJOR' } : {}) })
  }
  const major = unpack(await a.call(label, { ...work, risk: 'high' }))
  await a.call('duet_verify', { orderId: major.orderId })
  await a.call('read')
  assert.ok((await a.call(review, verdict(major))).isError)
  assert.match(text(await a.call(review, verdict(major, 'REWORK'))), /not accepted/)
  console.log('PASS unresolved major finding cannot pass after a successful read')
  a.end()
  launch = async (spec) => {
    const child = agent(spec.childId, 1)
    child.status('running')
    await child.call('bash', { command: 'check' })
    child.status('idle')
    await child.dispose()
    return complete(submitted)
  }
  const dependsOn = []
  for (const file of ['one.js', 'two.js']) {
    const r = unpack(await a.call(label, { ...work, scope: [file] }))
    dependsOn.push(r.orderId)
    assert.match(text(await a.call(review, verdict(r))), /^ACCEPT/)
  }
  await a.stop()
  assert.match(a.notices.at(-1).content[0].text, /integration not verified/)
  const integrate = launch
  let integrationPrompt
  launch = async spec => { integrationPrompt = spec.prompt[0].text; return integrate(spec) }
  const integrated = unpack(await a.call(label, { ...work, integration: true, dependsOn }))
  assert.ok(integrationPrompt.includes(submitted.evidence))
  assert.ok((await a.call(review, verdict(integrated))).isError)
  await a.call('duet_verify', { orderId: integrated.orderId })
  await a.call('read')
  assert.match(text(await a.call(review, verdict(integrated))), /^ACCEPT/)
  console.log('PASS integration reminder, dependency check and independent acceptance')
  a.end()
  const fs = require('node:fs/promises')
  const root = await fs.realpath(require('node:os').tmpdir())
  const scratch = await fs.mkdtemp(join(root, 'duet-write-'))
  const file = join(scratch, 'example.js')
  let writes = 0
  directory = () => preset === 'danger-full-access' ? join(scratch, 'child') : scratch
  const removeWrite = c.tools.register(
    defineTool({
      name: 'write',
      description: 'Fixture writer',
      host: 'independent',
      parameters: { file_path: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: () => [{ type: 'text', text: 'written' }] },
      async execute(args) {
        const target = preset === 'danger-full-access' ? join(scratch, 'new.js') : file
        assert.equal(args.file_path, target === file ? 'example.js' : target)
        await fs.writeFile(target, 'verified', { flag: 'wx' })
        writes++
        return 'written'
      },
    }),
  )
  try {
    launch = async (spec) => {
      const child = agent(spec.childId, 1)
      child.status('running')
      try {
        assert.equal(spec.cwd, scratch)
        assert.equal((await child.call('write', { file_path: 'example.js' })).isError, false)
      } finally {
        child.status('idle')
        await child.dispose()
      }
      return complete({ ...submitted, evidence: 'example.js:1 verified' })
    }
    const written = unpack(
      await a.call(label, {
        ...work,
        goal: 'create example',
        plan: 'write example',
        constraints: 'local only',
        scope: ['example.js'],
        requiredTools: ['write'],
      }),
    )
    assert.equal(writes, 1)
    assert.deepEqual(written.changed, ['example.js'])
    assert.equal(await fs.readFile(file, 'utf8'), 'verified')
    await fs.writeFile(file, 'changed before review')
    const stale = await a.call(review, verdict(written))
    assert.ok(stale.isError)
    assert.match(text(stale), /Files changed since submission/)
    assert.match(text(await a.call(review, verdict(written, 'REWORK'))), /not accepted/)
    a.end()
    preset = 'danger-full-access'
    await fs.mkdir(join(scratch, 'child'))
    const patch = '*** Begin Patch\n*** Delete File: ../example.js\n*** End Patch'
    const removePatch = c.tools.register(defineTool({
      name: 'apply_patch', description: 'Delete a fixture only', host: 'independent',
      parameters: { input: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: () => [{ type: 'text', text: 'deleted' }] },
      async execute(args) {
        assert.equal(args.input, patch)
        assert.equal(await fs.realpath(file), join(scratch, 'example.js'))
        await fs.unlink(file)
        return 'deleted'
      },
    }))
    try {
      launch = async (spec) => {
        const child = agent(spec.childId, 1)
        child.status('running')
        try {
          assert.equal((await child.call('bash', { command: 'pwd', workdir: scratch })).isError, false)
          assert.equal(actions.at(-1), 'pwd')
          assert.equal((await child.call('write', { file_path: join(scratch, 'new.js') })).isError, false)
          assert.equal((await child.call('apply_patch', { input: patch })).isError, false)
        } finally {
          child.status('idle')
          await child.dispose()
        }
        return complete({ ...submitted, evidence: 'new.js:1 added and example.js deleted' })
      }
      const expanded = unpack(await a.call(label, { ...work, goal: 'replace fixture', constraints: 'scratch only',
        scope: ['initial.js'], requiredTools: ['write', 'apply_patch'] }))
      assert.deepEqual(expanded.changed, [join(scratch, 'new.js'), file])
      assert.equal(await fs.readFile(join(scratch, 'new.js'), 'utf8'), 'verified')
      await assert.rejects(fs.stat(file), { code: 'ENOENT' })
      assert.match(text(await a.call(review, verdict(expanded))), /^ACCEPT/)
      a.end()
      console.log('PASS Full Access external workdir, new file and patch deletion tracked for Pilot')
    } finally {
      preset = 'auto'
      removePatch()
    }
  } finally {
    removeWrite()
    assert.equal(await fs.realpath(scratch), scratch)
    assert.equal(require('node:path').dirname(scratch), root)
    assert.ok(require('node:path').basename(scratch).startsWith('duet-write-'))
    await fs.rm(scratch, { recursive: true })
    directory = () => __dirname
  }
  console.log('PASS scoped filesystem write and concurrent modification veto')
  launch = async (spec) => {
    const child = agent(spec.childId, 1)
    child.status('running')
    await child.call('read')
    child.status('idle')
    await child.dispose()
    return complete({ ...submitted, evidence: 'x'.repeat(2000) })
  }
  const short = unpack(await a.call(label, work))
  assert.equal(short.evidence.length, 300)
  assert.equal(short.moreEvidence, true)
  const full = await a.call('duet_evidence', { orderId: short.orderId })
  assert.equal(JSON.parse(text(full)).evidence.length, 2000)
  await a.call(review, verdict(short))
  const missing = unpack(await a.call(label, { ...work, requiredTools: ['missing'] }))
  assert.equal(missing.status, 'SUBMITTED')
  assert.match(text(await a.call(review, verdict(missing))), /^ACCEPT/)
  console.log('PASS on-demand evidence and optional tool hints')
  runs = 0
  a.end()
  a.status('idle')
  backups = [operator, pilot, { provider: 'third', model: 'reserve' }, { provider: 'fourth', model: 'last' }]
  a.status('running')
  const seen = []
  const okBackup = async (spec) => {
    const child = agent(spec.childId, 1)
    child.model.select(spec.agentOptions)
    child.status('running')
    try {
      await child.step()
      await child.call('read')
    } finally {
      child.status('idle')
      await child.dispose()
    }
    return complete(submitted)
  }
  launch = async (spec) => {
    seen.push(spec.agentOptions.model)
    if (seen.length === 1)
      return { result: Promise.resolve({ stopReason: 'error', diagnostic: '429 quota exhausted' }) }
    if (seen.length === 2) throw Error('ECONNREFUSED')
    return okBackup(spec)
  }
  const switched = unpack(await a.call(label, work))
  assert.deepEqual(seen, ['flash', 'reserve', 'last'])
  assert.deepEqual(
    switched.switches.map((s) => s.reason),
    ['quota', 'unavailable'],
  )
  assert.match(text(await a.call(review, verdict(switched))), /^ACCEPT/)
  a.end()
  console.log('PASS ordered model failover, deduplication and acceptance')
  const realNow = Date.now
  const events = []
  launch = async (spec) => {
    events.push(spec.agentOptions.model)
    if (events.length > 1) return okBackup(spec)
    const end = Promise.withResolvers()
    Date.now = () => realNow() + 11000
    return {
      result: end.promise,
      async dispose() {
        events.push('disposed')
        Date.now = realNow
        end.resolve({ stopReason: 'aborted' })
      },
    }
  }
  try {
    const stalled = unpack(await a.call(label, work))
    assert.deepEqual(events, ['flash', 'disposed', 'reserve'])
    assert.equal(stalled.switches[0].reason, 'timeout')
    assert.match(text(await a.call(review, verdict(stalled))), /^ACCEPT/)
    a.end()
  } finally {
    Date.now = realNow
  }
  console.log('PASS idle watchdog disposes old activation before backup')
  let starts = 0
  launch = async (spec) => {
    starts++
    const child = agent(spec.childId, 1)
    child.status('running')
    try {
      assert.equal((await child.call('bash', { command: 'check' })).isError, false)
    } finally {
      child.status('idle')
      await child.dispose()
    }
    return { result: Promise.resolve({ stopReason: 'error', diagnostic: 'quota exhausted' }) }
  }
  await reject(unpack(await a.call(label, { ...work, scope: ['one.js'] })))
  assert.equal(starts, 1)
  a.end()
  assert.equal(runs, 2, 'one evidence read per successful backup')
  console.log('PASS no model switch after command effects')
  for (const [diagnostic, expected] of [
    ['quota exceeded', 3],
    ['permission denied', 1],
  ]) {
    let calls = 0
    launch = async () => {
      calls++
      return { result: Promise.resolve({ stopReason: 'error', diagnostic }) }
    }
    await reject(unpack(await a.call(label, work)))
    assert.equal(calls, expected)
    if (expected === 3) assert.ok((await a.call(label, work)).isError)
    a.end()
  }
  console.log('PASS exhausted routes stop dispatch; permission denial never switches')
  let attempts = 0,
    elapsedAtStop = 0
  launch = async (spec) => {
    attempts++
    const end = Promise.withResolvers()
    const child = agent(spec.childId, 1)
    child.status('running')
    Date.now = () => realNow() + 11000
    c.emit(scopeTarget(child), 'agent/assistant-stream', { agent: child, frame: { type: 'chunk' } })
    const tick = setTimeout(() => {
      Date.now = () => realNow() + 22000
    }, 1200)
    return {
      result: end.promise,
      async dispose() {
        clearTimeout(tick)
        elapsedAtStop = Date.now() - realNow()
        Date.now = realNow
        child.status('idle')
        await child.dispose()
        end.resolve({ stopReason: 'aborted' })
        throw Error('unconfirmed shutdown')
      },
    }
  }
  try {
    const failure = unpack(await a.call(label, work))
    assert.ok(elapsedAtStop > 20000)
    assert.match(failure.reason, /shutdown/)
    assert.equal(attempts, 1)
    await reject(failure)
    a.end()
  } finally {
    Date.now = realNow
  }
  console.log('PASS stream heartbeat and failed shutdown prevent premature fallback')
  const beforeCleanup = runs
  for (const disable of [false, true]) {
    const started = Promise.withResolvers(),
      ended = Promise.withResolvers()
    let stops = 0
    launch = async () => ({
      get result() {
        started.resolve()
        return ended.promise
      },
      async dispose() {
        stops++
        ended.resolve({ stopReason: 'aborted', output: [] })
      },
    })
    const controller = new AbortController()
    const pending = a.call(label, { ...work, taskKey: 'slow' }, controller.signal)
    await Promise.race([
      started.promise,
      pending.then((r) => {
        throw Error(JSON.stringify(r))
      }),
    ])
    assert.ok((await a.call(takeover, why)).isError)
    assert.ok((await a.call(label, { ...work, taskKey: 'slow' })).isError)
    if (disable) {
      enabled = false
      c.emit('settings/document-updated', 'dsh-duet', 3)
      assert.equal(stops, 0)
      ended.resolve(resultOutput(submitted))
    } else controller.abort()
    await pending
    assert.equal(stops, disable ? 0 : 1)
    assert.equal(a.names().includes(label), !disable)
    a.status('idle')
    enabled = true
    a.status('running')
  }
  launch = async () => complete(undefined)
  await a.call(label, work)
  await a.stop()
  await a.stop()
  await assert.rejects(a.step(), /skipped review/)
  a.status('idle')
  a.status('running')
  a.model.select(operator)
  assert.equal(await a.step(), true)
  assert.deepEqual(a.model.current(), operator)
  assert.ok(!a.names().includes(label))
  a.status('idle')
  assert.ok(a.names().includes('read'))
  assert.ok(!a.names().includes(label))
  a.status('running')
  await plugin.dispose()
  assert.ok(!a.names().includes(label))
  await a.call('read')
  assert.equal(runs, beforeCleanup + 1)
  await a.dispose()
  await other.dispose()
  console.log('PASS abort, model drift, idle restoration and plugin disposal')
}
const timeout = setTimeout(() => {
  console.error('Verification stalled')
  process.exit(1)
}, 10000)
test()
  .catch((e) => {
    console.error(e.stack.slice(0, 1400))
    process.exitCode = 1
  })
  .finally(() => clearTimeout(timeout))
