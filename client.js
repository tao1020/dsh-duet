window.__ModuleLoader__.load({
  id: 'dsh-duet',
  factory(require) {
    const { createElement: h, useState, useId, useEffect, useRef, useSyncExternalStore } = require('react')
    const ns = 'dsh-duet'
    const zh = {
      active: '已启用',
      inactive: '已关闭',
      enable: '保存时启用 Duet',
      pilot: '决策和验收',
      operator: '按方案执行并提交证据',
      disable: '关闭全局协作',
      disableFailed: '未确认关闭，请检查上方状态并重试。',
      scope:
        'Pilot 跟随当前会话的模型和推理强度。全局默认值在下次从空闲启动时生效，不覆盖会话选择。派单可能将任务材料交给另一家模型服务商。',
      exit: '关闭后停止新派单，等待在途任务结束。要立即停止协作，请用输入框旁的停止协作按钮。',
      reviewer: '独立只读审查',
      reuse: 'Reviewer 使用 Operator 模型和推理强度',
      inherit: '跟随全局',
      on: '开启',
      off: '关闭',
      toggleHelp: '点一下在开启/关闭之间切换；跟随全局的默认值仍可在设置里改。',
      stop: '立即停止协作',
      draining: '退出中',
      check: '只读自检',
      prune: '清理已结束记录',
      confirm: '清理全部已结束的明细？未完成任务和汇总会保留。',
      day: '日',
      week: '周',
      month: '月',
      refresh: '刷新',
      totals: '用量趋势',
      history: '最近 200 条记录',
      unknown: '未知',
      empty: '还没有协作记录。可在设置中配置 Operator，再从会话输入框开启 Duet。',
      pending: '待核查',
      recovery: '请回原会话检查目录改动和后台任务，再明确要求继续、撤销未完成改动或接管。不会自动重放。',
      close: '已核查，结束记录',
      period: '周期',
      role: '角色',
      runs: '次数',
      accepted: '验收',
      rework: '返工',
      takeovers: '接管',
      elapsed: '秒',
      error: '无法更新 Duet，请检查本机连接并刷新。',
      note: '仅检查本机配置和活动会话。无会话时权限和技能未知；不测试模型额度或 Better Sidebar 图形显示。',
      model: '模型',
      effort: '推理强度',
      choose: '选择模型',
      auto: '模型默认',
      save: '保存设置',
      reset: '放弃更改',
      loading: '正在加载…',
      reload: '刷新模型',
      saved: '设置已保存',
      failed: '保存失败，请放弃更改后重试。',
      unavailable: '当前不可用',
      missing: '请检查 Operator 和独立 Reviewer 的模型与推理强度。',
      readonly: '此连接无法修改设置。',
      tools: '可见工具',
      locks: '资源锁',
      waiting: '等待',
      jobs: '后台任务接口',
      restore: '最近关闭后已移除派单工具',
      yes: '是',
      no: '否',
      permission: '权限',
      unconfirmed: '未确认停止',
      session: '会话模型',
      policy: '每会话最多 5 单，直接执行 5 次，普通复核 3 次，高风险复核 10 次。',
      partial: '以下服务商加载失败：',
      same: '两个角色使用同一模型，不会分摊到其他订阅。',
    }
    const en = {
      active: 'On',
      inactive: 'Off',
      enable: 'Enable Duet on save',
      pilot: 'Decisions and review',
      operator: 'Execution and evidence',
      disable: 'Turn off global default',
      disableFailed: 'Could not confirm shutdown. Check the status above and retry.',
      exit: 'Disabling waits for active orders. Use Stop collaboration in the composer to cancel instead.',
      scope:
        'Pilot follows the session model and effort. Defaults apply on the next start from idle unless overridden. Other providers may receive order data.',
      reviewer: 'Independent read-only review',
      reuse: 'Use Operator model and effort for Reviewer',
      inherit: 'Global',
      on: 'On',
      off: 'Off',
      toggleHelp: 'Click to toggle on/off; the global default stays configurable in Settings.',
      stop: 'Stop collaboration now',
      draining: 'Draining',
      check: 'Read-only check',
      prune: 'Clear finished records',
      confirm: 'Clear finished details? Unfinished work and totals will stay.',
      day: 'Day',
      week: 'Week',
      month: 'Month',
      refresh: 'Refresh',
      totals: 'Usage trends',
      history: 'Latest 200 records',
      unknown: 'Unknown',
      empty: 'No orders yet. Configure Operator in Settings, then enable Duet in the composer.',
      pending: 'Needs inspection',
      recovery:
        'Check edits and background jobs in the original session. Explicitly request continuation, selective undo or takeover. No automatic replay.',
      close: 'Inspected, close record',
      period: 'Period',
      role: 'Role',
      runs: 'Runs',
      accepted: 'Accepted',
      rework: 'Rework',
      takeovers: 'Takeovers',
      elapsed: 'Seconds',
      error: 'Duet could not update. Check your local connection and refresh.',
      note: 'Local configuration and active sessions only. Idle permissions and skills may be unknown. No model quota or Better Sidebar rendering tests.',
      model: 'Model',
      effort: 'Reasoning effort',
      choose: 'Select a model',
      auto: 'Model default',
      save: 'Save changes',
      reset: 'Discard changes',
      loading: 'Loading…',
      reload: 'Refresh models',
      saved: 'Settings saved',
      failed: 'Save failed. Discard changes and try again.',
      unavailable: 'Unavailable',
      missing: 'Check the Operator and separate Reviewer selections.',
      readonly: 'Read-only connection.',
      tools: 'Visible tools',
      locks: 'Resource locks',
      waiting: 'Waiting',
      jobs: 'Job service',
      restore: 'Dispatch removed on last shutdown',
      yes: 'Yes',
      no: 'No',
      permission: 'Permission',
      unconfirmed: 'Unconfirmed stops',
      session: 'Session model',
      policy: 'Per session: 5 orders, 5 direct attempts, 3 ordinary or 10 high-risk checks.',
      partial: 'Could not load: ',
      same: 'Both roles use the same model. Usage will not be split across subscriptions.',
    }
    const css = `
      .duet-settings{max-width:44rem;margin-inline:auto;padding:1.25rem;display:grid;gap:1rem;max-height:80vh;overflow:auto;box-sizing:border-box;color:var(--dsw-alias-label-primary);line-height:1.5}
      .duet-settings :is(h2,p){margin:0}.duet-settings h2{font-size:1.2rem}
      .duet-settings .row{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}
      .duet-settings .spread{justify-content:space-between}.duet-settings .quiet{color:var(--dsw-alias-label-secondary,inherit);font-size:.875rem}
      .duet-settings fieldset{min-width:0;margin:0;padding:.8rem 1rem 1rem;border:1px solid var(--dsw-alias-border-l2,currentColor);border-radius:.85rem}
      .duet-settings legend{padding-inline:.35rem;font-weight:600}.duet-settings .fields{display:flex;flex-wrap:wrap;gap:.8rem}
      .duet-settings .fields>div{display:grid;gap:.25rem;min-width:0;flex:1 1 9rem}.duet-settings .fields>div:first-child{flex:3 1 16rem}
      .duet-settings :is(select,button){font:inherit;color:inherit;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2,currentColor);border-radius:.55rem;padding-inline:.7rem;min-height:2.6rem;cursor:pointer}
      .duet-settings select{width:100%;min-width:0;appearance:auto}.duet-settings input{appearance:auto;accent-color:var(--dsw-alias-state-business-primary)}
      .duet-settings button[type=submit]{border-color:var(--dsw-alias-state-business-primary);font-weight:600}.duet-settings :disabled{cursor:default;opacity:.65}
      .duet-settings :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,currentColor);outline-offset:2px}
      @media(pointer:coarse){.duet-settings :is(select,button,.toggle){min-height:3rem;font-size:1rem}}`
    const key = (route) => (route?.model ? JSON.stringify([route.provider, route.model]) : '')
    return {
      inject: ['slots', 'locale', 'configForms', 'remote', 'remote.models'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns, { zh, en }))
        const t = ctx.locale.bind(ns)
        const form = ctx.configForms.get(ns)
        const subscribe = (fn) => form.subscribe(fn)
        const snapshot = () => form.getSnapshot()
        function Settings() {
          const id = useId()
          const source = useSyncExternalStore(subscribe, snapshot)
          const [edit, setEdit] = useState(null)
          const [saving, setSaving] = useState(false)
          const [notice, setNotice] = useState('')
          const [catalog, setCatalog] = useState(null)
          const [generation, refresh] = useState(0)
          useEffect(() => {
            let alive = true
            setCatalog(null)
            ctx.remote.models
              .catalog()
              .then((reply) => {
                if (alive) setCatalog(reply.ok ? reply.value : { error: reply.error.message })
              })
              .catch((error) => {
                if (alive) setCatalog({ error: String(error) })
              })
            return () => {
              alive = false
            }
          }, [generation])
          useEffect(() => {
            const changed = () => refresh((n) => n + 1)
            const off = ctx.remote.$on('llm/adapters-updated', changed)
            const reset = ctx.on('connection/reset', () => {
              setEdit(null)
              setNotice('')
              changed()
            })
            return () => {
              off()
              reset()
            }
          }, [])
          if (source.status !== 'ready' || !source.value)
            return h('p', { role: 'status' }, t(source.status === 'loading' ? 'loading' : 'unavailable'))
          const value = edit?.value ?? source.value
          const groups = catalog?.groups ?? []
          const entries = new Map()
          for (const group of groups)
            for (const m of group.models) {
              const route = { provider: group.id, model: m.id, reasoningEffort: '' }
              entries.set(key(route), { route, efforts: m.reasoning?.efforts ?? [] })
            }
          const locked = saving || !source.writable
          function change(patch) {
            setNotice('')
            setEdit({ revision: edit?.revision ?? source.revision, value: { ...value, ...patch } })
          }
          function role(field, title) {
            const route = value[field] ?? {}
            const picked = entries.get(key(route))
            const efforts = picked?.efforts ?? []
            const input = id + field
            return h(
              'fieldset',
              { disabled: locked },
              h('legend', null, title, ' · ', t(field)),
              h(
                'div',
                { className: 'fields' },
                h(
                  'div',
                  null,
                  h('label', { htmlFor: input }, t('model')),
                  h(
                    'select',
                    {
                      id: input,
                      name: field,
                      value: key(route),
                      disabled: !groups.length,
                      required: value.enabled,
                      onChange: (e) => change({ [field]: entries.get(e.target.value).route }),
                    },
                    h('option', { value: '', disabled: true }, t('choose')),
                    !picked &&
                      route.model &&
                      h(
                        'option',
                        { value: key(route), disabled: true },
                        `${route.provider}/${route.model} · ${t('unavailable')}`,
                      ),
                    groups.map((g) =>
                      h(
                        'optgroup',
                        { key: g.id, label: g.name || g.id },
                        g.models.map((m) =>
                          h(
                            'option',
                            {
                              key: m.id,
                              value: key({ provider: g.id, model: m.id }),
                            },
                            `${g.name || g.id} · ${m.name || m.id}`,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                (efforts.length > 0 || !!route.reasoningEffort) &&
                  h(
                    'div',
                    null,
                    h('label', { htmlFor: input + '-effort' }, t('effort')),
                    h(
                      'select',
                      {
                        id: input + '-effort',
                        name: field + 'Effort',
                        value: route.reasoningEffort || '',
                        onChange: (e) => change({ [field]: { ...route, reasoningEffort: e.target.value } }),
                      },
                      h('option', { value: '' }, t('auto')),
                      route.reasoningEffort &&
                        !efforts.some((e) => e.id === route.reasoningEffort) &&
                        h('option', { disabled: true, value: route.reasoningEffort }, t('unavailable')),
                      efforts.map((e) => h('option', { key: e.id, value: e.id }, e.name || e.id)),
                    ),
                  ),
              ),
            )
          }
          async function disable() {
            if (locked) return
            setSaving(true)
            try {
              if (!(await form.set('enabled', false)) || snapshot().value?.enabled !== false)
                throw Error('not disabled')
              setEdit(null)
              setNotice('saved')
            } catch {
              setNotice('disableFailed')
            } finally {
              setSaving(false)
            }
          }
          async function save(event) {
            event.preventDefault()
            if (locked || !edit) return
            if (value.enabled || value.operator?.model)
              for (const field of value.reviewer?.model ? ['operator', 'reviewer'] : ['operator']) {
                const route = value[field],
                  entry = entries.get(key(route))
                if (
                  !entry ||
                  (route.reasoningEffort && !entry.efforts.some((e) => e.id === route.reasoningEffort))
                ) {
                  setNotice('missing')
                  event.currentTarget.elements.namedItem(field)?.focus()
                  return
                }
              }
            setSaving(true)
            try {
              const ops = ['operator', 'reviewer', 'enabled'].map((field) => ({
                op: 'set',
                path: [field],
                value: value[field] ?? {},
              }))
              if (!(await form.mutate(ops, edit.revision)) || snapshot().value?.enabled !== value.enabled)
                throw Error('refused')
              setEdit(null)
              setNotice('saved')
            } catch {
              setNotice('failed')
            } finally {
              setSaving(false)
            }
          }
          return h(
            'form',
            { className: 'duet-settings', onSubmit: save, 'aria-labelledby': id + '-title' },
            h('style', null, css),
            h(
              'div',
              { className: 'row spread' },
              h(
                'h2',
                { id: id + '-title' },
                'Duet · Strict Pilot · ',
                t(source.value.enabled ? 'active' : 'inactive'),
              ),
              source.value.enabled
                ? h(
                    'button',
                    { type: 'button', disabled: locked, onClick: disable, 'aria-describedby': id + '-exit' },
                    t('disable'),
                  )
                : h(
                    'div',
                    { className: 'row toggle' },
                    h('input', {
                      id,
                      name: 'enabled',
                      type: 'checkbox',
                      checked: value.enabled,
                      disabled: locked,
                      onChange: (e) => change({ enabled: e.target.checked }),
                    }),
                    h('label', { htmlFor: id }, t('enable')),
                  ),
            ),
            source.value.enabled && h('p', { id: id + '-exit', className: 'quiet' }, t('exit')),
            h('p', { role: 'alert' }, !saving && notice === 'disableFailed' ? t(notice) : ''),
            h('p', { className: 'quiet' }, t('scope')),
            !source.writable && h('p', null, t('readonly')),
            !catalog && h('progress', { 'aria-label': t('loading') }),
            catalog?.error && h('p', { role: 'alert' }, catalog.error),
            catalog?.failures?.length > 0 &&
              h('p', { role: 'status' }, t('partial'), catalog.failures.map((f) => f.name).join(', ')),
            role('operator', 'Operator'),
            h(
              'label',
              { className: 'row' },
              h('input', {
                name: 'reuse',
                type: 'checkbox',
                checked: !value.reviewer?.model,
                disabled: locked || !value.operator?.model,
                onChange: (e) =>
                  change({
                    reviewer: e.target.checked
                      ? { provider: '', model: '', reasoningEffort: '' }
                      : { ...value.operator },
                  }),
              }),
              t('reuse'),
            ),
            value.reviewer?.model && role('reviewer', 'Reviewer'),
            h(
              'div',
              { className: 'row' },
              h('button', { type: 'submit', disabled: locked || !edit }, t('save')),
              h(
                'button',
                {
                  type: 'button',
                  disabled: saving || !edit,
                  onClick: () => {
                    setEdit(null)
                    setNotice('')
                  },
                },
                t('reset'),
              ),
              h('button', { type: 'button', disabled: saving, onClick: () => refresh((n) => n + 1) }, t('reload')),
            ),
            h(
              'p',
              { role: 'status' },
              saving ? t('loading') : notice && notice !== 'disableFailed' ? t(notice) : '',
            ),
          )
        }
        async function request(payload) {
          const response = await fetch('/dsh-duet/api', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(8000),
            mode: 'same-origin',
            redirect: 'error',
          })
          if (!response.ok) throw Error(t('error'))
          return response.json()
        }
        const route = (r) =>
          r?.model ? [r.provider, r.model, r.reasoningEffort].filter(Boolean).join(' / ') : t('unknown')
        function Switch({ sessionId, useSession }) {
          const running = useSession((s) => s.running),
            child = useSession((s) => !!s.subagent)
          const source = useSyncExternalStore(subscribe, snapshot)
          const [state, set] = useState(null),
            [busy, lock] = useState(false),
            [error, fail] = useState(false)
          const seq = useRef(0)
          async function load(action = 'status', mode) {
            const token = ++seq.current
            if (action !== 'status') lock(true)
            try {
              const reply = await request({ action, session: sessionId, mode, previous: state?.mode })
              if (seq.current === token) {
                set(reply)
                fail(false)
              }
            } catch {
              if (seq.current === token) fail(true)
            } finally {
              if (seq.current === token) lock(false)
            }
          }
          useEffect(() => {
            if (sessionId && !child) load()
            return () => {
              seq.current++
            }
          }, [sessionId, source.revision, running, child])
          useEffect(() => {
            if (!state?.draining || busy || error) return
            const timer = setTimeout(() => load(), 2000)
            return () => clearTimeout(timer)
          }, [state, busy, error, sessionId])
          if (!sessionId || child) return null
          const current = state?.session === sessionId ? state : null
          const mode = current?.mode ?? 'inherit'
          const globalOn = typeof current?.global === 'boolean' ? current.global : false
          const on = current ? (mode === 'inherit' ? globalOn : mode === 'on') : false
          const label = current ? (current.draining ? t('draining') : t(mode === 'inherit' ? 'inherit' : mode === 'on' ? 'on' : 'off')) : '…'
          const nextMode = mode === 'inherit' ? (globalOn ? 'off' : 'on') : ((mode === 'on') === globalOn ? (globalOn ? 'off' : 'on') : 'inherit')
          const title = `Pilot: ${current?.pilot ? route(current.pilot) : t('session')}\nOperator: ${route(current?.operator)}\nReviewer: ${route(current?.reviewer)}\n${t('inherit')}: ${globalOn ? t('on') : t('off')}`
          return h(
            'span',
            { className: 'duet-switch', title },
            h(
              'style',
              null,
              `.duet-switch{display:inline-flex;align-items:center;gap:.3rem;font-size:.78rem;white-space:nowrap}.duet-switch button{font:inherit;color:inherit;appearance:none;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2,currentColor);border-radius:.45rem;min-height:1.5rem;padding:0 .45rem;line-height:1.2;cursor:pointer}.duet-toggle{display:inline-flex;align-items:center;justify-content:center;width:1.75rem;height:1.75rem;min-height:0;padding:0;box-sizing:border-box;color:var(--dsw-alias-label-secondary,#6b7280);background:transparent;transition:color .15s,border-color .15s,background-color .15s}.duet-toggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#8881)}.duet-toggle svg{display:block;width:1.05rem;height:1.05rem}.duet-toggle[aria-pressed=true]{color:var(--dsw-alias-state-business-primary,#4c8bf5);border-color:var(--dsw-alias-state-business-primary,#4c8bf5);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c8bf5) 10%,transparent)}.duet-switch button:disabled{opacity:.55;cursor:default}.duet-switch button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c8bf5);outline-offset:2px}`,
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'duet-toggle',
                'aria-label': `Duet · ${label}`,
                'aria-pressed': on ? 'true' : 'false',
                disabled: !current || busy || !source.writable,
                title: `${title}\n${t('toggleHelp')}`,
                onClick: () => load('mode', nextMode),
              },
              h(
                'svg',
                {
                  viewBox: '2 2 32 32',
                  fill: 'none',
                  stroke: 'currentColor',
                  strokeWidth: 2.2,
                  strokeLinecap: 'round',
                  'aria-hidden': true,
                },
                h('path', { d: 'M15 21H13a6 6 0 0 1 0-12h4a6 6 0 0 1 6 6' }),
                h('path', { d: 'M21 15h2a6 6 0 0 1 0 12h-4a6 6 0 0 1-6-6' }),
                h('path', { d: 'm15 21 6-6' }),
              ),
            ),
            (current?.enabled || current?.draining) &&
              h(
                'button',
                {
                  type: 'button',
                  disabled: busy || !source.writable,
                  title: t('stop'),
                  'aria-label': t('stop'),
                  onClick: () => load('stop'),
                },
                '■',
              ),
            error && h('button', { type: 'button', title: t('error'), onClick: () => load() }, t('refresh')),
          )
        }
        function Diagnostics({ check }) {
          const flag = (v) => t(v == null ? 'unknown' : v ? 'yes' : 'no')
          return h(
            'section',
            null,
            h('h2', null, t('check')),
            h('p', { className: 'quiet' }, t('note')),
            h('p', null, t('policy')),
            h('p', null, `Operator: ${route(check.operator)} · Reviewer: ${route(check.reviewer)}`),
            h('p', null, `${t('jobs')}: ${flag(check.jobs)} · ${t('restore')}: ${flag(check.restored)}`),
            h(
              'p',
              null,
              `${t('locks')}: ${check.locks.length} · ${t('unconfirmed')}: ${check.unconfirmed.join(', ') || '0'}`,
            ),
            check.locks.map((l, i) =>
              h('p', { key: i }, l.owner, l.waiting ? ` · ${t('waiting')}: ${l.blockers.join(', ')}` : ''),
            ),
            check.sessions.map((s) =>
              h(
                'details',
                { key: s.session },
                h('summary', null, s.session, ' · Pilot: ', route(s.pilot)),
                h('p', null, t('permission'), ': ', s.permission ?? t('unknown')),
                h('p', null, t('tools'), ': ', s.tools.join(', ')),
              ),
            ),
          )
        }
        function Dashboard() {
          const [period, pick] = useState('day'),
            [data, set] = useState(null),
            [check, inspect] = useState(null),
            [error, fail] = useState(false),
            [busy, lock] = useState(false)
          async function load(action = 'summary', extra = {}) {
            lock(true)
            fail(false)
            try {
              const reply = await request({ action, period, ...extra })
              if (action === 'check') inspect(reply)
              else set(reply)
            } catch {
              fail(true)
            } finally {
              lock(false)
            }
          }
          useEffect(() => {
            load()
          }, [period])
          const button = (key, click) => h('button', { type: 'button', disabled: busy, onClick: click }, t(key))
          const tokens = (r) => (r.missing || r.tokens === null ? t('unknown') : r.tokens.toLocaleString())
          const rows = data?.totals ?? [],
            max = rows.reduce((v, r) => Math.max(v, r.tokens), 1)
          const records = data?.history ?? []
          function record(r) {
            const interrupted = !r.ended && !r.live
            return h(
              'details',
              { key: r.id },
              h(
                'summary',
                null,
                new Date(r.started).toLocaleString(),
                ' · ',
                r.role,
                ' · ',
                interrupted ? t('pending') : r.status,
                ' · ',
                r.goal,
              ),
              h('p', { className: 'quiet' }, r.session, ' / ', r.id),
              h(
                'p',
                null,
                r.model,
                ' · ',
                tokens(r),
                ' Tokens · ',
                r.ended ? `${((r.ended - r.started) / 1000).toFixed(1)} ${t('elapsed')}` : '—',
              ),
              r.evidence && h('pre', null, r.evidence),
              interrupted && h('p', null, t('recovery')),
              interrupted && button('close', () => load('close', { session: r.session, id: r.id })),
            )
          }
          return h(
            'section',
            { className: 'duet-settings duet-dashboard' },
            h(
              'style',
              null,
              css +
                `
            .duet-dashboard{max-width:72rem;max-height:100%;height:100%;align-content:start;overflow-wrap:anywhere}
            .duet-dashboard .scroll{overflow:auto}.duet-dashboard table{border-collapse:collapse;inline-size:100%;font-variant-numeric:tabular-nums}
            .duet-dashboard :is(th,td,details){padding:.6rem;border-block-end:1px solid var(--dsw-alias-border-l2,currentColor)}
            .duet-dashboard :is(th,td){white-space:nowrap;text-align:end}.duet-dashboard :is(td,th):nth-child(-n+3){text-align:start}
            .duet-dashboard summary{cursor:pointer}.duet-dashboard pre{white-space:pre-wrap;font:inherit}.duet-dashboard meter{display:block;width:6rem}`,
            ),
            h(
              'div',
              { className: 'row spread' },
              h('h1', null, 'Duet'),
              h(
                'div',
                { className: 'row' },
                button('refresh', () => load()),
                button('check', () => load('check')),
              ),
            ),
            error && h('p', { role: 'alert' }, t('error')),
            busy && h('progress', { 'aria-label': t('loading') }),
            check && h(Diagnostics, { check }),
            records.filter((r) => !r.ended && !r.live).map(record),
            h(
              'div',
              { className: 'row spread' },
              h('h2', null, t('totals')),
              h(
                'label',
                null,
                t('period'),
                ' ',
                h(
                  'select',
                  { name: 'period', disabled: busy, value: period, onChange: (e) => pick(e.target.value) },
                  ['day', 'week', 'month'].map((p) => h('option', { key: p, value: p }, t(p))),
                ),
              ),
            ),
            rows.length > 0 &&
              h(
                'div',
                { className: 'scroll', tabIndex: 0 },
                h(
                  'table',
                  null,
                  h('caption', null, t(period) + ' · ' + t('totals')),
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      [
                        'period',
                        'role',
                        'model',
                        'Tokens',
                        'elapsed',
                        'runs',
                        'accepted',
                        'rework',
                        'takeovers',
                      ].map((k) => h('th', { key: k, scope: 'col' }, k === 'Tokens' ? k : t(k))),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    rows.map((r) =>
                      h(
                        'tr',
                        { key: JSON.stringify([r.period, r.role, r.model]) },
                        h('th', { scope: 'row' }, r.period),
                        h('td', null, r.role),
                        h('td', null, r.model),
                        h(
                          'td',
                          null,
                          tokens(r),
                          !r.missing && h('meter', { 'aria-hidden': true, value: r.tokens, max }),
                        ),
                        h('td', null, (r.ms / 1000).toFixed(1)),
                        [r.runs, r.accepted, r.rework, r.takeovers].map((v, i) => h('td', { key: i }, v)),
                      ),
                    ),
                  ),
                ),
              ),
            h(
              'div',
              { className: 'row spread' },
              h('h2', null, t('history')),
              button('prune', () => {
                if (window.confirm(t('confirm'))) load('prune')
              }),
            ),
            data && !records.length && h('p', null, t('empty')),
            h('div', null, records.filter((r) => r.ended || r.live).map(record)),
          )
        }
        const Icon = ({ size = 17 }) =>
          h(
            'svg',
            {
              width: size,
              height: size,
              viewBox: '0 0 24 24',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.8,
              'aria-hidden': true,
            },
            h('path', { d: 'M4 4h4a8 8 0 0 1 0 16H4z M11 4h2a8 8 0 0 1 0 16h-2' }),
          )
        ctx.slots.inject('conversation.input.left', () =>
          ctx.slots.register({ name: 'conversation.input.left', id: ns, order: -10, label: 'Duet' }, Switch),
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: ns, order: 8, label: 'Duet' }, Icon),
        )
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: ns }, Dashboard))
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register({ name: 'settings.section', id: ns, label: 'Duet', order: 21 }, Settings),
        )
      },
    }
  },
})
