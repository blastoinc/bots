import { catalogs } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"
import { switcherMenu } from "./app-switcher.ts"

export const switcherStyle = String.raw`
:root{--blasto-topbar-h:56px}
.blasto-topbar{min-height:calc(var(--blasto-topbar-h) + env(safe-area-inset-top,0px))}
.blasto-topbar-nav{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:1 1 auto;min-width:0;width:auto;padding:0;overflow:visible;background:none;border:0}
.headerActions,.blasto-topbar-nav{display:flex;align-items:center;gap:8px}
.headerActions>button,.headerActions>select,.blasto-topbar-nav>button,.blasto-topbar-nav>select{width:auto;min-height:44px;padding:0 12px}
#sheetTools .headerActions{display:grid}
#sheetTools .headerActions>*{width:100%}
.appAnnouncement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#appSwitch{position:relative;flex:none;margin-left:auto;font:500 14px/20px var(--blasto-font-body)}
#appSwitch .appMark{width:44px;min-width:44px;height:44px;min-height:44px;padding:0;display:inline-grid;place-items:center;
 color:var(--ink);background:transparent;border:1px solid transparent;border-radius:var(--blasto-radius-md);touch-action:manipulation}
#appSwitch .appGrid{width:20px;height:20px;display:block;fill:currentColor}
#appSwitch button:hover,.appRow:hover{background:var(--blasto-surface-hover)}
#appSwitch button[aria-expanded=true],.appRow[aria-checked=true],.appRow[aria-selected=true],.appRow[aria-current=page]{background:var(--blasto-module-soft)}
#appSwitch button:focus-visible,#appJump label:focus-within{outline:2px solid var(--blasto-focus);outline-offset:2px}
.appRow:focus-visible,.appRow[aria-selected=true],#appJump label:focus-within{outline:2px solid var(--blasto-focus);outline-offset:-2px}
#appMenu,#appJump{background:var(--blasto-surface-raised);color:var(--ink);border:1px solid var(--line);box-shadow:var(--blasto-shadow-overlay);overflow:auto}
#appMenu{position:absolute;top:48px;right:0;left:auto;width:min(280px,calc(100vw - 16px));max-height:calc(100dvh - 72px);padding:6px;border-radius:var(--blasto-radius-card);z-index:1000}
#appMenu small.menuLabel{display:block;padding:6px 10px 4px;color:var(--muted);font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em}
#appMenu footer{display:flex;justify-content:space-between;border-top:1px solid var(--line);padding:6px 10px 0;margin-top:6px;color:var(--muted);font-size:12px}
#appSwitch kbd{border:1px solid var(--blasto-line-strong);border-radius:4px;font:11px/16px ui-monospace,monospace;padding:1px 5px;color:var(--muted)}
.appRow{display:flex;align-items:center;gap:10px;min-height:44px;width:100%;padding:6px 10px;border-radius:var(--blasto-radius-md);text-decoration:none;color:inherit;cursor:pointer}
.appRow+.appRow{margin-top:2px}
.appRow img{width:24px;height:24px;flex:none;display:block;border-radius:21.875%}
.appRow .appCopy{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.appRow .appCopy b{font:600 14px/18px var(--blasto-font-body)}
.appRow .appCopy small{color:var(--muted);font:400 12px/16px var(--blasto-font-body)}
.appRow[aria-current]{font-weight:600}
.appRow .appCheck{margin-left:auto;color:var(--blasto-module-accent-text);font-size:16px}
#appJump{width:480px;max-width:calc(100vw - 32px);margin:max(56px,12vh) auto 0;max-height:75dvh;padding:0;border-radius:var(--blasto-radius-lg)}
#appJump label{display:flex;align-items:center;gap:10px;min-height:48px;padding:0 16px;border-bottom:1px solid var(--line);color:var(--muted);border-radius:var(--blasto-radius-lg) var(--blasto-radius-lg) 0 0}
#appJump input{flex:1;margin:0;padding:0;background:none;color:var(--ink);border:none;outline:none}
#appJump input::placeholder{color:var(--muted)}
#appOptions{padding:6px}
#appOptions .appRow{padding:6px 12px;gap:12px}
#appOptions [role=presentation]{padding:16px;color:var(--muted);text-align:center}
#sheetApps:not(:empty){margin:12px 0;padding-bottom:12px;border-bottom:1px solid var(--line)}
#sheetApps img{width:24px;height:24px;border-radius:21.875%}
#sheetApps .appDesc{display:block;color:var(--muted);font-size:12px}
@media(min-width:1024px){#sheetApps{display:none}}
@media(max-width:1023px){
 #appSwitch{margin-left:0;flex:none}
 #appMenu{right:0}
}
@media(max-width:767px){
 #appMenu footer{display:none}
}
@media(max-width:430px){
 .blasto-topbar{flex-wrap:nowrap;min-width:0}
 #appSwitch{margin-left:0;flex:none}
 #appSwitch .appMark{width:44px;min-width:44px;height:44px;min-height:44px}
 #appMenu{position:fixed;top:calc(var(--blasto-topbar-h) + env(safe-area-inset-top,0px) + 4px);
  right:max(8px,env(safe-area-inset-right,0px));left:auto;width:min(280px,calc(100vw - 16px));
  max-height:calc(100dvh - var(--blasto-topbar-h) - env(safe-area-inset-top,0px) - 16px)}
}
@media(prefers-reduced-motion:no-preference){
 .appMark{transition:background-color 120ms ease-out,color 120ms}
 #appMenu{animation:appSlide 120ms cubic-bezier(.2,0,0,1)}
 #appJump[open]{animation:appZoom 140ms}
 @keyframes appSlide{from{opacity:0;transform:translateY(-4px)}}
 @keyframes appZoom{from{opacity:0;transform:scale(.98)}}
}
`

const escapeAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
const gridIcon = `<svg class="appGrid" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="1.7"/><circle cx="12" cy="6" r="1.7"/><circle cx="18" cy="6" r="1.7"/><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/><circle cx="6" cy="18" r="1.7"/><circle cx="12" cy="18" r="1.7"/><circle cx="18" cy="18" r="1.7"/></svg>`

export function switcherHeader(lang: Language = "en", urls: Record<string, string> = {}, hostname = "") {
  const t = catalogs[lang]
  const apps = switcherMenu(hostname, urls)
  const hosts = { configured: urls, prod: switcherMenu("bots.blasto.dev"), dev: switcherMenu("bots.dev.blasto.dev") }
  return `<div id="appSwitch"><button type="button" class="icon-btn appMark" aria-haspopup="menu" aria-expanded="false" aria-controls="appMenu" aria-label="${escapeAttr(t.switcher_aria_label)}">${gridIcon}</button><div id="appMenu" hidden role="menu" aria-label="${escapeAttr(t.switcher_menu_label)}"><small class="menuLabel" aria-hidden="true">${escapeAttr(t.switcher_menu_label)}</small><div role="presentation" id="appRows"></div></div></div><span id="appNotice" class="appAnnouncement" aria-live="polite"></span><script type="application/json" id="blastoSwitcherApps">${JSON.stringify(apps).replaceAll("<", "\\u003c")}</script><script type="application/json" id="blastoSwitcherHosts">${JSON.stringify(hosts).replaceAll("<", "\\u003c")}</script>`
}

