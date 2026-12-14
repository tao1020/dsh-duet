const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { join } = require('node:path')
if (!process.versions.electron && process.env.DSH_NODE_EXECUTABLE) {
  const run = spawnSync(process.env.DSH_NODE_EXECUTABLE, [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 15000,
  })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}
const host = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
const { Context } = host('@deepseek-ai/cordis')
const { createScope, scopeTarget } = host('@deepseek-ai/dsh-scope')
const { defineTool } = host('@deepseek-ai/dsh-tools')
const duet = host(join(__dirname,'index.js'))
const pilot = {provider:'first',model:'planner',reasoningEffort:'high'}
const operator = {provider:'second',model:'flash'}
const config = {enabled:true,pilot,operator}
const label = 'duet_delegate'
const work = { task:'Read', acceptance:'Return exact text' }

async function test() {
  const c = new Context()
  const provide = (key,value) => { c.provide(key); c.set(key,value) }
  let offer
  provide('systemPrompt',{ tools(fn){ offer=fn } })
  provide('settings',{ configure(){ return () => {} } })
  let launch
  provide('subagents',{ resolveMaxDepth:()=>1, startActivation:spec=>launch(spec) })
  await c.plugin(host('@deepseek-ai/dsh-tools').default)
  await c.plugin(host('@deepseek-ai/dsh-tool-registry-native'))
  let runs = 0
  const read = name => defineTool({name,description:'Inspection',parameters:{},host:'independent',
    output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
    async execute(){ runs++; return 'checked' },
  })
  c.tools.register(read('read'))
  c.tools.register(read('subagent'))
  function agent(id,depth=0) {
    let route = depth ? operator : {provider:'before',model:'before'}
    const a = {id,options:{},session:{header:{delegationDepth:depth}},model:{current:()=>route,select:r=>{route=r}}}
    const scope = createScope(c,a)
    a.ctx=scope.ctx
    a.dispose=scope.dispose
    a.status=status=>c.emit(scopeTarget(a),'agent/status',{agent:a,status})
    a.step=()=>c.waterfall(scopeTarget(a),'agent/pre-step',{agent:a,modelSelection:route},async()=>true)
    a.names=()=>offer({scope:a}).schemas.map(t=>t.name)
    a.call=async (name,args={},signal=new AbortController().signal)=>{
      const calls=[{type:'tool-call',id:'test',name,arguments:JSON.stringify(args)}]
      const batch=await c.tools.execute({calls,signal,agent:a})
      return batch.results[0].result
    }
    return a
  }
  const a=agent('pilot'), other=agent('other',1)
  const off=await c.plugin(duet,{})
  a.status('running');assert.deepEqual(a.names(),['read','subagent']);a.status('idle')
  await off.dispose()
  const invalid=await c.plugin(duet,{enabled:true,pilot})
  a.status('running');await assert.rejects(a.step(),/select both/);a.status('idle')
  await invalid.dispose()
  const plugin=await c.plugin(duet,config)
  a.status('running');other.status('running')
  assert.deepEqual(a.model.current(),pilot)
  assert.equal(await a.step(),true)
  assert.deepEqual(a.names(),[label]);assert.deepEqual(other.names(),['read','subagent'])
  c.tools.register(read('future'))
  a.ctx.get('tools').register(read('local'))
  for (const key of ['read','local','future','subagent']) await a.call(key)
  assert.equal(runs,0)
  console.log('PASS real DSH scope, model selection, registry, inherited and local execution guards')
  let count=0
  launch=async spec=>{
    count++
    assert.equal(spec.provider,'spawn');assert.equal(spec.maxDepth,1)
    assert.deepEqual(spec.agentOptions,operator);assert.match(spec.prompt[0].text,/Return exact text/)
    const child=agent(spec.childId,1)
    child.status('running');assert.equal(await child.step(),true)
    assert.deepEqual(child.names(),['read','future'])
    const response=await child.call('read')
    assert.equal(runs,1);child.status('idle');await child.dispose()
    return {result:Promise.resolve({stopReason:'completed',output:response.content})}
  }
  const result=await a.call(label,work)
  assert.match(JSON.stringify(result),/completed: checked/)
  assert.equal(count,1)
  console.log('PASS real tool dispatch → simulated launch → scoped read → report')
  let failures=0
  launch=async()=>{ failures++;throw Error('Operator unavailable') }
  await a.call(label,{task:'missing criteria'})
  assert.equal(failures,0)
  const failed=await a.call(label,work)
  assert.match(JSON.stringify(failed),/Operator unavailable/)
  assert.equal(failures,1);assert.deepEqual(a.model.current(),pilot)
  launch=async()=>({result:Promise.resolve({stopReason:'error',output:[]})})
  assert.match(JSON.stringify(await a.call(label,work)),/no evidence/)
  console.log('PASS missing model, missing criteria, unavailable Operator without fallback and empty output')
  const started=Promise.withResolvers(), ended=Promise.withResolvers()
  let stops=0
  launch=async()=>({ get result(){started.resolve();return ended.promise},async dispose(){stops++;ended.resolve({stopReason:'aborted',output:[]})} })
  const controller=new AbortController()
  const pending=a.call(label,work,controller.signal)
  await Promise.race([started.promise,pending.then(r=>{throw Error(JSON.stringify(r))})]);controller.abort();await pending
  assert.equal(stops,1)
  a.model.select(operator);await assert.rejects(a.step(),/model changed/)
  a.status('idle');assert.ok(a.names().includes('read'));assert.ok(!a.names().includes(label))
  a.status('running');await plugin.dispose();assert.ok(!a.names().includes(label));await a.call('read');assert.equal(runs,2)
  await a.dispose();await other.dispose()
  console.log('PASS abort, model drift, idle restoration and plugin disposal')
}
const timeout=setTimeout(()=>{console.error('Verification stalled');process.exit(1)},10000)
test().catch(e=>{console.error(e.stack.slice(0,1400));process.exitCode=1}).finally(()=>clearTimeout(timeout))
