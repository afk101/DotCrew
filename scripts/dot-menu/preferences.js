// 回执方式和接单提醒适用于所有账号。用户保存前只编辑当前页的草稿。
let receiptDraft,minutesDraft,sshStatus,preferenceBusy,preferenceError

function openPreferences(page){
 guidePage=page
 requestID++
 receiptDraft=live.browser.receiptMode
 minutesDraft=String(live.browser.acceptanceMinutes)
 sshStatus={}
 preferenceBusy=preferenceError=''
 if(page==='receipts'&&receiptDraft==='steer')return requestPreference('sshCheck')
 renderPreferences()
}

function requestPreference(action,value=''){
 preferenceBusy=action
 preferenceError=savedMessage=''
 renderPreferences()
 send('settings',{id:String(++requestID),action,value})
}

function preferenceResult(result){
 const action=preferenceBusy
 preferenceBusy=''
 preferenceError=result.error||''
 if(result.saved){
  if(action==='timeout'){
   live.browser.acceptanceMinutes=Number(minutesDraft)
   savedMessage='已保存，待接单满 '+minutesDraft+' 分钟后提醒'
  }else{
   live.browser.receiptMode=receiptDraft
   savedMessage='已保存，'+(receiptDraft==='steer'?'本机 SSH 会话使用 Steer':'所有会话使用 Queue')
  }
 }else if(action==='sshCheck'||action==='sshPrepare')sshStatus=result
 renderPreferences()
}

function receiptChoice(mode,title,tag,detail){
 const selected=receiptDraft===mode
 return `<label class="guide-row receipt-choice ${selected?'chosen':''}">
  ${guideBadge(0,icon(mode==='queue'?'list':'steer'))}
  <span class="grow"><strong>${title} <em>${tag}</em></strong><small>${detail}</small></span>
  <input type="radio" name="delivery" value="${mode}" ${selected?'checked':''}></label>`
}

function sshStep(number,title,detail,done=false){
 return `<div class="guide-row"><span class="step-index ${done?'done':''}">${done?icon('tick'):number}</span>
  <div class="grow"><strong>${title}</strong><small>${detail}</small></div></div>`
}

function sshChecklist(){
 const {stage,identity,hint}=sshStatus
 const ready=stage==='ready'
 if(preferenceBusy==='sshCheck')return '<p role="status">正在检查本机登录和 ChatGPT 连接…</p>'
 const check='<button class="guide-link" data-pref="sshCheck">重新检查</button>'
 const header=`<div class="pref-row"><strong>本机 SSH</strong>
  <span class="${ready?'received':'warning'}">${ready?'● 已连接':'待连接'}</span>${check}</div>`
 if(!ready&&stage!=='connect')return header+`<div class="paper">
  ${sshStep(1,'准备本机登录','在「系统设置 › 通用 › 共享」开启远程登录，允许当前用户登录。请先安装 Codex CLI。')}
  <div class="guide-actions"><a class="guide-link" href="x-apple.systempreferences:com.apple.Sharing-Settings.extension">打开共享设置 ↗</a></div>
  ${sshStep(2,'创建专用密钥','DotCrew 会核对本机指纹，将密钥记入 SSH 授权文件。该密钥只允许从 127.0.0.1 登录。')}
  </div>${hint?'<p class="alert">'+escapeText(hint)+'</p>':''}`
 if(!ready)return header+`<div class="paper">
  ${sshStep(1,'本机登录已通过',escapeText(hint),true)}
  <div class="guide-actions"><a class="guide-link" href="codex://settings/connections/ssh">打开 ChatGPT 连接设置 ↗</a></div>
  <div class="connection-fields"><span>名称</span><b>本机</b><span>主机与端口</span><b>127.0.0.1 · 22</b>
   <span>身份文件</span><code>${escapeText(identity)}</code></div>
  <div class="guide-actions"><button class="guide-link" data-pref="copy">复制身份文件路径</button></div></div>
  <p>选择不带 .pub 后缀的私钥文件。连接后回到这里检查。</p>`
 return header+`<div class="paper">
  ${sshStep(1,'准备本机登录','已验证主机指纹和身份文件',true)}
  ${sshStep(2,'连接 ChatGPT','本机 · 127.0.0.1 · 已检测到共享服务',true)}
  ${sshStep(3,'从 SSH 项目派单','在「本机」下打开项目文件夹，新建会话后派单。')}
  </div><p>普通本地会话仍用 Queue。SSH 断开时暂停直送，避免重复发送。</p>`
}

