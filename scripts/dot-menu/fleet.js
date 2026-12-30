// 所有操作都沿用与该仓库关联的 Chrome 资料。显示名称不参与寻址。
let fleetPage='',showHistory=false,writing='',replyTarget=null,confirmChoice=null
const drafts=new Map(),outcomes=new Map(),pendingActions=new Map()
const ruleSelection=new Set()
let previews=null,preparing=false,previewRepo=''
let fleetParent=''
const pages={settings:'设置',clients:'客户端',energy:'运行设置',rules:'更新规则'}
const results={busy:'正在处理…',sent:'已发送 · 等待 Dot 处理',done:'网页已确认选择',changed:'页面或关联已变，请重新检查',
 failed:'操作失败，请检查 Chrome',unknown:'结果待核实，请查看原会话',draft:'网页已有草稿，已保留',editor:'请在原会话核对输入框',
 dialog:'请在原会话完成确认',checked:'已重新检查',read:'已归档'}
const linkFor=repo=>live.browser.links?.find(l=>l.repo===repo)
function fleetGhost(i){
 if(i<0||!live.ghostSVG)return icon('layers')
 return ghostImage(ghostConfig.colors[i%ghostConfig.colors.length],ghostForm(i))
}
function ghostImage(color,form){
 const {width,height,scale}=ghostConfig
 const canvas=document.createElement('canvas')
 canvas.width=width*scale
 canvas.height=height*scale
 const c=canvas.getContext('2d')
 c.scale(scale,scale)
 c.fillStyle=color
 c.fill(ghostConfig.body)
 drawHeadwear(c,form,ghostConfig.light)
 c.fillStyle='white'
 drawFace(c,.5,false)
 return `<img width="16" height="19" src="${canvas.toDataURL()}" alt="">`
}
function fleetAlert(dot){
 const d=live.desktop,profile=d.settings.bindings[dot.repo]
 const report=live.browser.reports[dot.repo]
 const blocked=report?.items?.some(i=>i.kind==='alert'&&localStorage.getItem(linkFor(dot.repo)?.token+'/'+i.id)!=='read')
 if(report?.kind==='login')return '待登录'
 if(blocked)return '调度阻塞'
 if(profile&&!d.running.includes(profile)&&live.browser.targets.some(t=>t.repo===dot.repo&&t.enabled!==false))return '检查客户端'
 return webPending(report)
}
const fleetButton=(action,text,key='',style='',disabled=false)=>`<button class="insight-action ${style}" data-fleet="${action}" data-id="${escapeText(key)}" ${disabled?'disabled':''}>${text}</button>`
function originalDot(repo,compact=false){
 const link=linkFor(repo)
 const profile=link&&profileOf(link)
 const connected=profile&&profile.installed!==false
 const action=connected?'show':'accounts'
 const label=connected?'Dot 原会话':profile?'修复连接':'关联 Chrome'
 if(compact)return iconButton(connected?'external':'chain',connected?'打开 Dot 原会话':label,
  `data-guide="${action}" data-key="${escapeText(repo)}"`)
 return guideButton(action,connected?label+icon('up'):label,connected?'insight-action soft':'insight-action',repo)
}

function settingsSummary(){
 const {targets}=live.browser
 const {settings,running,uncertain}=live.desktop
 const options=[settings.serial&&'逐个启动',settings.hidden&&'隐藏辅助客户端',settings.stagger&&'错开检查'].filter(Boolean)
 const active=targets.filter(t=>t.enabled!==false).length
 const ready=targets.filter(t=>ruleReady(t.repo)).length
 const pending=attentionItems().length
 const partial=live.accounts.some(dot=>dot.error||dot.pending)||live.accounts.length!==targets.length
 const today=statistics(live.accounts,1,new Date()).totals[0]
 return {
  accounts:targets.length?active+' 个账号参与派单':'添加派单账号',
  display:'显示 '+Math.min(live.display.limit,live.accounts.length)+' 个账号',
  clients:uncertain?'待检查':running.length+' 个运行中',
  energy:options.join(' · ')||'默认',
  rules:ready+' 个账号可更新',
  inbox:pending?pending+' 项待处理':'暂无待办',
  stats:partial?'数据待核实':'今天 '+today+' 单'
 }
}

