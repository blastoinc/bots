export const html = String.raw`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Foreman Team</title>
<style>
:root{color-scheme:light;--bg:#f7f6f2;--card:#fffefa;--ink:#302d29;--muted:#716e68;--line:#dedbd4;--accent:#ad4828;--blue:#315d99;--good:#10734f;--bad:#bc3438}
:root.dark{color-scheme:dark;--bg:#1f1e1d;--card:#282725;--ink:#eeeae3;--muted:#b2aba1;--line:#45413d;--accent:#f29a75;--blue:#a0cafa;--good:#70dbab;--bad:#ff9393}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui;overflow-wrap:anywhere}
header,.row,main,form,.stack{display:flex;gap:10px}
header,.row{align-items:center}
header{height:65px;padding:0 20px;border-bottom:1px solid var(--line)}
header,nav,aside,dialog,.bubble,button,input,textarea,select{background:var(--card);color:inherit}
strong,h2{font-size:18px;margin:0 auto 0 0}
main{height:calc(100dvh - 65px);gap:0}
nav,aside{padding:18px;width:235px;overflow:auto;border-right:1px solid var(--line)}
aside{width:min(360px,36%);border-left:1px solid var(--line)}
.stack,form{flex-direction:column}
button,input,textarea,select,dialog,.bubble{border:1px solid var(--line);border-radius:10px;padding:9px 12px;font:inherit;min-width:0}
button{cursor:pointer;white-space:nowrap;flex-shrink:0}
button:hover,.selected,a,.thinking{color:var(--accent);border-color:var(--accent)}
.primary{background:#ac4628;color:white;border-color:transparent}
.primary:hover{color:white;filter:brightness(1.12)}
:disabled{opacity:.6;cursor:default}
input:not([type=checkbox]),textarea,select{width:100%}
textarea{resize:vertical}
nav button{width:100%;text-align:left;margin:2px 0}
nav button:not(.selected){border-color:transparent}
small,label,.note,p{color:var(--muted);font-size:13px}
label input,label textarea,label select{color:var(--ink);font-size:15px}
small{display:block}
section{flex:1;min-width:0;padding:20px max(16px,4vw)}
#log{flex:1;overflow:auto;padding:12px 0}
.bubble{max-width:85%;width:fit-content;margin:0 0 15px;padding:12px 16px;white-space:pre-wrap}
.user{margin-left:auto;background:var(--ink);color:var(--card)}
.badge{display:inline-block;background:var(--bg);padding:2px 9px;border-radius:20px;color:var(--blue)}
.handoff{border-left:3px solid var(--blue)}
.note{margin:14px 0;text-align:center}
dialog{width:min(460px,94vw);padding:22px}
dialog::backdrop{background:#14110d88}
#menu,[hidden]{display:none!important}
#error{position:fixed;bottom:12px;left:10%;background:var(--bad);color:white;padding:10px;border-radius:8px;z-index:5}
#error:empty{display:none}
#browser{width:min(680px,50%)}
#browser .row,#browser form{margin-bottom:10px}
#frame{display:block;width:100%;border:1px solid var(--line);border-radius:10px}
#frame.human{border-color:var(--accent);cursor:crosshair}
#snapshot{max-height:160px;overflow:auto;white-space:pre-wrap}
#snapshot:empty{display:none}
.wrap{flex-wrap:wrap}
.card{max-width:640px;margin:14px 0;padding:14px 16px;background:var(--card);border:1px solid var(--line);border-radius:10px}
.bar{height:8px;margin:6px 0;background:var(--line);border-radius:8px;overflow:hidden}
.bar div{height:100%;background:var(--good)}
.low .bar div{background:var(--bad)}
.badge.warn{color:var(--bad)}
@media(max-width:760px){
#browser{width:96vw}
#menu{display:block!important}
nav,aside{position:fixed;inset:65px 0 0 auto;width:min(360px,96vw);box-shadow:0 12px 30px #0003;z-index:2}
nav{left:0;right:auto;display:none}nav.open{display:block}
section,header{padding:12px}button{padding:8px}}
</style>
<header><button id="menu">☰</button><strong>Foreman <span style="color:var(--accent)">Team</span></strong><button id="theme">Dark mode</button><button id="logout">Sign out</button></header>
<main>
<nav id="nav"></nav>
<section class="stack">
<div class="row"><h2 id="title"></h2><button id="liveBrowser" hidden>Live Browser</button><button id="edit" hidden></button></div>
<div id="log"></div>
<div id="thinking" class="thinking" hidden>Thinking…</div>
<form id="setupChat" hidden>
<div id="replies" class="row" style="flex-wrap:wrap"></div>
<div class="row"><input id="reply" required autocomplete="off" aria-label="Setup reply"><button class="primary">Send</button></div>
</form>
<form id="composer" hidden><div class="row">
<textarea rows="2" id="draft" required placeholder="Message"></textarea><button id="send" class="primary">Send</button>
</div></form>
</section>
<aside hidden id="panel"></aside>
<aside hidden id="browser" aria-label="Live Browser">
<div class="row"><h2>Live Browser</h2><button id="closeBrowser" aria-label="Close">×</button></div>
<div class="row wrap"><span id="controlStatus" class="badge" role="status">Connecting…</span><button id="control" class="primary">Take control</button></div>
<form id="addressBar"><div class="row">
<button type="button" data-browser="back" aria-label="Back">←</button><button type="button" data-browser="forward" aria-label="Forward">→</button><button type="button" data-browser="reload" aria-label="Reload">↻</button>
<input id="address" required autocomplete="off" aria-label="Address"><button class="primary">Go</button>
</div></form>
<img id="frame" hidden tabindex="0" draggable="false" alt="Live browser viewport">
<small id="browserNote"></small>
<p>QUICK ACTION</p>
<form id="quickAction"><div class="row">
<select id="quick" aria-label="Browser action"><option>navigate</option><option>click</option><option>type</option><option>key</option><option>scroll</option><option>screenshot</option><option>dom_snapshot</option></select>
<input id="quickValue" autocomplete="off" placeholder="URL, x,y, text, key or distance" aria-label="Action value"><button>Run</button>
</div></form>
<pre id="snapshot"></pre>
<p>ACTION LOG</p><div id="actions"></div>
<hr><button id="endBrowser">End session</button>
</aside>
</main>
<dialog id="modal"></dialog><div id="error" role="alert"></div>
<script>
const $=id=>document.getElementById(id)
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
let state,current,room,timer,version=0,last='',errorTimer
let browserId,browserTimer,browserVersion=0,human=false,viewport,queue=Promise.resolve(),typed='',typeTimer,wheel,wheelTimer
function theme(dark){
  document.documentElement.classList.toggle('dark',dark)
  $('theme').textContent=dark?'Light mode':'Dark mode'
}
theme(localStorage.theme==='dark'||(!localStorage.theme&&matchMedia('(prefers-color-scheme: dark)').matches))
$('theme').onclick=()=>{
  const dark=!document.documentElement.classList.contains('dark')
  localStorage.theme=dark?'dark':'light'
  theme(dark)
}
$('menu').onclick=()=>$('nav').classList.toggle('open')
window.onunhandledrejection=e=>{
  const out=$('modal').open?$('notice'):$('error')
  out.textContent=e.reason.message
  clearTimeout(errorTimer)
  errorTimer=setTimeout(()=>out.textContent='',5000)
}
$('logout').onclick=async()=>{
  await api('logout','POST')
  location.replace('/')
}
async function api(path,method='GET',data){
  const headers={'Content-Type':'application/json'}
  const res=await fetch('/api/'+path,{method,headers,body:JSON.stringify(data)})
  if(res.status===401)location.replace('/')
  const result=await res.json()
  if(!res.ok)throw Object.assign(Error(result.error?.message||result.error||res.status),{status:res.status})
  return result
}
async function load(id=current?.id){
  state=await api('state')
  $('nav').innerHTML='<button data-open="setup">#setup</button>'+['bots','rooms'].map(k=>'<p>'+k.toUpperCase()+'</p>'+state[k].map(x=>
    '<button data-open="'+x.id+'">'+esc(x.name)+'<small>'+esc(x.role)+'</small></button>').join('')+
    '<button id="new'+k+'">+ New '+(k==='bots'?'Bot':'Room')+'</button>').join('')+'<hr><button id="workers">Workers</button><button id="settings">Settings</button><button id="security">Security</button>'
  $('newbots').onclick=()=>inspect()
  $('newrooms').onclick=()=>editRoom()
  $('workers').onclick=workers
  $('settings').onclick=settings
  $('security').onclick=security
  $('nav').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>select(b.dataset.open))
  select(id||(!state.onboarding.complete?'setup':state.bots[0]?.id))
}
function select(id){
  clearTimeout(timer)
  version++
  last=''
  const changed=current?.id!==id
  current=[{id:"setup",name:"Setup"},...state.bots,...state.rooms].find(x=>x.id===id)
  room=current?.members
  $('nav').classList.remove('open')
  $('nav').querySelectorAll('[data-open]').forEach(b=>b.classList.toggle('selected',b.dataset.open===id))
  $('security').classList.remove('selected')
  $('workers').classList.remove('selected')
  $('panel').hidden=true
  closeBrowser()
  $('edit').hidden=$('composer').hidden=!current
  $('liveBrowser').hidden=!current||!!room||id==='setup'
  if(changed)$('draft').value=''
  $('log').textContent=''
  $('thinking').hidden=true
  $('title').textContent=current?.name||'Build your team'
  $('setupChat').hidden=true
  $('reply').value=''
  if(id==='setup'){
    $('edit').hidden=$('composer').hidden=true
    return setupChat()
  }
  if(!current){
    $('log').innerHTML='<p>Connect Agent Foreman in Settings or create a bot. Save Settings to add the starter bots, Chief of Staff and Engineer, plus #general.</p><button id="start" class="primary">Open Settings</button>'
    $('start').onclick=settings
    return
  }
  $('send').disabled=true
  $('edit').textContent=room?'Edit room':'Bot inspector'
  $('edit').onclick=()=>room?editRoom(current):$('panel').hidden?inspect(current):$('panel').hidden=true
  $('draft').placeholder=room?'Mention @'+(state.bots.find(b=>room.includes(b.id))?.name||'bot')+' or message everyone':'Message '+current.name
  poll(++version)
}
function setupChat(){
  const {step,messages,replies,revision,complete}=state.onboarding
  const form=$('setupChat'),input=$('reply'),log=$('log')
  log.innerHTML=messages.map(m=>'<div class="bubble '+(m.sender==='You'?'user':'bot')+'"><b>'+esc(m.sender)+'</b><div>'+esc(m.text)+'</div></div>').join('')
  form.hidden=complete
  input.type=step==='token'?'password':'text'
  input.placeholder=step==='token'?'Admin token':'Reply to Setup'
  $('replies').replaceChildren()
  for(const reply of replies){
    const button=document.createElement('button')
    button.type='button'
    button.textContent=reply
    button.onclick=()=>{input.value=reply;form.requestSubmit()}
    $('replies').append(button)
  }
  log.scrollTop=log.scrollHeight
  form.onsubmit=async e=>{
    e.preventDefault()
    const v=version
    const data=step==='token'?{token:input.value}:{text:input.value}
    input.value=''
    form.hidden=true
    $('thinking').hidden=false
    try{
      await api('onboarding','POST',{revision,...data})
      await load()
    }finally{
      if(v===version){form.hidden=false;$('thinking').hidden=true}
    }
  }
}
function thread(){return 'threads/'+current.id+'/messages'}
async function poll(v){
  try{
    const {messages,thinking}=await api(thread())
    if(v!==version)return
    $('thinking').hidden=!thinking
    $('send').disabled=thinking
    const key=messages.at(-1)?.id||'empty'
    if(last===key)return
    last=key
    $('log').innerHTML=messages.map(m=>{
      if(m.sender_type==='system')return '<div class="note">'+esc(m.text)+'</div>'
      const label=m.to?'<span class="badge">'+esc(m.sender)+'</span> → <span class="badge">'+esc(m.to)+'</span>':esc(m.sender)
      return '<div class="bubble '+(m.to?'handoff':m.sender_type)+'"><b>'+label+'</b><div>'+esc(m.text)+'</div></div>'
    }).join('')||'<p>'+(room?'Members · '+state.bots.filter(b=>room.includes(b.id)).map(b=>esc(b.name)).join(', '):esc(current.role))+'</p>'
    $('log').scrollTop=$('log').scrollHeight
  }finally{
    if(v===version)timer=setTimeout(()=>poll(v),$('thinking').hidden?6000:1500)
  }
}
$('draft').onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
    e.preventDefault()
    if(!$('send').disabled)$('composer').requestSubmit()
  }
}
$('composer').onsubmit=async e=>{
  e.preventDefault()
  const text=$('draft').value.trim()
  if(!text||$('send').disabled)return
  const v=++version
  clearTimeout(timer)
  $('send').disabled=true
  try{
    await api(thread(),'POST',{text})
    if(v===version)$('draft').value=''
  }finally{if(v===version)poll(v)}
}
function input(label,key,value='',type='text',extra=''){
  return '<label>'+label+'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>'
}
function area(label,key,value,rows=5){
  return '<label>'+label+'<textarea name="'+key+'" rows="'+rows+'">'+esc(value)+'</textarea></label>'
}
function editor(title,fields,submit,remove,panel=false){
  $('nav').classList.remove('open')
  const el=$(panel?'panel':'modal')
  el.innerHTML='<form><div class="row"><h2>'+title+'</h2><button type="button" aria-label="Close">×</button></div>'+fields+
    '<div class="row"><button class="primary">Save</button>'+(remove?'<button type="button">Delete</button>':'')+'</div>'+(panel?'':'<small id="notice"></small>')+'</form>'
  const close=()=>panel?el.hidden=true:el.close()
  const form=el.firstChild
  form.querySelector('button').onclick=close
  if(remove)form.querySelector('button.primary').nextSibling.onclick=async()=>{
    if(confirm('Delete this item?')){await remove();close()}
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const data=new FormData(form)
    await submit(Object.fromEntries(data),data)
    close()
  }
  if(panel){closeBrowser();el.hidden=false}
  else el.showModal()
}
function closeBrowser(){
  browserVersion++
  clearTimeout(browserTimer)
  clearTimeout(typeTimer)
  clearTimeout(wheelTimer)
  browserId=wheel=null
  typed=''
  human=false
  $('browser').hidden=true
}
$('closeBrowser').onclick=closeBrowser
$('liveBrowser').onclick=async()=>{
  if(!$('browser').hidden)return closeBrowser()
  const v=++browserVersion
  const path='bots/'+current.id+'/browser/sessions'
  $('panel').hidden=true
  $('frame').hidden=true
  $('controlStatus').textContent='Connecting…'
  $('browserNote').textContent=$('actions').textContent=$('snapshot').textContent=$('address').value=''
  $('browser').hidden=false
  try{
    const {sessions}=await api(path)
    if(v!==browserVersion)return
    const session=sessions.find(s=>s.status!=='closed')||(await api(path,'POST',{})).session
    if(v!==browserVersion)return
    browserId=session.id
  }catch(e){
    if(v===browserVersion)closeBrowser()
    throw e
  }
  watchBrowser(v)
}
async function watchBrowser(v){
  clearTimeout(browserTimer)
  try{
    const s=await api('browser/sessions/'+browserId+'/stream')
    if(v===browserVersion)drawBrowser(s)
  }catch(e){
    if(v===browserVersion&&e.status===404)closeBrowser()
    throw e
  }finally{
    if(v===browserVersion)browserTimer=setTimeout(()=>watchBrowser(v),1500)
  }
}
function drawBrowser(s){
  human=s.controller==='human'
  viewport=s.viewport
  $('controlStatus').textContent=human?'You have control — AI paused':'AI controlling'
  $('control').textContent=human?'Hand back to AI':'Take control'
  if(document.activeElement!==$('address'))$('address').value=s.url
  $('frame').hidden=!s.frame
  if(s.frame&&$('frame').src!==s.frame)$('frame').src=s.frame
  $('frame').classList.toggle('human',human)
  $('browserNote').textContent=(s.title?s.title+' · ':'')+(s.backend==='local'?'Simulated session, no live browser connected':human?'Click, type or scroll in the viewport':'Take control to use the viewport')
  $('actions').innerHTML=s.actions.slice(-20).reverse().map(a=>'<small><span class="badge">'+(a.actor==='human'?'You':'AI')+'</span> '+esc(a.action)+' '+esc(a.detail)+'</small>').join('')||'<small>No actions yet</small>'
}
// Requests run in order so typing, clicks and handback cannot overtake each other.
function send(sub,data){
  const id=browserId
  const run=queue.then(async()=>{
    if(!id)return
    const result=await api('browser/sessions/'+id+'/'+sub,'POST',data)
    if(id===browserId)watchBrowser(++browserVersion)
    return result
  })
  queue=run.catch(()=>{})
  return run.then(x=>x)
}
const act=data=>send('action',{actor:'human',...data})
function flushTyped(){
  clearTimeout(typeTimer)
  if(typed)act({action:'type',text:typed})
  typed=''
}
$('control').onclick=()=>{
  flushTyped()
  send('control',{controller:human?'ai':'human'})
}
$('browser').querySelectorAll('[data-browser]').forEach(b=>b.onclick=()=>act({action:b.dataset.browser}))
$('addressBar').onsubmit=e=>{
  e.preventDefault()
  act({action:'navigate',url:$('address').value})
  $('address').blur()
}
$('quickAction').onsubmit=async e=>{
  e.preventDefault()
  const id=browserId,value=$('quickValue').value
  const [x,y]=value.split(',').map(n=>n.trim()?Number(n):NaN)
  // The server reads only the fields its action needs.
  const done=await act({action:$('quick').value,url:value,text:value,key:value,x,y,dy:Number(value)||400})
  if(id===browserId)$('snapshot').textContent=done?.result?.dom||''
}
$('endBrowser').onclick=async()=>{
  const id=browserId
  if(!id)return
  await api('browser/sessions/'+id,'DELETE')
  if(id===browserId)closeBrowser()
}
$('frame').onclick=e=>{
  if(!human)return
  const box=$('frame').getBoundingClientRect()
  flushTyped()
  act({action:'click',x:Math.round(e.offsetX/box.width*viewport.width),y:Math.round(e.offsetY/box.height*viewport.height)})
}
$('frame').onwheel=e=>{
  if(!human)return
  e.preventDefault()
  wheel={dx:(wheel?.dx||0)+e.deltaX,dy:(wheel?.dy||0)+e.deltaY}
  clearTimeout(wheelTimer)
  wheelTimer=setTimeout(()=>{act({action:'scroll',...wheel});wheel=null},150)
}
$('frame').onkeydown=e=>{
  // Tab keeps moving focus so keyboard users can leave the viewport.
  if(!human||e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return
  if(e.key.length===1){
    typed+=e.key
    clearTimeout(typeTimer)
    typeTimer=setTimeout(flushTyped,250)
  }else if(/^(Enter|Backspace|Delete|Escape|Home|End|Page(Up|Down)|Arrow(Up|Down|Left|Right))$/.test(e.key)){
    flushTyped()
    act({action:'key',key:e.key})
  }else return
  e.preventDefault()
}
async function workers(){
  select(null)
  const v=version
  $('title').textContent='Workers'
  $('workers').classList.add('selected')
  $('log').innerHTML='<p>Loading…</p>'
  const {workers,summary,message}=await api('workers').catch(e=>{
    if(v===version)$('log').innerHTML='<p>Could not load workers.</p>'
    throw e
  })
  if(v!==version)return
  const badge=(text,warn)=>'<span class="badge'+(warn?' warn':'')+'">'+esc(text)+'</span>'
  const gb=(free,total)=>(free??'?')+' GB free of '+(total??'?')+' GB'
  const uptime=s=>s===null?'unknown':s<3600?Math.floor(s/60)+'m':s<86400?Math.floor(s/3600)+'h':Math.floor(s/86400)+'d '+Math.floor(s%86400/3600)+'h'
  $('log').innerHTML='<div id="fleet" class="row wrap">'+badge(summary.total_workers+' workers')+badge(summary.online+' online')+
    badge(summary.browser_capable+' browser-capable')+badge(summary.low_disk_warnings+' low disk',summary.low_disk_warnings)+'</div>'+
    (workers.map(w=>'<div class="card'+(w.low_disk?' low':'')+'"><div class="row wrap"><h2>'+esc(w.name)+'</h2>'+badge(w.status,w.status==='offline')+(w.low_disk?badge('Low disk',true):'')+'</div>'+
      '<small>Disk · '+gb(w.disk_free_gb,w.disk_total_gb)+(w.disk_free_pct===null?'':' ('+w.disk_free_pct+'% free)')+'</small>'+
      (w.disk_free_pct===null?'':'<div class="bar"><div style="width:'+Math.min(100,Math.max(0,100-w.disk_free_pct))+'%"></div></div>')+
      '<small>RAM · '+gb(w.ram_free_gb,w.ram_total_gb)+'</small>'+
      '<small>CPU · '+(w.cpu_count??'?')+' cores · load '+(w.load_avg.join(' ')||'unknown')+' · up '+uptime(w.uptime_s)+'</small>'+
      '<small>'+esc([w.os,w.arch].filter(Boolean).join(' / ')||'Unknown OS')+' · '+w.active_workspaces+' workspaces · '+w.active_browser_sessions+' browser sessions</small>'+
      '<div class="row wrap">'+[...w.toolchains,...w.capabilities].map(x=>badge(x)).join('')+'</div></div>').join('')||'<p>'+esc(message)+'</p>')
}
function inspect(bot={}){
  const r=bot.routing||{}
  const path='bots/'+bot.id
  editor(bot.id?'Bot inspector':'New bot',input('Name','name',bot.name,'text','required')+input('Role','role',bot.role)+
    area('System instructions · Markdown','system_instructions',bot.system_instructions)+
    '<label>Difficulty<select name="difficulty">'+['auto','low','medium','high'].map(x=>'<option '+(x===r.difficulty?'selected':'')+'>'+x+'</option>').join('')+'</select></label>'+
    input('Provider','provider',r.provider)+input('Model hint','model',r.model),async d=>{
      const {name,role,system_instructions,...routing}=d
      const saved=await api(bot.id?path:'bots',bot.id?'PUT':'POST',{name,role,system_instructions,routing})
      await load(saved.id)
    },bot.id?async()=>{await api(path,'DELETE');await load(null)}:null,true)
  if(!bot.id)return
  $('panel').insertAdjacentHTML('beforeend','<p>FILES</p><div class="stack" id="files"></div>')
  for(const f of [...bot.files,{}]){
    const button=document.createElement('button')
    button.textContent=f.name||'+ Add file'
    $('files').append(button)
    button.onclick=()=>{
      const url=path+'/files'+(f.id?'/'+f.id:'')
      async function refresh(){
        state=await api('state')
        current=state.bots.find(b=>b.id===bot.id)
        const form=$('panel').querySelector('form')
        inspect(current)
        $('panel').firstChild.replaceWith(form)
      }
      editor('Bot file',input('Filename','name',f.name,'text','required')+area('Content','content',f.content,12),
        async d=>{await api(url,f.id?'PUT':'POST',d);await refresh()},
        f.id?async()=>{await api(url,'DELETE');await refresh()}:null)
    }
  }
}
function editRoom(x={}){
  const path='rooms/'+x.id
  editor(x.id?'Edit room':'New room',input('Name','name',x.name,'text','required')+'<small>Members</small>'+
    state.bots.map(b=>'<label><input name="members" type="checkbox" value="'+b.id+'" '+(x.members?.includes(b.id)?'checked':'')+'> '+esc(b.name)+'</label>').join('')+
    (!state.bots.length?'<small>Save first, then edit to add starter bots.</small>':''),async(d,data)=>{
      const saved=await api(x.id?path:'rooms',x.id?'PUT':'POST',{name:d.name,members:data.getAll('members')})
      await load(saved.id)
    },x.id?async()=>{await api(path,'DELETE');await load(null)}:null)
}
async function security(){
  select(null)
  const v=version
  const s=await api('security')
  if(v!==version)return
  $('title').textContent='Security'
  $('security').classList.add('selected')
  $('log').innerHTML='<div class="stack" style="max-width:480px"></div>'
  const root=$('log').firstChild
  function section(name,title,fields,enabled){
    const form=document.createElement('form')
    form.innerHTML='<h2>'+title+'</h2>'+fields+'<div class="row"><button class="primary">Save</button>'+
      (enabled?'<button type="button">Disable</button>':'')+'<small></small></div><hr>'
    const path='security/'+name
    form.onsubmit=async e=>{
      e.preventDefault()
      await api(path,'PUT',Object.fromEntries(new FormData(form)))
      await security()
      if($('saved'+name))$('saved'+name).textContent='Saved'
    }
    form.querySelector('.row small').id='saved'+name
    if(enabled)form.querySelector('button[type=button]').onclick=async()=>{
      await api(path,'DELETE')
      await security()
    }
    root.append(form)
  }
  section('owner','Owner',input('Username','username',s.username,'text','required')+
    input('Current password','current','','password','autocomplete="current-password" required')+
    input('New password · leave blank to keep','password','','password','autocomplete="new-password" minlength="8"'))
  section('github','GitHub'+(s.github?' · enabled':''),
    '<small>Callback URL<br>'+esc(location.origin)+'/auth/github/callback</small>'+
    input('Client ID','clientId',s.github?.clientId)+
    input('Client secret'+(s.github?' · saved':''),'secret','','password','autocomplete="off"')+
    input('Allowed GitHub username','login',s.github?.login),s.github)
  section('access','Cloudflare Access'+(s.access?' · enabled':''),
    input('Team domain','domain',s.access?.domain,'text','placeholder="myteam.cloudflareaccess.com"')+
    input('Application AUD','aud',s.access?.aud)+input('Allowed email','email',s.access?.email,'email'),s.access)
  root.insertAdjacentHTML('beforeend','<h2>API key</h2><div class="row"><button id="generate">'+
    (s.apiKey?'Rotate':'Generate')+'</button><button id="revoke" '+(s.apiKey?'':'hidden')+'>Revoke</button></div><div id="once"></div>')
  $('generate').onclick=async e=>{
    if(!$('revoke').hidden&&!confirm('Replace the existing API key?'))return
    e.target.disabled=true
    try{
      const {key}=await api('security/apiKey','POST')
      root.querySelector('#once').innerHTML=input('Copy now · shown only once','key',key,'text','readonly')
      root.querySelector('#revoke').hidden=false
      e.target.textContent='Rotate'
    }finally{e.target.disabled=false}
  }
  $('revoke').onclick=async()=>{
    if(confirm('Revoke the API key?')){await api('security/apiKey','DELETE');await security()}
  }
}
function settings(){
  const s=state.settings
  editor('Settings',input('Agent Foreman URL','foreman_url',s.foreman_url,'url',s.url_locked?'disabled':'')+
    input('Admin token'+(s.has_token?' · saved':'') ,'foreman_token','','password',s.token_locked?'disabled':'autocomplete="new-password"')+
    input('Project','foreman_project',s.foreman_project)+input('Submit path','foreman_submit_path',s.foreman_submit_path)+
    input('Maximum hops','max_hops',s.max_hops,'number','min="0" required')+input('Poll timeout (seconds)','poll_timeout_s',s.poll_timeout_s,'number','min="1" required')+
    (s.foreman_url?'<a href="'+esc(s.foreman_url)+'" target="_blank" rel="noopener noreferrer">Control Plane · integrations and providers ↗</a>':'')+
    '<small>Onboarding · '+(state.onboarding.complete?'Complete':'In progress')+'</small>'+
    '<button type="button" id="restart">Re-run Setup Chat</button><button type="button" id="sync">Re-sync to Agent Foreman</button>'+
    '<button type="button" id="test">Test connection</button><small id="status">Tests saved settings</small>',async d=>{
      if(!d.foreman_token)delete d.foreman_token
      await api('settings','PUT',{...d,max_hops:+d.max_hops,poll_timeout_s:+d.poll_timeout_s})
      await load()
    })
  $('restart').onclick=async()=>{
    await api('onboarding','POST',{action:'restart'})
    $('modal').close()
    await load('setup')
  }
  $('sync').onclick=async()=>{
    await api('onboarding','POST',{action:'sync'})
    $('status').textContent='Saved configuration synced.'
  }
  $('test').onclick=async()=>{
    const out=$('status')
    out.textContent='Testing…'
    out.textContent=(await api('foreman/test')).status
  }
}
load()
</script></html>`