function receiptOptions(){
 return `<div class="paper">
  ${receiptChoice('queue','Queue 排队','默认','忙时等当前回合结束，空闲时由原会话取出。')}
  ${receiptChoice('steer','Steer 引导','需本机 SSH','忙时插入当前回合，空闲时唤醒原会话。')}
  </div>`+(receiptDraft==='steer'?sshChecklist():
  `<div class="paper">
   ${sshStep(1,'所有会话都排队','普通本地和 SSH 会话都使用 Codex 的消息队列。')}
   ${sshStep(2,'保留已有消息','切换只影响新回执，已排队的消息仍在原会话中。')}
   </div><p>Queue 无需配置 SSH。切回 Queue 会保留已有的本机连接。</p>`)
}

function reminderOptions(){
 return `<div class="paper">
  <label class="guide-row" for="acceptance-minutes">${guideBadge(0,icon('bell'))}
   <span class="grow"><strong>接单超时提醒</strong><small>从任务进入待接单开始计时</small></span>
   <input id="acceptance-minutes" value="${escapeText(minutesDraft)}" type="number" required min="1" step="1" aria-label="接单超时分钟数"> 分钟
  </label>
  <div class="guide-actions"><button data-pref="reset" class="guide-link">恢复默认值（${live.defaultAcceptanceMinutes} 分钟）</button></div>
  </div><p>排队时间不计入。保存后，正在等待接单的任务会按已等待的时间重新判断是否提醒。</p>
  <p>这项设置只影响菜单栏提醒，不会自动重派任务。</p>`
}

function preferenceButton(){
 if(guidePage==='reminders')return ['timeout','保存设置',Number(minutesDraft)===live.browser.acceptanceMinutes]
 if(receiptDraft==='steer'&&sshStatus.stage!=='ready'){
  if(sshStatus.stage==='connect')return ['sshCheck','已添加，检查连接']
  return ['sshPrepare','已开启，创建专用密钥']
 }
 return ['receipt','保存设置',receiptDraft===live.browser.receiptMode&&(receiptDraft==='queue'||!!savedMessage)]
}

function renderPreferences(){
 const receipts=guidePage==='receipts'
 const [action,label,disabled]=preferenceButton()
 const busy={sshCheck:'检查中…',sshPrepare:'准备中…',receipt:'验证并保存中…',timeout:'保存中…'}[preferenceBusy]
 const current=receipts?(live.browser.receiptMode==='steer'?'Steer':'Queue'):live.browser.acceptanceMinutes+' 分钟'
 const status=preferenceError?`<span class="warning" role="alert">${escapeText(preferenceError)}</span>`:
  savedMessage?`<span class="received" role="status">${escapeText(savedMessage)}</span>`:
  receipts&&receiptDraft==='steer'&&action==='receipt'&&live.browser.receiptMode==='queue'?'首次保存将用 npm 安装 ws 连接组件':'适用于所有 Dot 账号'
 $('panel').innerHTML=`<div class="guide-nav">${guideButton('queue','‹ 返回','guide-back')}
  <h1>设置</h1><small>当前 ${current}</small></div>
  <div class="guide preferences">${settingsTabs()}${receipts?receiptOptions():reminderOptions()}</div>
  <footer class="preference-footer"><div class="grow" id="pref-status">${status}</div>
   <button class="primary" data-pref="${action}" ${disabled?'disabled':''}>${busy||label}</button></footer>`
 if(busy)for(const el of document.querySelectorAll('#panel button,#panel input'))el.disabled=true
 editorSize()
}

document.addEventListener('change',e=>{
 if(e.target.name!=='delivery')return
 receiptDraft=e.target.value
 preferenceError=savedMessage=''
 if(receiptDraft==='steer')return requestPreference('sshCheck')
 renderPreferences()
})
document.addEventListener('input',e=>{
 if(e.target.id!=='acceptance-minutes')return
 minutesDraft=e.target.value
 preferenceError=savedMessage=''
 const valid=e.target.validity.valid&&Number.isSafeInteger(Number(minutesDraft))
 $('pref-status').textContent=valid?'适用于所有 Dot 账号':'请输入大于 0 的整数分钟数'
 document.querySelector('[data-pref=timeout]').disabled=!valid||preferenceButton()[2]
})
document.addEventListener('click',e=>{
 const action=e.target.closest('[data-pref]')?.dataset.pref
 if(!action||preferenceBusy)return
 if(action==='copy')return send('copyTicket',sshStatus.identity)
 if(action==='reset'){
  minutesDraft=String(live.defaultAcceptanceMinutes)
  preferenceError=savedMessage=''
  return renderPreferences()
 }
 requestPreference(action,action==='timeout'?minutesDraft:receiptDraft)
})