function settingsPage(){
 const summary=settingsSummary()
 const ghosts=live.accounts.slice(0,2).map((_,i)=>fleetGhost(i)).join('')
 const row=(type,action,symbol,label,detail)=>`<button class="guide-row" data-${type}="${action}">
  <span class="guide-badge">${icon(symbol)}</span>
  <strong class="grow">${label}</strong><small>${detail}</small>${icon('right','muted')}</button>`
 return `<button class="account-summary" data-guide="dispatch">
  <span class="account-art" aria-hidden="true">${ghosts||accountIcon}<i></i></span>
  <strong>账号设置</strong><small>${summary.accounts}</small>${icon('right','muted')}
 </button>
 <h2>通用</h2>
 <div class="settings-list">
  ${row('guide','display','ring','菜单栏显示',summary.display)}
  ${row('fleet','clients','window','客户端',summary.clients)}
  ${row('fleet','energy','toggles','运行设置',summary.energy)}
  ${row('fleet','rules','layers','更新规则',summary.rules)}
 </div>
 <h2>活动记录</h2>
 <div class="settings-list activity">
  ${row('fleet','inbox','bell','收件箱',summary.inbox)}
  ${row('insight','stats','chart','派单统计',summary.stats)}
  ${row('act','logs','list','今日日志','查看记录')}
 </div>`
}
function webHealth(link){
 const b=live.browser,p=profileOf(link),report=b.reports[link.repo],check=b.checks?.[link.token]
 if(b.error)return {label:'无法读取 Chrome 关联',repair:true}
 if(!p?.installed)return {label:guideStatus(link,p)[0],repair:true}
 if(check?.outcome==='checking')return {label:'正在检查…',checking:true}
 if(check&&!(report?.checked>check.since)){
  const labels={timer:'定时检查未启动',changed:'请核对插件关联',failed:'未能唤起插件',unknown:'未收到插件回应',reloadFailed:'未收到新版插件回应，请重试'}
  return {label:labels[check.outcome]}
 }
 if(!b.chromeStarted)return {label:'Chrome 未运行'}
 if(!report||report.checked<b.chromeStarted)return {label:'等待插件回应'}
 if(b.extensionVersion&&report.version!==b.extensionVersion)return {label:'插件待更新'}
 if(report.monitoring==null)return {label:'等待定时检查确认'}
 if(!report.monitoring)return {label:'定时检查未启动'}
 if(report.kind==='ready'&&report.room)return {label:'检查正常',ready:true}
 const labels={login:'需要登录',loading:'正在加载',permission:'缺少站点权限',offline:'网络已断开',changed:'请核对原会话'}
 return {label:'插件已回应 · '+(labels[report.kind]||report.reason||'请核对原会话'),kind:report.kind}
}
function fleetHeader(){
 const d=live.desktop
 const targets=live.browser.targets.filter(t=>t.enabled!==false)
 const web=targets.map(t=>linkFor(t.repo)).filter(Boolean).map(webHealth)
 const ready=web.filter(w=>w.ready).length
 const checking=web.some(w=>w.checking)
 const recover=web.some(w=>!w.ready&&!w.repair)
 const names=new Set(targets.map(t=>d.settings.bindings[t.repo]).filter(n=>d.profiles[n]))
 const running=d.running.filter(n=>names.has(n)).length
 const missing=names.size-running
 const incomplete=targets.some(t=>!d.profiles[d.settings.bindings[t.repo]])
 const start=missing&&!d.uncertain
 const label=checking?'检查中…':d.starting.length?'启动中…':recover?'一键补开':start?'补开 '+missing+' 个':
  ready<web.length?'修复连接':d.uncertain&&names.size?'检查客户端':incomplete?'绑定客户端':''
 const count=names.size?`客户端 ${running}/${names.size}`:incomplete?'客户端待绑定':'客户端 0/0'
 const summary=web.length?`<span class="fleet-counts${!label&&web.length===targets.length?' ready':''}">${count}<span>网页检查 ${ready}/${web.length}</span></span>`:count
 const status=fleetPage==='clients'?`<small>${summary}</small>`:fleetButton('clients',(web.length?'':icon('window'))+summary,'','subtle')
 if(!label||fleetPage==='clients'&&!start&&!recover&&!d.starting.length)return status
 const launch=start||recover
 return status+fleetButton(launch?'start':'clients',label,'',launch?'primary':'soft',checking||!!d.starting.length)
}
function energyPage(){
 const d=live.desktop
 const settings=[['serial','逐个启动','等上一个客户端启动后再开下一个。'],['hidden','隐藏辅助客户端','效果同 ⌘H，隐藏辅助客户端的所有窗口，保留后台进程。默认客户端不受影响。'],['stagger','错开网页检查','每个 Chrome 资料仍每 10 分钟检查一次，下次同步后生效。']]
 return `<h2>资源占用</h2><div class="paper fleet-card">${d.running.map(n=>`<div class="insight-meta"><b>${escapeText(n)}</b><span>${d.memory[n]?Math.round(d.memory[n]/1024)+' MB':'—'}</span></div>`).join('')||'未识别到运行中的客户端'}</div>
 <small>内存估算包含客户端及其应用内子进程，可能重复计算共享内存。点右上角刷新。</small>
 <h2>减少同时运行的操作</h2><div class="paper fleet-card">${settings.map(([id,title,text])=>`<label class="fleet-setting"><span class="grow"><b>${title}</b><small>${text}</small></span><input type="checkbox" role="switch" data-setting="${id}" ${d.settings[id]?'checked':''} ${d.starting.length?'disabled':''}></label>`).join('')}</div>
 <small>隐藏窗口不会退出客户端，也不保证减少内存占用。</small>`
}

