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
dialog.wide{width:min(670px,95vw)}
.wide form,.wide fieldset{padding:12px;border:1px solid var(--line);border-radius:10px;min-width:0}
.wide .row{flex-wrap:wrap}
.wide .row select,.wide .row input:not([type=checkbox]){flex:1;min-width:120px}
.wide button{white-space:normal}
.wide progress{width:100%;accent-color:var(--accent)}
.wide summary{cursor:pointer;color:var(--blue)}
.wide legend{font-weight:600}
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
  if(!res.ok)throw Error(result.error?.message||result.error||res.status)
  return result
}
async function load(id=current?.id){
  state=await api('state')
  $('nav').innerHTML='<button data-open="setup">#setup</button>'+['bots','rooms'].map(k=>'<p>'+k.toUpperCase()+'</p>'+state[k].map(x=>
    '<button data-open="'+x.id+'">'+esc(x.name)+'<small>'+esc(x.role)+'</small></button>').join('')+
    '<button id="new'+k+'">+ New '+(k==='bots'?'Bot':'Room')+'</button>').join('')+'<hr><button id="context">System Context</button><button id="plans">Planning Worksheets</button><button id="settings">Settings</button><button id="security">Security</button>'
  $('newbots').onclick=()=>inspect()
  $('newrooms').onclick=()=>editRoom()
  $('context').onclick=()=>contextPanel()
  $('plans').onclick=worksheets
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
    const pending=messages.slice(messages.findLastIndex(m=>m.sender_type==='user')+1)
    for(const m of pending){
      const q=m.human_question
      if(!q)continue
      const form=document.createElement('form')
      form.innerHTML=choices(q)+'<button class="primary">Reply</button>'
      form.onsubmit=async e=>{
        e.preventDefault()
        if(!$('send').disabled){
          await api(thread(),'POST',{answer:readChoice(form,q)})
          if(v===version){clearTimeout(timer);poll(v)}
        }
      }
      $('log').children[messages.indexOf(m)].append(form)
    }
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
function workspace(title,body){
  $('nav').classList.remove('open')
  const modal=$('modal')
  modal.classList.add('wide')
  modal.onclose=()=>modal.classList.remove('wide')
  modal.innerHTML='<div class="stack"><div class="row"><h2>'+esc(title)+'</h2><button id="dismiss" aria-label="Close">×</button></div><small role="alert" id="notice"></small>'+body+'</div>'
  $('dismiss').onclick=()=>modal.close()
  if(!modal.open)modal.showModal()
}
const categories=['background','interest','preference','convention','project_learning','goal']
function categorySelect(value,all=false){
  return '<select name="category" aria-label="Category">'+(all?'<option value="">All categories</option>':'')+
    categories.map(c=>'<option value="'+c+'" '+(value===c?'selected':'')+'>'+c.replace('_',' ')+'</option>').join('')+'</select>'
}
async function contextPanel(q='',category='',notice=''){
  const path='context/system'
  const data=await api(path+'?'+new URLSearchParams({q,category}))
  const entry=e=>'<form class="entry"><div class="row">'+categorySelect(e.category||'preference')+
    '<label><input name="pinned" type="checkbox" '+(e.pinned?'checked':'')+'> Pin</label></div>'+
    '<textarea name="content" aria-label="Context" required placeholder="What should Blasto Bots remember?">'+esc(e.content)+'</textarea>'+
    '<div class="row"><button class="primary">'+(e.id?'Save':'Add entry')+'</button>'+
    (e.id?'<button type="button">Forget</button><small>'+esc(e.source_service)+' · v'+e.version+'</small>':'')+'</div></form>'
  workspace('System Context','<details><summary>Learning and peer settings</summary><form id="peers">'+
    '<label><input type="checkbox" name="auto_learn" '+(data.auto_learn?'checked':'')+'> Automatically learn from chat and worksheets</label>'+
    input('Blasto Core URL','core_url',data.peers.core_url,'url')+input('Blasto Vibe URL','vibe_url',data.peers.vibe_url,'url')+
    input('Blasto Bots URL','bots_url',data.peers.bots_url,'url')+
    '<small>Sync shares all entries, including forgotten records, with the configured Blasto Core and Blasto Vibe servers.</small>'+
    '<div class="row"><button>Save settings</button><button value="sync">Save and sync</button></div></form></details>'+
    entry({})+'<form id="filters"><div class="row"><input name="q" placeholder="Search" value="'+esc(q)+'">'+categorySelect(category,true)+
    '<button>Filter</button></div></form>'+data.entries.map(entry).join('')+(data.entries.length?'':'<small>No matching entries</small>'))
  $('notice').textContent=notice
  $('filters').onsubmit=e=>{
    e.preventDefault()
    const f=new FormData(e.target)
    return contextPanel(f.get('q'),f.get('category'))
  }
  $('peers').onsubmit=async e=>{
    e.preventDefault()
    const f=new FormData(e.target)
    await api(path+'/settings','PUT',{...Object.fromEntries(f),auto_learn:f.has('auto_learn')})
    let message='Settings saved'
    if(e.submitter?.value==='sync'){
      const result=await api(path+'/sync','POST',{})
      message='Merged '+result.merged_count+' entries'+(result.failed_peers.length?' · Failed to reach '+result.failed_peers.join(', '):'')
    }
    await contextPanel(q,category,message)
  }
  document.querySelectorAll('#modal .entry').forEach((form,i)=>{
    const item=data.entries[i-1],url=item?path+'/'+encodeURIComponent(item.id):path+'/learn'
    form.onsubmit=async e=>{
      e.preventDefault()
      const f=new FormData(form)
      const entry={...Object.fromEntries(f),pinned:f.has('pinned')}
      await api(url,item?'PATCH':'POST',item?entry:{entry,explicit:true})
      await contextPanel(q,category)
    }
    if(item)form.querySelector('button[type=button]').onclick=async()=>{
      if(confirm('Forget this entry across synced services?')){
        await api(url,'DELETE')
        await contextPanel(q,category)
      }
    }
  })
}

function choices(q,a={}){
  const value=a.value??q.default_value
  const options=q.options||[]
  const selected=v=>value===undefined?options.some(o=>o.value===v&&o.recommended):[].concat(value).includes(v)
  const label=o=>esc(o.label)+(o.recommended?' ★ Recommended':'')+(o.description?' — '+esc(o.description):'')
  let body=input('Answer','value',value)
  if(q.input_type==='select')body='<select name="value" aria-label="Answer"><option value="">Choose…</option>'+
    options.map(o=>'<option value="'+esc(o.value)+'" '+(selected(o.value)?'selected':'')+'>'+label(o)+'</option>').join('')+'</select>'
  if(q.input_type==='multiselect')body=options.map(o=>'<label><input type="checkbox" name="value" value="'+esc(o.value)+'" '+
    (selected(o.value)?'checked':'')+'> '+label(o)+'</label>').join('')
  return body+(q.allow_custom?input('Custom answer','custom',a.custom):'')+input('Note (optional)','note',a.note)
}
function readChoice(el,q){
  const values=Array.from(el.querySelectorAll('[name=value]')).filter(x=>x.type!=='checkbox'||x.checked).map(x=>x.value)
  return {selected:q.input_type==='multiselect'?values:values[0],custom:el.querySelector('[name=custom]')?.value,note:el.querySelector('[name=note]').value}
}
async function worksheets(){
  const {worksheets:list}=await api('worksheets')
  workspace('Planning Worksheets','<form id="createSheet">'+input('Goal','goal','','text','required')+
    '<button class="primary">Create worksheet</button></form>'+list.map(w=>'<button class="sheet">'+esc(w.title)+' · '+esc(w.status)+'</button>').join(''))
  $('createSheet').onsubmit=async e=>{
    e.preventDefault()
    showSheet((await api('worksheets','POST',{goal:new FormData(e.target).get('goal')})).worksheet)
  }
  document.querySelectorAll('.sheet').forEach((b,i)=>b.onclick=async()=>showSheet((await api('worksheets/'+list[i].id)).worksheet))
}
function showSheet(w){
  const path='worksheets/'+w.id
  const questions=w.sections.flatMap(s=>s.questions)
  workspace(w.title,'<small>'+esc(w.summary)+' · '+esc(w.status)+'</small><div class="row jumps"><button id="back">All worksheets</button>'+
    w.sections.map(s=>'<button class="jump">'+esc(s.title)+'</button>').join('')+'</div>'+
    '<label id="count" for="progress"></label><progress id="progress" max="'+questions.length+'"></progress><form id="decisions">'+
    w.sections.map(s=>'<h3>'+esc(s.title)+'</h3>'+esc(s.summary)+s.questions.map(q=>
      '<fieldset class="stack"><legend>'+esc(q.prompt)+'</legend>'+esc(q.note)+choices(q,w.answers[q.id])+'</fieldset>').join('')).join('')+
    '<div class="row jumps"><button value="save">Save draft</button><button value="export">Export Markdown</button>'+
    '<button class="primary" value="submit">Submit &amp; Apply Decisions</button></div></form>')
  $('back').onclick=worksheets
  const form=$('decisions')
  document.querySelectorAll('.jump').forEach((b,i)=>b.onclick=()=>form.querySelectorAll('h3')[i].scrollIntoView())
  const answers=()=>Object.fromEntries(Array.from(form.querySelectorAll('fieldset'),(el,i)=>[questions[i].id,readChoice(el,questions[i])]))
  form.oninput=()=>{
    const n=Object.values(answers()).filter(a=>a.selected?.length||a.custom?.trim()).length
    $('count').textContent=n+' of '+questions.length+' answered'
    $('progress').value=n
  }
  form.oninput()
  let initial=JSON.stringify(answers())
  form.onsubmit=async e=>{
    e.preventDefault()
    const action=e.submitter?.value,data={answers:answers()}
    if(action==='export'){
      if(initial!==JSON.stringify(data.answers)){
        await api(path,'PATCH',data)
        initial=JSON.stringify(data.answers)
      }
      const {markdown}=await api(path+'?format=markdown')
      const link=document.createElement('a')
      link.href=URL.createObjectURL(new Blob([markdown],{type:'text/markdown'}))
      link.download='blasto-plan.md'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),1000)
      return
    }
    const apply=action==='submit'
    showSheet((await api(path+(apply?'/submit':''),apply?'POST':'PATCH',data)).worksheet)
    $('modal').scrollTop=0
    $('notice').textContent=apply?'Decisions submitted':'Draft saved'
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