export const loginPage = (setup: boolean, github: boolean) => String.raw`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Foreman Team</title>
<style>
:root{color-scheme:light dark}
body{text-align:center;max-width:380px;margin:20vh auto;padding:0 20px;font:16px/1.5 system-ui}
button,input{box-sizing:border-box;display:block;width:100%;padding:13px 20px;margin:12px 0;border:1px solid #8886;border-radius:10px;font:inherit}
button{background:#ad4828;color:white;cursor:pointer}
label{display:block;text-align:left}
</style>
<h1>Foreman Team</h1>
<h2>${setup?'Setup · Create owner':'Sign in'}</h2>
<form id="login" method="post">
<label>Username<input name="username" autocomplete="username" required></label>
<label>Password${setup?' · at least 8 characters':''}<input name="password" type="password" minlength="8" autocomplete="${setup?'new':'current'}-password" required></label>
<button>${setup?'Create owner':'Sign in'}</button>
</form>
${github?'<a href="/auth/github/login">Sign in with GitHub</a>':''}
<p id="notice" role="alert"></p>
<script>
document.getElementById('login').onsubmit=async e=>{
  e.preventDefault()
  const res=await fetch('/api/${setup?'setup':'login'}',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(Object.fromEntries(new FormData(e.target)))})
  if(res.ok)location.replace('/')
  else document.getElementById('notice').textContent=(await res.json()).error
}
</script></html>`
