import { catalogs } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"
import { switcherMenu } from "./app-switcher.ts"
import { glyph } from "./shell_ui.ts"

// The bar, the 9-dot menu and the app rows come from Blasto UI. Bots shows the drawer up to 1023px instead of 767px.
export const topBarStyle = String.raw`
.blasto-topbar-title{margin:0}
.blasto-topbar-nav{display:flex;align-items:center;gap:8px;min-width:0;padding:0;background:none;border:0}
.headerActions{display:flex;align-items:center;gap:8px}
.headerActions>button,.headerActions>select{width:auto;min-height:44px;padding:0 12px}
#sheetTools .headerActions{display:grid}
#sheetTools .headerActions>*{width:100%}
#navSheet .brand{display:flex;align-items:center;justify-content:flex-end;gap:10px;min-height:44px;margin-bottom:8px;padding-left:7px}
.brand img{flex:none}
.sheetTheme{display:grid;gap:8px;padding:16px 7px 0;color:var(--muted);font-size:14px}
.brand>span{flex:1;min-width:0;overflow:hidden;font:600 18px/1.2 var(--serif);letter-spacing:-.01em;white-space:nowrap}
.appAnnouncement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#appJump{width:480px;max-width:calc(100vw - 32px);margin:max(56px,12vh) auto 0;max-height:75dvh;padding:0;overflow:auto;background:var(--blasto-surface-raised);color:var(--ink);border:1px solid var(--line);border-radius:var(--blasto-radius-lg);box-shadow:var(--blasto-shadow-overlay)}
#appJump label{display:flex;align-items:center;gap:10px;min-height:48px;padding:0 16px;border-bottom:1px solid var(--line);color:var(--muted);border-radius:var(--blasto-radius-lg) var(--blasto-radius-lg) 0 0}
#appJump input{flex:1;margin:0;padding:0;background:none;color:var(--ink);border:none;outline:none}
#appJump input::placeholder{color:var(--muted)}
#appJump kbd{border:1px solid var(--blasto-line-strong);border-radius:4px;font:11px/16px ui-monospace,monospace;padding:1px 5px;color:var(--muted)}
#appOptions{padding:6px}
#appOptions [aria-selected=true]{background:var(--blasto-module-soft)}
#appOptions [aria-selected=true],#appJump label:focus-within{outline:2px solid var(--blasto-focus);outline-offset:-2px}
#appOptions [role=presentation]{padding:16px;color:var(--muted);text-align:center}
@media(min-width:1024px){
 #sheetApps,.sheetTheme,.brand>:is(img,span){display:none}
}
@media(max-width:1023px){
 .blasto-topbar>.blasto-topbar-menu{display:inline-grid}
 .blasto-topbar>.blasto-app-switcher,#logout{display:none}
 .blasto-topbar [data-blasto-theme-control]{display:none}
}
@media(prefers-reduced-motion:no-preference){
 #appJump[open]{animation:appZoom 140ms}
 @keyframes appZoom{from{opacity:0;transform:scale(.98)}}
}
`

const escapeAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
const gridIcon = `<svg class="blasto-app-grid" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">${
  [3, 9, 15].flatMap(y => [3, 9, 15].map(x => `<circle cx="${x}" cy="${y}" r="1.6" fill="currentColor"/>`)).join("")}</svg>`

/**
 * The one top bar for every page: app switcher, brand, page title, page actions and account.
 * Up to 1023px the menu button takes the switcher's place, and #navSheet lists the same apps.
 */
export function topBar(lang: Language, urls: Record<string, string>, hostname: string,
  { title, actions, account = "" }: { title: string, actions: string, account?: string }) {
  const t = catalogs[lang]
  return `<header class="blasto-topbar">
<button type="button" class="icon-btn blasto-topbar-menu" id="menu" aria-controls="navSheet" aria-label="${escapeAttr(t.menu)}">${glyph("menu")}</button>
<div class="blasto-app-switcher" id="appSwitch"><button type="button" class="blasto-app-switcher-btn" data-blasto-app-switcher aria-haspopup="menu" aria-expanded="false" aria-controls="appMenu" aria-label="${escapeAttr(t.switcher_aria_label)}">${gridIcon}</button><div id="appMenu" hidden></div></div>
<a class="blasto-topbar-brand" href="/"><img src="/repo-icons/bots.svg" alt="" width="24" height="24"><span class="blasto-topbar-name">Blasto Bots</span></a>
${title}
<div class="blasto-topbar-spacer"></div>
<div class="blasto-topbar-actions">${actions}</div>
<div class="blasto-topbar-account">${account}</div>
</header>
<span id="appNotice" class="appAnnouncement" aria-live="polite"></span>
<script type="application/json" id="blastoSwitcherApps">${JSON.stringify(switcherMenu(hostname, urls)).replaceAll("<", "\\u003c")}</script>`
}

/** Fills the 9-dot menu and the drawer list through Blasto UI and adds the Ctrl/Cmd+K quick jump. Needs kitScript first.
 *  Without a language it uses the words that the page has loaded. */
