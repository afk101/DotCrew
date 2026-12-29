// 所有操作都沿用与该仓库关联的 Chrome 资料。显示名称不参与寻址。
let fleetPage='',showHistory=false,writing='',replyTarget=null,confirmChoice=null
const drafts=new Map(),outcomes=new Map(),pendingActions=new Map()
const ruleSelection=new Set()
let previews=null,preparing=false,previewRepo=''
let fleetParent='',homeDraft=null
const pages={settings:'设置',clients:'客户端',energy:'运行设置',rules:'更新规则',home:'添加桌面配置'}
const results={busy:'正在处理…',sent:'已发送 · 等待 Dot 处理',done:'网页已确认选择',changed:'页面或关联已变，请重新检查',
 failed:'操作失败，请检查 Chrome',unknown:'结果待核实，请查看原会话',draft:'网页已有草稿，已保留',editor:'请在原会话核对输入框',
 dialog:'请在原会话完成确认',checked:'已重新检查',read:'已归档'}
const linkFor=repo=>live.browser.links.find(l=>l.repo===repo)
function fleetGhost(i){
 if(i<0||!live.ghostSVG)return icon('layers')
 const {width,height,scale}=ghostConfig
 const canvas=document.createElement('canvas')
 canvas.width=width*scale
 canvas.height=height*scale
 const c=canvas.getContext('2d')
 c.scale(scale,scale)
 c.fillStyle=ghostConfig.colors[i%ghostConfig.colors.length]
 c.fill(ghostConfig.body)
 drawHeadwear(c,ghostForm(i),ghostConfig.light)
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
function originalDot(repo){
 const link=linkFor(repo)
 if(link&&profileOf(link)?.installed===false)return guideButton('accounts','修复连接','insight-action',repo)
 return link&&profileOf(link)?guideButton('show','Dot 原会话'+icon('up'),'insight-action soft',repo):guideButton('accounts','关联 Chrome','insight-action',repo)
}

function settingsPage(){
 const row=(action,symbol,label,index,type='fleet')=>{
  const glyph=symbol==='account'?accountIcon:icon(symbol)
  return `<button class="guide-row" data-${type}="${action}">${guideBadge(index,glyph)}<strong class="grow">${label}</strong>${icon('right','muted')}</button>`
 }
 return `<div class="paper settings-list">
  ${row('dispatch','account','账号设置',0,'guide')}
  ${row('display','ring','菜单栏显示',1,'guide')}
  ${row('clients','window','客户端',2)}
  ${row('energy','toggles','运行设置',3)}
  ${row('rules','layers','更新规则',0)}
 </div>
 <div class="paper settings-list">
  ${row('inbox','bell','收件箱',3)}
  ${row('stats','chart','派单统计',2,'insight')}
  ${row('logs','list','今日日志',1,'act')}
 </div>`
}
function fleetHeader(){
 const d=live.desktop
 const targets=live.browser.targets.filter(t=>t.enabled!==false)
 const names=new Set(targets.map(t=>d.settings.bindings[t.repo]).filter(n=>d.profiles[n]))
 const running=d.running.filter(n=>names.has(n)).length
 const missing=names.size-running
 const incomplete=targets.some(t=>!d.profiles[d.settings.bindings[t.repo]])
 const label=d.starting.length?'启动中…':d.uncertain?'检查客户端':missing?'补开 '+missing+' 个':incomplete?'绑定客户端':''
 const count=names.size?`客户端 ${running}/${names.size}`:d.running.length+' 个在运行'
 const status=fleetPage==='clients'?`<small>${count}</small>`:fleetButton('clients',icon('window')+count,'','subtle')
 return status+(!label||fleetPage==='clients'&&!missing?'':fleetButton(missing&&!d.uncertain?'start':'clients',label,'',missing?'primary':'soft',!!d.starting.length))
}
function clientCard({name,repo,enabled}){
 const d=live.desktop,profile=d.settings.bindings[repo],path=d.profiles[profile]
 const status=!profile?'待绑定':!path?'配置已移除':d.starting.includes(profile)?'启动中':d.running.includes(profile)?
 (d.hidden.includes(profile)?'运行中 · 已隐藏':'运行中'):d.uncertain?'进程待核实':d.failures[profile]||'未运行'
 const allow=enabled!==false&&path&&!d.running.includes(profile)&&!d.uncertain
 const options=Object.keys(d.profiles).sort().map(p=>`<option value="${escapeText(p)}" ${p===profile?'selected':''}>${escapeText(p)}</option>`).join('')
 return `<article class="paper fleet-card"><div class="insight-meta"><h2>${escapeText(name)}</h2><span class="${d.running.includes(profile)?'received':'warning'}">${status}${enabled===false?' · 已暂停新单':''}</span></div>
 <div class="insight-meta"><select data-bind="${escapeText(repo)}" aria-label="${escapeText(name)} 的客户端" ${d.starting.length?'disabled':''}><option value="">选择桌面配置</option>${options}</select>
 ${fleetButton('home','＋ 添加',repo,'',!!d.starting.length)}<span class="grow"></span>${allow?fleetButton('start','启动',repo,'soft',!!d.starting.length):''}${originalDot(repo)}</div>
 <small>${escapeText(path||repo)}</small></article>`
}
function clientsPage(){
 const d=live.desktop
 return `<div class="insight-meta"><h2>参与派单</h2>${fleetHeader()}</div>
 <small>选择配置，或点「添加」新建独立的 CODEX_HOME。只补开参与派单的客户端。Mac 连接请在 Dot 原会话核对。</small>
 ${d.uncertain?'<p class="warning">有运行中的客户端无法识别。为避免重复启动，请先检查配置。</p>':''}
 ${live.browser.targets.map(clientCard).join('')}`
}
function homePage(){
 const {repo,mode,name,path}=homeDraft
 const target=live.browser.targets.find(t=>t.repo===repo)
 const create=mode==='create'
 return `<h2>${escapeText(target?.name||repo)}</h2>
  <div class="period home-mode">${['create','attach'].map(id=>`<button data-fleet="mode" data-id="${id}" aria-pressed="${mode===id}">${id==='create'?'新建配置':'使用已有目录'}</button>`).join('')}</div>
  <form class="paper fleet-card home-form">
   <label>配置名称<input required data-home-field="name" placeholder="例如 工作账号" value="${escapeText(name)}"></label>
   ${create?`<small>CODEX_HOME</small><code id="home-location">${escapeText(live.desktop.homesRoot)}/${escapeText(name.trim()||'配置名称')}</code>`:
     `<label>已有 CODEX_HOME<input required data-home-field="path" placeholder="~/已有目录或完整路径" value="${escapeText(path)}"></label>`}
   <small>${create?'创建空目录，保留原配置。首次启动后，请登录该 Dot 对应的账号。':'使用指定目录中的配置和桌面登录信息。不会移动或复制文件。'}</small>
   <div class="insight-actions"><button class="insight-action primary" ${target?'':'disabled'}>${create?'创建并绑定':'绑定已有目录'}</button></div>
  </form>`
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
function historyToggle(){
 return fleetButton('history',showHistory?'回到待办':'已归档')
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
 return `<article class="attention-card inbox-card"><div class="insight-meta"><b class="truncate">${fleetGhost(live.accounts.findIndex(d=>d.repo===link.repo))}${escapeText(linkedName(link))}</b><small class="grow">${escapeText(title)}</small><small>${time}</small></div>
 <p>${escapeText(text)}</p>${status?`<small class="running">${status}</small>`:''}
 <div class="insight-actions">${inboxControls(entry)}${originalDot(link.repo)}
 ${report?.room&&profileOf(link)?.installed&&(!item||state)&&state!=='busy'&&!showHistory?fleetButton('inspect','复查',link.repo):''}
 ${item?.kind==='alert'&&state!=='busy'?fleetButton('archive',showHistory?'恢复':'归档',key,'subtle'):''}</div></article>`
}

function ruleReady(repo){
 const link=linkFor(repo),report=live.browser.reports[repo]
 return link&&profileOf(link)?.installed&&report?.kind==='ready'&&report.room
}
function ruleStatus(repo){
 const preview=previews?.[repo]
 if(!preview)return ruleReady(repo)?'可预览':'请检查网页连接'
 const result=live.browser.reports[repo]?.updates?.[preview.id]
 if(result)return ['派单','巡检'].map((name,i)=>name+(result[i]==='OK'?'已核对':'待核实')).join(' · ')+'（Dot 回报）'
 return results[outcomes.get(preview.id)]||'待发送'
}
function ruleRow({name,repo}){
 const p=previews?.[repo]
 const state=outcomes.get(p?.id)
 return `<article class="paper fleet-card"><div class="insight-meta"><label class="grow">${previews?'':`<input type="checkbox" data-rule="${escapeText(repo)}" ${ruleSelection.has(repo)&&ruleReady(repo)?'checked':''} ${preparing||!ruleReady(repo)?'disabled':''}>`}
 <b>${escapeText(name)}</b></label>${originalDot(repo)}</div>
 <small>${escapeText(repo)} · ${ruleStatus(repo)}</small>
 ${p?`<div class="insight-actions">${fleetButton('preview',previewRepo===repo?'收起正文':'预览正文',repo,'soft')}
 ${state?fleetButton('inspect','复查',repo,'',state==='busy'):''}</div>
 ${previewRepo===repo?`<pre>${escapeText(p.value)}</pre>`:''}`:''}</article>`
}
function rulesPage(){
 const targets=live.browser.targets.filter(t=>!previews||previews[t.repo])
 const available=targets.filter(t=>ruleReady(t.repo))
 const selected=available.filter(t=>ruleSelection.has(t.repo))
 const remaining=previews?targets.filter(t=>!outcomes.has(previews[t.repo].id)):[]
 return `<h2>更新现有的两条自动化</h2>
 <small>PR 新评论派单 · 每小时巡检。向所选 Dot 原会话发送更新请求，要求保留触发条件和启停状态。以 Dot 回读为准。</small>
 <div class="insight-meta">${previews?fleetButton('reset','重新选择','','',targets.some(t=>outcomes.get(previews[t.repo].id)==='busy')):fleetButton('all','全选可用账号','','',preparing)}
 ${previews?(remaining.length?fleetButton('publish','确认发送给 '+remaining.length+' 个 Dot','','primary'):'<small>已处理本批请求</small>'):fleetButton('prepare',preparing?'正在准备…':'生成预览 · '+selected.length,'','primary',preparing||!selected.length)}</div>
 ${previews&&targets.length<ruleSelection.size?'<p class="warning">部分账号未生成预览，已排除。请检查 gh 登录和网页连接。</p>':''}
 ${targets.map(ruleRow).join('')}`
}
function renderFleet(){
 if(homeDraft?.saving){
  const {bindings}=live.desktop.settings
  if(live.desktop.error)homeDraft.saving=false
  else if(bindings[homeDraft.repo]===homeDraft.name.trim()){
   homeDraft=null
   fleetPage='clients'
  }
 }
 const previous=document.querySelector('.fleet-page')
 const top=previous?.dataset.page===fleetPage?previous.scrollTop:0
 const body={settings:settingsPage,clients:clientsPage,energy:energyPage,rules:rulesPage,home:homePage}[fleetPage]()
 const error=live.browser.error||(['clients','home','energy'].includes(fleetPage)&&live.desktop.error)
 const refresh=['settings','home'].includes(fleetPage)?'<small></small>':fleetButton('refresh',icon('refresh')+'刷新')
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
 const field=e.target.dataset.homeField
 if(field){
  homeDraft[field]=e.target.value
  if($('home-location'))$('home-location').textContent=live.desktop.homesRoot+'/'+(homeDraft.name.trim()||'配置名称')
  return
 }
 const key=e.target.dataset.reply
 if(!key)return
 drafts.set(key,e.target.value)
 document.querySelector('[data-fleet="reply"]').disabled=!e.target.value.trim()
})
document.addEventListener('submit',e=>{
 if(!e.target.matches('.home-form'))return
 e.preventDefault()
 if(homeDraft.saving)return
 document.activeElement?.blur()
 const {mode,repo,name,path}=homeDraft
 homeDraft.saving=true
 send('desktop',{action:mode,repo,value:name,path:path.trim()})
})
function leaveFleet(){
 if(fleetPage==='home'){
  fleetPage='clients'
  homeDraft=null
  send('desktop',{action:'refresh'})
 }else{
  fleetPage=fleetParent
  fleetParent=''
 }
}
document.addEventListener('change',e=>{
 const {bind,setting,rule}=e.target.dataset
 if(bind)send('desktop',{action:'bind',repo:bind,value:e.target.value})
 if(setting)send('desktop',{action:setting,value:String(e.target.checked)})
 if(rule){if(e.target.checked)ruleSelection.add(rule);else ruleSelection.delete(rule);render()}
})
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-fleet]')
 if(!button)return
 const {fleet:action,id}=button.dataset
 document.activeElement?.blur()
 if(action==='home'){
  homeDraft={repo:id,mode:'create',name:'',path:''}
  fleetPage='home'
 }else if(action==='mode')homeDraft.mode=id
 else if(pages[action]||action==='refresh'){
  if(action!=='refresh'){
   fleetParent=fleetPage==='settings'?'settings':''
   fleetPage=action
  }
  if(fleetPage==='energy'||fleetPage==='clients')send('desktop',{action:fleetPage==='energy'?'memory':'refresh'})
  else if(action==='refresh')send('refresh')
 }else if(action==='back')leaveFleet()
 else if(action==='inbox'){
  attentionOpen=!!fleetPage||!attentionOpen
  fleetPage=''
  fleetParent=''
  showHistory=false
 }else if(action==='history')showHistory=!showHistory
 else if(action==='start')return send('desktop',{action:'start',...(id?{repo:id}:{})})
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
 if(action==='inbox')rememberPosition()
 if(action==='write')document.querySelector('[data-reply]')?.focus()
 if(action==='home')document.querySelector('[data-home-field]')?.focus()
})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!e.defaultPrevented&&fleetPage&&!guidePage&&!detailPage){
  e.preventDefault()
  document.activeElement?.blur()
  leaveFleet()
  render()
 }
})
