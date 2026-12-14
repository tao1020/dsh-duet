window.__ModuleLoader__.load({
  id: 'dsh-duet',
  factory(require) {
    const { createElement: h, useState, useId, useEffect, useSyncExternalStore } = require('react')
    const ns = 'dsh-duet'
    const zh = {
      active: '已启用', inactive: '已关闭', enable: '启用 Duet', pilot: '对话、规划和验收', operator: '子会话执行工具',
      scope: '保存后，所有主会话下次从空闲开始工作时生效。任务和执行内容可能交给另一家模型服务商。',
      model: '模型', effort: '推理强度', choose: '选择模型', auto: '模型默认', save: '保存设置', reset: '放弃更改',
      loading: '正在加载…', reload: '刷新模型', saved: '设置已保存', failed: '保存失败，请放弃更改后重试。',
      unavailable: '当前不可用', missing: '请为两个角色选择可用的模型和推理强度。', readonly: '此连接无法修改设置。',
      partial: '以下服务商加载失败：', same: '两个角色使用同一模型，不会分摊到其他订阅。',
    }
    const en = {
      active: 'On', inactive: 'Off', enable: 'Enable Duet', pilot: 'Chat, planning and review', operator: 'Tool use in a child session',
      scope: 'Applies to all main sessions the next time they start from idle. Another provider may receive tasks and execution data.',
      model: 'Model', effort: 'Reasoning effort', choose: 'Select a model', auto: 'Model default', save: 'Save changes', reset: 'Discard changes',
      loading: 'Loading…', reload: 'Refresh models', saved: 'Settings saved', failed: 'Save failed. Discard changes and try again.',
      unavailable: 'Unavailable', missing: 'Select an available model and effort for both roles.', readonly: 'Read-only connection.',
      partial: 'Could not load: ', same: 'Both roles use the same model. Usage will not be split across subscriptions.',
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
    const key = route => route?.model ? JSON.stringify([route.provider,route.model]) : ''
    return {
      inject: ['slots','locale','configForms','remote','remote.models'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns,{zh,en}))
        const t = ctx.locale.bind(ns)
        const form = ctx.configForms.get(ns)
        const subscribe = fn => form.subscribe(fn)
        const snapshot = () => form.getSnapshot()
        function Settings() {
          const id = useId()
          const source = useSyncExternalStore(subscribe,snapshot)
          const [edit,setEdit] = useState(null)
          const [saving,setSaving] = useState(false)
          const [notice,setNotice] = useState('')
          const [catalog,setCatalog] = useState(null)
          const [generation,refresh] = useState(0)
          useEffect(() => {
            let alive = true
            setCatalog(null)
            ctx.remote.models.catalog().then(reply => {
              if (alive) setCatalog(reply.ok ? reply.value : {error:reply.error.message})
            }).catch(error => { if (alive) setCatalog({error:String(error)}) })
            return () => { alive=false }
          },[generation])
          useEffect(() => {
            const changed = () => refresh(n=>n+1)
            const off = ctx.remote.$on('llm/adapters-updated',changed)
            const reset = ctx.on('connection/reset',()=>{setEdit(null);setNotice('');changed()})
            return () => { off();reset() }
          },[])
          if (source.status !== 'ready' || !source.value) return h('p',{role:'status'},t(source.status==='loading'?'loading':'unavailable'))
          const value = edit?.value ?? source.value
          const groups = catalog?.groups ?? []
          const entries = new Map()
          for (const group of groups) for (const m of group.models) {
            const route = {provider:group.id,model:m.id,reasoningEffort:''}
            entries.set(key(route),{route,efforts:m.reasoning?.efforts ?? []})
          }
          const locked = saving || !source.writable
          function change(patch) {
            setNotice('')
            setEdit({revision:edit?.revision ?? source.revision,value:{...value,...patch}})
          }
          function role(field,title) {
            const route = value[field] ?? {}
            const picked = entries.get(key(route))
            const efforts = picked?.efforts ?? []
            const input = id+field
            return h('fieldset',{disabled:locked},h('legend',null,title,' · ',t(field)),
              h('div',{className:'fields'},h('div',null,h('label',{htmlFor:input},t('model')),
                h('select',{id:input,name:field,value:key(route),disabled:!groups.length,required:value.enabled,
                  onChange:e=>change({[field]:entries.get(e.target.value).route})},
                  h('option',{value:'',disabled:true},t('choose')),
                  !picked && route.model && h('option',{value:key(route),disabled:true},`${route.provider}/${route.model} · ${t('unavailable')}`),
                  groups.map(g=>h('optgroup',{key:g.id,label:g.name||g.id},g.models.map(m=>h('option',{
                    key:m.id,value:key({provider:g.id,model:m.id}),
                  },`${g.name||g.id} · ${m.name||m.id}`)))))),
                (efforts.length>0 || !!route.reasoningEffort) && h('div',null,h('label',{htmlFor:input+'-effort'},t('effort')),
                  h('select',{id:input+'-effort',name:field+'Effort',value:route.reasoningEffort||'',
                    onChange:e=>change({[field]:{...route,reasoningEffort:e.target.value}})},
                    h('option',{value:''},t('auto')),
                    route.reasoningEffort && !efforts.some(e=>e.id===route.reasoningEffort) && h('option',{disabled:true,value:route.reasoningEffort},t('unavailable')),
                    efforts.map(e=>h('option',{key:e.id,value:e.id},e.name||e.id))))))
          }
          async function save(event) {
            event.preventDefault()
            if (locked || !edit) return
            if (value.enabled) for (const field of ['pilot','operator']) {
              const route=value[field], entry=entries.get(key(route))
              if (!entry || (route.reasoningEffort && !entry.efforts.some(e=>e.id===route.reasoningEffort))) {
                setNotice('missing');event.currentTarget.elements.namedItem(field)?.focus();return
              }
            }
            setSaving(true)
            try {
              const ops=['pilot','operator','enabled'].map(field=>({op:'set',path:[field],value:value[field]}))
              if (!await form.mutate(ops,edit.revision)) throw Error('refused')
              setEdit(null);setNotice('saved')
            } catch { setNotice('failed') } finally { setSaving(false) }
          }
          return h('form',{className:'duet-settings',onSubmit:save,'aria-labelledby':id+'-title'},h('style',null,css),
            h('div',{className:'row spread'},h('h2',{id:id+'-title'},'Duet · ',t(source.value.enabled?'active':'inactive')),
              h('div',{className:'row toggle'},h('input',{id,name:'enabled',type:'checkbox',role:'switch',checked:value.enabled,
                disabled:locked,onChange:e=>change({enabled:e.target.checked})}),h('label',{htmlFor:id},t('enable')))),
            h('p',{className:'quiet'},t('scope')),
            !source.writable && h('p',null,t('readonly')),
            !catalog && h('progress',{'aria-label':t('loading')}),
            catalog?.error && h('p',{role:'alert'},catalog.error),
            catalog?.failures?.length>0 && h('p',{role:'status'},t('partial'),catalog.failures.map(f=>f.name).join(', ')),
            role('pilot','Pilot'),role('operator','Operator'),
            key(value.pilot) && key(value.pilot)===key(value.operator) && h('p',null,t('same')),
            h('div',{className:'row'},h('button',{type:'submit',disabled:locked||!edit},t('save')),
              h('button',{type:'button',disabled:saving||!edit,onClick:()=>{setEdit(null);setNotice('')}},t('reset')),
              h('button',{type:'button',disabled:saving,onClick:()=>refresh(n=>n+1)},t('reload'))),
            h('p',{role:'status'},saving?t('loading'):notice?t(notice):''))
        }
        ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:ns,label:'Duet',order:21},Settings))
      },
    }
  },
})