export function switcherScript(lang?: Language) {
  const copy = lang && catalogs[lang]
  return String.raw`
const appSwitch=(()=>{
  const catalog=${!copy ? "strings" : JSON.stringify({
    switcher_aria_label: copy.switcher_aria_label,
    switcher_menu_label: copy.switcher_menu_label,
    switcher_sheet_title: copy.switcher_sheet_title,
    switcher_search_placeholder: copy.switcher_search_placeholder,
    switcher_no_results: copy.switcher_no_results,
    switcher_loading: copy.switcher_loading,
    switcher_error: copy.switcher_error,
    switcher_desc_core: copy.switcher_desc_core,
  })}
  const host=document.getElementById('appSwitch')
  if(!host)return {identify(){},clear(){},revision(){}}
  const doc=host.ownerDocument
  const live=()=>!!(host.isConnected&&doc&&typeof doc.getElementById==='function')
  const text=key=>(typeof t==='function'?t(key):catalog[key])||catalog[key]||key
  const escape=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const byId=list=>Object.fromEntries((list||[]).filter(app=>app.web_url).map(app=>[app.id,app]))
  let configured={}
  try{configured=byId(JSON.parse(doc.getElementById('blastoSwitcherApps').textContent))}catch{}
  let cache,scope,language,controller,switcher,last=0,request=0
  // Bots itself and every other app with a configured or signed-in address.
  // Blasto UI describes the apps. Bots has its own subtitle for Blasto Core.
  function apps(){
    const signedIn=byId(cache?.entitled_apps)
    return BlastoUI.getDefaultApps({includeAdmin:false}).filter(app=>app.id==='bots'||configured[app.id]||signedIn[app.id]).map(app=>({
      ...app,...(app.id==='bots'&&{web_url:location.origin}),...configured[app.id],...signedIn[app.id],
      ...(app.id==='core'&&{description:text('switcher_desc_core'),descriptions:undefined})}))
  }
  function render(){
    if(!live())return
    controller?.abort()
    language=doc.documentElement.lang
    const list=apps()
    host.querySelector('button').setAttribute('aria-label',text('switcher_aria_label'))
    if(switcher)switcher.update({apps:list})
    else switcher=BlastoUI.initAppSwitcher({apps:list,currentApp:'bots'})
    controller=new AbortController()
    const {signal}=controller
    doc.getElementById('appJump')?.close()
    doc.getElementById('appJump')?.remove()
    doc.body.insertAdjacentHTML('beforeend','<dialog id="appJump" role="dialog" aria-modal="true" aria-label="'+escape(text('switcher_sheet_title'))+'"><label>'+
      '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" fill="none"><circle cx="6" cy="6" r="5"/><path d="M10 10l5 5"/></svg>'+
      '<input id="appQuery" role="combobox" aria-controls="appOptions" aria-expanded="true" autocomplete="off" aria-autocomplete="list" aria-label="'+escape(text('switcher_search_placeholder'))+'" placeholder="'+escape(text('switcher_search_placeholder'))+'"><kbd aria-hidden="true">Esc</kbd></label>'+
      '<div id="appOptions" role="listbox" aria-label="'+escape(text('switcher_menu_label'))+'"></div><span id="appCount" class="appAnnouncement" aria-live="polite"></span></dialog>')
    const dialog=doc.getElementById('appJump'),query=doc.getElementById('appQuery'),options=doc.getElementById('appOptions')
    let previous,index=0,matches=[]
    function close(){
      if(!dialog.open)return
      dialog.close()
      previous?.focus()
    }
    function open(app,newTab){
      close()
      if(!app||app.id==='bots')return
      if(newTab)window.open(app.web_url,'_blank','noopener,noreferrer')
      else location.assign(app.web_url)
    }
    function drawOptions(){
      options.replaceChildren(...matches.map((app,i)=>{
        const row=doc.createElement('div')
        row.className='blasto-app-item'
        row.id='appOption'+i
        row.setAttribute('role','option')
        if(app.id==='bots')row.setAttribute('aria-current','page')
        row.innerHTML='<img class="blasto-app-item-icon" alt="" src="/repo-icons/'+escape(app.icon_key)+'.svg"><span class="blasto-app-item-copy"><span class="blasto-app-item-name">'+
          escape(app.name)+'</span><span class="blasto-app-item-desc">'+escape(app.description)+'</span></span>'
        row.onclick=e=>open(app,e.ctrlKey||e.metaKey)
        row.onauxclick=e=>{if(e.button===1){e.preventDefault();open(app,true)}}
        row.onmousedown=e=>e.preventDefault()
        return row
      }))
    }
    function selectOption(i){
      index=i
      Array.from(options.children).forEach((row,j)=>row.setAttribute('aria-selected',String(i===j)))
      const row=options.children[i]
      query.setAttribute('aria-activedescendant',row.id)
      row.scrollIntoView?.({block:'nearest'})
    }
    query.oninput=()=>{
      const term=query.value.trim().toLowerCase()
      matches=list.filter(app=>(app.name+' '+app.description).toLowerCase().includes(term))
      drawOptions()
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
      const n=matches.length
      const next={ArrowDown:(index+1)%n,ArrowUp:(index+n-1)%n,Home:0,End:n-1}[e.key]
      if(e.key==='Escape')close()
      else if(e.key==='Tab')query.focus()
      else if(next!==undefined){if(n)selectOption(next)}
      else if(e.key==='Enter'){if(n)open(matches[index],e.ctrlKey||e.metaKey)}
      else return
      e.preventDefault()
    }
    doc.addEventListener('keydown',e=>{
      if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='k'||doc.querySelector('dialog[open]:not(#appJump)'))return
      e.preventDefault()
      if(dialog.open)return
      switcher.close()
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
      const next=result.switcher
      if(next.revision!==cache?.revision){cache=next;render()}
    }catch(error){
      if(id!==request||!live())return
      last=0
      if(error.status<500){cache=undefined;render()}
      else if(notice)notice.textContent=text('switcher_error')
    }
  }
  function identify(account){
    const next=JSON.stringify([account.workspace_id,account.user_id])
    // The request made when the page opened already answers for the first account.
    if(scope===undefined&&request===1&&last)scope=next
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
