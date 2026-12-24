import { themeHead, version } from "./blasto-ui.ts"
import type { Key } from "./i18n/messages.ts"

/** Shared document head. The theme script must stay first so the page never paints in the wrong theme. */
export const pageHead = `<head>${themeHead}
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Blasto Bots</title>
<link rel="stylesheet" href="/blasto-ui.css?v=${version}">`
// blasto-ui.css reads data-module. data-blasto-module is the public hook for other Blasto tools.
export const pageBody = '<body data-module="bots" data-blasto-module="bots">'
export const kitScript = `<script src="/blasto-ui.js?v=${version}"></script>`

// Zero specificity, so every shared Blasto UI class wins. Matches .btn.btn-secondary, which run() adds on first use.
export const baseStyle = String.raw`
:where(button,.button){display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:var(--blasto-control-h);padding:0 16px;
 background:var(--blasto-surface);color:var(--blasto-ink);border:1px solid var(--blasto-line-strong);border-radius:var(--blasto-radius-md);
 font:600 14px/1.2 var(--blasto-font-body);text-decoration:none;cursor:pointer}
:where(button:not(:disabled)):hover{background:var(--blasto-accent-soft);border-color:var(--blasto-accent)}
:where(button:disabled:not([aria-busy=true])){opacity:.55;cursor:not-allowed}
.primary{background:var(--blasto-primary-fill);background-origin:border-box;color:var(--blasto-on-accent);border-color:transparent;box-shadow:var(--blasto-shadow-primary)}
.primary:hover:where(:not(:disabled)){background:var(--blasto-primary-fill-hover);background-origin:border-box;border-color:transparent}
:where(input,select,textarea){padding:8px 12px;background:var(--blasto-surface);color:var(--blasto-ink);border:1px solid var(--blasto-line-strong);font:400 15px/1.4 var(--blasto-font-body)}
:where(input:not([type=checkbox]),select){min-height:var(--blasto-control-h)}
:where(input[type=checkbox]){width:20px;height:20px;margin:0;vertical-align:middle;accent-color:var(--blasto-accent)}
.theme-segmented>button{display:block;box-shadow:none}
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
  save: ["saving", "saved"],
  send: ["sending", "sent"],
  signOut: ["signingOut", "signedOut"],
  start: ["starting", "started"],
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
  const host=document.elementFromPoint?.(1,1)?.closest('dialog')||document.body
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
  const anchor=button.closest('.row,.item,.waitlist-row')||button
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
const onAction=(button,verb,task,opts)=>{button.onclick=()=>run(button,verb,task,opts)}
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
function leaveForms(root=document){
  const forms=root.querySelectorAll('form[data-form-state=dirty],form[data-form-state=error]')
  if(!forms.length)return true
  if(!confirm(t('discardChanges')))return false
  forms.forEach(form=>BlastoUI.setFormDirty(form,false))
  return true
}
const closeDialog=dialog=>{if(leaveForms(dialog))dialog.close()}
document.addEventListener('cancel',e=>{
  if(e.target.matches('dialog')&&!leaveForms(e.target))e.preventDefault()
},true)
// One status strip per host element. Unset fields clear the previous state.
function report(host,state){
  const next={kind:'neutral',label:'',summary:'',timestamp:null,progress:null,action:null,...state}
  if(host.strip?.parentNode===host)BlastoUI.statusStrip.update(host.strip,next)
  else host.strip=BlastoUI.statusStrip.create(host,next)
}
const showLoading=host=>report(host,{kind:'info',label:t('loadingNow'),progress:true})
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

export const navSheet = (t: (key: Key) => string) => `<div id="navSheet" class="blasto-nav-sheet" aria-labelledby="sheetTitle" hidden>
<div class="row"><h2 id="sheetTitle">${t("menu")}</h2><button type="button" class="icon-btn" id="sheetClose" data-blasto-nav-close aria-label="${t("close")}">✕</button></div>
<div id="sheetApps"></div><div id="sheetPages"></div><div id="sheetTools"></div></div>`

// Navigation and header tools exist once. They move into the sheet on phones, so handlers and IDs stay the same.
export const navScript = String.raw`
const wide=matchMedia('(min-width: 768px)')
function placeNav(){
  BlastoUI.closeNavSheet()
  if(wide.matches){
    document.querySelector('main').prepend($('nav'))
    document.querySelector('.blasto-topbar-nav').append($('headerActions'))
  }else{
    $('sheetPages').append($('nav'))
    $('sheetTools').append($('headerActions'))
  }
}
placeNav()
wide.addEventListener('change',placeNav)
BlastoUI.initNavSheet($('navSheet'))
$('account').addEventListener('click',()=>$('sheetTools').scrollIntoView({block:'nearest'}))
$('nav').addEventListener('click',e=>{
  if(e.target.closest('button')&&!leaveForms())e.stopPropagation()
},true)
$('settingsNav')?.addEventListener('click',e=>{
  if(e.target.closest('button')&&!leaveForms())e.stopPropagation()
},true)
function markNav(button){
  for(const item of document.querySelectorAll('#nav .nav-item, #settingsNav .nav-item')){
    item.classList.toggle('selected',item===button)
    if(item===button)item.setAttribute('aria-current','page')
    else item.removeAttribute('aria-current')
  }
}
function navItems(){
  $('nav').querySelectorAll('button:not([data-pin])').forEach(b=>b.classList.add('nav-item'))
  $('settingsNav')?.querySelectorAll('button').forEach(b=>b.classList.add('nav-item'))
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
