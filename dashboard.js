import { policy } from './scheduler.js'
import { periodFormat } from './ledger.js'
export function dashboard(runtime, config, request) {
  const { ledger, running, locks, ctx } = runtime
  const { action, session, mode, period, id } = request
  const pilots = [...running].filter(([, s]) => !s.child)
  const active = new Set([...runtime.pending.values()].map((c) => c.record))
  for (const [, s] of pilots) {
    if (s.record) active.add(s.record)
    for (const key of [...s.turn.active.keys(), ...s.turn.reviews.keys()]) active.add(key)
  }
  const operator = config.operator.get(),
    reviewer = config.reviewer?.get()
  const routes = { ready: runtime.ready(), operator, reviewer: reviewer?.model ? reviewer : operator }
  if (['status', 'mode', 'stop'].includes(action)) {
    if (typeof session !== 'string' || !/^[\w:.-]{1,160}$/.test(session)) throw Error('Invalid session')
    const [agent, state] = pilots.find(([a]) => a.id === session) ?? []
    if (action === 'mode' || action === 'stop') {
      if (
        action === 'mode' &&
        (['on', 'balanced', 'save'].includes(mode) || (mode === 'inherit' && config.enabled.get())) &&
        !routes.ready
      )
        throw Error('models')
      if (request.previous !== ledger.mode(session)) throw Error('Stale selection')
      ledger.set(session, action === 'stop' ? (config.enabled.get() ? 'off' : 'inherit') : mode)
      if (action === 'stop') state?.stop.abort(Error('Duet stopped by user'))
      runtime.releasePilots()
    }
    return {
      session,
      mode: ledger.mode(session),
      strategy: policy(config, ctx?.subagents?.maxActiveSubagents, ledger.mode(session)).mode,
      activeStrategy: state?.policy?.mode,
      global: config.enabled.get(),
      enabled: runtime.enabled({ id: session }),
      draining: !!state?.draining && state.turn.active.size > 0,
      active: !!agent && running.has(agent) && !state.paused,
      primary: state?.operator ?? runtime.primary?.(),
      fixed: config.pilot?.get(),
      pilot: agent?.model.current() ?? config.pilot?.get(),
      ...routes,
    }
  }
  if (action === 'policy') return policy(config, ctx?.subagents?.maxActiveSubagents)
  if (action === 'check')
    return {
      ...routes,
      enabled: config.enabled.get(),
      locks: locks.snapshot(),
      sessions: pilots.map(([a, s]) => ({
        session: a.id,
        pilot: a.model.current(),
        tools: ctx.tools.getAll(a).map((t) => t.name),
        direct: s.direct ?? false,
        policy: s.policy,
        active: s.turn.active.size,
        review: s.turn.reviews.size,
      })),
      jobs: !!ctx.get('jobs'),
      restored: runtime.restored ?? null,
    }
  // Invalid display options must never produce a successful write followed by a failed read.
  periodFormat(period)
  if (request.recent !== undefined && typeof request.recent !== 'boolean') throw Error('Invalid range')
  if (action === 'close') {
    if (active.has(id) || typeof id !== 'string' || typeof session !== 'string' || !ledger.isUnresolved(session, id))
      throw Error('Not an interrupted order')
    ledger.finish(id, 'CLOSED')
  } else if (action === 'prune') ledger.prune(Date.now())
  else if (action !== 'summary') throw Error('Unknown request')
  const data = ledger.summary(period, request.recent)
  data.policy = policy(config, ctx?.subagents?.maxActiveSubagents)
  for (const row of data.history) if (row.ended === null) row.live = active.has(row.id)
  return data
}

export function register(connection, runtime, config) {
  return connection.rpc.handle('/dsh-duet', async (endpoint, payload, signal, peer) => {
    const failure = (code) => ({ ok: false, error: { code, message: code, details: {} } })
    if (peer?.principal?.kind !== 'owner' || connection.allowsRemoteAuthorities) return failure('forbidden')
    if (endpoint !== 'api' || signal.aborted) return failure('invalid')
    try {
      if (Buffer.byteLength(JSON.stringify(payload)) > 4096) return failure('invalid')
      return { ok: true, value: dashboard(runtime, config, payload) }
    } catch (error) {
      if (error.message === 'models') return failure('models')
      if (error.message === 'Stale selection') return failure('stale')
      return failure('invalid')
    }
  })
}
