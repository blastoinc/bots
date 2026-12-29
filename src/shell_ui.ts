import { cssHash, jsHash, themeHead } from "./blasto-ui.ts"
import { dark, light, themeStyle } from "./theme_ui.ts"
import type { Key } from "./i18n/messages.ts"

/** Shared document head. The theme script must stay first so the page never paints in the wrong theme. */
export const pageHead = `<head>${themeHead}
<script>
(function(root){
  try{if(localStorage.getItem('blasto.bots.sidebar')==='collapsed')root.setAttribute('data-sidebar','collapsed')}catch(e){}
})(document.documentElement)
</script>
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${light["--blasto-bg"]}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${dark["--blasto-bg"]}">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Blasto Bots</title>
<link rel="icon" type="image/svg+xml" href="/repo-icons/bots.svg">
<link rel="stylesheet" href="/blasto-ui.css?v=${cssHash}">`
// blasto-ui.css reads data-module. data-blasto-module is the public hook for other Blasto tools.
export const pageBody = '<body data-module="bots" data-blasto-module="bots">'
export const kitScript = `<script src="/blasto-ui.js?v=${jsHash}"></script>`

const glyphs = {
  menu: '<path d="M4 8h16M4 16h11"/>',
  panel: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M9.5 4.5v15"/>',
  compose: '<path d="M12 4.5H8A3.5 3.5 0 0 0 4.5 8v8A3.5 3.5 0 0 0 8 19.5h8a3.5 3.5 0 0 0 3.5-3.5v-4"/><path d="M18.2 3.9a1.7 1.7 0 0 1 2.4 2.4L13 13.9l-3.2.8.8-3.2z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  up: '<path d="M12 19V5.5M6 11.5l6-6 6 6"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  close: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  more: '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>',
  settings: '<path d="M4 7.5h9M18 7.5h2M4 16.5h2M11 16.5h9"/><circle cx="15.5" cy="7.5" r="2.5"/><circle cx="8.5" cy="16.5" r="2.5"/>',
  tune: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6"/>',
  signOut: '<path d="M10 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h3M15 8l4 4-4 4M19 12H10"/>',
}
export const glyph = (name: keyof typeof glyphs) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${glyphs[name]}</svg>`

// Zero specificity, so every shared Blasto UI class wins. Matches .btn.btn-secondary, which run() adds on first use.
export const baseStyle = themeStyle + String.raw`
.i{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
:where(button,.button){display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:var(--blasto-control-h);padding:0 16px;
 background:var(--blasto-surface);color:var(--blasto-ink);border:1px solid var(--blasto-line-strong);border-radius:var(--blasto-radius-md);
 font:600 14px/1.2 var(--blasto-font-body);text-decoration:none;cursor:pointer}
:where(button:not(:disabled)):hover,.btn-secondary:hover:where(:not(:disabled)){background:var(--blasto-surface-hover);border-color:var(--blasto-line-strong)}
:where(button:disabled:not([aria-busy=true])){opacity:.55;cursor:not-allowed}
.primary{background:var(--blasto-primary-fill);background-origin:border-box;color:var(--blasto-on-accent);border-color:transparent;box-shadow:var(--blasto-shadow-primary)}
.primary:hover:where(:not(:disabled)){background:var(--blasto-primary-fill-hover);background-origin:border-box;border-color:transparent}
:where(input,select,textarea){padding:8px 12px;background:var(--blasto-surface);color:var(--blasto-ink);border:1px solid var(--blasto-line-strong);font:400 15px/1.4 var(--blasto-font-body)}
:where(input:not([type=checkbox]),select){min-height:var(--blasto-control-h)}
:where(input[type=checkbox]){width:20px;height:20px;margin:0;vertical-align:middle;accent-color:var(--blasto-accent)}
.theme-segmented>button{display:block;box-shadow:none}
.theme-segmented small{display:none}
a{color:var(--blasto-accent-text)}
@media(min-width:1024px) and (pointer:fine){:where(button,.button){min-height:var(--blasto-control-h-desktop)}}
`

/** What a button says while it works and when it is done. */
const verbs = {
  approve: ["approving", "approved"],
  cancel: ["cancelling", "cancelRequested"],
  check: ["checkingNow", "checked"],
  connect: ["connecting", "connected"],
  create: ["creating", "created"],
  delete: ["deleting", "deleted"],
  deny: ["denying", "requestDenied"],
  generate: ["generating", "generated"],
  load: ["loadingNow", "loaded"],
  pause: ["pausing", "paused"],
  restore: ["restoring", "restored"],
  resume: ["resuming", "resumed"],
  archive: ["archiving", "archivedDone"],
  unarchive: ["unarchiving", "restored"],
  queue: ["queueing", "queued"],
  save: ["saving", "saved"],
  send: ["sending", "sent"],
  signOut: ["signingOut", "signedOut"],
  start: ["starting", "started"],
  steer: ["steering", "sent"],
  sync: ["syncing", "synchronized"],
  update: ["updating", "updated"],
  work: ["working", "finished"],
} satisfies Record<string, [Key, Key]>

// Every server action in the web client goes through run(), the shared pending, success and error contract.
export const actionScript = String.raw`
const verbs=${JSON.stringify(verbs)}
const CANCELLED=Symbol('cancelled')
// Modal dialogs cover the page and make it inert. Keep notices in the top dialog, where they can be read and dismissed.
function placeToasts(){
  let region=$('blasto-toasts')
  if(!region){
    region=document.createElement('div')
    region.id='blasto-toasts'
    region.className='toast-region'
    region.setAttribute('aria-live','polite')
    region.setAttribute('aria-relevant','additions')
  }
  // A backdrop hit returns its dialog, so a corner of the page always finds the top one.
  // A shared question is removed once answered, so it never holds the notices.
  const host=document.elementFromPoint?.(1,1)?.closest('dialog:not(.blasto-dialog)')||document.body
  if(region.parentNode!==host)host.append(region)
  return region
}
document.addEventListener('close',e=>{
  const region=$('blasto-toasts')
  if(region&&region.parentNode===e.target)document.body.append(region)
},true)
function notify(message,kind='success'){
  const region=placeToasts()
  const repeated=Array.from(region.querySelectorAll('.toast-'+kind+' .toast-message')).some(x=>x.textContent===message)
  if(!repeated)BlastoUI.toast(message,{kind})
}
function errorSlot(button){
  // Keep the message inside a sticky action bar, and below a row instead of between its buttons.
  const bar=button.closest('.actions,.action-group')
  const anchor=button.closest('.row,.item,.waitlist-row,.tools')||button
  let box=bar?bar.querySelector('.action-error'):anchor.nextElementSibling
  if(!box?.classList.contains('action-error')){
    box=document.createElement('div')
    box.className='action-error'
    box.setAttribute('role','alert')
    box.hidden=true
    if(bar)bar.append(box)
    else anchor.after(box)
  }
  return box
}
/**
 * Runs task from a button. Return CANCELLED when the person backs out.
 * once: the task dispatches work, so offer no Retry when the server may already have accepted it.
 * retry: false when the task cannot be repeated, such as after clearing a secret.
 * toast: true, false, a message, or a function that turns the result into a message.
 */
function run(button,verb,task,{form,once,retry=true,...opts}={}){
  const [pending,success]=verbs[verb]
  const options={pendingLabel:t(pending),successLabel:t(success),toast:true,errorBox:errorSlot(button),...opts}
  const before=form?.dataset.formState
  options.onError=error=>{
    if(form)BlastoUI.setFormDirty(form,'error')
    if(!retry||once&&!(error?.status<500))options.errorBox.querySelector('.link-btn')?.remove()
    if(!options.errorBox.getClientRects().length)notify(error?.message||t('failed'),'error')
    opts.onError?.(error)
  }
  button.classList.add('btn')
  if(!/\bbtn-(primary|secondary|danger|ghost)/.test(button.className))
    button.classList.add(button.classList.contains('primary')?'btn-primary':'btn-secondary')
  return BlastoUI.runAction(button,async()=>{
    if(form)BlastoUI.setFormDirty(form,'saving')
    const value=await task()
    const cancelled=value===CANCELLED
    if(cancelled)Object.assign(options,{successLabel:t('cancelled'),toast:false,resetMs:0,onSuccess:undefined})
    else if(typeof opts.toast==='function')options.toast=opts.toast(value)||false
    if(form)BlastoUI.setFormDirty(form,cancelled?before||'clean':'saved')
    placeToasts()
    return value
  },options)
}
// ask: a question that must resolve to true first, so the button never shows progress while the person decides.
const onAction=(button,verb,task,{ask,...opts}={})=>{
  const start=()=>run(button,verb,task,opts)
  button.onclick=ask?async()=>{if(await ask())return start()}:start
}
const askDelete=(message,confirmLabel=t('delete'))=>BlastoUI.confirmDialog(message,{confirmLabel,danger:true})
function onSubmit(form,verb,task,opts){
  form.onsubmit=e=>{
    e.preventDefault()
    const button=e.submitter||form.querySelector('.primary,button:not([type])')
    return run(button,verb,()=>task(e),{form:form.dataset.tracked?form:undefined,...opts})
  }
}
// Show unsaved changes. Fields inside data-separate have their own save button.
function track(form){
  form.dataset.tracked='true'
  form.addEventListener('input',e=>{
    if(e.target.name&&!e.target.closest('[data-separate]'))BlastoUI.setFormDirty(form)
  })
  return form
}
const unsavedForms=root=>root.querySelectorAll('form[data-form-state=dirty],form[data-form-state=error]')
let leaving=false
/**
 * Runs next at once when nothing under root is unsaved. Otherwise asks first and runs next only after the person agrees.
 * Every other outcome runs stay and keeps the forms as they are.
 */
function leaveForms(root,next,stay=()=>{}){
  if(!unsavedForms(root).length)return next()
  if(leaving)return stay()
  leaving=true
  return BlastoUI.confirmDialog(t('discardChanges'),{confirmLabel:t('discard'),danger:true}).finally(()=>{leaving=false}).then(yes=>{
    if(!yes)return stay()
    unsavedForms(root).forEach(form=>BlastoUI.setFormDirty(form,false))
    return next()
  })
}
const closeDialog=dialog=>leaveForms(dialog,()=>dialog.close())
// Stop the browser from closing a dialog with unsaved changes, then ask.
function holdDialog(e,dialog){
  if(!dialog||dialog.matches('.blasto-dialog')||!unsavedForms(dialog).length)return
  e.preventDefault()
  closeDialog(dialog)
}
document.addEventListener('cancel',e=>holdDialog(e,e.target.matches('dialog')&&e.target),true)
// A browser may ignore preventDefault on cancel when Escape is pressed again, so stop the key itself.
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!e.isComposing)holdDialog(e,e.target.closest?.('dialog'))
},true)
// One status strip per host element. Unset fields clear the previous state.
function report(host,state){
  const next={kind:'neutral',label:'',summary:'',timestamp:null,progress:null,action:null,...state}
  if(host.strip?.parentNode===host)BlastoUI.statusStrip.update(host.strip,next)
  else host.strip=BlastoUI.statusStrip.create(host,next)
}
// Quick answers arrive before this shows.
const showLoading=host=>{
  report(host,{kind:'info',label:t('loadingNow'),progress:true})
  host.strip.classList.add('late')
}
const showFailed=(host,error,retry)=>report(host,{kind:'danger',label:t('loadFailed'),summary:error.message,
  action:{label:t('tryAgain'),onClick:retry}})
