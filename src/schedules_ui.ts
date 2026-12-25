export const schedulesScript = String.raw`
const deviceZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'
const schedulesPanel=()=>openPanel(t('schedules'),()=>api('schedules'),drawSchedules)
async function refreshSchedules(root){
  const data=await api('schedules')
  if(root.isConnected&&$('modal').open)drawSchedules(data)
}
function drawSchedules({schedules}){
  workspace(t('schedules'),'<div id="scheduleList" class="stack"></div>')
  const root=$('scheduleList')
  const button=(action,key)=>'<button data-action="'+action+'"'+(action==='delete'?' class="btn-danger"':'')+'>'+t(key)+'</button>'
  root.innerHTML='<div class="row wrap"><button class="primary" id="newSchedule">'+t('scheduleNew')+'</button>'+
    '<button id="refreshSchedules">'+t('scheduleRefresh')+'</button></div>'+
    (schedules.map((s,i)=>{
      const bot=state.bots.find(b=>b.id===s.source.bot_id)
      const paused=s.status==='paused'
      return '<div class="card stack" data-index="'+i+'"><div class="row wrap"><strong>'+esc(s.name)+'</strong>'+
        '<span class="pill pill-'+(paused?'neutral':'success')+'">'+t(paused?'schedulePaused':'scheduleActive')+'</span></div>'+
        '<div>'+icon(bot)+' '+esc(bot?.name)+' · '+esc(s.trigger_label)+'</div>'+
        '<div data-status></div>'+
        '<div class="action-group">'+button('edit','scheduleEdit')+button(paused?'resume':'pause',paused?'trust_resume':'trust_pause')+
        button('run','scheduleRun')+button('delete','delete')+'</div></div>'
    }).join('')||'<p>'+t('scheduleEmpty')+'</p>')
  $('newSchedule').disabled=!state.bots.length
  $('newSchedule').onclick=()=>scheduleForm()
  onAction($('refreshSchedules'),'check',()=>refreshSchedules(root),{toast:false})
  root.querySelectorAll('[data-index]').forEach(card=>{
    const s=schedules[card.dataset.index],failed=s.last_run?.status==='failed'
    report(card.querySelector('[data-status]'),{kind:failed?'danger':'neutral',label:failed?t('scheduleFailedRun'):'',
      summary:t('scheduleNext')+' · '+(formatDateTime(s.next_run_at)||'-')+' · '+t('scheduleLast')+' · '+(formatDateTime(s.last_run?.started_at)||'-')})
    const buttons=card.querySelectorAll('[data-action]')
    buttons.forEach(b=>{
      const action=b.dataset.action
      if(action==='edit'){b.onclick=()=>scheduleForm(s);return}
      const path='bots/'+s.source.bot_id+'/schedules/'+encodeURIComponent(s.id)
      onAction(b,action==='run'?'start':action,async()=>{
        const remove=action==='delete'
        if(remove&&!confirm(t('confirmDelete')))return CANCELLED
        const others=Array.from(buttons).filter(x=>x!==b)
        others.forEach(x=>x.disabled=true)
        try{
          const {run:started}=await api(remove?path:path+'/'+action,remove?'DELETE':'POST')
          if(started?.status==='failed')throw Error(t('scheduleFailedRun'))
          // The change is saved. A failed refresh must not offer to repeat it.
          await refreshSchedules(root).catch(error=>notify(error.message,'error'))
        }finally{others.forEach(x=>x.disabled=false)}
      },{once:action==='run',...(action==='run'&&{toast:()=>t('scheduleRunning')})})
    })
  })
}

function scheduleForm(s){
  const trigger=s?.trigger||{kind:'interval',every_minutes:5}
  const botId=s?.source.bot_id||current?.id
  const option=(id,label,value)=>'<option value="'+esc(id)+'" '+(id===value?'selected':'')+'>'+esc(label)+'</option>'
  const choices=(key,name,items)=>'<label>'+t(key)+'<select name="'+name+'">'+items+'</select></label>'
  workspace(t(s?'scheduleEdit':'scheduleNew'),'<form id="scheduleForm">'+
    choices('bot','bot',state.bots.map(b=>option(b.id,b.name,botId)).join(''))+
    input(t('name'),'name',s?.name)+area(t('schedulePrompt'),'prompt',s?.task.prompt||'',3)+
    choices('scheduleTo','chat','')+choices('scheduleTrigger','kind',
      ['interval','daily','event'].map((id,i)=>option(id,t(['scheduleInterval','scheduleDaily','scheduleEvent'][i]),trigger.kind)).join(''))+
    '<div data-kind="interval">'+input(t('scheduleMinutes'),'minutes',trigger.every_minutes??(trigger.every_seconds/60||5),'number','min="1" step="any" required')+'</div>'+
    '<div data-kind="daily">'+input(t('scheduleTime'),'time',trigger.time||'09:00','time','required')+
    input(t('scheduleZone'),'zone',trigger.timezone||deviceZone(),'text','required')+'</div>'+
    '<div data-kind="event">'+input(t('scheduleEventType'),'eventType',trigger.event_type,'text','required')+'</div>'+
    '<div class="row actions"><button class="primary">'+t('save')+'</button><button type="button">'+t('scheduleCancel')+'</button></div></form>')
  const form=$('scheduleForm'),f=form.elements
  f.bot.disabled=!!s
  f.prompt.required=true
  f.bot.onchange=()=>{
    const id=f.bot.value,chat=s?s.source.conversation_id||'':id
    f.chat.innerHTML=option(id,t('scheduleDirect'),chat)+state.rooms.filter(r=>r.members.includes(id)).map(r=>option(r.id,r.name,chat)).join('')+
      (chat.includes('/')?option(chat,t('scheduleReply'),chat):'')+option('',t('scheduleNone'),chat)
  }
  f.kind.onchange=()=>form.querySelectorAll('[data-kind]').forEach(row=>{
    row.hidden=row.dataset.kind!==f.kind.value
    row.querySelectorAll('input').forEach(x=>x.disabled=row.hidden)
  })
  f.bot.onchange()
  f.kind.onchange()
  track(form)
  form.querySelector('[type=button]').onclick=()=>{if(leaveForms(form))schedulesPanel()}
  onSubmit(form,s?'save':'create',async()=>{
    const kind=f.kind.value
    const next=kind==='interval'?{kind,every_minutes:Number(f.minutes.value)}:
      kind==='daily'?{kind,time:f.time.value,timezone:f.zone.value}:{kind,event_type:f.eventType.value,filter:trigger.filter}
    const changed=kind!==trigger.kind||Object.keys(next).some(k=>k==='every_minutes'?
      next[k] !== (trigger.every_minutes??trigger.every_seconds/60):next[k]!==trigger[k])
    const body={prompt:f.prompt.value,conversation_id:f.chat.value||null,
      ...(f.name.value.trim()&&{name:f.name.value.trim()}),...((!s||changed)&&{trigger:next})}
    await api('bots/'+f.bot.value+'/schedules'+(s?'/'+encodeURIComponent(s.id):''),s?'PATCH':'POST',body)
    if(form.isConnected&&$('modal').open)schedulesPanel()
  },{once:!s})
}
`
