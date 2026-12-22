export const helpDialog = String.raw`
<style>
#help{background:var(--bg);color:var(--ink);max-height:90dvh}
#help .row{margin-bottom:12px}
#help button{white-space:normal}
#help article,#helpHistory{white-space:pre-wrap}
#helpHistory{overflow:auto;max-height:42dvh}
#helpHistory .card{margin:6px 0}
#helpHistory button{color:var(--accent);font-size:13px;border-radius:18px;margin:6px 5px 0 0}
#help summary{color:var(--accent);font-weight:600}
#help article{margin-top:12px}
@media(max-width:520px){#helpOpen span{display:none}header{overflow-x:auto}}
</style>
<dialog id="help" class="wide" aria-labelledby="helpTitle"></dialog>`

export const helpScript = String.raw`
const helpCenter=(()=>{
  const panel=$('help'),prefix='blasto.bots.help.'
  let key='',historyItems=[],busy=false,view='',docs,request=0
  function identify(account){
    const next=account?prefix+account.user_id+'/'+account.workspace_id:''
    if(next===key&&next)return
    request++
    key=next
    historyItems=[]
    busy=false
    panel.close()
    panel.replaceChildren()
    try{
      for(const name of Object.keys(sessionStorage)){
        if(name.startsWith(prefix)&&name!==key)sessionStorage.removeItem(name)
      }
      const saved=key&&JSON.parse(sessionStorage.getItem(key)||'[]')
      if(Array.isArray(saved))historyItems=saved.filter(m=>m&&typeof m.content==='string'&&
        ['assistant','user'].includes(m.role)).slice(-24)
    }catch{}
  }
  function save(){
    try{sessionStorage.setItem(key,JSON.stringify(historyItems))}catch{}
  }
  function shortcut(){
    const target=location.hash.match(/^#help\/(docs|assistant)$/)?.[1]||new URLSearchParams(location.search).get('help')
    if(target==='docs'||target==='assistant')open(target)
    else panel.close()
  }
  window.addEventListener('hashchange',shortcut)
  panel.onclose=()=>{
    if(panel.open)return
    const url=new URL(location.href)
    if(url.hash.startsWith('#help/'))url.hash=''
    url.searchParams.delete('help')
    history.replaceState(history.state,'',url)
  }
  $('helpOpen').onclick=()=>open('docs')
  function open(tab,id){
    if(!key)return
    view=tab
    panel.innerHTML='<div class="row"><h2 id="helpTitle">'+t('helpOpen')+'</h2><button id="helpClose">'+t('close')+'</button></div>'+
      '<div class="row"><button id="docsTab">'+t('helpDocs')+'</button><button id="assistantTab">'+t('helpAssistant')+'</button></div><div id="helpBody"></div>'
    $('helpClose').onclick=()=>panel.close()
    for(const name of ['docs','assistant']){
      const button=$(name+'Tab')
      button.classList.toggle('selected',name===tab)
      button.setAttribute('aria-pressed',String(name===tab))
      button.onclick=()=>open(name)
    }
    if(!panel.open)panel.showModal()
    panel.scrollTop=0
    if(tab==='docs')reader(id)
    else chat()
  }
  const fold=value=>value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
  async function reader(id){
    const body=$('helpBody'),lang=document.documentElement.lang
    body.textContent=t('thinking')
    try{
      const data=docs?.language===lang?docs:await api('help/docs?lang='+lang)
      if(!body.isConnected)return
      docs=data
      body.innerHTML='<div class="row"><input type="search" id="helpSearch" aria-label="'+t('helpSearch')+'" placeholder="'+t('helpSearch')+'">'+
        '<select id="helpCategory" aria-label="'+t('helpFilter')+'"><option value="">'+t('helpFilter')+'</option>'+
        data.categories.map(c=>'<option>'+esc(c)+'</option>').join('')+'</select></div><div id="helpResults"></div>'
      const search=$('helpSearch'),category=$('helpCategory')
      function filter(){
        const terms=fold(search.value.trim()).split(/\s+/)
        const matches=data.articles.filter(a=>{
          const text=fold([a.title,a.category,a.summary,a.body,...a.keywords].join(' '))
          return (!category.value||a.category===category.value)&&terms.every(term=>text.includes(term))
        })
        $('helpResults').innerHTML=matches.map(a=>'<details class="card" '+(a.id===id?'open':'')+'><summary>'+esc(a.title)+
          '</summary><small>'+esc(a.category)+' · '+esc(a.summary)+'</small><article>'+esc(a.body)+'</article></details>').join('')||t('helpEmpty')
      }
      search.oninput=category.onchange=filter
      filter()
      if(id)body.querySelector('details[open]')?.scrollIntoView({block:'start'})
      else search.focus()
    }catch{body.textContent=t('failed')}
  }
  function chat(){
    $('helpBody').innerHTML='<small>'+t('helpPrivacy')+'</small><div id="helpHistory" role="log"></div>'+
      '<form id="helpForm"><label>'+t('helpPrompt')+'<textarea required maxlength="4000" rows="3" id="helpQuestion"></textarea></label>'+
      '<div class="row"><button class="primary" id="helpSend">'+t('send')+'</button><button type="button" id="helpClear">'+
      t('helpClear')+'</button></div><small id="helpError" role="alert"></small></form>'
    $('helpClear').onclick=()=>{historyItems=[];save();draw()}
    $('helpForm').onsubmit=send
    draw()
    $('helpQuestion').focus()
  }
  function draw(){
    const log=$('helpHistory')
    if(view!=='assistant'||!log)return
    log.innerHTML=historyItems.map(m=>'<div class="card"><small>'+t(m.role==='user'?'helpYou':'helpAssistant')+
      (m.model?' · '+esc([m.provider,m.model].filter(Boolean).join(' / ')):'')+'</small>'+esc(m.content)+
      (Array.isArray(m.citations)?'<div>'+m.citations.map(c=>'<button data-article="'+esc(c.id)+'">'+esc(c.title)+'</button>').join('')+'</div>':'')+'</div>').join('')
    for(const button of log.querySelectorAll('[data-article]'))button.onclick=()=>{
      open('docs',button.dataset.article)
    }
    $('helpClear').disabled=$('helpSend').disabled=$('helpQuestion').disabled=busy
    $('helpSend').textContent=t(busy?'thinking':'send')
    log.scrollTop=log.scrollHeight
  }
  async function send(event){
    event.preventDefault()
    const content=$('helpQuestion').value.trim()
    if(!content||busy)return
    const serial=++request
    busy=true
    $('helpError').textContent=''
    $('helpQuestion').value=''
    historyItems.push({role:'user',content})
    draw()
    const messages=historyItems.slice(-24).map(({role,content})=>({role,content:[...content].slice(0,4000).join('')}))
    try{
      const result=await api('help/ask','POST',{messages,language:document.documentElement.lang,
        platform:/Electron/i.test(navigator.userAgent)?'desktop':'web',page:'help/assistant'})
      if(serial!==request)return
      historyItems.push({role:'assistant',content:result.answer,citations:result.citations,provider:result.provider,model:result.model})
      historyItems=historyItems.slice(-24)
      save()
    }catch{
      if(serial!==request)return
      historyItems.pop()
      if($('helpQuestion')){
        $('helpQuestion').value=content
        $('helpError').textContent=t('failed')
      }
    }finally{
      if(serial===request){busy=false;draw();$('helpQuestion')?.focus()}
    }
  }
  return {identify,shortcut}
})()`