// Open the dialog at once, then fill it. A failed load stays there with a retry.
async function openPanel(title,load,draw){
  workspace(title,'<div id="panelLoading"></div>')
  const root=$('panelLoading')
  const active=()=>root.isConnected&&$('modal').open
  showLoading(root)
  try{
    const data=await load()
    if(active())await draw(data)
  }catch(error){
    if(active())showFailed(root,error,()=>openPanel(title,load,draw))
  }
}
// Full-page views work the same way in the conversation area.
async function openView(id,title,load,draw){
  select(null)
  const v=version,log=$('log')
  markNav($(id))
  pageTitle(title)
  log.textContent=''
  showLoading(log)
  try{
    const data=await load()
    if(v===version)draw(data)
  }catch(error){
    if(v===version){
      log.textContent=''
      showFailed(log,error,()=>openView(id,title,load,draw))
    }
  }
}
// Background refresh keeps retrying, so its failure is a state instead of a stream of notices.
function connection(error){
  $('live').hidden=!error
  if(error)report($('live'),{kind:'danger',label:t('connectionLost'),summary:rawError.test(error.message)?t('connectionRetry'):error.message})
}
window.onunhandledrejection=e=>notify(String(e.reason?.message||e.reason||t('failed')),'error')
`

const sheetBrand = (t: (key: Key) => string, tools = "") => `<div class="brand"><img src="/repo-icons/bots.svg" alt="" width="26" height="26"><span>Blasto Bots</span>
${tools}<button type="button" class="icon-btn" id="sheetClose" data-blasto-nav-close aria-label="${t("close")}">${glyph("close")}</button></div>
<div id="sheetApps" data-blasto-app-list></div>`

/** The drawer on pages people see before the app opens. */
export const authSheet = (t: (key: Key) => string) => `<aside id="navSheet" class="blasto-nav-sheet" hidden aria-label="${t("menu")}">
${sheetBrand(t)}
<div class="sheetTheme"><span id="sheetTheme">${t("appearance")}</span><div data-blasto-theme-control aria-labelledby="sheetTheme"></div></div></aside>`

/** One sidebar. It sits beside the chat on desktop and becomes a drawer with a backdrop on iPad and phones. */
export const navSheet = (t: (key: Key) => string) => `<aside id="navSheet" class="blasto-nav-sheet" aria-label="${t("chats")}">
${sheetBrand(t, `<button type="button" class="icon-btn" id="sidebarToggle" aria-controls="nav" aria-expanded="true" aria-label="${t("toggleSidebar")}" title="${t("toggleSidebar")}">${glyph("panel")}</button>
`)}
<nav id="nav" aria-label="${t("chats")}"></nav>
<div id="sheetTools"></div>
<div id="accountBox"><button type="button" id="account" aria-expanded="false" aria-controls="accountMenu" aria-label="${t("settings")}"><span class="face" id="accountInitial" aria-hidden="true"></span><span class="t" id="accountLabel">${t("settings")}</span></button>
<div id="accountMenu" hidden><button type="button" id="helpOpen" class="nav-item"><span>${t("helpOpen")}</span></button>
<button type="button" id="settings" class="nav-item">${glyph("settings")}<span id="settingsLabel">${t("settings")}</span></button>
<button type="button" id="signOut" class="nav-item">${glyph("signOut")}<span id="signOutLabel">${t("logout")}</span></button></div></div></aside>`

export const navScript = String.raw`
const wide=matchMedia('(min-width: 1024px)')
const sheet=$('navSheet')
BlastoUI.initNavSheet(sheet)
// The shared sheet helper owns the drawer: backdrop, focus trap, Escape, scroll lock and returning focus.
function placeNav(){
  BlastoUI.closeNavSheet()
  sheet.hidden=!wide.matches
  $('botSwitch').disabled=wide.matches
  if(wide.matches)for(const name of ['role','aria-modal','tabindex'])sheet.removeAttribute(name)
}
placeNav()
wide.addEventListener('change',placeNav)
function drawToggle(){
  $('sidebarToggle').setAttribute('aria-expanded',String(document.documentElement.dataset.sidebar!=='collapsed'))
}
drawToggle()
$('sidebarToggle').onclick=()=>{
  const collapsed=document.documentElement.toggleAttribute('data-sidebar')
  if(collapsed)document.documentElement.dataset.sidebar='collapsed'
  try{localStorage.setItem('blasto.bots.sidebar',collapsed?'collapsed':'open')}catch{}
  drawToggle()
}
function accountMenu(open){
  $('accountMenu').hidden=!open
  $('account').setAttribute('aria-expanded',String(open))
}
$('account').onclick=()=>accountMenu($('accountMenu').hidden)
$('accountMenu').addEventListener('click',()=>accountMenu(false))
document.addEventListener('click',e=>{if(!$('accountBox').contains(e.target))accountMenu(false)})
$('accountBox').onkeydown=e=>{
  if(e.key!=='Escape'||$('accountMenu').hidden)return
  // Close the menu first. A second Escape closes the drawer.
  e.stopPropagation()
  accountMenu(false)
  $('account').focus()
}
$('nav').addEventListener('click',e=>{
  const button=e.target.closest('button')
  if(!button||!unsavedForms(document).length)return
  e.stopPropagation()
  leaveForms(document,()=>{
    // The list may have been drawn again while the question was open.
    const same=item=>['id','data-open','data-space','data-chat-menu'].every(key=>item.getAttribute(key)===button.getAttribute(key))
    const target=button.isConnected?button:Array.from($('nav').querySelectorAll('button')).find(same)
    target?.click()
  })
},true)
function markNav(button){
  for(const item of document.querySelectorAll('#nav .nav-item')){
    item.classList.toggle('selected',item===button)
    if(item===button)item.setAttribute('aria-current','page')
    else item.removeAttribute('aria-current')
  }
}
function navItems(){
  $('nav').querySelectorAll('button:not([data-pin]):not([data-chat-menu])').forEach(b=>b.classList.add('nav-item'))
}
function pageTitle(text){
  $('title').textContent=text
  $('topTitle').textContent=text
}
`

// theme_preference: the Core profile wins at sign-in, this device keeps a copy, and other tabs follow at once.
export const themeScript = String.raw`
const appearance=(()=>{
  let account='',choice=0,saving=Promise.resolve()
  const legacy=localStorage.theme
  if(legacy){
    // Bots used to keep its own light or dark choice.
    if(!/blasto_theme_preference=/.test(document.cookie)&&!localStorage.getItem('blasto.theme_preference'))
      BlastoUI.setPreference(legacy,{notify:false})
    localStorage.removeItem('theme')
  }
  BlastoUI.initTheme({onChange(theme_preference){
    const serial=++choice
    // In order, so the last choice is the one Core keeps.
    saving=saving.then(async()=>{
      if(serial!==choice)return
      const {synced}=await api('profile/theme','PUT',{theme_preference}).catch(()=>({}))
      if(serial===choice)notify(t(synced?'themeSaved':'themeLocal'))
    })
  }})
  async function identify(state){
    const next=state.workspace_id+'/'+state.user_id
    if(next===account)return
    account=next
    const serial=choice
    const {theme_preference,synced}=await api('profile/theme').catch(()=>({}))
    if(synced&&serial===choice&&next===account)BlastoUI.setPreference(theme_preference,{notify:false})
  }
  // The browser bar takes the page color, also when the choice differs from the device.
  function paintBar(){
    const color=getComputedStyle(document.documentElement).getPropertyValue('--blasto-bg').trim()
    if(color)document.querySelectorAll('meta[name=theme-color]').forEach(meta=>meta.content=color)
  }
  document.addEventListener('blasto:themechange',paintBar)
  paintBar()
  function localize(){
    document.querySelectorAll('[data-blasto-theme-control]').forEach(control=>{
      control.replaceChildren()
      control.removeAttribute('aria-label')
    })
    BlastoUI.syncThemeControls()
  }
  return {identify,localize}
})()
`