export function switcherScript(lang: Language = "en") {
  const copy = catalogs[lang]
  return String.raw`
const appSwitch=(()=>{
  const catalog=${JSON.stringify({
    switcher_aria_label: copy.switcher_aria_label,
    switcher_menu_label: copy.switcher_menu_label,
    switcher_sheet_title: copy.switcher_sheet_title,
    switcher_current_badge: copy.switcher_current_badge,
    switcher_search_placeholder: copy.switcher_search_placeholder,
    switcher_no_results: copy.switcher_no_results,
    switcher_shortcut_hint: copy.switcher_shortcut_hint,
    switcher_loading: copy.switcher_loading,
    switcher_error: copy.switcher_error,
    switcher_desc_bots: copy.switcher_desc_bots,
    switcher_desc_vibe: copy.switcher_desc_vibe,
    switcher_desc_pulse: copy.switcher_desc_pulse,
    switcher_desc_command: copy.switcher_desc_command,
    switcher_desc_admin: copy.switcher_desc_admin,
  })}
  const host=document.getElementById('appSwitch')
  if(!host)return {identify(){},clear(){},revision(){}}
  const doc=host.ownerDocument
  const live=()=>!!(host.isConnected&&doc&&typeof doc.getElementById==='function')
  const $=(typeof window.$==='function'?window.$:id=>doc.getElementById(id))
  const text=key=>(typeof t==='function'?t(key):catalog[key])||catalog[key]||key
  const escape=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const desc=id=>text(id==='command-center'?'switcher_desc_command':'switcher_desc_'+id)
  let cache,scope,language,controller,last=0,request=0
  function parse(id,fallback){
    try{return JSON.parse((live()?doc.getElementById(id):null)?.textContent||fallback)}catch{return JSON.parse(fallback)}
  }
  function hostName(){
    return String((typeof location!=='undefined'&&location.hostname)||doc.defaultView?.location?.hostname||'')
  }
  function siblingApps(){
    const hosts=parse('blastoSwitcherHosts','{}')
    const name=hostName().toLowerCase()
    const pack=(name.endsWith('.dev.blasto.dev')||name==='dev.blasto.dev')?hosts.dev:hosts.prod
    return Array.isArray(pack)?pack:parse('blastoSwitcherApps','[]')
  }
  function apps(){
    const payload=Object.fromEntries((cache?.entitled_apps||[]).map(app=>[app.id,app]))
    const configured=parse('blastoSwitcherHosts','{}').configured||{}
    return siblingApps().map(app=>{
      const item=payload[app.id]
      return {id:app.id,name:item?.name||app.name,icon_key:item?.icon_key||app.icon_key,
        web_url:item?.web_url||configured[app.id]||app.web_url||''}
    })
  }
  function render(){
    if(!live())return
    controller?.abort()
    doc.getElementById('appJump')?.close()
    language=doc.documentElement.lang
    const list=apps(),sheet=doc.getElementById('sheetApps')
    sheet?.replaceChildren()
    if(sheet)sheet.innerHTML='<p>'+escape(text('switcher_menu_label'))+'</p>'+list.map(app=>
      '<a class="nav-item" href="'+escape(app.web_url||'#')+'"'+(app.id==='bots'?' aria-current="page"':'')+'>'+
      '<img alt="" src="/repo-icons/'+escape(app.icon_key)+'.svg"><span class="t">'+escape(app.name)+
      '<span class="appDesc">'+escape(desc(app.id))+'</span></span></a>').join('')
    controller=new AbortController()
    const {signal}=controller
    const button=host.querySelector('button.appMark')
    const menu=doc.getElementById('appMenu')
    button.setAttribute('aria-label',text('switcher_aria_label'))
    button.setAttribute('aria-haspopup','menu')
    button.setAttribute('aria-expanded','false')
    menu.hidden=true
    menu.setAttribute('aria-label',text('switcher_menu_label'))
    doc.getElementById('appJump')?.remove()
    host.insertAdjacentHTML('beforeend','<dialog id="appJump" role="dialog" aria-modal="true" aria-label="'+escape(text('switcher_sheet_title'))+'"><label>'+
      '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" fill="none"><circle cx="6" cy="6" r="5"/><path d="M10 10l5 5"/></svg>'+
      '<input id="appQuery" role="combobox" aria-controls="appOptions" aria-expanded="true" autocomplete="off" aria-autocomplete="list" aria-label="'+escape(text('switcher_search_placeholder'))+'" placeholder="'+escape(text('switcher_search_placeholder'))+'"><kbd aria-hidden="true">Esc</kbd></label>'+
      '<div id="appOptions" role="listbox" aria-label="'+escape(text('switcher_menu_label'))+'"></div><span id="appCount" class="appAnnouncement" aria-live="polite"></span></dialog>')
    const dialog=doc.getElementById('appJump'),query=doc.getElementById('appQuery'),options=doc.getElementById('appOptions')
    let previous,index=0,matches=[]
    function close(){
      if(dialog.open){dialog.close();previous?.focus()}
      if(!menu.hidden){menu.hidden=true;button.setAttribute('aria-expanded','false');button.focus()}
    }
    function open(app,newTab){
      close()
      if(!app||app.id==='bots'||!app.web_url)return
      if(newTab)window.open(app.web_url,'_blank','noopener,noreferrer')
      else location.assign(app.web_url)
    }
    function rows(container,items,quick){
      container.replaceChildren()
      items.forEach((app,i)=>{
        const row=doc.createElement('div'),current=app.id==='bots'
        row.className='appRow'
        row.setAttribute('role',quick?'option':'menuitemradio')
        if(quick)row.id='appOption'+i
        else{row.tabIndex=-1;row.setAttribute('aria-checked',String(current))}
        if(current)row.setAttribute('aria-current','page')
        row.innerHTML='<img alt="" aria-hidden="true" src="/repo-icons/'+escape(app.icon_key)+'.svg"><span class="appCopy"><b>'+
          escape(app.name)+'</b><small>'+escape(desc(app.id))+'</small></span>'+
          (current?'<span class="appCheck" aria-label="'+escape(text('switcher_current_badge'))+'">✓</span>':'')
        row.onclick=e=>open(app,e.ctrlKey||e.metaKey)
        row.onauxclick=e=>{if(e.button===1){e.preventDefault();open(app,true)}}
        row.onmousedown=e=>{if(quick||e.button===1)e.preventDefault()}
        container.append(row)
      })
    }
    const items=doc.getElementById('appRows')
    rows(items,list,false)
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
      if(directions.includes(e.key)){e.preventDefault();showMenu(e.key==='ArrowUp'||e.key==='End'?list.length-1:0)}
    }
    menu.onkeydown=e=>{
      const i=Array.from(items.children).indexOf(doc.activeElement)
      if(e.key==='Tab'){close();return}
      if(e.key==='Escape')close()
      else if(directions.includes(e.key))showMenu(move(e,i,list.length))
      else if(e.key==='Enter'||e.key===' ')open(list[i],e.ctrlKey||e.metaKey)
      else return
      e.preventDefault()
    }
    doc.addEventListener('click',e=>{if(!menu.hidden&&!host.contains(e.target))close()},{signal})
    doc.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden)close()},{signal})
    function selectOption(i){
      index=i
      Array.from(options.children).forEach((row,j)=>row.setAttribute('aria-selected',String(i===j)))
      const row=options.children[i]
      query.setAttribute('aria-activedescendant',row.id)
      row.scrollIntoView?.({block:'nearest'})
    }
    query.oninput=()=>{
      const term=query.value.trim().toLowerCase()
      matches=list.filter(app=>(app.name+' '+desc(app.id)).toLowerCase().includes(term))
      rows(options,matches,true)
      doc.getElementById('appCount').textContent=matches.length?text('switcher_menu_label')+' '+matches.length:text('switcher_no_results')
      if(matches.length)selectOption(0)
      else{
        query.removeAttribute('aria-activedescendant')
        options.innerHTML='<div role="presentation">'+escape(text('switcher_no_results'))+'</div>'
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
    doc.addEventListener('keydown',e=>{
      if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='k'||doc.querySelector('dialog[open]:not(#appJump)'))return
      e.preventDefault()
      if(dialog.open)return
      close()
      previous=doc.activeElement
      query.value=''
      dialog.showModal()
      query.focus()
      query.oninput()
    },{signal})
  }
  function clear(){
    request++
    scope=cache=undefined
    last=0
    if(!live())return
    const notice=doc.getElementById('appNotice')
    if(notice)notice.textContent=''
    render()
  }
  async function refresh(){
    if(!live())return
    const id=++request
    const notice=doc.getElementById('appNotice')
    if(notice?.textContent)notice.textContent=text('switcher_loading')
    last=Date.now()
    try{
      const result=typeof api==='function'?await api('app-switcher'):await fetch('/api/app-switcher',{headers:{Accept:'application/json'}}).then(async res=>{
        if(!res.ok)throw Object.assign(Error(res.status),{status:res.status})
        return res.json()
      })
      if(id!==request||!live())return
      if(notice)notice.textContent=''
      const switcher=result.switcher
      if(switcher.revision!==cache?.revision){cache=switcher;render()}
    }catch(error){
      if(id!==request||!live())return
      last=0
      if(error.status<500){cache=undefined;render()}
      else if(notice)notice.textContent=text('switcher_error')
    }
  }
  function identify(account){
    const next=JSON.stringify([account.workspace_id,account.user_id])
    if(next!==scope){clear();scope=next;refresh()}
    else if(live()&&language!==doc.documentElement.lang)render()
  }
  const resume=()=>{if(live()&&!doc.hidden&&Date.now()-last>=60000)refresh()}
  window.addEventListener('focus',resume)
  doc.addEventListener('visibilitychange',resume)
  function revision(value){
    if(value!==null&&cache&&String(cache.revision)!==value)refresh()
  }
  window.addEventListener('pagehide',clear)
  window.addEventListener('pageshow',e=>{if(e.persisted&&typeof state!=='undefined'&&state)identify(state)})
  render()
  refresh()
  return {identify,clear,revision}
})()
`
}
