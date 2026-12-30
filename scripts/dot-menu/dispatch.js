// 仓库名也是旧派单与 Chrome 资料的关联键。换仓时添加新账号，原仓库可以暂停。
let editingRepo=''
let requestID=0
let pendingAction=''
let savedMessage=''
const dispatchButton=(action,label,style='guide-link',key='')=>
 `<button type="button" class="${style}" data-dispatch="${action}" data-key="${escapeText(key)}">${label}</button>`

function settingsTabs(){
 return '<div class="settings-tabs">'+
  guideButton('dispatch','派单仓库',guidePage==='dispatch'?'active':'')+
  guideButton('accounts','网页审批',guidePage==='accounts'?'active':'')+
  guideButton('receipts','回执方式',guidePage==='receipts'?'active':'')+
  guideButton('reminders','超时提醒',guidePage==='reminders'?'active':'')+'</div>'
}

function firstAccount(){
 return `<div class="guide welcome"><div class="welcome-icon">${icon('pr')}</div>
  ${guideText('选择第一个控制仓库','每个 Dot 通过一个 GitHub 仓库接收派单。可选择个人或组织的仓库。')}
  ${dispatchButton('new','添加派单账号','primary')}</div>`
}

function dispatchPage(b){
 if(!b.targets.length)return firstAccount()
 const rows=b.targets.map((dot,i)=>{
  const link=b.links.find(l=>l.repo===dot.repo)
  const enabled=dot.enabled!==false
  const status=enabled?'参与派单':'已暂停'
  const profile=link?escapeText(profileOf(link)?.name??link.profileName):'未关联 Chrome'
  const chrome=link?guideButton('accounts','查看资料'):b.draft?guideButton('resume','继续关联'):guideButton('choose','关联 Chrome','guide-link',dot.repo)
  return `<div class="guide-card">
   ${dispatchButton('edit',guideBadge(i,icon(symbols[i%symbols.length]))+
    `<div class="grow"><strong class="truncate">${escapeText(dot.name)}</strong><small class="truncate">${escapeText(dot.repo)}</small></div>
    <span class="guide-step ${enabled?'received':'muted'}">${icon(enabled?'received':'queued')}${status}</span>›`,'guide-row',dot.repo)}
   <div class="guide-actions"><small class="grow truncate">${profile}</small>${chrome}</div></div>`
 }).join('')
 return (savedMessage?'<p class="saved-feedback" role="status">'+icon('received')+escapeText(savedMessage)+'</p>':'')+
  '<div class="paper dispatch-list">'+rows+'</div>'+
  dispatchButton('new','＋ 添加派单账号','primary')+
  '<p>在队列首页切换派单策略。暂停后仍可查看、引导和停止旧单。</p>'
}

function editorSize(){
 send('resize',Math.ceil($('panel').getBoundingClientRect().height))
}
function renderEditor(){
 const dot=live.browser.targets.find(d=>d.repo===editingRepo)
 const repo=dot?`<strong class="truncate" title="${escapeText(dot.repo)}">${escapeText(dot.repo)}</strong>`:
  `<select id="repositories" aria-label="选择控制仓库"><option value="">正在读取 GitHub…</option></select>
   <input id="repo" placeholder="owner/repo" aria-label="仓库全名" autocomplete="off" spellcheck="false" hidden>`
 const setup=dot?`<div class="setup-help"><div class="guide-actions"><strong>Dot 自动化</strong>
   ${dispatchButton('copy','复制完整配置','guide-link','both')}</div>
   <div class="copy-rules">${dispatchButton('copy','复制派单原文','secondary','dispatch')}
    ${dispatchButton('copy','复制巡检原文','secondary','polling')}</div>
   <p id="copy-hint" role="status">完整配置包含两份原文，复制时自动填入当前 gh 账号和所选仓库。</p></div>`:''
 const hint=dot?'开启前请确认此 Dot 已监听该仓库。':'保存后可复制两份规则全文，再开启派单。'
 $('panel').innerHTML=`<div class="guide-nav">${dispatchButton('back',icon('back')+'返回','insight-action')}
   <h1>${dot?'派单设置':'添加派单账号'}</h1><small></small></div>
  <form class="guide editor" id="route-editor">
   ${savedMessage?'<p class="saved-feedback" role="status">'+icon('received')+escapeText(savedMessage)+'</p>':''}
   <div class="paper">
    <label class="field">账号名称<input id="route-name" required value="${escapeText(dot?.name??'')}" placeholder="例如，工作 Dot" autocomplete="off"></label>
    <div class="field"><span>GitHub 控制仓库</span>${repo}</div>
    <div class="guide-actions"><p id="check-result" aria-live="polite" class="grow">检查仓库权限和接单记录</p>${dispatchButton('check','检查连接')}</div>
   </div>
   ${setup}
   <div class="paper"><label class="field switch-field">参与派单
    <input id="participate" type="checkbox" role="switch" ${dot&&dot.enabled!==false?'checked':''} ${!dot?'disabled':''}></label>
    <p>${hint}</p></div>
   <p id="edit-error" class="alert" role="alert" hidden></p>
   <button class="primary" type="submit">${dot?'保存更改':'保存并配置 Dot'}</button>
  </form>`
 editorSize()
 if(!dot){$('route-name').focus();requestSettings('list')}
 else requestSettings('check')
}