function inboxEntries(history=false){
 const entries=[]
 for(const link of live.browser.links){
  const report=live.browser.reports[link.repo]
  const profile=profileOf(link)
  const ready=report?.kind==='ready'&&profile?.installed
  const items=report?.items??[]
  const entry={kind:'inbox',link,report}
  if(!history&&!ready&&(!profile?.installed||report?.kind!=='loading')){
   const [title,text]=guideStatus(link,profile,report)
   entries.push({...entry,title,text:profile?.installed&&report?.reason||text})
  }
  if(!history&&ready&&(report.approvals+report.questions>items.filter(i=>i.kind!=='alert').length||report.attention&&!items.length)){
   entries.push({...entry,title:webPending(report)||'需查看网页',text:'请在原会话核对完整内容。'})
  }
  for(const item of items){
   const key=link.token+'/'+item.id
   const state=outcomes.get(key)||localStorage.getItem(key)
   if((state==='read')===history)entries.push({...entry,item,key,state,title:{approval:'待审批',question:'待选择',alert:'调度阻塞'}[item.kind],text:item.text})
  }
 }
 return entries
}
function inboxControls({key,item,state,report,link}){
 if(!item||report.kind!=='ready'||!report.room||!profileOf(link)?.installed||showHistory)return ''
 if(['busy','done','sent','unknown','dialog'].includes(state))return ''
 if(item.kind==='alert'){
  if(writing!==key)return fleetButton('write','回复',key,'primary')
  return `<textarea rows="3" data-reply="${escapeText(key)}" placeholder="回复到这个 Dot 原会话">${escapeText(drafts.get(key)||'')}</textarea>
   ${fleetButton('reply','发送答复',key,'primary',!drafts.get(key)?.trim())}${fleetButton('cancel','收起',key)}`
 }
 if(confirmChoice?.key===key)return fleetButton('confirm','确认「'+escapeText(confirmChoice.value)+'」',key,'primary')+fleetButton('cancel','取消',key)
 return item.choices.map(v=>fleetButton('choice',escapeText(v),key,'soft')).join('')
}
function inboxCard(entry){
 const {key,title,text,state,link,report,item}=entry
 const time=report?new Date(report.checked).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):''
 const status=results[state]||(!item?'':report.kind!=='ready'?'上次检查结果':'')
 return `<article class="attention-card inbox-card"><div class="insight-meta"><b class="${item?.kind==='alert'?'warning':'running'}">${icon(item?.kind==='alert'?'info':'bell')}${escapeText(title)}</b>${mailOwner(link.repo,linkedName(link))}<small>${time}</small></div>
 <p>${escapeText(text)}</p>${status?`<small class="running">${status}</small>`:''}
 <div class="insight-actions">${inboxControls(entry)}${originalDot(link.repo)}
 ${report?.room&&profileOf(link)?.installed&&(!item||state)&&state!=='busy'&&!showHistory?fleetButton('inspect','复查',link.repo):''}
 ${item?.kind==='alert'&&state!=='busy'?fleetButton('archive',showHistory?'恢复':icon('archive')+'归档',key,'subtle'):''}</div></article>`
}

