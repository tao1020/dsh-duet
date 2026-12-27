window.__ModuleLoader__.load({
  id: 'dsh-duet',
  factory(require) {
    const { createElement: h, useState, useId, useEffect, useRef, useSyncExternalStore } = require('react')
    const normalizeStrategy = (mode) => mode === 'balanced' ? 'balanced' : 'save'
    const ns = 'dsh-duet'
    // A pre-Native host already includes these runs, but serializes their token sum as null.
    function recoverNative(series, rows) {
      return series.map((b) => {
        if (Number.isSafeInteger(b.Native)) return b
        let Native = 0, missing = b.missing ?? 0
        for (const r of rows) {
          if (r.period !== b.period || r.role !== 'Native') continue
          const sum = Native + (r.tokens ?? 0)
          if (Number.isSafeInteger(sum)) Native = sum
          else missing += (r.runs ?? 1) - (r.missing ?? 0)
        }
        return missing === (b.missing ?? 0) ? { ...b, Native }
          : { ...b, Native, missing, partialRoles: [...(b.partialRoles ?? []), 'Native'] }
      })
    }
    // Model totals include partial contributions even on hosts with older timeline payloads.
    function insights(series, rows) {
      const groups = Map.groupBy(rows, (r) => r.period)
      return recoverNative(series, rows).map((b) => {
        const byRole = new Map()
        const models = groups.get(b.period) ?? []
        let ms = models.length ? 0 : null
        for (const row of models) {
          const stats = byRole.get(row.role) ?? { runs: 0, missing: 0 }
          stats.runs += row.runs
          stats.missing += row.missing ?? 0
          byRole.set(row.role, stats)
          ms += row.ms
        }
        return { ...b, byRole, ms }
      })
    }
    const zh = {
      active: '已启用',
      inactive: '已关闭',
      enable: '默认开启协作',
      pilot: '主模型 · 决策与验收',
      pair: '使用推荐组合',
      retry: '重试',
      setup: '待配置',
      guide: '设置 → Duet',
      missingState: '不可用',
      next: '下轮生效',
      forbidden: '仅限本机所有者连接。',
      stale: '状态已变化，点击重新读取。',
      operator: '副模型 · 执行与取证',
      scope:
        '主模型直接回答简单问题，副模型处理批量阅读、修改和测试。下次从空闲启动时生效。派单内容可能发送给另一家服务商。',
      exit: '全局关闭会等待在途任务结束。会话开关只影响当前会话，关闭时请求取消在途任务。',
      reviewer: '独立只读审查',
      reuse: '独立审查复用副模型',
      inherit: '跟随全局',
      on: '开启',
      off: '关闭',
      toggleHelp: '选择本会话的档位。关闭会请求取消在途派单。',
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
      recent: '图表范围',
      archive: '全部周期',
      selected: '所选周期',
      metric: '趋势指标',
      average: '平均每次耗时（秒）',
      gaps: '用量不完整',
      clearFilters: '清除筛选',
      outdated: '刷新失败，仍显示上次数据。',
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
      note: '仅检查本机配置和活动会话，不测试模型额度或 Better Sidebar 图形显示。',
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
      missing: '请到设置 → Duet 选择可用的模型和推理强度。',
      readonly: '此连接无法修改设置。',
      tools: '可见工具',
      locks: '资源锁',
      waiting: '等待',
      jobs: '后台任务接口',
      restore: '最近关闭后已移除派单工具',
      yes: '是',
      no: '否',
      session: '会话模型',
      policy: '工具权限由 DSH 管理。Duet 不限制调用次数，只读是任务要求。',
      strategy: 'Token 节省策略',
      FAILOVER: '已切换模型',
      backup: '备用副模型',
      addBackup: '添加备用模型',
      up: '上移',
      down: '下移',
      remove: '移除',
      duplicate: '副模型重复，请选择其他模型。',
      idleSeconds: '无响应超时（秒，10–900）',
      backupHint:
        '首选不可用、额度用尽或无响应时，按顺序切换。任务可能发送给不同服务商。执行过写入或命令后不会自动重跑。',
      balanced: '均衡',
      saveMode: '节省',
      parallel: '每会话并发上限',
      host: '宿主上限',
      balancedHint: '主模型直接处理简单任务，批量工作交给副模型。',
      saveHint: '优先把执行工作交给副模型，主模型也可直接操作。',
      Pilot: '主模型',
      Operator: '副模型',
      Reviewer: '独立审查',
      Native: '原生子代理',
      all: '全部',
      live: '进行中',
      attention: '需关注',
      finished: '已结束',
      search: '搜索任务、记录 ID、会话、状态或模型',
      noMatch: '没有匹配的记录',
      overview: '协作概览',
      restart: '请在任务结束后重启 DSH，以加载新版统计服务。',
      breakdown: '按模型查看明细',
      unsettled: '仅统计已结算记录，按开始时间归组，含缓存。',
      incomplete: '部分用量未知，数字仅含已知部分',
      noUsage: '本期暂无已结算记录',
      more: '显示更多',
      updated: '更新于',
      RUNNING: '运行中',
      ACCEPT: '已通过',
      SUBMITTED: '待验收',
      CLARIFY: '待澄清',
      BLOCKED: '受阻',
      REWORK: '需返工',
      REDESIGN: '需重新设计',
      INVESTIGATE: '需核查',
      INTERRUPTED: '已中断',
      DONE: '已完成',
      CANCELLED: '已取消',
      SUPERSEDED: '已替代',
      DRAINED: '已退出',
      CLOSED: '已关闭',
      turn: '回合',
      partial: '以下服务商加载失败：',
      paused: '同模型暂停',
      same: '主副模型相同，Duet 暂停派单。换成不同模型后自动恢复。',
    }
    const en = {
      RUNNING: 'Running',
      ACCEPT: 'Accepted',
      SUBMITTED: 'In review',
      CLARIFY: 'Awaiting clarification',
      BLOCKED: 'Blocked',
      REWORK: 'Rework',
      REDESIGN: 'Redesign',
      INVESTIGATE: 'Investigate',
      INTERRUPTED: 'Interrupted',
      DONE: 'Done',
      CANCELLED: 'Cancelled',
      SUPERSEDED: 'Superseded',
      DRAINED: 'Drained',
      CLOSED: 'Closed',
      active: 'On',
      inactive: 'Off',
      enable: 'Enable by default',
      pilot: 'Primary · Decisions and review',
      pair: 'Use suggested pair',
      retry: 'Retry',
      setup: 'Setup',
      guide: 'Settings → Duet',
      missingState: 'Unavailable · Disable',
      next: 'Next turn',
      forbidden: 'Local owner connection required.',
      stale: 'State changed. Click to reload.',
      operator: 'Secondary · Execution and evidence',
      exit: 'Global shutdown drains orders. Turning off a session requests cancellation of its orders.',
      scope:
        'The primary handles simple requests; the secondary handles bulk reads, edits and tests. Applies on next idle start. Other providers may receive task data.',
      reviewer: 'Independent read-only review',
      reuse: 'Use Operator model and effort for Reviewer',
      inherit: 'Global',
      on: 'On',
      off: 'Off',
      toggleHelp: 'Choose a mode for this session. Turning off cancels active orders.',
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
      recent: 'Chart range',
      archive: 'All periods',
      selected: 'Selected period',
      metric: 'Trend metric',
      average: 'Mean seconds per run',
      gaps: 'Incomplete usage',
      clearFilters: 'Clear filters',
      outdated: 'Refresh failed. Showing previous data.',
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
      note: 'Local configuration and active sessions only. No model quota or Better Sidebar rendering tests.',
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
      missing: 'Check model and effort selections in Settings → Duet.',
      readonly: 'Read-only connection.',
      tools: 'Visible tools',
      locks: 'Resource locks',
      waiting: 'Waiting',
      jobs: 'Job service',
      restore: 'Dispatch removed on last shutdown',
      yes: 'Yes',
      no: 'No',
      session: 'Session model',
      policy: 'DSH controls tool access. Duet sets no call quotas. Read-only is a task instruction.',
      strategy: 'Token strategy',
      FAILOVER: 'Switched model',
      backup: 'Backup Operator',
      addBackup: 'Add backup',
      up: 'Move up',
      down: 'Move down',
      remove: 'Remove',
      duplicate: 'Choose distinct Operator models.',
      idleSeconds: 'Idle timeout (seconds, 10–900)',
      backupHint:
        'Try backups in order on outages, quota exhaustion or inactivity. Tasks may go to other providers. Never replay writes or commands.',
      balanced: 'Balanced',
      saveMode: 'Save',
      parallel: 'Concurrent orders per session',
      host: 'Host limit',
      balancedHint: 'Handle simple tasks directly; delegate bulk work.',
      saveHint: 'Prefer delegation without limiting direct tool use.',
      Pilot: 'Pilot',
      Operator: 'Operator',
      Reviewer: 'Reviewer',
      Native: 'Native subagent',
      all: 'All',
      live: 'Live',
      attention: 'Needs attention',
      finished: 'Finished',
      search: 'Search tasks, record IDs, sessions, status or models',
      noMatch: 'No matching records',
      overview: 'Activity',
      restart: 'Restart DSH after active tasks finish to load the updated statistics service.',
      breakdown: 'Model breakdown',
      unsettled: 'Settled records by start date, including cache.',
      incomplete: 'Partial usage; known tokens only',
      noUsage: 'No settled records in this period',
      more: 'Show more',
      updated: 'Updated',
      turn: 'Turn',
      partial: 'Could not load: ',
      paused: 'Same model · paused',
      same: 'Duet pauses when both roles use the same model and resumes when they differ.',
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
      inject: ['slots', 'locale', 'configForms', 'remote', 'remote.models', 'connection'],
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
          const [cap, setCap] = useState(null)
          useEffect(() => {
            let alive = true
            request({ action: 'policy' })
              .then((p) => {
                if (alive) setCap(p.host)
              })
              .catch(() => {})
            return () => {
              alive = false
            }
          }, [generation, source.revision])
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
            const models = ctx.remote.$on('llm/models-updated', changed)
            const reset = ctx.on('connection/reset', () => {
              setEdit(null)
              setNotice('')
              changed()
            })
            return () => {
              off()
              models()
              reset()
            }
          }, [])
          if (source.status !== 'ready' || !source.value)
            return h('p', { role: 'status' }, t(source.status === 'loading' ? 'loading' : 'unavailable'))
          const value = {
            strategy: 'save',
            parallel: 5,
            backups: [],
            idleSeconds: 300,
            ...(edit?.value ?? source.value),
          }
          value.strategy = normalizeStrategy(value.strategy)
          const groups = catalog?.groups ?? []
          const entries = new Map()
          for (const group of groups)
            for (const m of group.models) {
              const route = { provider: group.id, model: m.id, reasoningEffort: '' }
              entries.set(key(route), { route, efforts: m.reasoning?.efforts ?? [] })
            }
          const options = [...entries.values()]
          const primary = options.find(
            ({ route: r }) => r.provider === 'openai-codex' && r.model === 'gpt-6.3-astra',
          )
          const secondary = options.find(({ route: r }) => r.model === 'loop/deepseek-v4-flash')
          const follow = { provider: '', model: '', reasoningEffort: '' }
          const locked = saving || !source.writable
          function change(patch) {
            setNotice('')
            setEdit({ revision: edit?.revision ?? source.revision, value: { ...value, ...patch } })
          }
          function move(i, delta) {
            const backups = value.backups.slice()
            const [entry] = backups.splice(i, 1)
            if (delta) backups.splice(i + delta, 0, entry)
            change({ backups })
          }
          function role(field, index) {
            const backup = index !== undefined
            const route = backup ? value.backups[index] : (value[field] ?? {})
            const update = (r) =>
              change(
                backup ? { backups: value.backups.map((old, i) => (i === index ? r : old)) } : { [field]: r },
              )
            const picked = entries.get(key(route))
            const efforts = picked?.efforts ?? []
            const input = id + field
            return h(
              'fieldset',
              { disabled: locked, key: field },
              h('legend', null, backup ? `${t('backup')} ${index + 1}` : t(field)),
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
                      required: value.enabled && field !== 'pilot',
                      onChange: (e) => update(entries.get(e.target.value)?.route ?? follow),
                    },
                    h(
                      'option',
                      { value: '', disabled: field !== 'pilot' },
                      t(field === 'pilot' ? 'session' : 'choose'),
                    ),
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
                        onChange: (e) => update({ ...route, reasoningEffort: e.target.value }),
                      },
                      h('option', { value: '' }, t('auto')),
                      route.reasoningEffort &&
                        !efforts.some((e) => e.id === route.reasoningEffort) &&
                        h('option', { disabled: true, value: route.reasoningEffort }, t('unavailable')),
                      efforts.map((e) => h('option', { key: e.id, value: e.id }, e.name || e.id)),
                    ),
                  ),
              ),
              backup &&
                h(
                  'div',
                  { className: 'row' },
                  ...['up', 'down', 'remove'].map((k, i) =>
                    h(
                      'button',
                      {
                        key: k,
                        type: 'button',
                        disabled: i === 0 ? index === 0 : i === 1 && index === value.backups.length - 1,
                        onClick: () => move(index, [-1, 1, 0][i]),
                      },
                      t(k),
                    ),
                  ),
                ),
            )
          }
          async function save(event) {
            event.preventDefault()
            if (locked || !edit) return
            const roles = ['pilot', 'operator', 'reviewer']
            const onlyDisable =
              !value.enabled &&
              source.value.enabled &&
              roles.every((k) => value[k] === source.value[k]) &&
              value.idleSeconds === (source.value.idleSeconds ?? 300) &&
              JSON.stringify(value.backups) === JSON.stringify(source.value.backups ?? []) &&
              value.strategy === normalizeStrategy(source.value.strategy) &&
              value.parallel === (source.value.parallel ?? 5)
            const seen = new Set()
            const selections = [
              ...roles.map((field) => [field, value[field]]),
              ...value.backups.map((r, i) => ['backup' + i, r]),
            ]
            for (const [field, route] of onlyDisable ? [] : selections) {
              const operator = field === 'operator' || field.startsWith('backup')
              if (!operator && !route?.model) continue
              if (operator && seen.has(key(route))) {
                setNotice('duplicate')
                event.currentTarget.elements.namedItem(field)?.focus()
                return
              }
              if (operator) seen.add(key(route))
              const entry = entries.get(key(route))
              if (
                !entry &&
                field === 'operator' &&
                route?.model &&
                key(route) === key(source.value.operator) &&
                value.backups.some((r) => entries.has(key(r)))
              )
                continue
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
              const ops = (
                onlyDisable
                  ? ['enabled']
                  : [...roles, 'strategy', 'parallel', 'backups', 'idleSeconds', 'enabled']
              ).map((field) => ({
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
              h('h2', { id: id + '-title' }, 'Duet'),
              h(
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
            h('p', { className: 'quiet' }, t('scope')),
            h(
              'fieldset',
              null,
              h('legend', null, t('strategy')),
              h(
                'div',
                { className: 'fields' },
                h(
                  'div',
                  null,
                  h(
                    'select',
                    {
                      'aria-label': t('strategy'),
                      name: 'strategy',
                      disabled: locked,
                      value: value.strategy,
                      onChange: (e) => change({ strategy: e.target.value }),
                    },
                    ['balanced', 'save'].map((k) =>
                      h('option', { key: k, value: k }, t(k === 'save' ? 'saveMode' : k)),
                    ),
                  ),
                ),
                h(
                  'div',
                  null,
                  h(
                    'label',
                    null,
                    t('parallel'),
                    ' ',
                    h('input', {
                      type: 'number',
                      style: {
                        width: '5rem',
                        color: 'inherit',
                        background: 'transparent',
                        padding: '.4rem',
                        border: '1px solid var(--dsw-alias-border-l2,currentColor)',
                        borderRadius: '.4rem',
                      },
                      name: 'parallel',
                      min: 1,
                      step: 1,
                      max: cap ? Math.max(cap, source.value.parallel ?? 5) : Number.MAX_SAFE_INTEGER,
                      required: true,
                      disabled: locked,
                      value: value.parallel,
                      onChange: (e) =>
                        change({ parallel: e.target.value === '' ? '' : Number(e.target.value) }),
                    }),
                  ),
                ),
              ),
              h(
                'p',
                { className: 'quiet' },
                t(value.strategy + 'Hint'),
                ' ',
                t('host'),
                ': ',
                cap ?? t('unknown'),
                cap && value.parallel > cap ? ` → ${cap}` : '',
              ),
            ),
            !source.writable && h('p', null, t('readonly')),
            !catalog && h('progress', { 'aria-label': t('loading') }),
            catalog?.error && h('p', { role: 'alert' }, catalog.error),
            catalog?.failures?.length > 0 &&
              h('p', { role: 'status' }, t('partial'), catalog.failures.map((f) => f.name).join(', ')),
            primary &&
              secondary &&
              h(
                'div',
                { className: 'row' },
                h(
                  'button',
                  {
                    type: 'button',
                    disabled: locked,
                    onClick: () =>
                      change({
                        pilot: primary.route,
                        operator: secondary.route,
                        reviewer: follow,
                      }),
                  },
                  t('pair'),
                ),
                h('span', { className: 'quiet' }, 'GPT-6.3 Astra + Loop DeepSeek V4 Flash'),
              ),
            role('pilot'),
            role('operator'),
            ...value.backups.map((_, i) => role('backup' + i, i)),
            h(
              'div',
              { className: 'row spread' },
              h(
                'button',
                {
                  type: 'button',
                  disabled: locked || !groups.length,
                  onClick: () => change({ backups: [...value.backups, follow] }),
                },
                t('addBackup'),
              ),
              h(
                'label',
                { htmlFor: id + 'idle' },
                t('idleSeconds'),
                ' ',
                h('input', {
                  id: id + 'idle',
                  type: 'number',
                  name: 'idleSeconds',
                  required: true,
                  min: 10,
                  max: 900,
                  step: 1,
                  disabled: locked,
                  value: value.idleSeconds,
                  onChange: (e) =>
                    change({ idleSeconds: e.target.value === '' ? '' : Number(e.target.value) }),
                }),
              ),
            ),
            h('p', { className: 'quiet' }, t('backupHint')),
            key(value.pilot) &&
              key(value.pilot) === key(value.operator) &&
              h('p', { role: 'status' }, t('same')),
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
            value.reviewer?.model && role('reviewer'),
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
              catalog?.error || catalog?.failures?.length || !groups.length
                ? h(
                    'button',
                    { type: 'button', disabled: saving, onClick: () => refresh((n) => n + 1) },
                    t('reload'),
                  )
                : null,
            ),
            h('p', { role: 'status' }, saving ? t('loading') : notice ? t(notice) : ''),
          )
        }
        async function request(payload, signal) {
          const deadline = AbortSignal.timeout(8000)
          const result = await ctx.connection.rpc.call('/dsh-duet', 'api', payload,
            signal ? AbortSignal.any([signal, deadline]) : deadline)
          if (!result.ok) throw Error(result.error.code)
          return result.value
        }
        const route = (r) =>
          r?.model ? [r.provider, r.model, r.reasoningEffort].filter(Boolean).join(' / ') : t('unknown')
        const emptySubscribe = () => () => {},
          emptyModel = () => null
        function Picker({ value, title, label, disabled, choose, retry }) {
          const id = useId(),
            trigger = useRef(null),
            panel = useRef(null)
          const [open, setOpen] = useState(false)
          const keyboard = useRef(false)
          const modes = ['balanced', 'save', 'off']
          const name = (mode) => t(mode === 'save' ? 'saveMode' : mode)
          const native = 'popover' in HTMLElement.prototype
          const focusGroup = 'focusGroup' in HTMLElement.prototype
          useEffect(() => {
            const menu = panel.current,
              button = trigger.current
            if (!menu || !button) return
            const place = () => {
              if (CSS.supports('position-area: block-start span-inline-end')) return
              const r = button.getBoundingClientRect()
              menu.style.left = Math.max(4, Math.min(innerWidth - menu.offsetWidth - 4, r.left)) + 'px'
              menu.style.top =
                Math.max(
                  4,
                  r.top > menu.offsetHeight + 6
                    ? r.top - menu.offsetHeight - 6
                    : Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 4),
                ) + 'px'
            }
            const toggle = () => {
              const shown = menu.matches(':popover-open')
              setOpen(shown)
              if (!shown) return
              place()
              if (keyboard.current) menu.querySelector('button').focus()
              else button.focus({ preventScroll: true })
            }
            const outside = (event) => {
              if (!menu.contains(event.target) && event.target !== button) menu.hidePopover()
            }
            menu.addEventListener('toggle', toggle)
            document.addEventListener('focusin', outside)
            window.addEventListener('resize', place)
            return () => {
              menu.removeEventListener('toggle', toggle)
              document.removeEventListener('focusin', outside)
              window.removeEventListener('resize', place)
            }
          }, [retry])
          useEffect(() => {
            if (disabled) panel.current?.hidePopover()
          }, [disabled])
          if (!native && !retry)
            return h(
              'select',
              {
                className: 'duet-toggle',
                'aria-label': 'Duet',
                title,
                value,
                disabled,
                onChange: (e) => choose(e.target.value),
              },
              modes.map((mode) => h('option', { key: mode, value: mode }, 'Duet · ' + name(mode))),
            )
          const close = () => {
            panel.current?.hidePopover()
            trigger.current?.focus()
          }
          function keys(e) {
            if (e.key === 'Tab') return close()
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              return close()
            }
            if (focusGroup || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
            const items = [...e.currentTarget.querySelectorAll('button')]
            const next =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? items.length - 1
                  : (items.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
            e.preventDefault()
            e.stopPropagation()
            items[next].focus()
          }
          const invoke =
            'commandForElement' in HTMLButtonElement.prototype
              ? { commandfor: id, command: 'toggle-popover' }
              : { popoverTarget: id }
          return h(
            'span',
            { className: 'duet-switch' },
            h(
              'style',
              null,
              `
              .duet-switch{display:inline-flex}
              .duet-toggle{display:inline-flex;align-items:center;gap:.32rem;font:inherit;font-size:.78rem;white-space:nowrap;line-height:1.3;padding:.24rem .56rem;color:var(--dsw-alias-label-secondary);border-radius:2rem;border:1px solid var(--dsw-alias-border-l2,currentColor);background:transparent;cursor:pointer}
              .duet-toggle[data-on=true],.duet-toggle[aria-expanded=true]{color:var(--dsw-alias-state-business-primary);border-color:currentColor;background:color-mix(in srgb,currentColor 9%,transparent)}
              .duet-toggle:hover:not(:disabled),.duet-options button:is(:hover,:focus-visible){background:var(--dsw-alias-interactive-bg-hover)}
              .duet-toggle:focus-visible,.duet-options button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
              .duet-toggle:disabled{opacity:.65;cursor:default}
              .duet-options{position:fixed;font:inherit;font-size:.85rem;min-width:8rem;padding:4px;max-height:90vh;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:0 6px 22px #0002}
              @supports (position-area:block-start span-inline-end){.duet-options{inset:auto;margin:6px 0;position-area:block-start span-inline-end;position-try-fallbacks:flip-inline,flip-block,flip-block flip-inline}}
              @supports not (position-area:block-start span-inline-end){.duet-options{inset:auto;margin:0}}
              .duet-options button{display:flex;align-items:center;gap:.4rem;padding:0 .7rem;min-height:34px;width:100%;background:transparent;border:0;border-radius:8px;color:inherit;font:inherit;cursor:pointer}
              .duet-options button:before{content:'';width:1rem}
              .duet-options button[aria-checked=true]{color:var(--dsw-alias-state-business-primary);font-weight:600}
              .duet-options button[aria-checked=true]:before{content:'✓' / ''}
            `,
            ),
            h(
              'button',
              {
                ref: trigger,
                id: id + '-button',
                type: 'button',
                className: 'duet-toggle',
                title,
                disabled,
                'data-on': value !== 'off',
                'aria-live': 'polite',
                ...(retry ? {} : { ...invoke, 'aria-haspopup': 'menu', 'aria-expanded': open }),
                onClick: (e) => {
                  if (retry) return choose()
                  keyboard.current = e.detail === 0
                },
                onKeyDown: (e) => {
                  if (retry || e.key !== 'ArrowDown') return
                  e.preventDefault()
                  if (panel.current.matches(':popover-open')) panel.current.querySelector('button').focus()
                  else e.currentTarget.click()
                },
              },
              'Duet · ' + label,
              !retry &&
                h(
                  'svg',
                  { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': true },
                  h('path', {
                    d: open ? 'M1 3 L5 7 L9 3' : 'M1 7 L5 3 L9 7',
                    stroke: 'currentColor',
                    strokeWidth: 1.4,
                    fill: 'none',
                  }),
                ),
            ),
            !retry &&
              h(
                'div',
                { id, ref: panel, popover: 'auto', className: 'duet-options' },
                h(
                  'div',
                  {
                    focusgroup: 'menu nomemory',
                    role: focusGroup ? undefined : 'menu',
                    'aria-labelledby': id + '-button',
                    onKeyDown: keys,
                  },
                  h(
                    'div',
                    { role: 'group', 'aria-label': 'Duet' },
                    modes.map((mode) =>
                      h(
                        'button',
                        {
                          key: mode,
                          type: 'button',
                          role: 'menuitemradio',
                          'aria-checked': value === mode,
                          tabIndex: focusGroup ? undefined : -1,
                          onPointerMove: (e) => e.currentTarget.focus({ preventScroll: true }),
                          onClick: () => {
                            close()
                            if (mode !== value && !disabled) choose(mode)
                          },
                        },
                        name(mode),
                      ),
                    ),
                  ),
                ),
              ),
          )
        }
        function Switch({ sessionId, useSession }) {
          const running = useSession((s) => s.running),
            child = useSession((s) => !!s.subagent)
          const store =
            sessionId && !child ? ctx.get('modelDirectories')?.directoryFor(sessionId).store : null
          const selected = useSyncExternalStore(
            store ? (fn) => store.subscribe(fn) : emptySubscribe,
            store ? () => store.getSnapshot() : emptyModel,
          )?.current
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
            } catch (err) {
              if (seq.current === token)
                fail(
                  err.message === 'models'
                    ? 'missing'
                    : ['forbidden', 'stale'].includes(err.message)
                      ? err.message
                      : 'error',
                )
            } finally {
              if (seq.current === token) lock(false)
            }
          }
          useEffect(() => {
            fail(false)
            if (sessionId && !child) load()
            const reload = () => {
              if (sessionId && !child) load()
            }
            const reset = ctx.on('connection/reset', reload)
            const off = ctx.remote.$on('llm/adapters-updated', reload)
            return () => {
              reset()
              off()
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
          const on = !!current?.enabled
          const primary = key(current?.primary)
          const paused =
            on && !!primary && [key(selected ?? current?.pilot), key(current.fixed)].includes(primary)
          const setup = current && !current.ready && !current.active
          const value = on ? normalizeStrategy(current.strategy) : 'off'
          const modeLabel = t(value === 'save' ? 'saveMode' : value)
          const pending = on && running && (!current.active || current.activeStrategy !== value)
          const label = error
            ? t(error === 'missing' ? 'guide' : 'retry')
            : !current || busy
              ? '…'
              : current.draining
                ? t('draining')
                : modeLabel
          const title = error
            ? t(error)
            : setup
              ? t('missing')
              : [
                  ...(paused ? [t('same')] : pending ? [t('next')] : []),
                  t('pilot') +
                    ': ' +
                    (selected
                      ? route(selected)
                      : current?.pilot?.model
                        ? route(current.pilot)
                        : t('session')),
                  t('operator') + ': ' + route(current?.primary ?? current?.operator),
                  current?.mode === 'inherit' ? t('inherit') : modeLabel,
                  t('toggleHelp'),
                ].join('\n')
          return h(Picker, {
            key: sessionId,
            value,
            label,
            title,
            retry: !!error,
            disabled: busy || (!error && (!current || current.draining || !source.writable)),
            choose(mode) {
              if (error) return load()
              if (mode === 'off') return load('stop', 'off')
              if (setup) return fail('missing')
              return load('mode', mode)
            },
          })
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
              `${t('locks')}: ${check.locks.length}`,
            ),
            check.locks.map((l, i) =>
              h('p', { key: i }, l.owner, l.waiting ? ` · ${t('waiting')}: ${l.blockers.join(', ')}` : ''),
            ),
            check.sessions.map((s) =>
              h(
                'details',
                { key: s.session },
                h('summary', null, s.session, ' · Pilot: ', route(s.pilot)),
                h('p', null, t('tools'), ': ', s.tools.join(', ')),
              ),
            ),
          )
        }
        const boardCSS = `
.duet-dashboard{container:duet / inline-size;--line:var(--dsw-alias-border-l2,currentColor);--tint:color-mix(in srgb,currentColor 4%,transparent);--Pilot:var(--dsw-alias-state-business-primary,currentColor);--Operator:var(--dsw-alias-state-success-primary,var(--dsw-alias-label-secondary));--Reviewer:var(--dsw-alias-state-warning-primary,currentColor);width:100%;max-width:86rem;max-height:100%;height:100%;align-content:start;grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere;font-variant-numeric:tabular-nums;padding:clamp(.85rem,2.4vw,2.5rem);gap:1.35rem}
.duet-dashboard h1{font-size:1.55rem;margin:0;letter-spacing:-.04em}.duet-dashboard h2{font-size:1.05rem}.duet-dashboard button{min-height:2.15rem;font-size:.85rem}.duet-dashboard button:hover,.duet-dashboard summary:hover{background:var(--tint)}
.duet-dashboard .segment{display:inline-flex;gap:.18rem;background:var(--tint);padding:.22rem;border-radius:.65rem;flex-wrap:wrap}.duet-dashboard .segment button{border:0;background:transparent;min-width:3rem}.duet-dashboard button[aria-pressed=true]{background:var(--dsw-alias-bg-base);box-shadow:0 0 0 1px var(--line);font-weight:650;color:var(--Pilot)}
.duet-dashboard .board{border:1px solid var(--line);border-radius:1rem;padding:1.15rem;display:grid;gap:1rem;background:linear-gradient(120deg,color-mix(in srgb,var(--Pilot) 5%,transparent),transparent 60%)}
.duet-dashboard .plot{display:grid;gap:1.5rem;grid-template-columns:minmax(0,1fr)}.duet-dashboard .plot aside{display:grid;align-content:center;gap:.62rem}.duet-dashboard .number{font-size:clamp(1.4rem,3.4cqi,2.25rem);font-weight:620;line-height:1.2;letter-spacing:-.04em}
.duet-dashboard .bars{display:flex;gap:.2rem;background:repeating-linear-gradient(to top,transparent 0 calc(25% - 1px),var(--line) calc(25% - 1px) 25%) 0 0/100% 9rem no-repeat;align-items:start}
.duet-dashboard .bars button{display:grid;gap:.4rem;flex:1;min-width:0;justify-items:center;align-content:start;padding:0;border:0;background:transparent;font-size:.73rem;box-shadow:none;white-space:nowrap}.duet-dashboard .bars button:is(:hover,[aria-pressed=true]){background:var(--tint);text-decoration:underline;text-underline-offset:.3em}
.duet-dashboard .stack{display:flex;flex-direction:column-reverse;height:9rem;width:55%;max-width:2.6rem;overflow:hidden}.duet-dashboard .stack i{border-radius:.22rem;box-shadow:inset 0 -1px var(--dsw-alias-bg-base)}.duet-dashboard .dot{display:inline-block;width:.62rem;height:.62rem;border-radius:.2rem;margin-inline-end:.45rem}
.duet-dashboard .strip{padding-block-start:.85rem;border-top:1px solid var(--line);gap:1rem;font-size:.9rem}.duet-dashboard .scroll{overflow:auto}.duet-dashboard table{border-collapse:collapse;width:100%;font-size:.85rem}.duet-dashboard :is(th,td){padding:.55rem;white-space:nowrap;text-align:end;border-bottom:1px solid var(--line)}.duet-dashboard :is(td,th):nth-child(-n+3){text-align:start}.duet-dashboard meter{display:block}
.duet-dashboard summary{cursor:pointer;padding:.65rem 0}.duet-dashboard input[type=search]{min-width:0;flex:1 1 13rem;background:var(--tint);color:inherit;font:inherit;font-size:.87rem;border:1px solid var(--line);border-radius:.65rem;padding:.55rem .75rem}.duet-dashboard select{width:auto;min-height:2.2rem;font-size:.87rem}
.duet-dashboard .entry{border-block-end:1px solid var(--line)}.duet-dashboard .entry summary{display:grid;grid-template-columns:1fr auto;align-items:center;gap:.45rem 1rem;font-size:.9rem;padding:.85rem .25rem}.duet-dashboard .subject{grid-column:1/-1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.duet-dashboard .entry[open] .subject{white-space:normal}.duet-dashboard .subject:before{content:'›';display:inline-block;margin-right:.6rem}.duet-dashboard [open]>.rowTitle .subject:before{transform:rotate(90deg)}.duet-dashboard .badge{width:fit-content;background:var(--tint);padding:.16rem .55rem;border-radius:1rem;font-size:.79rem}.duet-dashboard .live{color:var(--Pilot)}.duet-dashboard .attention{border:1px dashed currentColor}.duet-dashboard .meta{padding:.8rem 1rem;background:var(--tint);border-radius:.6rem;margin-bottom:.7rem}.duet-dashboard pre{white-space:pre-wrap;font:inherit;user-select:text}
@container duet (min-width:46rem){.duet-dashboard .plot{grid-template-columns:minmax(0,1fr) minmax(14rem,28%)}.duet-dashboard .plot aside{border-left:1px solid var(--line);padding-left:1.5rem}.duet-dashboard .entry summary{grid-template-columns:minmax(0,1fr) 6rem 7rem 8rem 8rem}.duet-dashboard .subject{grid-column:auto}.duet-dashboard .amount{text-align:end}}
@container duet (max-width:30rem){.duet-dashboard .bars button{font-size:.65rem}.duet-dashboard .board{padding:.65rem}.duet-dashboard .bars button:nth-child(even):not(:last-child):not([aria-pressed=true]) small{visibility:hidden}}`
        const roles = ['Pilot', 'Operator', 'Reviewer', 'Native']
        const dot = (role) =>
          h('i', { className: 'dot', style: { background: roleColor(role) }, 'aria-hidden': true })
        const roleColor = (role) => role === 'Native' ? '#a855f7' : `var(--${role})`
        const number = (n) => n.toLocaleString()
        const amount = (value, missing) => !Number.isSafeInteger(value) || value < 0 || (missing && !value)
          ? t('unknown') : number(value) + (missing ? '*' : '')
        const tokens = (r) => amount(r.tokens, r.missing)
        function segment(keys, value, choose, label, render = t, disabled = false) {
          return h(
            'div',
            { className: 'segment', role: 'group', 'aria-label': label },
            keys.map((k) =>
              h(
                'button',
                { type: 'button', key: k, disabled, 'aria-pressed': k === value, onClick: () => choose(k) },
                render(k),
              ),
            ),
          )
        }
        function Trend({ series, current, select, period, pick, busy }) {
          const [metric, changeMetric] = useState('Tokens')
          const byRuns = metric === 'runs'
          const unit = byRuns ? t('runs') : 'Tokens'
          const value = (b, k) => byRuns ? b.byRole.get(k)?.runs ?? 0 : b[k] ?? 0
          const total = (b) => byRuns ? b.runs : roles.reduce((sum, k) => sum + value(b, k), 0)
          const display = (b, k) => {
            const stats = k ? b.byRole.get(k) : b
            if (!stats?.runs) return '—'
            return amount(k ? value(b, k) : total(b), !byRuns && (stats.missing || b.partialRoles?.includes(k)))
          }
          const max = Math.max(1, ...series.map(total))
          const label = (b) => [b.period, `${unit}: ${display(b)}`,
            ...roles.map((k) => `${t(k)}: ${display(b, k)}`),
            !b.runs ? t('noUsage') : b.missing ? t('incomplete') : '',
          ].filter(Boolean).join(' · ')
          function navigate(e, index) {
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
            const last = series.length - 1
            const next = { Home: 0, End: last, ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(last, index + 1) }[e.key]
            if (!Number.isInteger(next)) return
            e.preventDefault()
            e.currentTarget.parentElement.children[next].focus()
            select(series[next].period)
          }
          return h(
            'section',
            { className: 'board' },
            h(
              'div',
              { className: 'row spread' },
              h('h2', null, t('totals')),
              segment(['Tokens', 'runs'], metric, changeMetric, t('metric'), (k) => k === 'runs' ? t(k) : k),
              segment(
                ['day', 'week', 'month'],
                period,
                (k) => {
                  select(null)
                  pick(k)
                },
                t('period'),
                t,
                busy,
              ),
            ),
            h(
              'div',
              { className: 'plot' },
              h(
                'div',
                { className: 'bars', role: 'group', 'aria-label': t('period') + ' · ' + unit },
                series.map((b, index) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      key: b.period,
                      'aria-label': label(b),
                      title: label(b),
                      'aria-pressed': current === b,
                      tabIndex: current === b ? 0 : -1,
                      onKeyDown: (e) => navigate(e, index),
                      onClick: () => select(b.period),
                    },
                    h(
                      'span',
                      { className: 'stack' },
                      roles.map((k) =>
                        h('i', {
                          key: k,
                          style: {
                            background: roleColor(k),
                            height: (100 * value(b, k)) / max + '%',
                            minHeight: value(b, k) ? 2 : 0,
                          },
                        }),
                      ),
                    ),
                    h('small', null, b.period.slice(5), b.missing ? '*' : ''),
                  ),
                ),
              ),
              h(
                'aside',
                { 'aria-live': 'polite' },
                h('span', { className: 'quiet' }, current.period, ' · ', unit),
                h('strong', { className: 'number' }, display(current)),
                roles.map((k) =>
                  h(
                    'div',
                    { key: k, className: 'row spread' },
                    h('span', null, dot(k), t(k)),
                    h('b', null, display(current, k)),
                  ),
                ),
              ),
            ),
            h(
              'div',
              { className: 'row strip' },
              ['runs', 'accepted', 'rework', 'takeovers'].map((k) =>
                h('span', { key: k }, t(k), ' ', h('strong', null, current[k])),
              ),
              current.runs > 0 && Number.isFinite(current.ms) && h('span', null, t('average'), ' ',
                h('strong', null, (current.ms / current.runs / 1000).toFixed(1))),
              current.missing > 0 && h('span', null, t('gaps'), ' ', h('strong', null, `${current.missing}/${current.runs}`)),
              !current.runs && h('span', null, t('noUsage')),
            ),
            h(
              'p',
              { className: 'quiet' },
              t('unsettled'),
              series.some((b) => b.missing) ? ' * ' + t('incomplete') : '',
            ),
          )
        }
        function category(r) {
          if (
            (!r.ended && !r.live) ||
            ['BLOCKED', 'INTERRUPTED', 'REWORK', 'REDESIGN', 'INVESTIGATE'].includes(r.status)
          )
            return 'attention'
          return r.live ? 'live' : 'finished'
        }
        function Dashboard() {
          const [period, pick] = useState('day'),
            [focus, select] = useState(null),
            [scope, setScope] = useState('recent'),
            [gaps, onlyGaps] = useState(false),
            [data, set] = useState(null),
            [check, inspect] = useState(null),
            [outdated, markOutdated] = useState(false),
            [error, fail] = useState(null),
            [busy, lock] = useState(false),
            [query, search] = useState(''),
            [role, filterRole] = useState('all'),
            [filter, choose] = useState('all'),
            [count, show] = useState(20)
          const pending = useRef(null)
          async function load(action = 'summary', extra = {}, quiet = false) {
            if (quiet && pending.current) return
            pending.current?.abort()
            const controller = new AbortController()
            pending.current = controller
            lock(!quiet)
            try {
              const reply = await request({ action, period, recent: scope !== 'archive', ...extra }, controller.signal)
              if (controller.signal.aborted) return
              fail(null)
              if (action === 'check') inspect(reply)
              else {
                set({ ...reply, time: new Date() })
                markOutdated(false)
              }
            } catch (err) {
              if (controller.signal.aborted) return
              if (err.message === 'forbidden') {
                set(null)
                inspect(null)
                fail('forbidden')
              } else if (action === 'summary') markOutdated(true)
              else fail('error')
            } finally {
              if (pending.current === controller) {
                lock(false)
                pending.current = null
              }
            }
          }
          const archive = scope === 'archive'
          useEffect(() => {
            load()
            const refresh = () => {
              if (!document.hidden) load('summary', {}, true)
            }
            const timer = setInterval(refresh, 15000)
            const off = ctx.on('connection/reset', () => {
              set(null)
              inspect(null)
              load()
            })
            document.addEventListener('visibilitychange', refresh)
            return () => {
              off()
              clearInterval(timer)
              document.removeEventListener('visibilitychange', refresh)
              pending.current?.abort()
              pending.current = null
            }
          }, [period, archive])
          const button = (key, click) =>
            h('button', { type: 'button', disabled: busy, onClick: click }, t(key))
          const totals = data?.totals ?? [],
            series = insights(data?.timeline ?? [], totals),
            current = series.find((b) => b.period === focus) ?? series.at(-1),
            periods = new Set(series.map((b) => b.period)),
            rows = !current || archive ? totals : scope === 'selected'
              ? totals.filter((r) => r.period === current.period) : totals.filter((r) => periods.has(r.period)),
            max = rows.reduce((v, r) => Math.max(v, r.tokens), 1),
            records = data?.history ?? []
          const caption = (r) => {
            if (r.role !== 'Pilot') return r.goal
            const child = records.find(
              (x) =>
                x.session === r.session &&
                x.role === 'Operator' &&
                x.started >= r.started &&
                x.started <= (r.ended ?? Infinity),
            )
            return (child?.goal ?? r.model) + ' · ' + r.goal.replace(/^Turn /, t('turn') + ' ')
          }
          const status = (r) => (!r.ended && !r.live ? t('pending') : zh[r.status] ? t(r.status) : r.status)
          const visible = records.filter(
            (r) =>
              (role === 'all' || r.role === role) &&
              (!gaps || r.missing || (r.ended != null && r.tokens == null)) &&
              [caption(r), r.session, r.status, status(r), r.model, r.goal, r.id]
                .join(' ')
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
          )
          const subset = (k) => (k === 'all' ? visible : visible.filter((r) => category(r) === k))
          const matches = subset(filter)
          function record(r) {
            const interrupted = !r.ended && !r.live
            return h(
              'details',
              { key: r.id, className: 'entry' },
              h(
                'summary',
                { className: 'rowTitle' },
                h('span', { className: 'subject', title: caption(r) }, caption(r)),
                h('span', null, dot(r.role), t(r.role)),
                h('span', { className: 'badge ' + category(r) }, status(r)),
                h(
                  'span',
                  { className: 'quiet' },
                  new Date(r.started).toLocaleString(undefined, {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  }),
                ),
                h('span', { className: 'amount' }, tokens(r)),
              ),
              h(
                'div',
                { className: 'meta' },
                h(
                  'p',
                  null,
                  r.model,
                  ' · ',
                  tokens(r),
                  ' Tokens · ',
                  r.ended || r.live
                    ? `${(((r.ended ?? data.time.getTime()) - r.started) / 1000).toFixed(1)} ${t('elapsed')}`
                    : '—',
                ),
                h('p', { className: 'quiet' }, r.session, ' / ', r.id, ' · ', r.status),
                r.evidence && h('pre', null, r.evidence),
                interrupted && h('p', null, t('recovery')),
                interrupted && button('close', () => load('close', { session: r.session, id: r.id })),
              ),
            )
          }
          return h(
            'section',
            { className: 'duet-settings duet-dashboard' },
            h('style', null, css + boardCSS),
            h(
              'div',
              { className: 'row spread' },
              h(
                'div',
                null,
                h('h1', null, 'Duet · ', t('overview')),
                data?.policy &&
                  h(
                    'p',
                    { className: 'quiet' },
                    t(data.policy.mode === 'save' ? 'saveMode' : data.policy.mode),
                    ' · ',
                    t('parallel'),
                    ' ',
                    data.policy.limit,
                  ),
              ),
              h(
                'div',
                { className: 'row' },
                h(
                  'span',
                  { className: 'quiet' },
                  busy ? t('loading') : data ? t('updated') + ' ' + data.time.toLocaleTimeString() : '',
                ),
                button('refresh', () => load()),
                button('check', () => (check ? inspect(null) : load('check'))),
              ),
            ),
            error && h('p', { role: 'alert' }, t(error)),
            outdated && (data || !error) && h('p', { role: 'alert' }, t(data ? 'outdated' : 'error')),
            check && h(Diagnostics, { check }),
            data && (!data.timeline?.length || data.timeline.some((b) => !Number.isFinite(b.Native))) &&
              h('p', { role: 'status' }, t('restart')),
            current && h(Trend, { series, current, select, period: data.period, pick, busy }),
            data &&
              h(
                'details',
                null,
                h('summary', null, t('breakdown')),
                current && segment(['selected', 'recent', 'archive'], scope, setScope, t('breakdown'),
                  (k) => k === 'selected' ? `${t(k)} · ${current.period}` : t(k), busy),
                archive && data.recent ? h('p', null, t(busy ? 'loading' : 'unavailable')) :
                !rows.length ? h('p', { className: 'quiet' }, t('noUsage')) : h(
                  'div',
                  { className: 'scroll', tabIndex: 0 },
                  h(
                    'table',
                    null,
                    h('caption', null, t(data.period ?? period) + ' · ' + t('totals'),
                      rows.some((r) => r.missing) ? ' * ' + t('incomplete') : ''),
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
                          h('td', null, t(r.role)),
                          h('td', null, r.model),
                          h(
                            'td',
                            null,
                            tokens(r),
                            r.tokens > 0 && h('meter', { 'aria-hidden': true, value: r.tokens, max }),
                          ),
                          h('td', null, (r.ms / 1000).toFixed(1)),
                          [r.runs, r.accepted, r.rework, r.takeovers].map((v, i) => h('td', { key: i }, v)),
                        ),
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
            h(
              'div',
              { className: 'row' },
              segment(
                ['all', 'live', 'attention', 'finished'],
                filter,
                (k) => {
                  choose(k)
                  show(20)
                },
                t('history'),
                (k) => t(k) + ' ' + subset(k).length,
              ),
              h('input', {
                type: 'search',
                value: query,
                placeholder: t('search'),
                'aria-label': t('search'),
                onChange: (e) => {
                  search(e.target.value)
                  show(20)
                },
              }),
              h(
                'select',
                {
                  'aria-label': t('role'),
                  value: role,
                  onChange: (e) => {
                    filterRole(e.target.value)
                    show(20)
                  },
                },
                ['all', ...roles].map((k) =>
                  h('option', { key: k, value: k }, k === 'all' ? t('role') + ' · ' + t(k) : t(k)),
                ),
              ),
            ),
            h('div', { className: 'row' },
              h('button', { type: 'button', 'aria-pressed': gaps, onClick: () => {
                onlyGaps(!gaps)
                show(20)
              } }, t('gaps')),
              (gaps || query || role !== 'all' || filter !== 'all') && h('button', {
                type: 'button', onClick: () => {
                  onlyGaps(false)
                  search('')
                  filterRole('all')
                  choose('all')
                  show(20)
                },
              }, t('clearFilters')),
            ),
            data && !matches.length && h('p', { role: 'status' }, t(records.length ? 'noMatch' : 'empty')),
            h('div', null, matches.slice(0, count).map(record)),
            matches.length > count && button('more', () => show(count + 20)),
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
