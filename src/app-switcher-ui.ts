export const switcherStyle = String.raw`
header{position:sticky;top:0;z-index:100;height:48px;padding:0 16px;border-bottom:1px solid var(--line);--line:#d9d9cf}
.dark header{--line:#3a3936}
.headerActions{display:flex;align-items:center;gap:inherit;overflow-x:auto;scrollbar-width:none}
header button,.headerActions select{height:32px;padding:0 9px;font-size:14px}
.appAnnouncement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#appSwitch{position:relative;max-width:240px;min-width:0;margin-right:auto;font:500 14px/20px Inter,system-ui,sans-serif;
 color:#1f1e1d;--sub:#5b5c53;--soft:#fff1e6;--hover:#f2f1ed;--pressed:#e9e8e4;
 --shadow:0 8px 24px #1f1e1d1f,0 2px 6px #1f1e1d14}
.dark #appSwitch{color:#f7f6f2;--sub:#a9a79d;--soft:#2e2521;--hover:#343331;--pressed:#3d3c3a;
 --shadow:0 8px 24px #0000007a,0 2px 6px #00000052}
#appSwitch img{width:20px;height:20px;flex:none;display:block;border-radius:21.875%}
.dark #appSwitch img{box-shadow:0 0 0 1px rgba(169, 167, 157, 0.70)}
#appSwitch .appMark{height:32px;display:flex;align-items:center;gap:8px;padding:0 10px 0 6px;max-width:100%;
 font:600 14px/20px Inter,system-ui,sans-serif;color:inherit;background:transparent;border:1px solid transparent;border-radius:9999px}
.appMark span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.appMark svg{flex:none;color:var(--sub)}
#appSwitch button:hover,.appRow:hover{background:var(--hover)}
#appSwitch button:active{background:var(--pressed)}
#appSwitch button[aria-expanded=true],.appRow[aria-checked=true],.appRow[aria-selected=true]{background:var(--soft)}
.appMark[aria-expanded=true] svg{transform:rotate(180deg);color:var(--accent)}
#appSwitch button:focus-visible,#appJump:focus-within,.appRow:focus-visible,.appRow[aria-selected=true]{outline:2px solid var(--accent);outline-offset:2px}
.appRow:focus-visible,.appRow[aria-selected=true]{outline-offset:-2px}
#appMenu,#appJump{background:var(--card);color:inherit;border:1px solid var(--line);box-shadow:var(--shadow);overflow:auto}
#appMenu{position:absolute;top:38px;left:0;width:240px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 72px);padding:6px;border-radius:10px;z-index:1000}
#appMenu small{display:block;padding:6px 10px 4px;color:var(--sub);font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em}
#appMenu footer{display:flex;justify-content:space-between;border-top:1px solid var(--line);padding:6px 10px 0;margin-top:6px;color:var(--sub);font-size:12px}
#appSwitch kbd{border:1px solid var(--sub);border-radius:4px;font:11px/16px ui-monospace,monospace;padding:1px 5px;color:var(--sub)}
.appRow{display:flex;align-items:center;gap:10px;height:40px;width:100%;padding:0 10px;border-radius:6px;text-decoration:none;color:inherit;cursor:pointer}
.appRow+.appRow{margin-top:2px}
.appRow[aria-current]{font-weight:600}
.appRow span{margin-left:auto;color:var(--accent);font-size:16px}
#appJump{width:480px;max-width:calc(100vw - 32px);margin:max(48px,12vh) auto 0;max-height:75dvh;padding:0;border-radius:16px}
#appJump::backdrop{background:rgba(31,30,29,.4)}
.dark #appJump::backdrop{background:rgba(0,0,0,.56)}
#appJump label{display:flex;align-items:center;gap:10px;height:48px;padding:0 16px;border-bottom:1px solid var(--line);color:var(--sub)}
#appJump input{flex:1;color:var(--ink);font-size:15px;padding:0;border:none;outline:none}
#appJump input::placeholder{color:var(--sub)}
#appOptions{padding:6px}
#appOptions .appRow{height:44px;padding:0 12px;gap:12px}
#appOptions [role=presentation]{padding:16px;color:var(--sub);text-align:center}
@media(max-width:767px){header{padding-left:12px}#appMenu footer{display:none}}
@media(max-width:520px){header{padding-right:6px}#appSwitch{min-width:66px}header button,#language{font-size:12px;padding:0 4px}#language{max-width:65px}}
@media(prefers-reduced-motion:no-preference){
 .appMark,.appMark svg{transition:background-color 120ms ease-out,transform 120ms}
 #appMenu{animation:appSlide 120ms cubic-bezier(.2,0,0,1)}
 #appJump[open]{animation:appZoom 140ms}
 @keyframes appSlide{from{opacity:0;transform:translateY(-4px)}}
 @keyframes appZoom{from{opacity:0;transform:scale(.98)}}
}
`

