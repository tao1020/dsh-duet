import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { isAbsolute, join, resolve } from 'node:path'
import { observe, reads, writeTargets } from './protocol.js'
import {
  Circuit,
  ResourceQueue,
  heartbeat,
  policy,
  planWave,
  newTurn,
  modelFault,
  sameModel,
} from './scheduler.js'
import { Ledger, usageOf } from './ledger.js'
import { pilotTools } from './pilot.js'
import { register } from './dashboard.js'
import { fingerprintsOf } from './workspace.js'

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
function model(route) {
  if (!route?.provider?.trim() || !route.model?.trim())
    throw Error('Duet: select an Operator model in settings.')
  return {
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
  }
}
function installPilot(runtime, agent, state) {
  const tools = agent.ctx.get('tools'),
    definitions = pilotTools(runtime, agent, state, defineTool)
  const registrations = []
  function clear() {
    for (const off of registrations.splice(0).reverse()) off()
  }
  state.refresh = () => {
    clear()
    if (state.paused || state.direct) return
    for (const tool of definitions) registrations.push(tools.register(tool))
  }
  state.off.push(clear)
  state.refresh()
}

// Bookkeeping must never veto a host tool or change its result.
async function audit(job, fn) {
  try {
    await fn()
  } catch (error) {
    job.failure ??= 'File audit incomplete: ' + String(error).slice(0, 300)
  }
}

export function apply(ctx, config) {
  ctx.effect(() => ctx.settings.configure({ auto: false }))
  const running = new Map(),
    pending = new Map(),
    locks = new ResourceQueue()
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
      if (!child) {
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
  ctx.on('agent/request-finish', async ({ agent, reason, signal }, next) => {
    if (reason.kind !== 'error' && reason.kind !== 'aborted') return next()
    const job = running.get(agent)?.child?.job
    if (job?.hasBackup && !job.effects && !job.failure && !signal.aborted) {
      const failure = reason.failure
      job.fault = modelFault(`${failure.code} ${failure.status ?? ''} ${failure.message}`)
      if (job.fault) return
    }
    return next()
  })
  ctx.on('session/event', (session, event) => {
    if (session.header.origin === 'subagent') {
      const managed = pending.has(session.header.id)
      const parent = event.type === 'turn/start' && [...running].some(([agent, state]) =>
        agent.id === session.header.parentSession && !state.child && !state.paused && !state.draining)
      try {
        ledger.nativeEvent(session, event, parent, managed)
      } catch (error) {
        ctx.logger?.warn?.('Duet: native usage unavailable: ' + String(error))
      }
      if (!managed) return
    }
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
    const state = running.get(exec.agent)
    if (!state) return next()
    if (!state.child) {
      const turn = state.turn
      if (reads.has(exec.name) && exec.name !== 'skill' && turn.reviews.has(turn.focus))
        turn.verification.set(exec.token, turn.reviews.get(turn.focus))
      return next()
    }
    const { job, item } = state.child
    if (reads.has(exec.name)) return next()
    job.effects = true
    const ws = item.ws
    let targets = []
    if (!job.reviewer) await audit(job, async () => {
      targets = writeTargets(job, exec)
      if (!targets.length) return
      const extra = targets.filter((file) => !ws.files.includes(file))
      if (extra.length) {
        locks.extend(item.id, extra.map((file) => 'file:' + resolve(ws.cwd, file).normalize('NFC').toLowerCase()))
        const baseline = await fingerprintsOf({ ...ws, files: extra })
        for (const [file, stamp] of baseline) {
          item.before.set(file, stamp)
          item.after?.set(file, stamp)
        }
        ws.files.push(...extra)
      }
      const current = await fingerprintsOf({ ...ws, files: targets })
      if (targets.some((file) => current.get(file) !== (item.after ?? item.before).get(file)))
        job.failure ??= 'Target changed during execution. Inspect before acceptance.'
    })
    job.longRunning = exec.name === 'bash' && /\b(build|test|check)\b/.test(exec.arguments.command)
    try {
      const result = await next()
      if (targets.length && !result.isError) await audit(job, async () => {
        item.writes = true
        for (const file of targets) if (isAbsolute(file)) (item.observed ??= new Set()).add(file)
        const after = await fingerprintsOf({ ...ws, files: targets })
        item.after ??= new Map(item.before)
        for (const file of targets) {
          if (after.has(file)) item.after.set(file, after.get(file))
          else item.after.delete(file)
        }
      })
      return result
    } finally {
      job.longRunning = false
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
    if (state.policy.mode === 'save' && !state.direct && !result.isError && !exec.signal.aborted) {
      if (['subagent', 'subagent_fork', 'workflow'].includes(exec.name)) turn.native = true
      if (reads.has(exec.name) && exec.name !== 'skill') turn.probes = (turn.probes ?? 0) + 1
    }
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
    } else if (t.plan && !t.planNotice && planWave(t, []).ready.length && !t.fallback) {
      t.planNotice = true
      text = 'Duet: unfinished research. Continue duet_plan with tasks:[] or report remaining work. Do not claim completion.'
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
    const decision = await next()
    const t = state.turn
    if (decision.kind === 'enter' && !state.child && !state.paused && !state.direct && !state.draining &&
        (t.native || t.probes >= 2) && !t.routed && !t.active.size && !t.history.size && running.get(agent) === state) {
      t.routed = true
      const hint = createUserMessage({
        content: [{ type: 'text', text: 'Duet Save: prefer duet_delegate or duet_plan for new work unless instructions require otherwise. Do not duplicate assigned work.' }],
        source: { kind: 'duet-routing', form: 'notice', summary: 'Duet · Save' },
      })
      return { ...decision, messages: [...decision.messages, hint] }
    }
    return decision
  })
}
