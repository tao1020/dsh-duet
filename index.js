import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, resolve, dirname } from 'node:path'
import { realpath } from 'node:fs/promises'
import { guardOperator, observe, reads, writeTargets } from './protocol.js'
import {
  Circuit,
  ResourceQueue,
  heartbeat,
  policy,
  newTurn,
  trackCall,
  modelFault,
  sameModel,
} from './scheduler.js'
import { Ledger, usageOf } from './ledger.js'
import { pilotTools, directNames, forbidden } from './pilot.js'
import { register } from './dashboard.js'
import { fingerprintsOf, preflight, targetRepo } from './workspace.js'

const host = createRequire(
  process.env.DSH_INSTALL_DIR
    ? join(process.env.DSH_INSTALL_DIR, 'package.json')
    : process.argv[1] || import.meta.url,
)
const z = host('@deepseek-ai/schemastery')
const { defineTool } = host('@deepseek-ai/dsh-tools')
const { createUserMessage } = host('@deepseek-ai/dsh-llm')
const routeSchema = () =>
  z.object({
    provider: z.string().default(''),
    model: z.string().default(''),
    reasoningEffort: z.string().default(''),
  })
const selection = () => routeSchema().volatile()
export const Config = z.object({
  enabled: z.boolean().default(false).volatile(),
  strategy: z.string().default('save').volatile(),
  parallel: z.number().default(5).volatile(),
  pilot: selection(),
  operator: selection(),
  backups: z.array(routeSchema()).default([]).volatile(),
  idleSeconds: z.number().default(300).volatile(),
  reviewer: selection(),
})
export const inject = ['settings', 'tools', 'subagents']
const recursive = new Set([
  'subagent',
  'subagent_fork',
  'workflow',
  'send_message',
  'wait_agent',
  'list_agents',
])
function model(route) {
  if (!route?.provider?.trim() || !route.model?.trim())
    throw Error('Duet: select an Operator model in settings.')
  return {
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
  }
}
function pilotGuard(state, allowed, exec) {
  if (state.paused) return
  const { turn } = state
  if (state.direct)
    return recursive.has(exec.name) || exec.name.startsWith('duet_')
      ? 'Pilot must execute personally.'
      : undefined
  let original = exec.definition
  while (original?.origin) original = original.origin
  if (allowed.some((tool) => tool.name === exec.name && original === tool)) return
  if (state.draining || turn.active.size) return 'Wait for outstanding work.'
  if (turn.reviews.size) {
    const item = turn.reviews.get(turn.focus)
    if (!item || !reads.has(exec.name) || exec.name === 'skill')
      return 'Select duet_verify or review outstanding orders first.'
    item.attempts = (item.attempts ?? 0) + 1
    if (item.attempts > (item.high ? 10 : 3) + (item.extra ?? 0))
      return 'Pilot verification budget exhausted.'
    turn.verification.set(exec.token, item)
    return
  }
  if (!directNames.has(exec.name)) return 'Delegate or explain takeover first.'
  if (exec.name === 'ask_user_question' || exec.name === 'skill') return
  turn.counted.add(exec.token)
  if (++turn.attempts > state.policy.direct)
    return `Pilot: direct limit ${state.policy.direct}. Delegate or explain takeover.`
}
function installPilot(runtime, agent, state) {
  const tools = agent.ctx.get('tools'),
    allowed = pilotTools(runtime, agent, state, defineTool)
  const registrations = []
  function clear() {
    for (const off of registrations.splice(0).reverse()) off()
  }
  state.refresh = () => {
    clear()
    if (state.paused) return
    const names = runtime.ctx.tools.getAll(agent).map((t) => t.name)
    if (state.direct) {
      const deny = names.filter((n) => recursive.has(n))
      if (deny.length) registrations.push(tools.restrict({ deny }))
    } else {
      registrations.push(tools.restrict({ allow: names.filter((n) => directNames.has(n)) }))
      for (const tool of allowed) registrations.push(tools.register(tool))
    }
  }
  state.off.push(
    clear,
    tools.guard((exec) => pilotGuard(state, allowed, exec)),
  )
  state.refresh()
}
function installChild(runtime, agent, state) {
  const { job, item } = state.child,
    tools = agent.ctx.get('tools')
  const names = runtime.ctx.tools.getAll(agent).map((t) => t.name)
  if (!job.reviewer && !job.scope.includes('READ_ONLY')) {
    for (const n of names)
      if (
        !forbidden.has(n) &&
        !n.startsWith('duet_') &&
        /^(?:web_search|web_fetch|advanced_search|domain_search|platform_search|multi_search|research|cache_search|weather|video_search|chrome_[a-z_]+)$/.test(
          n,
        )
      )
        job.allowed.add(n)
  }
  state.off.push(
    tools.guard((exec) => {
      if (item.stop.signal.aborted || state.child.signal.aborted) return 'Order cancelled.'
      trackCall(job, exec)
      const denial = guardOperator(job, exec)
      if (!denial && !reads.has(exec.name) && exec.name !== 'structured_output') job.effects = true
      return denial
    }),
  )
  const deny = names.filter((n) => !job.allowed.has(n))
  for (const name of job.requiredTools)
    if (!names.includes(name) || !job.allowed.has(name)) job.failure ??= `Missing or restricted tool: ${name}`
  if (job.missing.size && !names.includes('skill')) job.failure ??= 'Skill loader unavailable.'
  if (deny.length) state.off.push(tools.restrict({ deny }))
}