function ruleReady(repo){
 const link=linkFor(repo),report=live.browser.reports[repo]
 return link&&profileOf(link)?.installed&&report?.kind==='ready'&&report.room
}
function ruleStatus(repo){
 const preview=previews?.[repo]
 if(!preview)return ruleReady(repo)?'可预览':'请检查网页连接'
 const state=outcomes.get(preview.id)
 return state==='sent'?'已发送 · 到原会话查看结果':results[state]||'待发送'
}
function ruleRow({name,repo}){
 const p=previews?.[repo]
 return `<article class="paper fleet-card"><div class="insight-meta"><label class="grow">${previews?'':`<input type="checkbox" data-rule="${escapeText(repo)}" ${ruleSelection.has(repo)&&ruleReady(repo)?'checked':''} ${preparing||!ruleReady(repo)?'disabled':''}>`}
 <b>${escapeText(name)}</b></label>${originalDot(repo)}</div>
 <small>${escapeText(repo)} · ${ruleStatus(repo)}</small>
 ${p?`<div class="insight-actions">${fleetButton('preview',previewRepo===repo?'收起正文':'预览正文',repo,'soft')}</div>
 ${previewRepo===repo?`<pre>${escapeText(p.value)}</pre>`:''}`:''}</article>`
}
function rulesPage(){
 const targets=live.browser.targets.filter(t=>!previews||previews[t.repo])
 const available=targets.filter(t=>ruleReady(t.repo))
 const selected=available.filter(t=>ruleSelection.has(t.repo))
 const remaining=previews?targets.filter(t=>!outcomes.has(previews[t.repo].id)):[]
 return `<h2>更新现有的两条自动化</h2>
 <small>请所选 Dot 只替换 PR 新评论派单和每小时巡检的正文，保留其他设置。更新结果请在 Dot 原会话查看。</small>
 <div class="insight-meta">${previews?fleetButton('reset','重新选择','','',targets.some(t=>outcomes.get(previews[t.repo].id)==='busy')):fleetButton('all','全选可用账号','','',preparing)}
 ${previews?(remaining.length?fleetButton('publish','确认发送给 '+remaining.length+' 个 Dot','','primary'):'<small>已处理本批请求</small>'):fleetButton('prepare',preparing?'正在准备…':'生成预览 · '+selected.length,'','primary',preparing||!selected.length)}</div>
 ${previews&&targets.length<ruleSelection.size?'<p class="warning">部分账号未生成预览，已排除。请检查 gh 登录和网页连接。</p>':''}
 ${targets.map(ruleRow).join('')}`
}
function renderFleet(){
 if(fleetPage==='clients')return renderClients()
 const previous=document.querySelector('.fleet-page')
 const top=previous?.dataset.page===fleetPage?previous.scrollTop:0
 const body={settings:settingsPage,energy:energyPage,rules:rulesPage}[fleetPage]()
 const error=live.browser.error||(fleetPage==='energy'&&live.desktop.error)
 const refresh=fleetPage==='settings'?'<small></small>':fleetButton('refresh',icon('refresh')+'刷新')
 $('panel').innerHTML=`<div class="guide-nav">${fleetButton('back',icon('back')+'返回')}<h1>${pages[fleetPage]}</h1>${refresh}</div>
 <div class="insight-page fleet-page" data-page="${fleetPage}">${error?`<p class="warning">${escapeText(error)}</p>`:''}${body}</div>`
 document.querySelector('.fleet-page').scrollTop=top
 send('resize',Math.ceil($('panel').getBoundingClientRect().height))
}
function performAction(action,repo,key,values={}){
 const link=linkFor(repo),room=live.browser.reports[repo]?.room
 if(!link||!room||pendingActions.has(key))return
 pendingActions.set(key,action)
 outcomes.set(key,'busy')
 send('webAction',{action,repo,key,token:link.token,room,...values})
}
window.actionFinished=(key,result)=>{
 const action=pendingActions.get(key)
 pendingActions.delete(key)
 outcomes.set(key,result)
 if(action==='reply'&&['sent','unknown'].includes(result)){
  drafts.delete(key)
  localStorage.setItem(key,result)
 }
 if(action==='inspect')ticketNotice(results[result]||'请核对原会话')
 render()
}
window.rulesPrepared=data=>{
 previews=data
 preparing=false
 previewRepo=Object.keys(data)[0]||''
 render()
}
function actOnItem(action,key,button){
 const entry=inboxEntries(showHistory).find(e=>e.key===key)
 if(!entry)return
 const {link,item}=entry
 if(action==='archive'){
  if(showHistory){localStorage.removeItem(key);outcomes.delete(key)}
  else{localStorage.setItem(key,'read');outcomes.set(key,'read')}
 }else if(action==='choice'){
  confirmChoice={key,value:button.textContent,context:item.text}
  return
 }else if(action==='write'){
  writing=key
  replyTarget={room:entry.report.room,text:item.text}
 }
 else if(action==='reply'||action==='confirm'){
  const value=action==='reply'?drafts.get(key)?.trim():confirmChoice?.value
  if(!value||action==='confirm'&&confirmChoice?.context!==item.text)return
  if(action==='reply'&&(replyTarget?.text!==item.text||replyTarget.room!==entry.report.room)){
   writing=''
   return ticketNotice(results.changed)
  }
  performAction(action==='reply'?'reply':'choose',link.repo,key,{item:item.id,context:item.text,value})
 }
 if(action!=='write')writing=''
 confirmChoice=null
}
document.addEventListener('input',e=>{
 const key=e.target.dataset.reply
 if(!key)return
 drafts.set(key,e.target.value)
 document.querySelector('[data-fleet="reply"]').disabled=!e.target.value.trim()
})
function leaveFleet(){
 if(fleetPage==='clients'&&clientSheet)return dismissClient()
 fleetPage=fleetParent
 fleetParent=''
}
document.addEventListener('change',e=>{
 const {setting,rule}=e.target.dataset
 if(setting)send('desktop',{action:setting,value:String(e.target.checked)})
 if(rule){if(e.target.checked)ruleSelection.add(rule);else ruleSelection.delete(rule);render()}
})
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-fleet]')
 if(!button)return
 const {fleet:action,id}=button.dataset
 document.activeElement?.blur()
 if(pages[action]||action==='refresh'){
  if(action!=='refresh'){
   fleetParent=fleetPage==='settings'?'settings':''
   if(action==='clients')clientTab=fleetPage==='settings'?'homes':'bindings'
   fleetPage=action
  }
  if(fleetPage==='energy'||fleetPage==='clients')send('desktop',{action:fleetPage==='energy'?'memory':'refresh'})
  else if(action==='refresh')send('refresh')
 }else if(action==='back')leaveFleet()
 else if(action==='inbox')return toggleInbox()
 else if(action==='history'){
  showHistory=!showHistory
  return filterInbox(inboxRepo)
 }else if(action==='start'||action==='checkWeb')return send('desktop',{action,...(id?{repo:id}:{})})
 else if(action==='inspect')performAction('inspect',id,'inspect/'+id)
 else if(action==='all')live.browser.targets.filter(t=>ruleReady(t.repo)).forEach(t=>ruleSelection.add(t.repo))
 else if(action==='prepare'){
  preparing=true
  send('previewRules',[...ruleSelection].filter(ruleReady))
 }else if(action==='preview')previewRepo=previewRepo===id?'':id
 else if(action==='reset'){previews=null;ruleSelection.clear()}
 else if(action==='publish'){
  for(const [repo,p] of Object.entries(previews))if(!outcomes.has(p.id))performAction('rules',repo,p.id,p)
 }else actOnItem(action,id,button)
 render()
 if(action==='write')document.querySelector('[data-reply]')?.focus()
})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!e.defaultPrevented&&fleetPage&&!guidePage&&!detailPage){
  e.preventDefault()
  document.activeElement?.blur()
  leaveFleet()
  render()
 }
})
