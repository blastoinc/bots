import { AI_KEY_PROVIDERS } from "./core-client.ts"

// Keep password fields outside the settings form. Only the chosen provider receives a write.
export const aiKeysScript = String.raw`
function aiKeyStatus(status){
  const label=t(status.source==='user'?'aiPersonalOverride':status.source==='global'?'aiGlobalDefault':'aiNotConfigured')
  return label+(status.configured&&/^\*{4}[\w.+/=-]{4}$/.test(status.hint)?' · '+status.hint:'')
}
function openAiKeys(){
  const dialog=$('aiKeysDialog')
  const providers=${JSON.stringify(AI_KEY_PROVIDERS)}
  const names={openai:'OpenAI',anthropic:'Anthropic',xai:'xAI',gemini:'Google Gemini',openrouter:'OpenRouter',azure_openai:'Azure OpenAI'}
  dialog.innerHTML='<div class="stack"><div class="row"><h2>'+t('aiKeys')+'</h2><button id="closeAiKeys" class="icon-btn" aria-label="'+t('close')+'">✕</button></div>'+
    (state.can_manage_global_ai_keys?'<label>'+t('aiKeyScope')+'<select id="keyScope"><option value="user">'+t('aiPersonalKeys')+
      '</option><option value="global">'+t('aiGlobalKeys')+'</option></select></label>':'')+
    '<small id="keyHelp"></small><div id="keyList" class="stack"></div></div>'
  $('closeAiKeys').onclick=()=>dialog.close()
  dialog.onclose=()=>dialog.replaceChildren()
  dialog.showModal()
  function render(scope){
    const global=scope==='global'
    $('keyHelp').textContent=t(global?'aiGlobalHelp':'aiPersonalHelp')
    const list=$('keyList')
    list.replaceChildren()
    for(const provider of providers){
      const form=document.createElement('form')
      form.innerHTML='<div class="row"><strong>'+names[provider]+'</strong><span class="badge" role="status">'+t('aiChecking')+'</span></div>'+
        '<div class="row wrap" hidden><input type="password" autocomplete="new-password" spellcheck="false" required maxlength="8192" aria-label="'+
        names[provider]+' · '+t('apiKey')+'" placeholder="'+t('aiNewKey')+'"><button class="primary">'+t('save')+
        '</button><button type="button" class="btn-danger">'+t(global?'aiClearGlobal':'aiClearUser')+'</button></div><small role="alert"></small>'
      list.append(form)
      const badge=form.querySelector('.badge'),input=form.querySelector('input'),actions=input.parentElement
      const clear=form.querySelector('button[type=button]'),note=form.querySelector('small')
      const path='ai/keys/'+scope+'/'+provider
      async function update(method,button){
        const values={provider:names[provider]}
        if(method==='DELETE'&&!await askDelete(t(global?'aiConfirmGlobal':'aiConfirmUser',values),t(global?'aiClearGlobal':'aiClearUser')))return
        if(method==='PUT'&&global&&!await BlastoUI.confirmDialog(t('aiConfirmSet',values),{confirmLabel:t('aiSetGlobal')}))return
        const body=method==='PUT'?{api_key:input.value}:undefined
        input.value=''
        note.textContent=''
        async function request(){
          try{
            const status=await api(path,method,body)
            badge.textContent=aiKeyStatus(status)
            clear.hidden=global?!status.global_configured:!status.user_override
            if(method!=='GET')note.textContent=t(method==='PUT'?'aiKeySaved':'aiKeyCleared')
            actions.hidden=false
          }catch(error){
            if(method==='GET'||error.status!==400)badge.textContent=t('aiUnavailable')
            throw Object.assign(Error(t(error.status===403?'aiKeyDenied':error.status===400?'aiKeyInvalid':'aiKeysUnavailable')),{status:error.status})
          }
        }
        // The key is cleared as soon as it is sent, so the person enters it again instead of retrying.
        if(button)return run(button,method==='PUT'?'save':'delete',request,{retry:method!=='PUT',
          toast:()=>t(method==='PUT'?'aiKeySaved':'aiKeyCleared')})
        return request().catch(error=>{note.textContent=error.message})
      }
      form.onsubmit=e=>{e.preventDefault();return update('PUT',e.submitter||form.querySelector('.primary'))}
      clear.onclick=()=>update('DELETE',clear)
      update('GET')
    }
  }
  if($('keyScope'))$('keyScope').onchange=e=>render(e.target.value)
  render('user')
}
`