export function apply(ctx, config) {
  ctx.effect(() => ctx.settings.configure({ auto: false }))
  const running = new Map(),
    pending = new Map(),
    locks = new ResourceQueue(),
    commands = new ResourceQueue()
  let ledger
  try {
    ledger = new Ledger(process.env.DSH_PROFILE_DIR ?? ctx.get('profileContext')?.home)
  } catch (error) {
    ctx.logger?.warn?.('Duet storage unavailable; native mode only.')
    return
  }
  function routes() {
    const providers = ctx.get('llm')?.listProviders()
    const available = (r) =>
      r?.provider && r.model && (!providers || providers.some((p) => p.id === r.provider))
    const pilot = config.pilot?.get(),
      reviewer = config.reviewer?.get()
    if ((pilot?.model && !available(pilot)) || (reviewer?.model && !available(reviewer))) return []
    const candidates = [config.operator.get(), ...(config.backups?.get() ?? [])].filter(available)
    return candidates
      .filter((r, i) => candidates.findIndex((x) => x.provider === r.provider && x.model === r.model) === i)
      .map(model)
  }
  const ready = () => routes().length > 0
  const enabled = (a) => ({ on: true, balanced: true, save: true, off: false, inherit: config.enabled.get() })[ledger.mode(a.id)]
  const runtime = {
    ctx,
    ledger,
    pending,
    running,
    locks,
    commands,
    quarantine: new Map(),
    orders: new Set(),
    circuit: new Circuit(),
    enabled,
    ready,
    primary: () => routes()[0],
    detach,
    releasePilots,
  }
  ctx.inject(['connection', 'webServer'], (scope) => {
    register(scope.connection, runtime, config)
  })
  ctx.effect(() => {
    const timer = setInterval(() => {
      try {
        ledger.prune()
      } catch {
        ctx.logger?.warn?.('Duet: local retention cleanup failed.')
      }
    }, 86400000)
    timer.unref()
    return () => clearInterval(timer)
  })
  ctx.effect(() => {
    const timer = setInterval(() => {
      for (const [key, entry] of runtime.quarantine) {
        if (!entry.release) continue
        try {
          const view = ctx.get('jobs')?.get(entry.id, entry.owner)
          if (view?.owner === entry.owner && ['killed', 'completed', 'failed'].includes(view.status)) {
            entry.release()
            runtime.quarantine.delete(key)
          }
        } catch {
          /* A missing job is not proof of termination. Retain the lock. */
        }
      }
    }, 5000)
    timer.unref()
    return () => clearInterval(timer)
  })
  function finish(state, status) {
    if (state.child) return
    if (state.record) ledger.finish(state.record, status, state.direct)
    for (const item of state.turn.reviews.values()) ledger.report(item.id, 'UNREVIEWED', item.review.evidence)
    state.record = undefined
  }
  function detach(agent, status = 'INTERRUPTED') {
    const state = running.get(agent)
    if (!state) return
    running.delete(agent)
    state.stop.abort()
    for (const dispose of state.off.reverse()) dispose()
    if (!state.child && status === 'DRAINED') runtime.restored = !ctx.tools.get('duet_delegate', agent)
    finish(state, status)
  }
  function releasePilots() {
    for (const [agent, state] of running)
      if (!state.child && !enabled(agent)) {
        state.draining = true
        if (!state.turn.active.size) detach(agent, 'DRAINED')
      }
  }
  ctx.effect(() => () => {
    for (const agent of running.keys()) detach(agent)
    runtime.disposed = true
    if (!runtime.orders.size) ledger.close()
  })
  ctx.on('settings/document-updated', releasePilots)
  ctx.on('app-boot/config-reload', releasePilots)
  ctx.on('agent/disposed', ({ agent }) => detach(agent))
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') return detach(agent)
    if (running.has(agent)) return
    const child = pending.get(agent.id)
    const { origin, delegationDepth } = agent.session.header
    if (
      !child &&
      (origin === 'subagent' || delegationDepth || agent.options.subagentDepth || !enabled(agent))
    )
      return
    const state = { child, off: [], stop: new AbortController(), turn: newTurn(), files: new Map() }
    running.set(agent, state)
    try {
      if (child) installChild(runtime, agent, state)
      else {
        state.routes = routes()
        state.operator = state.routes[0]
        if (!state.operator) throw Error('Check model providers in Duet settings.')
        const seconds = config.idleSeconds?.get()
        state.idleMs = Number.isInteger(seconds) && seconds >= 10 && seconds <= 900 ? seconds * 1000 : 300000
        const reviewer = config.reviewer?.get()
        state.reviewer = reviewer?.model ? model(reviewer) : state.operator
        state.policy = policy(config, ctx.subagents.maxActiveSubagents, ledger.mode(agent.id))
        const selected = config.pilot?.get()
        const previous = agent.model.current()
        state.paused = sameModel(previous, state.operator) || sameModel(selected, state.operator)
        installPilot(runtime, agent, state)
        if (!state.paused && selected?.model && previous) {
          const target = model(selected)
          const matches = (r) =>
            r?.provider === target.provider &&
            r.model === target.model &&
            (r.reasoningEffort || '') === (target.reasoningEffort || '')
          if (!matches(previous)) {
            agent.model.select(target)
            state.off.push(() => {
              if (!matches(agent.model.current())) return
              try {
                agent.model.select(previous)
              } catch (error) {
                ctx.logger?.warn?.('Duet: session model restore failed: ' + String(error))
              }
            })
          }
        }
      }
    } catch (error) {
      if (child) {
        child.job.failure = String(error)
        child.item.stop.abort(error)
      } else {
        detach(agent)
        ctx.logger?.warn?.('Duet unavailable; restored native tools: ' + String(error))
      }
    }
  })
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const child = running.get(agent)?.child
    if (child && frame.type === 'chunk') heartbeat(child.job)
  })
  ctx.on('agent/request-error', async ({ agent, failure, signal }, next) => {
    const job = running.get(agent)?.child?.job
    if (job?.hasBackup && !job.effects && !job.failure && !signal.aborted) {
      job.fault = modelFault(`${failure.code} ${failure.status ?? ''} ${failure.message}`)
      if (job.fault) return
    }
    return next()
  })
  ctx.on('session/event', (session, event) => {
    for (const [agent, state] of running) {
      if (agent.session !== session) continue
      if (event.type === 'turn/start' && !state.child && !state.paused) {
        state.record = randomUUID()
        ledger.begin(state.record, agent.id, 'Pilot', agent.model.current(), `Turn ${event.data.turn}`)
      }
      const n = usageOf(event)
      if (n !== undefined) {
        const id = state.child?.record ?? state.record
        if (id) ledger.usage(id, n)
        if (state.child && n) {
          const job = state.child.job
          if (job.tokens && n > job.tokens * 4 && job.actions === job.lastActions)
            job.failure = 'Unexplained usage growth. Stop and report BLOCKED.'
          job.tokens = n
          job.lastActions = job.actions
        }
      }
      if (event.type === 'turn/end' && !state.child) {
        finish(state, event.data?.reason?.kind === 'completed' ? 'DONE' : 'INTERRUPTED')
        state.turn = newTurn()
        state.files.clear()
        if (state.direct) {
          state.direct = false
          state.refresh()
        }
      }
    }
  })
  ctx.on('tools/execute', async (exec, next) => {
    const child = running.get(exec.agent)?.child
    if (!child || exec.parent || reads.has(exec.name) || exec.name === 'structured_output') return next()
    const { job, item } = child
    const signal = AbortSignal.any([exec.signal, item.stop.signal])
    exec.signal = signal
    const targets = writeTargets(job, exec)
    const repos = new Set([item.ws.repo])
    const checkAccess = () => {
      if ((job.flexible || job.external) && !item.canExpand()) throw Error('Full Access revoked. Redispatch.')
    }
    checkAccess()
    if (job.external) {
      const dirs = new Set(targets.map((file) => dirname(resolve(item.ws.cwd, file))))
      if (exec.name === 'bash' && exec.arguments.workdir)
        dirs.add(await realpath(resolve(item.ws.cwd, exec.arguments.workdir)))
      for (const dir of dirs) {
        const repo = await targetRepo(dir, signal)
        repos.add(repo.common ?? repo.root)
      }
    }
    const release = await commands.acquire(item.id, [...repos].map((r) => 'mutation:' + r), signal)
    try {
      signal.throwIfAborted()
      if (job.failure) throw Error(job.failure)
      if ([...runtime.quarantine.values()].some((q) => q.repos.some((repo) => repos.has(repo))))
        throw Error('Unconfirmed job in this repository.')
      if (targets.length) {
        const ws = item.ws
        const extra = targets.filter((file) => !ws.files.includes(file))
        if (extra.length) {
          locks.extend(item.id, extra.map((file) => 'file:' + resolve(ws.cwd, file).normalize('NFC').toLowerCase()))
          const baseline = await preflight({ ...ws, files: extra }, signal)
          for (const [file, stamp] of baseline) {
            item.before.set(file, stamp)
            item.after?.set(file, stamp)
          }
          ws.files.push(...extra)
        }
        const current = await fingerprintsOf({ ...ws, files: targets })
        if (targets.some((file) => current.get(file) !== (item.after ?? item.before).get(file)))
          throw Error('Target changed during execution. Inspect first.')
      }
      signal.throwIfAborted()
      checkAccess()
      job.longRunning = exec.name === 'bash' && /\b(build|test|check)\b/.test(exec.arguments.command)
      const result = await next()
      if (exec.name === 'bash' && result.value?.jobId) {
        const id = result.value.jobId,
          jobs = ctx.get('jobs'),
          owner = exec.agent.id
        try {
          if (!jobs || jobs.get(id, owner).owner !== owner) throw Error('Cannot verify ownership')
          jobs.kill(id, owner, 'Duet foreground only')
          const view = await jobs.wait(id, 3000, owner)
          if (!['killed', 'completed', 'failed'].includes(view.status)) throw Error('Still running')
        } catch {
          item.unconfirmed = id
          runtime.quarantine.set(item.id, { id, owner, repos: [...repos] })
          job.failure = `Unconfirmed background job ${id}. Verify before retrying.`
        }
      }
      if (targets.length && !result.isError) {
        const after = await fingerprintsOf({ ...item.ws, files: targets })
        item.after ??= new Map(item.before)
        for (const file of targets) {
          if (after.has(file)) item.after.set(file, after.get(file))
          else item.after.delete(file)
        }
      }
      return result
    } finally {
      job.longRunning = false
      release()
    }
  })
  ctx.on('tools/result', (exec, result) => {
    const state = running.get(exec.agent)
    if (!state) return
    if (state.child) {
      const { job } = state.child
      heartbeat(job)
      observe(job, exec, result)
      return
    }
    if (state.paused) return
    const { turn } = state
    if (
      !turn.counted.delete(exec.token) &&
      !state.direct &&
      !turn.reviews.size &&
      directNames.has(exec.name) &&
      !['ask_user_question', 'skill'].includes(exec.name) &&
      result.isError
    )
      turn.attempts++
    const checked = turn.verification.get(exec.token)
    if (checked && !result.isError && !exec.signal.aborted) checked.checked = (checked.checked ?? 0) + 1
    turn.verification.delete(exec.token)
    if (turn.commit?.token === exec.token) {
      const commit = turn.commit
      turn.commit = undefined
      if (!result.isError && !exec.signal.aborted && enabled(exec.agent)) commit.apply()
    }
  })
  ctx.on('agent/turn-stopping', ({ agent, signal }) => {
    const state = running.get(agent)
    if (!state || state.child || state.direct || state.paused || signal.aborted || !enabled(agent)) return
    const t = state.turn
    const accepted = [...t.history.values()].filter((i) => i.writes && i.decision === 'ACCEPT')
    let text
    if (t.reviews.size) {
      t.reminders++
      text = `Duet: unreviewed orders ${[...t.reviews.keys()].join(', ')}. Do not claim completion. Call duet_review now.`
    } else if (accepted.length > 1 && accepted.some((i) => !t.integrated.has(i.id)) && !t.integrationNotice) {
      t.integrationNotice = true
      text = `Duet: integration not verified. Delegate READ_ONLY integration:true with dependsOn ${JSON.stringify(accepted.map((i) => i.id))}, then independently verify. If blocked, explicitly report incomplete integration. Never claim overall success.`
    } else return
    agent.steer(
      createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'duet-review', form: 'notice', summary: 'Duet · Pilot review required' },
      }),
    )
  })
  ctx.on('agent/pre-step', async ({ agent, modelSelection }, next) => {
    const state = running.get(agent)
    if (!state) return next()
    if (state.child) {
      const { route, item } = state.child
      item.stop.signal.throwIfAborted()
      if (
        modelSelection.provider !== route.provider ||
        modelSelection.model !== route.model ||
        (route.reasoningEffort && route.reasoningEffort !== modelSelection.reasoningEffort)
      )
        throw Error('Duet: child model changed.')
    } else if (!enabled(agent)) releasePilots()
    else if (state.turn.reviews.size && state.turn.reminders > 1)
      throw Error('Duet: Pilot skipped review twice. Stopped without acceptance.')
    else if (!state.direct && !state.turn.active.size && !state.turn.reviews.size) {
      const paused =
        sameModel(modelSelection, state.operator) || sameModel(config.pilot?.get(), state.operator)
      if (paused !== state.paused) {
        state.paused = paused
        state.refresh()
      }
    }
    return next()
  })
}
