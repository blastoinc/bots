export const html = String.raw`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blasto Bots</title>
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
@media(max-width:760px){
#menu{display:block!important}
nav,aside{position:fixed;inset:65px 0 0 auto;width:min(360px,96vw);box-shadow:0 12px 30px #0003;z-index:2}
nav{left:0;right:auto;display:none}nav.open{display:block}
section,header{padding:12px}button{padding:8px}}
</style>
<header><button id="menu">☰</button><strong>Blasto <span style="color:var(--accent)">Bots</span></strong><button id="theme">Dark mode</button><button id="logout">Sign out</button></header>
<main>
<nav id="nav"></nav>
<section class="stack">
<div class="row"><h2 id="title"></h2><button id="edit" hidden></button></div>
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
</main>
<dialog id="modal"></dialog><div id="error" role="alert"></div>
<script>
const $=id=>document.getElementById(id)
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
let state,current,room,timer,version=0,last='',errorTimer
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
  if(!res.ok)throw Error(result.error||res.status)
  return result
}
function switcher(shared){
  return '<select id="workspace" aria-label="Workspace"><option>Personal Workspace</option><option '+(shared?'selected':'')+'>Shared Spaces</option></select>'
}
function bindSwitcher(){
  $('workspace').onchange=e=>e.target.selectedIndex?spaces():load(null)
  $('vibe').onclick=vibe
}
function badge(bot){
  return '<small class="badge">'+(bot.visibility_scope==='system_wide'?'System-Wide':'Workspace')+'</small>'
}
function botQuery(id=$('viewAs')?.value){
  return id?'?bot_id='+encodeURIComponent(id):''
}
async function spaces(id,botId=$('viewAs')?.value){
  clearTimeout(timer)
  const v=++version
  const {spaces:items}=await api('spaces'+botQuery(botId))
  if(version!==v)return
  current=items.find(x=>x.id===id)||items[0]
  room=null
  last=''
  $('nav').classList.remove('open')
  $('nav').innerHTML=switcher(true)+'<label>View as<select id="viewAs"><option value="">Human · '+esc(state.user_id)+'</option>'+
    state.bots.map(b=>'<option value="'+b.id+'" '+(botId===b.id?'selected':'')+'>Bot · '+esc(b.name)+'</option>').join('')+
    '</select></label><p>SHARED SPACES</p>'+items.map(x=>
    '<button data-space="'+x.id+'" class="'+(x===current?'selected':'')+'">'+esc(x.name)+'<small>'+esc(x.scope.replace('_',' '))+'</small></button>'
  ).join('')+'<button id="createSpace">+ New space</button><hr><button id="vibe">Blasto Vibe</button>'
  bindSwitcher()
  $('viewAs').onchange=()=>spaces()
  $('createSpace').hidden=!!botId
  $('nav').querySelectorAll('[data-space]').forEach(b=>b.onclick=()=>spaces(b.dataset.space))
  $('createSpace').onclick=()=>editor('New space',input('Name','name','','text','required')+
    area('Description','description','',2)+'<label>Visibility<select name="scope"><option value="shared">Shared</option><option value="workspace">Workspace</option><option value="system_wide">System-Wide</option></select></label>'+
    input('Linked project ID (optional)','project_id'),async d=>{
      const {space}=await api('spaces','POST',d)
      await spaces(space.id)
    })
  $('setupChat').hidden=$('thinking').hidden=$('panel').hidden=true
  $('title').textContent=current?.name||'Shared Spaces'
  $('edit').hidden=$('composer').hidden=!current
  $('draft').value=''
  $('log').textContent=current?.description||''
  if(!current){
    if(botId){$('log').textContent='No spaces visible to this bot.';return}
    $('log').innerHTML='<p>Create a space to chat with people and bots.</p><button id="firstSpace">New space</button>'
    $('firstSpace').onclick=$('createSpace').onclick
    return
  }
  $('edit').textContent='Participants ('+current.participants.length+')'
  $('edit').onclick=()=>participants(current)
  $('composer').hidden=!current.can_post
  $('draft').placeholder='Message '+current.name
  $('send').disabled=true
  poll(v)
}
function participants(space){
  const path='spaces/'+space.id+'/participants'
  const admin=!botQuery()&&space.participants.some(p=>p.kind==='human'&&p.id===state.user_id&&p.role==='admin')
  const eligible=state.bots.filter(b=>space.owner_user_id===state.user_id&&space.workspace_id===state.workspace_id&&
    !space.participants.some(p=>p.bot_id===b.id)&&(space.scope!=='system_wide'||b.visibility_scope==='system_wide'))
  const choices=eligible.map(b=>'<option value="'+b.id+'">Bot · '+esc(b.name)+'</option>').join('')
  const list=space.participants.map(p=>'<div class="row"><span class="badge">'+(p.kind==='bot'?'Bot':'Human')+
    '</span><div style="flex:1">'+esc(p.display_name)+'<small>'+esc(p.role)+'</small></div>'+
    (admin&&p.id!==space.owner_user_id?'<button type="button" data-remove="'+esc(p.id)+'">Remove</button>':'')+'</div>').join('')
  editor('Participants',list+(admin?'<hr><label>Add participant<select name="bot_id"><option value="">Human</option>'+choices+'</select></label>'+
    input('User ID','user_id')+'<label>Role<select name="role"><option>collaborator</option><option>viewer</option><option>editor</option><option>admin</option></select></label>':''),async d=>{
    if(!admin)return
    await api(path,'POST',d.bot_id?{kind:'bot',bot_id:d.bot_id,role:d.role}:{kind:'human',user_id:d.user_id,role:d.role})
    await spaces(space.id)
  })
  $('modal').querySelector('.primary').textContent=admin?'Add participant':'Done'
  $('modal').querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{
    await api(path+'/'+b.dataset.remove,'DELETE')
    $('modal').close()
    await spaces(space.id)
  })
}
async function vibe(){
  const {entries}=await api('vibe/activity')
  editor('Blasto Vibe',input('Project ID','project',state.settings.foreman_project,'text','required pattern="[A-Za-z0-9_\-]+"')+
    '<label>Post as<select name="bot_id" required>'+state.bots.map(b=>'<option value="'+b.id+'" '+(current?.id===b.id?'selected':'')+'>'+esc(b.name)+'</option>').join('')+'</select></label>'+
    area('Activity','message','',3)+input('Item reference','target_ref')+
    '<label><input type="checkbox" name="marked"> Mark item</label>'+input('Mark label','mark_label')+
    input('Blasto Vibe server (optional)','vibe_url','','url')+
    '<p>RECENT ACTIVITY</p>'+entries.slice(0,5).map(x=>'<div><small>'+esc(x.project_id)+' · '+esc(x.author.name)+'</small>'+
      (x.marked?'<span class="badge">'+esc(x.mark_label||'Marked')+'</span> ':'')+esc(x.message)+'</div>').join(''),async d=>{
      const {project,marked,vibe_url,...data}=d
      const result=await api('vibe/projects/'+project+'/activity','POST',{...data,marked:!!marked,vibe_url:vibe_url||undefined})
      $('error').textContent=result.forwarded?'Posted to Blasto Vibe':'Saved locally · Not forwarded'
      setTimeout(()=>$('error').textContent='',4500)
    })
  $('modal').querySelector('.primary').textContent='Post activity'
}
async function load(id=current?.id){
  state=await api('state')
  $('nav').innerHTML=switcher(false)+'<button data-open="setup">#setup</button>'+['bots','rooms'].map(k=>'<p>'+k.toUpperCase()+'</p>'+state[k].map(x=>
    '<button data-open="'+x.id+'">'+esc(x.name)+(k==='bots'?' '+badge(x):'')+'<small>'+esc(x.role)+'</small></button>').join('')+
    '<button id="new'+k+'">+ New '+(k==='bots'?'Bot':'Room')+'</button>').join('')+'<hr><button id="vibe">Blasto Vibe</button><button id="settings">Settings</button><button id="security">Security</button>'
  bindSwitcher()
  $('newbots').onclick=()=>inspect()
  $('newrooms').onclick=()=>editRoom()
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
  $('panel').hidden=true
  $('edit').hidden=$('composer').hidden=!current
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
    $('log').innerHTML='<p>Connect Blasto Core in Settings or create a bot. Save Settings to add the starter bots, Chief of Staff and Engineer, plus #general.</p><button id="start" class="primary">Open Settings</button>'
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
function thread(){
  return current.kind==='shared_space'?'spaces/'+current.id+'/messages'+botQuery():'threads/'+current.id+'/messages'
}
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
      if(m.author)return '<div class="bubble"><span class="badge">'+(m.author.kind==='bot'?'Bot':'Human')+'</span> <b>'+esc(m.author.display_name)+'</b><div>'+esc(m.content)+'</div></div>'
      if(m.sender_type==='system')return '<div class="note">'+esc(m.text)+'</div>'
      const label=m.to?'<span class="badge">'+esc(m.sender)+'</span> → <span class="badge">'+esc(m.to)+'</span>':esc(m.sender)
      return '<div class="bubble '+(m.to?'handoff':m.sender_type)+'"><b>'+label+'</b><div>'+esc(m.text)+'</div></div>'
    }).join('')||'<p>'+(room?'Members · '+state.bots.filter(b=>room.includes(b.id)).map(b=>esc(b.name)).join(', '):esc(current.description||current.role))+'</p>'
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
    await api(thread(),'POST',current.kind==='shared_space'?{content:text}:{text})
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
  if(panel)el.hidden=false
  else el.showModal()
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
  const system=bot.visibility_scope==='system_wide'
  $('panel').insertAdjacentHTML('afterbegin','<div class="row">'+badge(bot)+'<button id="scope">'+(system?'Limit to workspace':'Make system-wide')+'</button></div>')
  $('scope').onclick=async()=>{
    await api(path+'/scope','PATCH',{visibility_scope:system?'workspace':'system_wide'})
    await load(bot.id)
  }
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
  editor('Settings',input('Blasto Core URL','foreman_url',s.foreman_url,'url',s.url_locked?'disabled':'')+
    input('Admin token'+(s.has_token?' · saved':'') ,'foreman_token','','password',s.token_locked?'disabled':'autocomplete="new-password"')+
    input('Project','foreman_project',s.foreman_project)+input('Submit path','foreman_submit_path',s.foreman_submit_path)+
    input('Maximum hops','max_hops',s.max_hops,'number','min="0" required')+input('Poll timeout (seconds)','poll_timeout_s',s.poll_timeout_s,'number','min="1" required')+
    (s.foreman_url?'<a href="'+esc(s.foreman_url)+'" target="_blank" rel="noopener noreferrer">Control Plane · integrations and providers ↗</a>':'')+
    '<small>Onboarding · '+(state.onboarding.complete?'Complete':'In progress')+'</small>'+
    '<button type="button" id="restart">Re-run Setup Chat</button><button type="button" id="sync">Re-sync to Blasto Core</button>'+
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
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Blasto Bots</title>
<style>
:root{color-scheme:light dark}
body{text-align:center;max-width:380px;margin:20vh auto;padding:0 20px;font:16px/1.5 system-ui}
button,input{box-sizing:border-box;display:block;width:100%;padding:13px 20px;margin:12px 0;border:1px solid #8886;border-radius:10px;font:inherit}
button{background:#ad4828;color:white;cursor:pointer}
label{display:block;text-align:left}
</style>
<h1>Blasto Bots</h1>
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
