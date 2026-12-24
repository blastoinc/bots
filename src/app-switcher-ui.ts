import { catalogs } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"

const apps = [
  ["command-center", "Command Center"],
  ["core", "Blasto Core"],
  ["vibe", "Blasto Vibe"],
  ["pulse", "Blasto Pulse"],
  ["bots", "Blasto Bots"],
  ["admin", "Blasto Admin"],
] as const

export const switcherStyle = String.raw`
:root{--blasto-topbar-h:56px}
.blasto-topbar{min-height:calc(var(--blasto-topbar-h) + env(safe-area-inset-top,0px))}
.blasto-topbar-nav{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:1 1 auto;min-width:0;width:auto;padding:0;overflow:visible;background:none;border:0}
.blasto-topbar #logout{margin-left:auto;flex:none}
.headerActions,.blasto-topbar-nav{display:flex;align-items:center;gap:8px}
.headerActions>button,.headerActions>select,.blasto-topbar-nav>button,.blasto-topbar-nav>select{width:auto;min-height:40px;padding:0 12px;font-size:14px}
.appAnnouncement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#appSwitch{position:relative;max-width:240px;min-width:0;font:500 14px/20px var(--blasto-font-body)}
#appSwitch img{width:24px;height:24px;flex:none;display:block;border-radius:21.875%}
#appSwitch .appMark{min-height:44px;display:flex;align-items:center;gap:8px;padding:0 12px 0 8px;max-width:100%;
 font:600 14px/20px var(--blasto-font-body);color:var(--ink);background:transparent;border:1px solid transparent;border-radius:var(--blasto-radius-pill)}
.appMark span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.appMark .appChevron{flex:none;color:var(--muted);font-size:12px;line-height:1}
#appSwitch button:hover,.appRow:hover{background:var(--blasto-surface-hover)}
#appSwitch button[aria-expanded=true],.appRow[aria-checked=true],.appRow[aria-selected=true]{background:var(--blasto-module-soft)}
.appMark[aria-expanded=true] .appChevron{color:var(--blasto-module-accent-text)}
#appSwitch button:focus-visible,#appJump label:focus-within{outline:2px solid var(--blasto-focus);outline-offset:2px}
.appRow:focus-visible,.appRow[aria-selected=true],#appJump label:focus-within{outline:2px solid var(--blasto-focus);outline-offset:-2px}
#appMenu,#appJump{background:var(--blasto-surface-raised);color:var(--ink);border:1px solid var(--line);box-shadow:var(--blasto-shadow-overlay);overflow:auto}
#appMenu{position:absolute;top:48px;left:0;width:260px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 72px);padding:6px;border-radius:var(--blasto-radius-card);z-index:1000}
#appMenu small{display:block;padding:6px 10px 4px;color:var(--muted);font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em}
#appMenu footer{display:flex;justify-content:space-between;border-top:1px solid var(--line);padding:6px 10px 0;margin-top:6px;color:var(--muted);font-size:12px}
#appSwitch kbd{border:1px solid var(--blasto-line-strong);border-radius:4px;font:11px/16px ui-monospace,monospace;padding:1px 5px;color:var(--muted)}
.appRow{display:flex;align-items:center;gap:10px;min-height:44px;width:100%;padding:0 10px;border-radius:var(--blasto-radius-md);text-decoration:none;color:inherit;cursor:pointer}
.appRow+.appRow{margin-top:2px}
.appRow[aria-current]{font-weight:600}
.appRow span{margin-left:auto;color:var(--blasto-module-accent-text);font-size:16px}
#appJump{width:480px;max-width:calc(100vw - 32px);margin:max(56px,12vh) auto 0;max-height:75dvh;padding:0;border-radius:var(--blasto-radius-lg)}
#appJump label{display:flex;align-items:center;gap:10px;min-height:48px;padding:0 16px;border-bottom:1px solid var(--line);color:var(--muted);border-radius:var(--blasto-radius-lg) var(--blasto-radius-lg) 0 0}
#appJump input{flex:1;margin:0;padding:0;background:none;color:var(--ink);border:none;outline:none}
#appJump input::placeholder{color:var(--muted)}
#appOptions{padding:6px}
#appOptions .appRow{padding:0 12px;gap:12px}
#appOptions [role=presentation]{padding:16px;color:var(--muted);text-align:center}
#sheetApps:not(:empty){margin:12px 0;padding-bottom:12px;border-bottom:1px solid var(--line)}
#sheetApps img{width:24px;height:24px;border-radius:21.875%}
@media(min-width:768px){.topbar-title,#account,#menu{display:none!important}}
@media(min-width:768px) and (max-width:1023px){.blasto-topbar-nav>[data-blasto-theme-control],.headerActions>[data-blasto-theme-control]{display:none}}
@media(max-width:767px){
 #appMenu footer{display:none}
 .appMark span:not(.appChevron){position:absolute;width:1px;height:1px;clip-path:inset(50%)}
 .headerActions,.blasto-topbar-nav{display:grid;gap:10px}
 .headerActions>button,.headerActions>select,.blasto-topbar-nav>button,.blasto-topbar-nav>select{width:100%;min-height:44px}
 .blasto-topbar #logout{width:auto;min-height:40px;padding:0 12px}
}
@media(prefers-reduced-motion:no-preference){
 .appMark,.appMark .appChevron{transition:background-color 120ms ease-out,color 120ms}
 #appMenu{animation:appSlide 120ms cubic-bezier(.2,0,0,1)}
 #appJump[open]{animation:appZoom 140ms}
 @keyframes appSlide{from{opacity:0;transform:translateY(-4px)}}
 @keyframes appZoom{from{opacity:0;transform:scale(.98)}}
}
`

const escapeAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")

export function switcherHeader(lang: Language = "en", urls: Record<string, string> = {}) {
  const t = catalogs[lang]
  return `<div id="appSwitch"><button type="button" class="appMark" aria-haspopup="menu" aria-expanded="false" aria-controls="appMenu" aria-label="${escapeAttr(t.switcher_aria_label)}"><img src="/repo-icons/bots.svg" alt="" aria-hidden="true"><span>Blasto Bots</span><span class="appChevron" aria-hidden="true">▾</span></button><div id="appMenu" hidden role="menu" aria-label="${escapeAttr(t.switcher_menu_label)}"><small aria-hidden="true">${escapeAttr(t.switcher_menu_label)}</small><div role="presentation" id="appRows"></div></div></div><span id="appNotice" class="appAnnouncement" aria-live="polite"></span><script type="application/json" id="blastoSwitcherUrls">${JSON.stringify(urls).replaceAll("<", "\\u003c")}</script>`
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
  })}
  const names=${JSON.stringify(Object.fromEntries(apps))}
  const order=${JSON.stringify(apps.map(([id]) => id))}
  const hosts={"command-center":"command",core:"core",vibe:"vibe",pulse:"pulse",bots:"bots",admin:"admin"}
  const host=document.getElementById('appSwitch')
  const doc=host.ownerDocument
  const $=(typeof window.$==='function'?window.$:id=>doc.getElementById(id))
  const text=key=>(typeof t==='function'?t(key):catalog[key])||catalog[key]||key
  const escape=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  let cache,scope,language,controller,last=0,request=0
  function configured(){
    try{return JSON.parse(doc.getElementById('blastoSwitcherUrls')?.textContent||'{}')}catch{return {}}
  }
  function sibling(id){
    const name=location.hostname||''
    const sub=hosts[id]
    if(/\.dev\.blasto\.dev$/i.test(name)||name==='dev.blasto.dev')return 'https://'+sub+'.dev.blasto.dev'
    if(/\.blasto\.dev$/i.test(name)||name==='blasto.dev')return 'https://'+sub+'.blasto.dev'
  }
  function apps(){
    const urls=configured()
    const payload=Object.fromEntries((cache?.entitled_apps||[]).map(app=>[app.id,app]))
    return order.map(id=>{
      const item=payload[id]
      return {id,name:item?.name||names[id],icon_key:item?.icon_key||id,
        web_url:item?.web_url||urls[id]||sibling(id)||''}
    })
  }
  function render(){
    controller?.abort()
    doc.getElementById('appJump')?.close()
    language=doc.documentElement.lang
    const list=apps(),sheet=doc.getElementById('sheetApps')
    sheet?.replaceChildren()
    if(sheet)sheet.innerHTML='<p>'+escape(text('switcher_menu_label'))+'</p>'+list.map(app=>
      '<a class="nav-item" href="'+escape(app.web_url||'#')+'"'+(app.id==='bots'?' aria-current="page"':'')+'>'+
      '<img alt="" src="/repo-icons/'+escape(app.icon_key)+'.svg">'+escape(app.name)+'</a>').join('')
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
        row.innerHTML='<img alt="" aria-hidden="true" src="/repo-icons/'+escape(app.icon_key)+'.svg">'+escape(app.name)+
          (current?'<span aria-label="'+escape(text('switcher_current_badge'))+'">✓</span>':'')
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
      matches=list.filter(app=>app.name.toLowerCase().includes(term))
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
    const notice=doc.getElementById('appNotice')
    if(notice)notice.textContent=''
    scope=cache=undefined
    last=0
    render()
  }
  async function refresh(){
    const id=++request
    const notice=doc.getElementById('appNotice')
    if(notice?.textContent)notice.textContent=text('switcher_loading')
    last=Date.now()
    try{
      const result=typeof api==='function'?await api('app-switcher'):await fetch('/api/app-switcher',{headers:{Accept:'application/json'}}).then(async res=>{
        if(!res.ok)throw Object.assign(Error(res.status),{status:res.status})
        return res.json()
      })
      if(id!==request)return
      if(notice)notice.textContent=''
      const switcher=result.switcher
      if(switcher.revision!==cache?.revision){cache=switcher;render()}
    }catch(error){
      if(id!==request)return
      last=0
      if(error.status<500){cache=undefined;render()}
      else if(notice)notice.textContent=text('switcher_error')
    }
  }
  function identify(account){
    const next=JSON.stringify([account.workspace_id,account.user_id])
    if(next!==scope){clear();scope=next;refresh()}
    else if(language!==doc.documentElement.lang)render()
  }
  const resume=()=>{if(!doc.hidden&&Date.now()-last>=60000)refresh()}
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
