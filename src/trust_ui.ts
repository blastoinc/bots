export const trustDialog = String.raw`
<style>
#trust,#review{background:var(--bg);max-height:90dvh}
#trust .row label{flex:1;min-width:130px}
#trust pre,#review pre{white-space:pre-wrap;overflow:auto;max-height:28dvh}
#trust details{padding:8px 0}
#trustStatus{position:sticky;top:0;background:var(--bg);color:var(--bad)}
#trust .stop{background:var(--bad);color:var(--card)}
#trust .limits{display:grid;grid-template-columns:1fr 1fr;gap:8px}
#trust .limits label{min-width:0}
</style>
<dialog id="trust" class="wide" aria-labelledby="trustTitle"></dialog>
<dialog id="review" class="wide" aria-labelledby="reviewTitle"></dialog>`

export const trustScript = String.raw`
const guardrails=(()=>{
  const panel=$('trust'),review=$('review')
  const call=(path,body,method=body?'POST':'GET')=>api('trust/'+path,method,body)
  const name=key=>strings['trust_'+key]||key
  const locale=()=>locales[document.documentElement.lang]
  const number=n=>new Intl.NumberFormat(locale(),{maximumFractionDigits:6}).format(n)
  const percent=n=>new Intl.NumberFormat(locale(),{style:'percent'}).format(n/100)
  const pretty=value=>'<pre>'+esc(JSON.stringify(value,(_,v)=>{
    if(v==='[redacted]')return t('trust_masked')
    if(typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v))return formatDateTime(v)
    return typeof v==='number'?number(v):v
  },2))+'</pre>'
  const heading=(...parts)=>parts.filter(Boolean).map(esc).join(' · ')
  const card=content=>'<div class="card">'+content+'</div>'
  const options=keys=>keys.map(key=>'<option value="'+key+'">'+esc(name(key))+'</option>').join('')
  const fields=(label,id,keys)=>'<label>'+label+'<select id="'+id+'">'+options(keys)+'</select></label>'
  const risks=['read','write_reversible','high_risk']
  const metrics=['spend_usd','tokens','tool_calls','outbound_actions']
  const periods=['daily','monthly']
  const actionButton=(key,id='')=>'<button type="button" data-command="'+key+'" data-id="'+esc(id)+'">'+esc(name(key))+'</button>'
  const section=(title,body)=>'<details><summary>'+esc(name(title))+'</summary>'+body+'</details>'
  const approval=a=>heading(a.action,name(a.risk_tier),a.bot_id,a.user,a.surface,formatDateTime(a.created_at))+pretty(a.preview)
  const decision=d=>card(heading(d.bot_id,d.action,name(d.risk_tier),name(d.decision==='deny'?'denied':d.decision),d.code&&d.code!==d.decision&&name(d.code))+
    pretty(d.preview)+(d.side_effects?.length?pretty(d.side_effects):''))
  const idPath=id=>encodeURIComponent(id)
  const decide=(id,choice)=>call('approvals/'+idPath(id)+'/'+choice,{surface:'web'})
  let features={},epoch=0,timer,policies=[],stops=[]
  const bot=()=>$('trustBot').value
  function show(title,html,choices=''){
    if(review.open)throw Error(t('trust_approval_required'))
    review.innerHTML='<div class="row"><h2 id="reviewTitle">'+title+'</h2><button>'+t('close')+'</button></div>'+html+choices
    review.showModal()
    return new Promise(resolve=>{
      review.onclick=e=>{if(e.target.closest('button'))review.close(e.target.dataset.command||'')}
      review.returnValue=''
      review.onclose=()=>{review.replaceChildren();resolve(review.returnValue)}
    })
  }
  async function confirmAction(a){
    const choice=await show(t('trust_pending'),card(approval(a)),actionButton('approveRun')+actionButton('deny'))
    if(!choice)return false
    const result=await decide(a.id,choice==='deny'?'deny':'approve')
    return choice==='approveRun'&&result.approval.status==='approved'&&result.approval.id===a.id
  }
  async function draft(){
    const text=$('draft').value.trim(),files=pending,v=version
    if((!text&&!files.length)||$('send').disabled||current?.kind==='shared_space')return
    const path=thread(),body={text,...turn(),dry_run:true}
    Object.assign(body,await uploadFiles(files,{thread_id:current.id}))
    const {previews}=await api(path,'POST',body)
    if(v===version)await show(t('trust_dry'),previews.map(decision).join(''))
  }
  function fillCaps(){
    const scope=$('capScope').value
    const policy=policies.find(p=>p.scope===scope&&(scope!=='bot'||p.bot_id===bot()))
    for(const p of periods)for(const m of metrics)$('capsForm').elements[p+m].value=policy?.[p]?.[m]??''
  }
  function limits(){
    return section('caps','<form id="capsForm">'+fields(t('trust_scope'),'capScope',['bot','user','tenant'])+
      '<small>'+t('trust_limits')+'</small>'+periods.map(p=>'<b>'+name(p)+'</b><div class="limits">'+metrics.map(m=>
        input(name(m),p+m,'','number','min="0" max="9007199254740991" step="'+(m==='spend_usd'?'0.000001':'1')+'"')).join('')+'</div>').join('')+
      '<button disabled>'+t('save')+'</button></form>')
  }
  function usage(data){
    const alert=h=>heading(name(h.scope),h.bot_id,name(h.period),name(h.metric))
    return (data.frozen?'<strong class="badge warn">'+t('trust_frozen')+'</strong>':'')+
      data.alerts.map(h=>'<p class="badge warn">'+alert(h)+' · '+percent(h.threshold)+'</p>').join('')+
      data.headroom.filter(h=>h.limit!==null).map(h=>{
        const ratio=h.limit?Math.min(100,h.used/h.limit*100):100
        return '<div>'+alert(h)+' · '+number(h.used)+' / '+number(h.limit)+' · '+percent(ratio)+
          '<progress max="100" value="'+ratio+'"></progress></div>'
      }).join('')
  }
  function scopeInput(scope,id){
    return {scope,...(['bot','store','org'].includes(scope)&&{scope_id:id})}
  }
  function emergency(){
    return '<div class="row"><button type="button" class="stop" data-command="pauseBot">'+t('trust_pauseBot')+'</button>'+
      '<button type="button" class="stop" data-command="pauseAll">'+t('trust_pauseAll')+'</button></div>'+
      section('moreStops','<form id="pauseForm" class="row">'+fields(t('trust_scope'),'stopScope',['user','store','org'])+
        input(t('trust_scopeId'),'target')+'<button>'+t('trust_pause')+'</button></form>')+'<div id="stops"></div>'
  }
  function audit(){
    return section('audit','<form id="auditForm"><div class="row">'+input(t('trust_search'),'q','','search')+
      fields(t('trust_risk'),'auditRisk',['any',...risks])+'</div><div class="row">'+input(t('trust_from'),'from','','datetime-local')+
      input(t('trust_to'),'to','','datetime-local')+'</div><div class="row">'+input(t('trust_action'),'action')+
      input(t('trust_actor'),'actor')+input(t('trust_bot'),'bot')+'</div><div class="row"><button>'+t('trust_search')+'</button>'+
      actionButton('json')+actionButton('csv')+'</div></form><div id="auditRows"></div>')
  }
  function auditQuery(){
    const params=new URLSearchParams()
    for(const [k,v] of new FormData($('auditForm')))if(v)params.set(k,['from','to'].includes(k)?new Date(v).toISOString():v)
    if($('auditRisk').value!=='any')params.set('risk_tier',$('auditRisk').value)
    return params.toString()
  }
  async function search(){
    const target=$('auditRows')
    const {entries}=await call('audit?'+auditQuery())
    if(!target.isConnected)return
    target.innerHTML=entries.map(a=>card(heading(formatDateTime(a.at),a.actor,a.action,a.bot_id,a.task_id,name(a.risk_tier),name(a.decision))+
      section('details',pretty(a.inputs)+pretty(a.outputs))+
      (features.undo&&a.risk_tier==='write_reversible'&&a.undo&&Object.keys(a.undo).length?actionButton('undo',a.id):''))).join('')||t('trust_empty')
  }
  async function download(format){
    const response=await fetch('/api/trust/audit/export?format='+format+'&'+auditQuery())
    if(!response.ok)throw Error((await response.json()).error)
    const link=document.createElement('a')
    link.href=URL.createObjectURL(await response.blob())
    link.download='audit.'+format
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }
  function tools(){
    const payload=area(t('trust_payload'),'payload','{}',3)
    return (features.dry_run?section('dry','<form id="dryForm">'+input(t('trust_action'),'action','jobs.pause','text','required')+
      fields(t('trust_risk'),'dryRisk',risks)+input(t('trust_task'),'task_id')+payload+area(t('trust_usageInput'),'usage','{}',2)+
      '<button>'+t('trust_preview')+'</button><div id="dryResult"></div></form>'):'')+
      (features.secret_redaction?section('redact','<form id="redactForm">'+area(t('trust_sample'),'sample','',3)+
        '<button>'+t('trust_redact')+'</button><div id="redacted"></div></form>'):'')+
      (features.scoped_leases?'<p>'+t('trust_leases')+'</p>':'')+
      (features.scoped_leases&&features.secret_redaction&&features.dry_run?section('connector','<form id="connectorForm">'+
        input(t('trust_connectorId'),'connector','','text','required')+input(t('trust_action'),'action','','text','required')+payload+
        '<button>'+t('trust_preview')+'</button><div id="connectorResult"></div></form>'):'')
  }
  function status(message){if(panel.open)$('trustStatus').textContent=message}
  async function refresh(load=false){
    if(!panel.open)return
    clearTimeout(timer)
    const generation=++epoch
    const render=async(flag,path,id,markup)=>{
      if(!features[flag])return
      try{
        const result=await call(path)
        if(generation===epoch)$(id).innerHTML=markup(result)
      }catch(e){if(generation===epoch){$(id).replaceChildren();status(e.message)}}
    }
    const reads=[
      render('kill_switch','kill-switch','stops',d=>{
        stops=d.stops
        return stops.map((s,i)=>card(heading(t('trust_pausedLabel'),name(s.scope),s.scope_id,s.reason,s.at&&formatDateTime(s.at))+
          actionButton('resume',i))).join('')
      }),
      render('approvals','approvals?status=pending','approvals',d=>'<h3>'+t('trust_pending')+'</h3>'+
        (d.approvals.filter(a=>a.status==='pending').map(a=>card(approval(a)+actionButton('approve',a.id)+actionButton('deny',a.id))).join('')||t('trust_empty'))),
      render('hard_caps','usage'+(bot()?'?bot_id='+encodeURIComponent(bot()):''),'usage',d=>'<h3>'+t('trust_usage')+'</h3>'+usage(d)),
      render('circuit_breakers','breakers','breakers',d=>'<h3>'+t('trust_breakers')+'</h3>'+
        (d.rules.map(r=>card(heading(r.bot_id,r.service,name(r.signal),number(r.threshold),number(r.window_seconds)+' '+t('trust_seconds'),
          name(r.open?'tripped':'closed'))+(r.open?actionButton('reset',r.id):''))).join('')||t('trust_empty'))+
        [...new Map(d.alerts.map(a=>[a.id,a])).values()].map(a=>'<p class="badge warn">'+
          heading(formatDateTime(a.at),a.bot_id,a.service,name(a.signal),a.source)+'</p>').join(''))
    ]
    if(load&&features.hard_caps){
      const save=$('capsForm').querySelector('button')
      save.disabled=true
      reads.push(call('caps').then(d=>{
        if(generation!==epoch)return
        policies=d.policies
        fillCaps()
        save.disabled=false
      }).catch(e=>{if(generation===epoch)status(e.message)}))
    }
    await Promise.all(reads)
    if(generation===epoch&&panel.open)timer=setTimeout(()=>refresh(),15000)
  }
  async function command(key,id){
    if(key==='json'||key==='csv')return download(key)
    if(key==='undo'){
      await call('audit/'+idPath(id)+'/undo',{})
      await search()
    }
    if(key==='approve'||key==='deny')await decide(id,key)
    if(key==='pauseBot'||key==='pauseAll'){
      const result=await call('kill-switch/pause',scopeInput(key==='pauseBot'?'bot':'tenant',bot()))
      status(t('trust_drained',{jobs:number(result.drained.jobs),approvals:number(result.drained.approvals),leases:number(result.drained.leases)}))
      return refresh()
    }
    if(key==='reset'||key==='resume'){
      const reason=prompt(t('trust_reason'))?.trim()
      if(!reason)return
      if(reason.length>1000)throw Error(t('trust_reason'))
      if(key==='reset')await call('breakers/'+idPath(id)+'/reset',{reason})
      else await call('kill-switch/resume',{...scopeInput(stops[id].scope,stops[id].scope_id),reason})
    }
    status(t('trust_done'))
    await refresh()
  }
  function parse(value){
    try{return JSON.parse(value)}catch{throw Error(t('trust_invalid_request'))}
  }
  async function submit(form){
    const d=Object.fromEntries(new FormData(form))
    if(form.id==='auditForm')return search()
    if(form.id==='capsForm'){
      const scope=$('capScope').value
      const body={scope,...(scope==='bot'&&{bot_id:bot()})}
      for(const p of periods){
        body[p]={}
        for(const m of metrics)if(d[p+m]!=='')body[p][m]=Number(d[p+m])
      }
      await call('caps',body,'PUT')
      status(t('trust_done'))
      return refresh(true)
    }
    if(form.id==='pauseForm'){
      const scope=$('stopScope').value
      if(scope!=='user'&&!d.target.trim())throw Error(t('trust_invalid_request'))
      await call('kill-switch/pause',scopeInput(scope,d.target.trim()))
      return refresh()
    }
    if(form.id==='redactForm'){
      let value=d.sample
      try{value=JSON.parse(value)}catch{}
      form.reset()
      form.lastElementChild.innerHTML=pretty((await call('redact',{value})).value)
    }
    if(form.id==='dryForm'){
      const result=await call('dry-run',{action:d.action,risk_tier:$('dryRisk').value,bot_id:bot(),task_id:d.task_id||undefined,
        payload:parse(d.payload),usage:parse(d.usage)})
      form.lastElementChild.innerHTML=decision(result)
    }
    if(form.id==='connectorForm'){
      if(['.','..'].includes(d.connector))throw Error(t('trust_invalid_request'))
      const path='connectors/custom/'+idPath(d.connector)+'/invoke'
      const body={action:d.action,bot_id:bot(),task_id:crypto.randomUUID(),payload:parse(d.payload)}
      if(await preview(path,body))form.lastElementChild.innerHTML=pretty(await api(path,'POST',body))
    }
  }
  async function perform(button,operation){
    if(button.disabled)return
    button.disabled=true
    status('')
    try{await operation()}catch(e){status(e.message)}finally{button.disabled=false}
  }
  panel.onclick=e=>{
    const button=e.target.closest('[data-command]')
    if(button)perform(button,()=>command(button.dataset.command,button.dataset.id))
  }
  panel.onsubmit=e=>{
    e.preventDefault()
    perform(e.submitter||e.target.querySelector('button'),()=>submit(e.target))
  }
  panel.onclose=()=>{epoch++;clearTimeout(timer);panel.replaceChildren()}
  function open(){
    $('nav').classList.remove('open')
    panel.innerHTML='<div class="row"><h2 id="trustTitle">'+t('trust_title')+'</h2><button id="trustClose">'+t('close')+'</button></div>'+
      '<div role="status" id="trustStatus"></div><label>'+t('trust_bot')+'<select id="trustBot">'+
      state.bots.map(b=>'<option value="'+esc(b.id)+'" '+(current?.id===b.id?'selected':'')+'>'+esc(b.name)+'</option>').join('')+'</select></label>'+
      (features.kill_switch?emergency():'')+'<div id="approvals"></div><div id="usage"></div>'+
      (features.hard_caps?limits():'')+'<div id="breakers"></div>'+(features.audit?audit():'')+tools()
    $('trustClose').onclick=()=>panel.close()
    $('trustBot').onchange=()=>refresh(true)
    if(features.kill_switch){
      panel.querySelector('[data-command="pauseBot"]').disabled=!bot()
      const target=$('pauseForm').elements.namedItem('target')
      const update=()=>{target.parentElement.hidden=$('stopScope').value==='user'}
      $('stopScope').onchange=update
      update()
    }
    if(features.hard_caps){
      if(!bot())$('capScope').options[0].remove()
      $('capScope').onchange=fillCaps
    }
    panel.showModal()
    refresh(true)
  }
  async function discover(){
    const button=$('trustOpen')
    features={}
    $('dryDraft').hidden=true
    const info=await api('capabilities').catch(()=>null)
    if(!button?.isConnected)return
    const block=info?.capabilities?.trust_guardrails
    features=block?.api_version==='v1'?block:{}
    button.hidden=!Object.values(features).includes(true)
    button.onclick=open
    $('dryDraft').textContent=t('trust_dry')
    $('dryDraft').hidden=!features.dry_run
    $('dryDraft').onclick=draft
  }
  async function preview(path,body){
    if(!features.dry_run)return true
    const result=await api(path,'POST',{...body,dry_run:true})
    const choice=await show(t('trust_dry'),decision(result),['allow','approval_required'].includes(result.decision)?actionButton('run'):'')
    return choice==='run'
  }
  return {discover,confirmAction,preview}
})()
`
