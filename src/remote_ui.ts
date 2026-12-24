export const remoteDialogs = String.raw`
<style>
#remote{width:min(1280px,100vw);max-height:100dvh;padding:12px}
#remote .row,#vault .row{gap:6px;flex-wrap:wrap;margin-block:6px}
#remote select,#remote input{flex:1;min-width:9em}
#remote .row button{padding:7px 12px}
#stage{height:clamp(230px,56dvh,850px);background:#171719;color:white;overflow:hidden;touch-action:none;position:relative;border-radius:12px;user-select:none}
#surface{position:absolute;transform-origin:0 0;background:#27272a;display:grid;place-items:center}
#screen{position:absolute;width:100%;height:100%;pointer-events:none}
#pointer{position:absolute;width:16px;height:16px;border:2px solid white;box-shadow:0 0 0 2px #111;border-radius:50%;pointer-events:none;transform:translate(-50%,-50%)}
#zoom{position:absolute;bottom:6px;left:6px;color:var(--ink);opacity:.94}
#strip{position:absolute;right:0;top:0;width:38px;height:74%;background:#ffffff20;display:grid;place-items:center}
#remote details,#promptBox{padding:4px 12px;border:1px solid var(--line);border-radius:10px;margin-top:6px}
#remote summary{font-weight:600}
#controller{flex:1 1 220px;min-width:0}
#controller .status-strip{margin:0}
#promptBox{border-color:var(--accent)}
@media(max-width:600px){#remote{width:100vw;height:100dvh;border:0;border-radius:0;padding:max(6px,env(safe-area-inset-top)) max(6px,env(safe-area-inset-right)) max(6px,env(safe-area-inset-bottom)) max(6px,env(safe-area-inset-left));font-size:14px}#stage{height:44dvh}}
</style>
<dialog id="remote" aria-label="Remote Computer and Browser Control">
<div class="row"><strong>Remote Computer &amp; Browser Control</strong><button id="closeRemote" class="icon-btn" aria-label="Close">✕</button></div>
<div class="row"><select id="sessions" aria-label="Remote session"></select><button id="newSession">New session</button>
<button id="desktop">Full Desktop</button><button id="remoteBrowser">Browser</button><select id="windows" aria-label="Window Picker"></select></div>
<form id="navigate"><div class="row"><input id="remoteAddress" type="url" placeholder="https://…" aria-label="Remote URL" required><button>Go</button></div></form>
<div class="row"><div id="controller"></div><button id="take" class="primary">Take Over</button><button id="release">Hand Back to AI</button><button id="pause">Pause AI</button></div>
<small id="preview" hidden>Standalone preview · Remote actions are simulated. Use test credentials only.</small>
<div id="promptBox" hidden role="alert"><strong>Security Key / Passkey</strong><p id="rp"></p>
<div class="row"><button id="useKey" class="primary">Use Security Key / Passkey</button><button id="cancelKey">Cancel</button><button id="takeKey">Take Over</button></div></div>
<div id="stage"><div id="surface">Waiting for frame…<img id="screen" hidden alt="Remote screen"><div id="pointer"></div></div>
<div id="strip" hidden aria-label="Scroll strip">↕</div>
<div id="zoom" class="row"><button id="fit">Fit</button><button id="actual">100%</button><button id="minus">−</button><button id="plus">+</button><button id="reset">Reset Pan</button></div></div>
<div class="row"><button id="direct" aria-pressed="true">Direct Tap</button><button id="trackpad">Trackpad Mouse Mode</button><button id="pan">Pan</button><button id="right">Right-click</button><button id="dragLock">Drag Lock</button></div>
<details><summary>Keyboard &amp; Shortcuts</summary><form id="typeForm"><div class="row"><input id="typing" autocomplete="off" autocapitalize="off" aria-label="Remote text"><button>Send</button></div></form><div class="row" id="shortcuts"></div></details>
<details id="drawer"><summary>Passwords &amp; Security Keys</summary><div id="matches"></div><small id="fillStatus" role="status"></small></details>
</dialog>
<dialog id="vault"><div class="row"><strong>Blasto Bots · Settings</strong><button id="closeVault" class="icon-btn" aria-label="Close">✕</button></div>
<h2>1Password Connector</h2><div id="connection"></div>
<form id="connect">
<label>Mode<select name="mode"><option value="connect">Connect</option><option value="service_account">Service Account</option></select></label>
<label>Connect URL<input name="connect_url" type="url" required></label>
<label>Connect or Service Account token<input type="password" name="token" autocomplete="new-password" required></label>
<button class="primary">Configure 1Password</button></form><button id="disconnect" class="btn-danger">Disconnect</button>
<hr><h2>Core Secrets</h2><div id="logins"></div>
<form id="addLogin"><label>Name<input name="name" required></label><label>Website URL<input name="url" type="url"></label><label>App<input name="app"></label>
<label>Username<input name="username" autocomplete="off"></label><label>Password<input name="password" type="password" autocomplete="new-password"></label>
<label>TOTP seed<input name="totp_seed" type="password" autocomplete="new-password"></label><button class="primary">Add login</button></form>
</dialog>`