function repository(){
 if(editingRepo)return editingRepo
 return $('repo').hidden?$('repositories').value:$('repo').value.trim()
}

function editorError(message){
 $('edit-error').textContent=message
 $('edit-error').hidden=!message
 editorSize()
}

function setSaving(busy){
 const save=document.querySelector('.editor button[type=submit]')
 if(!save)return
 save.textContent=busy?'正在保存…':editingRepo?'保存更改':'保存并配置 Dot'
 for(const el of document.querySelectorAll('.editor button,[data-dispatch=back],.editor input,.editor select')){
  if(el.id!=='participate'||editingRepo)el.disabled=busy
 }
}

function requestSettings(action){
 const repo=repository()
 if(action!=='list'&&!repo)return editorError('请先选择或填写仓库全名')
 pendingAction=action
 editorError('')
 if(action==='check'){
  $('check-result').textContent='正在检查 GitHub…'
  $('check-result').classList.remove('verified')
 }
 if(action==='add'||action==='edit')setSaving(true)
 send('settings',{id:String(++requestID),action,repo,name:$('route-name').value,enabled:String($('participate').checked)})
}

window.settingsResult=(id,result)=>{
 if(id===requestID&&['receipts','reminders'].includes(guidePage))return preferenceResult(result)
 if(id!==requestID||guidePage!=='editor')return
 const action=pendingAction
 pendingAction=''
 if(result.saved){
  const added=action==='add'
  savedMessage=added?'账号已保存，暂不接收新单':$('route-name').value.trim()+($('participate').checked?' 已参与派单':' 已暂停新单')
  editingRepo=repository()
  guidePage=added?'editor':'dispatch'
  render()
  return
 }
 if(action==='list'){
  const select=$('repositories')
  select.replaceChildren(new Option('选择最近使用的仓库',''))
  for(const repo of result.repos??[])select.add(new Option(repo,repo))
  select.add(new Option('手动输入仓库全名…','manual'))
  if(!result.repos?.length){select.value='manual';$('repo').hidden=false}
 }
 if(action==='check'){
  const output=$('check-result')
  if(result.error)output.textContent='未能确认连接'
  else output.innerHTML=`<span class="verified">${icon('received')}${escapeText(result.login)} 可写</span>
   <span>${result.activity?'有接单记录':'暂无接单记录'}</span>`
 }
 if(result.error){
  setSaving(false)
  editorError(result.error)
 }
 editorSize()
}

function copyHint(text,busy,error=false){
 const hint=$('copy-hint')
 hint.textContent=text
 hint.classList.toggle('alert',error)
 for(const button of document.querySelectorAll('[data-dispatch=copy]'))button.disabled=busy
 editorSize()
}

window.setupCopied=({repo,login,error})=>{
 if(editingRepo!==repo||!$('copy-hint'))return
 const label=document.querySelector('[data-copying]')?.textContent
 if(!label)return
 document.querySelector('[data-copying]').removeAttribute('data-copying')
 copyHint(error||'已'+label+' · 发单账号 '+login+' · 可粘贴到对应的 Dot 主会话',false,!!error)
}

document.addEventListener('click',e=>{
 const button=e.target.closest('[data-dispatch]')
 if(!button)return
 const {dispatch:action,key}=button.dataset
 if(action==='copy'){
  button.dataset.copying='true'
  copyHint('正在获取当前 GitHub 账号…',true)
  return send('copySetup',{repo:editingRepo,kind:key})
 }
 if(action==='check')return requestSettings('check')
 requestID++
 savedMessage=''
 editingRepo=key
 guidePage=action==='back'?'dispatch':'editor'
 render()
})

document.addEventListener('input',e=>{
 if(guidePage!=='editor')return
 document.querySelector('.editor .saved-feedback')?.remove()
 if(!['repositories','repo'].includes(e.target.id))return
 requestID++
 if(e.target.id==='repositories')$('repo').hidden=e.target.value!=='manual'
 $('check-result').classList.remove('verified')
 $('check-result').textContent='检查仓库权限和接单记录'
 editorError('')
 if(e.target.id==='repositories'&&$('repo').hidden&&repository())requestSettings('check')
})
document.addEventListener('submit',e=>{
 if(e.target.id!=='route-editor')return
 e.preventDefault()
 if(!e.target.querySelector('[type=submit]')||['add','edit'].includes(pendingAction))return
 requestSettings(editingRepo?'edit':'add')
})