export const switcherHeader = '<div id="appSwitch"><div class="appMark"><img src="/repo-icons/bots.svg" alt="" aria-hidden="true"><span>Blasto Bots</span></div></div><span id="appNotice" class="appAnnouncement" aria-live="polite"></span>'

export const switcherScript = String.raw`
const appSwitch=(()=>{
  const host=$('appSwitch'),mark=host.firstElementChild
  let cache,scope,language,controller,last=0,request=0
  function render(){
    controller?.abort()
    $('appJump')?.close()
    host.replaceChildren(mark)
    language=document.documentElement.lang
    const apps=cache?.entitled_apps
    if(!apps||apps.length<=1)return
    controller=new AbortController()
    const {signal}=controller
    host.innerHTML='<button type="button" class="appMark" aria-haspopup="menu" aria-expanded="false" aria-controls="appMenu" aria-label="'+esc(t('switcher_aria_label'))+'">'+mark.innerHTML+
      '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 5l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>'+
      '<div id="appMenu" hidden role="menu" aria-label="'+esc(t('switcher_menu_label'))+'"><small aria-hidden="true">'+esc(t('switcher_menu_label'))+'</small>'+
      '<div role="presentation" id="appRows"></div><footer aria-hidden="true">'+esc(t('switcher_shortcut_hint'))+'<kbd>'+(/Mac|iPhone|iPad/.test(navigator.platform)?'⌘K':'Ctrl K')+'</kbd></footer></div>'+
      '<dialog id="appJump" role="dialog" aria-modal="true" aria-label="'+esc(t('switcher_sheet_title'))+'"><label>'+
      '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" fill="none"><circle cx="6" cy="6" r="5"/><path d="M10 10l5 5"/></svg>'+
      '<input id="appQuery" role="combobox" aria-controls="appOptions" aria-expanded="true" autocomplete="off" aria-autocomplete="list" aria-label="'+esc(t('switcher_search_placeholder'))+'" placeholder="'+esc(t('switcher_search_placeholder'))+'"><kbd aria-hidden="true">Esc</kbd></label>'+
      '<div id="appOptions" role="listbox" aria-label="'+esc(t('switcher_menu_label'))+'"></div><span id="appCount" class="appAnnouncement" aria-live="polite"></span></dialog>'
    const button=host.firstElementChild,menu=$('appMenu'),dialog=$('appJump'),query=$('appQuery'),options=$('appOptions')
    let previous,index=0,matches=[]
    function close(){
      if(dialog.open){dialog.close();previous?.focus()}
      if(!menu.hidden){menu.hidden=true;button.setAttribute('aria-expanded','false');button.focus()}
    }
    function open(app,newTab){
      close()
      if(!app||app.id===cache.current_app)return
      if(newTab)window.open(app.web_url,'_blank','noopener,noreferrer')
      else location.assign(app.web_url)
    }
    function rows(container,list,quick){
      container.replaceChildren()
      list.forEach((app,i)=>{
        const row=document.createElement('div'),current=app.id===cache.current_app
        row.className='appRow'
        row.setAttribute('role',quick?'option':'menuitemradio')
        if(quick)row.id='appOption'+i
        else{row.tabIndex=-1;row.setAttribute('aria-checked',String(current))}
        if(current)row.setAttribute('aria-current','page')
        row.innerHTML='<img alt="" aria-hidden="true" src="/repo-icons/'+esc(app.icon_key)+'.svg">'+esc(app.name)+
          (current?'<span aria-label="'+esc(t('switcher_current_badge'))+'">✓</span>':'')
        row.onclick=e=>open(app,e.ctrlKey||e.metaKey)
        row.onauxclick=e=>{if(e.button===1){e.preventDefault();open(app,true)}}
        row.onmousedown=e=>{if(quick||e.button===1)e.preventDefault()}
        container.append(row)
      })
    }
    const items=$('appRows')
    rows(items,apps,false)
    function showMenu(i){
      menu.hidden=false
      button.setAttribute('aria-expanded','true')
      items.children[i].focus()
    }
    button.onclick=()=>menu.hidden?showMenu(0):close()
    function move(e,i,n){
      if(!n)return 0
      if(e.key==='Home')return 0
      if(e.key==='End')return n-1
      return (i+n+(e.key==='ArrowDown'?1:-1))%n
    }
    const directions=['ArrowDown','ArrowUp','Home','End']
    button.onkeydown=e=>{
      if(directions.includes(e.key)){e.preventDefault();showMenu(e.key==='ArrowUp'||e.key==='End'?apps.length-1:0)}
    }
    menu.onkeydown=e=>{
      const i=Array.from(items.children).indexOf(document.activeElement)
      if(e.key==='Tab'){close();return}
      if(e.key==='Escape')close()
      else if(directions.includes(e.key))showMenu(move(e,i,apps.length))
      else if(e.key==='Enter'||e.key===' ')open(apps[i],e.ctrlKey||e.metaKey)
      else return
      e.preventDefault()
    }
    document.addEventListener('click',e=>{if(!menu.hidden&&!host.contains(e.target))close()},{signal})
    function selectOption(i){
      index=i
      Array.from(options.children).forEach((row,j)=>row.setAttribute('aria-selected',String(i===j)))
      const row=options.children[i]
      query.setAttribute('aria-activedescendant',row.id)
      row.scrollIntoView?.({block:'nearest'})
    }
    query.oninput=()=>{
      const term=query.value.trim().toLowerCase()
      matches=apps.filter(app=>app.name.toLowerCase().includes(term))
      rows(options,matches,true)
      $('appCount').textContent=matches.length?t('switcher_menu_label')+' '+matches.length:t('switcher_no_results')
      if(matches.length)selectOption(0)
      else{
        query.removeAttribute('aria-activedescendant')
        options.innerHTML='<div role="presentation">'+esc(t('switcher_no_results'))+'</div>'
      }
    }
    dialog.oncancel=e=>{e.preventDefault();close()}
    dialog.onclick=e=>{if(e.target===dialog)close()}
    dialog.onkeydown=e=>{
      if(e.key==='Escape')close()
      else if(e.key==='Tab')query.focus()
      else if(directions.includes(e.key)&&matches.length)selectOption(move(e,index,matches.length))
      else if(e.key==='Enter'){if(matches.length)open(matches[index],e.ctrlKey||e.metaKey)}
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown',e=>{
      if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='k'||document.querySelector('dialog[open]:not(#appJump)'))return
      e.preventDefault()
      if(dialog.open)return
      close()
      previous=document.activeElement
      query.value=''
      dialog.showModal()
      query.focus()
      query.oninput()
    },{signal})
  }
  function clear(){
    request++
    $('appNotice').textContent=''
    scope=cache=undefined
    last=0
    render()
  }
  async function refresh(){
    if(!scope)return
    const id=++request
    if($('appNotice').textContent)$('appNotice').textContent=t('switcher_loading')
    last=Date.now()
    try{
      const {switcher}=await api('app-switcher')
      if(id!==request)return
      $('appNotice').textContent=''
      if(switcher.revision!==cache?.revision){cache=switcher;render()}
    }catch(error){
      if(id!==request)return
      last=0
      if(error.status<500)clear()
      else $('appNotice').textContent=t('switcher_error')
    }
  }
  function identify(account){
    const next=JSON.stringify([account.workspace_id,account.user_id])
    if(next!==scope){clear();scope=next;refresh()}
    else if(language!==document.documentElement.lang)render()
  }
  const resume=()=>{if(!document.hidden&&Date.now()-last>=60000)refresh()}
  window.addEventListener('focus',resume)
  document.addEventListener('visibilitychange',resume)
  function revision(value){
    if(value!==null&&cache&&String(cache.revision)!==value)refresh()
  }
  window.addEventListener('pagehide',clear)
  window.addEventListener('pageshow',e=>{if(e.persisted&&state)identify(state)})
  return {identify,clear,revision}
})()
`