export const remoteScript = String.raw`
const connector='connectors/1password'
function button(label,action){
  const b=document.createElement('button')
  b.textContent=label
  b.onclick=action
  return b
}
async function openVault(){
  if(!$('vault').open)$('vault').showModal()
  showLoading($('connection'))
  try{await drawVault()}
  catch(error){showFailed($('connection'),error,openVault)}
}
async function drawVault(){
  const [status,{secrets}]=await Promise.all([api(connector+'/status'),api('secrets')])
  report($('connection'),{kind:status.configured?'success':'neutral',label:status.configured?'Configured':'Disconnected',
    summary:status.preview?'Preview only. Use test data.':''})
  $('logins').replaceChildren(...secrets.map(item=>{
    const row=document.createElement('div'),name=document.createElement('span'),remove=document.createElement('button')
    row.className='row'
    name.textContent=item.name+' · '+(item.username||item.url||item.app||'')
    name.style.cssText='flex:1 1 12em;min-width:0'
    remove.textContent=t('delete')
    remove.className='btn-danger'
    onAction(remove,'delete',async()=>{
      if(!confirm(t('confirmDelete')))return CANCELLED
      await api('secrets/'+encodeURIComponent(item.id),'DELETE')
      await openVault()
    })
    row.append(name,remove)
    return row
  }))
}
$('closeVault').onclick=()=>closeDialog($('vault'))
$('vault').onclose=()=>{
  for(const id of ['connect','addLogin']){
    $(id).reset()
    BlastoUI.setFormDirty($(id),false)
  }
  connectorMode()
}
function connectorMode(){
  const field=$('connect').elements.connect_url
  field.disabled=$('connect').elements.mode.value!=='connect'
  field.parentElement.hidden=field.disabled
}
$('connect').elements.mode.onchange=connectorMode
for(const [name,verb,path] of [['connect','connect',connector+'/configure'],['addLogin','create','secrets']]){
  const form=track($(name))
  form.onsubmit=e=>{
    e.preventDefault()
    const data=Object.fromEntries(new FormData(form))
    if(data.mode==='service_account'){data.service_account_token=data.token;delete data.token}
    // Secrets leave the page as soon as they are sent. The rest stays, so only the secrets are entered again.
    form.querySelectorAll('[type=password]').forEach(x=>x.value='')
    return run(e.submitter||form.querySelector('.primary'),verb,async()=>{
      await api(path,'POST',data)
      form.reset()
      connectorMode()
      await openVault()
    },{form,retry:false})
  }
}
onAction($('disconnect'),'work',async()=>{
  if(!confirm(t('confirmDisconnect')))return CANCELLED
  await api(connector,'DELETE')
  await openVault()
})

const stage=$('stage'), surface=$('surface'), screenImage=$('screen')
let base='',generation=0,session={},width=1280,height=720,scale=1,tx=0,ty=0,fitting=true
let cursor={nx:.5,ny:.5},mode='direct',locked=false,challenge,frameURL,frameError=''
function renderSurface(){
  const dx=Math.max(0,(width*scale-stage.clientWidth)/2)
  const dy=Math.max(0,(height*scale-stage.clientHeight)/2)
  tx=Math.min(dx,Math.max(-dx,tx))
  ty=Math.min(dy,Math.max(-dy,ty))
  surface.style.width=width+'px'
  surface.style.height=height+'px'
  surface.style.transform='translate('+((stage.clientWidth-width*scale)/2+tx)+'px,'+((stage.clientHeight-height*scale)/2+ty)+'px) scale('+scale+')'
  $('pointer').style.left=cursor.nx*100+'%'
  $('pointer').style.top=cursor.ny*100+'%'
  $('pointer').style.width=$('pointer').style.height=16/scale+'px'
}
function fit(){
  fitting=true
  scale=Math.min(stage.clientWidth/width,stage.clientHeight/height)||1
  tx=ty=0
  renderSurface()
}
function zoom(value,x,y){
  fitting=false
  const r=stage.getBoundingClientRect()
  const next=Math.max(Math.min(1,r.width/width,r.height/height),Math.min(10,value))
  tx+=(1-next/scale)*((x??r.left+r.width/2)-r.left-r.width/2-tx)
  ty+=(1-next/scale)*((y??r.top+r.height/2)-r.top-r.height/2-ty)
  scale=next
  renderSurface()
}
new ResizeObserver(()=>fitting?fit():renderSurface()).observe(stage)
$('fit').onclick=fit
$('actual').onclick=()=>zoom(1)
$('minus').onclick=()=>zoom(scale/1.25)
$('plus').onclick=()=>zoom(scale*1.25)
$('reset').onclick=()=>{tx=ty=0;renderSurface()}
function point(x,y){
  const r=surface.getBoundingClientRect()
  return {nx:(x-r.left)/r.width,ny:(y-r.top)/r.height}
}
const clamp=v=>Math.max(0,Math.min(1,v))
let queue=[],sending=false
async function sendInput(type,data={}){
  if(!base)return
  const event={type,...data}
  if(data.nx!=null)Object.assign(event,{x:Math.min(width-1,Math.round(data.nx*width)),y:Math.min(height-1,Math.round(data.ny*height))})
  if(type==='mouse_move'&&queue.at(-1)?.event.type===type)queue.pop()
  queue.push({path:base,event})
  if(sending)return
  sending=true
  try{
    while(queue.length){
      const next=queue.shift()
      await api(next.path+'/input','POST',next.event)
    }
  }catch(e){queue=[];throw e}finally{sending=false}
}
stage.onwheel=e=>{
  e.preventDefault()
  if(e.ctrlKey||e.metaKey)zoom(scale*Math.exp(-e.deltaY*.003),e.clientX,e.clientY)
  else sendInput('scroll',{...cursor,delta_x:e.deltaX,delta_y:e.deltaY})
}
stage.oncontextmenu=e=>e.preventDefault()
const touches=new Map()
let multi=false,moved=false,started,down=false,pinchStart
function pair(){
  const [a,b]=touches.values()
  return [(a.x+b.x)/2,(a.y+b.y)/2,Math.hypot(a.x-b.x,a.y-b.y)||1]
}
function unlock(){
  if(locked||down)sendInput('mouse_up',cursor)
  locked=down=false
  $('dragLock').setAttribute('aria-pressed',false)
}
stage.onpointerdown=e=>{
  if(e.target.closest('button')||touches.size>=2)return
  stage.setPointerCapture(e.pointerId)
  touches.set(e.pointerId,{x:e.clientX,y:e.clientY,strip:e.target===$('strip')})
  if(touches.size===2){multi=true;pinchStart=pair();return}
  started=e
  moved=multi=false
  if(mode==='direct'){
    const p=point(e.clientX,e.clientY)
    if(p.nx!==clamp(p.nx)||p.ny!==clamp(p.ny)){touches.clear();return}
    cursor=p
    renderSurface()
  }
}
stage.onpointermove=e=>{
  const prev=touches.get(e.pointerId)
  if(!prev)return
  const before=touches.size===2&&pair()
  const dx=e.clientX-prev.x,dy=e.clientY-prev.y
  prev.x=e.clientX;prev.y=e.clientY
  if(Math.hypot(e.clientX-started.clientX,e.clientY-started.clientY)>5&&!multi)moved=true
  if(before){
    const [x,y,d]=pair()
    if(Math.abs(d-pinchStart[2])+Math.hypot(x-pinchStart[0],y-pinchStart[1])>6)moved=true
    tx+=x-before[0];ty+=y-before[1]
    zoom(scale*d/before[2],x,y)
    return
  }
  if(multi)return
  if(prev.strip)return sendInput('scroll',{...cursor,delta_y:dy*3})
  if(mode==='pan'){tx+=dx;ty+=dy;renderSurface();return}
  if(mode==='direct'&&!moved)return
  if(mode==='direct'&&!locked&&!down){sendInput('mouse_down',cursor);down=true}
  const p=mode==='direct'?point(prev.x,prev.y):{nx:cursor.nx+dx/scale/width,ny:cursor.ny+dy/scale/height}
  cursor={nx:clamp(p.nx),ny:clamp(p.ny)}
  renderSurface()
  sendInput('mouse_move',cursor)
}
stage.onpointerup=stage.onpointercancel=e=>{
  if(!touches.delete(e.pointerId)||touches.size)return
  if(down)unlock()
  else if(started.target!==$('strip')&&!locked&&!moved&&mode!=='pan'&&e.type==='pointerup')sendInput(multi||started.button===2?'right_click':'click',cursor)
}
for(const m of ['direct','trackpad','pan'])$(m).onclick=()=>{
  unlock();mode=m
  $('strip').hidden=m!=='trackpad'
  for(const id of ['direct','trackpad','pan'])$(id).setAttribute('aria-pressed',mode===id)
}
$('right').onclick=()=>sendInput('right_click',cursor)
$('dragLock').onclick=()=>{
  if(locked)return unlock()
  locked=true
  $('dragLock').setAttribute('aria-pressed',true)
  sendInput('mouse_down',cursor)
}
$('typeForm').onsubmit=e=>{
  e.preventDefault()
  sendInput('type_text',{text:$('typing').value})
  $('typing').value=''
}
const mod=/Mac|iPhone|iPad/.test(navigator.platform)?'Meta':'Control'
const modifiers=new Set()
for(const [label,key] of Object.entries({Esc:'Escape',Tab:'Tab',Enter:'Enter',Copy:'c',Paste:'v','Cmd/Ctrl':mod,Alt:'Alt','←':'ArrowLeft','↑':'ArrowUp','↓':'ArrowDown','→':'ArrowRight'})){
  const b=button(label,()=>{
    if(key===mod||key==='Alt'){
      if(modifiers.has(key))modifiers.delete(key);else modifiers.add(key)
      b.setAttribute('aria-pressed',modifiers.has(key))
    }else sendInput('shortcut',{keys:key==='c'||key==='v'?[mod,key]:[...modifiers,key]})
  })
  $('shortcuts').append(b)
}
async function credentials(){
  const current=base,target=session.url||session.app
  $('matches').replaceChildren()
  $('fillStatus').textContent=''
  if(!target){$('matches').textContent='Focus a website or app to find matching logins.';return}
  const web=session.url && session.url!=='about:blank'
  if(!web&&!session.app)return
  const query='?'+new URLSearchParams(web?{url:new URL(session.url).origin}:{app:session.app})
  for(const [source,path] of [['core_secrets','secrets/match'],['1password',connector+'/items']]){
    const data=await api(path+query)
    if(current!==base||target!==(session.url||session.app))return
    for(const item of data.matches||data.secrets||data.items||[]){
      const row=document.createElement('div')
      row.className='row'
      row.append((source==='core_secrets'?'Core Secrets':'1Password')+' · '+item.name+' '+(item.username||''))
      for(const [label,fields] of Object.entries({'Fill User':['username'],'Fill Password':['password'],'Fill Both':['username','password'],'Fill TOTP':['totp']})){
        const b=button(label)
        onAction(b,'send',async()=>{
          if(current!==base||target!==(session.url||session.app))return CANCELLED
          const result=await api(current+'/fill-credential','POST',{source,fields,vault_id:item.vault_id,[source==='1password'?'item_id':'secret_id']:item.id})
          $('fillStatus').textContent=result.preview?'Preview fill recorded':'Fill requested'
        },{once:true,toast:false})
        b.disabled=fields.includes('totp')&&item.has_totp===false
        row.append(b)
      }
      $('matches').append(row)
    }
  }
  if(!$('matches').childNodes.length)$('matches').textContent='No matching logins'
}
async function findLogins(){
  showLoading($('matches'))
  try{await credentials()}
  catch(error){
    $('matches').replaceChildren()
    showFailed($('matches'),error,findLogins)
  }
}
$('drawer').ontoggle=()=>{if($('drawer').open)findLogins()}
function updateSession(data){
  const old=session
  session=data.session||data
  if(screenImage.hidden&&session.viewport){
    width=session.viewport.width
    height=session.viewport.height
    if(fitting)fit()
  }
  $('preview').hidden=!session.preview
  const human=session.controller==='human',paused=session.ai_paused||session.controller==='paused'
  report($('controller'),{kind:frameError?'warning':human?'success':paused?'neutral':'info',
    label:human?'You Have Control':paused?'Paused':'AI Controlling',summary:frameError})
  if(!$('pause').dataset.state)$('pause').textContent=session.controller==='paused'?'Resume AI':'Pause AI'
  if(old.url!==session.url||old.app!==session.app){
    $('remoteAddress').value=session.url||''
    if($('drawer').open)findLogins()
  }
}
async function control(action){
  const current=base
  if(!current)return CANCELLED
  unlock()
  const result=await api(current+'/control','POST',{action})
  if(current===base)updateSession(result)
}
// Session commands are never repeated once the remote computer may have them.
const remoteAction={once:true,toast:false}
onAction($('take'),'connect',()=>control('takeover'),remoteAction)
onAction($('takeKey'),'connect',()=>control('takeover'),remoteAction)
onAction($('release'),'send',()=>control('release_to_ai'),remoteAction)
onAction($('pause'),'update',()=>control(session.controller==='paused'?'resume_ai':'pause_ai'),{...remoteAction,resetMs:0})
async function focusRemote(data){
  const current=base
  if(!current)return CANCELLED
  unlock()
  const result=await api(current+'/focus','POST',data)
  if(current===base){updateSession(result);fit()}
}
const browse=()=>focusRemote({mode:'browser',url:$('remoteAddress').value})
onAction($('desktop'),'load',()=>focusRemote({mode:'desktop'}),remoteAction)
onAction($('remoteBrowser'),'load',browse,remoteAction)
$('windows').onchange=async e=>{
  e.target.disabled=true
  try{await focusRemote({window_id:e.target.value})}
  finally{e.target.disabled=false}
}
onSubmit($('navigate'),'load',browse,remoteAction)
function registration(c){return ['create','register'].includes(c.type)}
async function respond(action){
  const c=challenge,current=base
  if(!c)return CANCELLED
  let credential
  if(action==='approve'){
    if(!window.PublicKeyCredential||!navigator.credentials)throw Error('Passkeys require a supported browser and secure context.')
    const create=registration(c)
    const options=structuredClone(c.publicKey||c.public_key||c.options?.publicKey||c.options)
    if(!options)throw Error('Missing passkey options')
    const rp=c.rp_id||c.rpId
    const hostname=new URL(c.origin).hostname
    if(!rp||!(hostname===rp||hostname.endsWith('.'+rp)))throw Error('Invalid relying party for this origin.')
    if(create)options.rp={...options.rp,id:rp}
    else options.rpId=rp
    const parse=create?'parseCreationOptionsFromJSON':'parseRequestOptionsFromJSON'
    if(!PublicKeyCredential[parse])throw Error('Update your browser to use passkeys.')
    const result=await navigator.credentials[create?'create':'get']({publicKey:PublicKeyCredential[parse](options)})
    credential=result.toJSON()
  }
  if(base!==current||challenge?.id!==c.id)return CANCELLED
  await api(current+'/webauthn/challenges/'+encodeURIComponent(c.id)+'/respond','POST',{action,credential})
  if(base===current&&challenge?.id===c.id){challenge=null;$('promptBox').hidden=true}
}
onAction($('useKey'),'approve',()=>respond('approve'),remoteAction)
onAction($('cancelKey'),'cancel',()=>respond('cancel'),remoteAction)
async function refresh(g){
  if(g!==generation)return
  try{
    const [data,windows,keys]=await Promise.all([api(base),api(base+'/windows'),api(base+'/webauthn/challenges')])
    if(g!==generation)return
    updateSession(data)
    if(document.activeElement!==$('windows')){
      $('windows').replaceChildren(new Option('Window Picker',''),...windows.windows.map(w=>new Option(w.title||w.app||w.id,w.id)))
      $('windows').value=session.window_id||''
    }
    challenge=keys.challenges.find(c=>c.status==='pending'&&(!c.expires_at||Date.parse(c.expires_at)>Date.now()))
    $('promptBox').hidden=!challenge
    if(challenge)$('rp').textContent=(registration(challenge)?'Register':'Sign In')+' · '+(challenge.rp_id||challenge.rpId)+' · '+challenge.origin
  }catch(error){
    if(g===generation)report($('controller'),{kind:'danger',label:t('connectionLost'),summary:error.message})
  }finally{if(g===generation)setTimeout(()=>refresh(g),1500)}
}
async function frames(g){
  if(g!==generation)return
  let delay=1000
  try{
    if(document.hidden)return
    const res=await fetch('/api/'+base+'/frame',{cache:'no-store'})
    if(!res.ok)throw Error('Could not load remote frame')
    const binary=res.headers.get('content-type')?.startsWith('image/')
    const body=binary?await res.blob():await res.json()
    if(g!==generation)return
    const f=body.frame||body
    let src=binary?URL.createObjectURL(body):f.data_url||f.image||f.data||f.image_base64
    if(typeof src!=='string'||!src)return
    if(!binary&&!src.startsWith('data:'))src='data:'+(f.mime_type||'image/jpeg')+';base64,'+src
    if(!binary&&!/^data:image\/(jpeg|png|webp);base64,/i.test(src))return
    const img=new Image()
    img.src=src
    try{await img.decode()}catch{if(binary)URL.revokeObjectURL(src);return}
    if(g!==generation){if(binary)URL.revokeObjectURL(src);return}
    if(frameURL)URL.revokeObjectURL(frameURL)
    frameURL=binary?src:null
    screenImage.src=src
    screenImage.hidden=false
    width=f.width||session.viewport?.width||img.naturalWidth
    height=f.height||session.viewport?.height||img.naturalHeight
    if(fitting)fit();else renderSurface()
    frameError=''
    delay=session.preview?500:40
  }catch(error){
    if(g===generation)frameError=error.message
  }finally{if(g===generation)setTimeout(()=>frames(g),delay)}
}
function resetRemote(){
  unlock()
  generation++
  touches.clear()
  base=''
  session={}
  challenge=null
  $('promptBox').hidden=screenImage.hidden=true
  $('matches').replaceChildren()
  $('fillStatus').textContent=''
  $('remoteAddress').value=$('typing').value=frameError=''
  if(frameURL)URL.revokeObjectURL(frameURL)
  screenImage.removeAttribute('src')
}
function switchSession(id){
  resetRemote()
  base='remote-sessions/'+encodeURIComponent(id)
  $('sessions').value=id
  fit()
  refresh(generation)
  frames(generation)
}
async function openRemote(){
  if(!$('remote').open)$('remote').showModal()
  showLoading($('controller'))
  const g=generation
  try{await connect()}
  catch(error){if(g===generation)showFailed($('controller'),error,openRemote)}
}
async function connect(create=false){
  const g=generation
  const {sessions}=await api('remote-sessions')
  if(g!==generation)return
  if(create||!sessions.length){
    const data=await api('remote-sessions','POST',{mode:'desktop'})
    if(g!==generation)return
    sessions.unshift(data.session||data)
  }
  $('sessions').replaceChildren(...sessions.map(s=>new Option(s.name||s.title||s.id,s.id)))
  switchSession(sessions[0].id)
}
onAction($('newSession'),'start',()=>connect(true),remoteAction)
$('sessions').onchange=e=>switchSession(e.target.value)
$('closeRemote').onclick=()=>$('remote').close()
$('remote').onclose=resetRemote
`
