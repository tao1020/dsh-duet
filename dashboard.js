export function dashboard(runtime, config, request) {
  const { ledger, running, locks, commands, ctx } = runtime
  const { action, session, mode, period, id } = request
  const pilots = [...running].filter(([, s]) => !s.child)
  const active = new Set([...runtime.pending.values()].map((c) => c.record))
  for (const [, s] of pilots) {
    if (s.record) active.add(s.record)
    for (const key of [...s.turn.active.keys(), ...s.turn.reviews.keys()]) active.add(key)
  }
  const operator = config.operator.get(),
    reviewer = config.reviewer?.get()
  const routes = { operator, reviewer: reviewer?.model ? reviewer : operator }
  if (['status', 'mode', 'stop'].includes(action)) {
    if (typeof session !== 'string' || !/^[\w:.-]{1,160}$/.test(session)) throw Error('Invalid session')
    const [agent, state] = pilots.find(([a]) => a.id === session) ?? []
    if (action === 'mode' || action === 'stop') {
      if (mode === 'on' && (!operator?.provider || !operator.model)) throw Error('Select an Operator first')
      if (request.previous !== ledger.mode(session)) throw Error('Stale selection')
      ledger.set(session, action === 'stop' ? 'off' : mode)
      if (action === 'stop') state?.stop.abort(Error('Duet stopped by user'))
      runtime.releasePilots()
    }
    return {
      session,
      mode: ledger.mode(session),
      global: config.enabled.get(),
      enabled: runtime.enabled({ id: session }),
      draining: !!state?.draining && state.turn.active.size > 0,
      active: !!agent && running.has(agent),
      pilot: agent?.model.current(),
      ...routes,
    }
  }
  if (action === 'check')
    return {
      ...routes,
      enabled: config.enabled.get(),
      locks: [...locks.snapshot(), ...commands.snapshot()],
      sessions: pilots.map(([a, s]) => ({
        session: a.id,
        pilot: a.model.current(),
        permission: a.ctx.get('permissionPresets')?.current(a.session),
        tools: ctx.tools.getAll(a).map((t) => t.name),
        direct: s.direct ?? false,
        attempts: s.turn.attempts,
        active: s.turn.active.size,
        review: s.turn.reviews.size,
      })),
      jobs: !!ctx.get('jobs'),
      unconfirmed: [...runtime.quarantine.values()].map((q) => q.id),
      restored: runtime.restored ?? null,
    }
  if (action === 'close') {
    if (active.has(id) || typeof id !== 'string' || !ledger.unresolved(session).some((r) => r.id === id))
      throw Error('Not an interrupted order')
    ledger.finish(id, 'CLOSED')
  } else if (action === 'prune') ledger.prune(Date.now())
  else if (action !== 'summary') throw Error('Unknown request')
  const data = ledger.summary(period)
  for (const row of data.history) if (row.ended === null) row.live = active.has(row.id)
  return data
}

export function register(server, runtime, config) {
  return server.register({
    kind: 'exact',
    path: '/dsh-duet/api',
    auth: 'required',
    async handler(req, res, peer) {
      res.setHeader('cache-control', 'no-store')
      res.setHeader('content-type', 'application/json')
      const origin = new URL(server.getOrigin())
      if (
        peer?.principal.kind !== 'owner' ||
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        req.headers.origin !== origin.origin ||
        req.headers.host !== origin.host ||
        req.method !== 'POST' ||
        req.headers['content-type'] !== 'application/json'
      ) {
        res.statusCode = 403
        res.end('{}')
        return
      }
      try {
        let size = 0
        const parts = []
        for await (const chunk of req) {
          size += chunk.length
          if (size > 4096) throw Error('Too large')
          parts.push(chunk)
        }
        const input = JSON.parse(Buffer.concat(parts).toString())
        res.end(JSON.stringify(dashboard(runtime, config, input)))
      } catch {
        res.statusCode = 400
        res.end('{}')
      }
    },
  })
}
