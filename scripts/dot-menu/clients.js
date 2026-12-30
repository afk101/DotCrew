// 配置按名称登记。只有最后一步才按 repo 写入绑定。
let clientTab='homes',clientSheet=null,clientSequence=0

const clientButton=(action,text,value='',style='',disabled=false)=>
 `<button type="button" class="insight-action ${style}" data-client="${action}" data-value="${escapeText(value)}" ${disabled?'disabled':''}>${text}</button>`
const clientHint=text=>`<small class="client-hint">${icon('info')}<span>${text}</span></small>`
const clientTarget=repo=>live.browser.targets.find(t=>t.repo===repo)
const clientOwners=name=>live.browser.targets.filter(t=>live.desktop.settings.bindings[t.repo]===name)
const clientNames=()=>Object.keys(live.desktop.profiles).sort((a,b)=>a==='default'?-1:b==='default'?1:a.localeCompare(b))
function homePath(path){
 const base=live.desktop.userHome
 return escapeText(base&&path.startsWith(base+'/')?'~'+path.slice(base.length):path)
}
function clientTabs(action,current,options){
 return `<div class="period home-mode">${options.map(([value,title])=>
  `<button type="button" data-client="${action}" data-value="${value}" aria-pressed="${value===current}">${title}</button>`).join('')}</div>`
}
function clientLine(tile,title,detail='',end=''){
 return `<div class="client-line">${tile}<div class="grow"><strong>${title}</strong>${detail}</div>${end}</div>`
}
function homeLine(name,end='',details=''){
 const path=live.desktop.profiles[name]
 return clientLine(guideBadge(0,icon('folder')),escapeText(name),`<small>${path?homePath(path):'找不到目录'}</small>${details}`,end)
}
function accountLine(name,end=''){
 const account=live.desktop.accounts[name]
 return clientLine(`<span class="guide-badge" style="--tone:var(--green)">${icon('person')}</span>`,
  escapeText(account?.identity||'Codex'),loginBadge(name),end)
}
function dotLine(target,end='',showCurrent=false){
 const index=live.browser.targets.indexOf(target),name=live.desktop.settings.bindings[target.repo]
 const detail=showCurrent?`<small>${name?'当前配置 · '+escapeText(name):'尚未绑定'}</small>`:''
 return clientLine(guideBadge(index,fleetGhost(index)),escapeText(target.name),detail,end)
}
function loginBadge(name){
 const account=live.desktop.accounts[name]
 const status=!account?'检查中':account.error?'待检查':account.identity?'已登录':'待登录'
 return `<span class="client-status ${account?.identity?'received':account?'warning':'muted'}">${status}</span>`
}
function libraryRow(name){
 const account=live.desktop.accounts[name],owners=clientOwners(name)
 const action=owners.length?clientButton('manage','管理',name):
  account?.identity?clientButton('use','绑定 Dot',name,'soft'):clientButton('signin','登录',name,'soft',!account)
 const remove=name==='default'||Object.values(live.desktop.settings.bindings).includes(name)?'':
  clientButton('remove',live.desktop.managedHomes.includes(name)?'删除':'移除',name,'remove-home')
 const info=[account?.identity,...owners.map(t=>t.name)].filter(Boolean).map(escapeText).join(' · ')
 return clientLine(guideBadge(0,icon('folder')),`<span class="truncate">${escapeText(name)}</span>${loginBadge(name)}`,
  `<small>${homePath(live.desktop.profiles[name])}</small>${info?`<small>${info}</small>`:''}`,action+remove)
}
function homeLibrary(names){
 const group=(label,items)=>items.length?`<div><h2 class="client-label">${label} · ${items.length}</h2>
  <div class="paper">${items.map(libraryRow).join('')}</div></div>`:''
 return group('未绑定',names.filter(n=>!clientOwners(n).length))+group('使用中',names.filter(n=>clientOwners(n).length))+
  clientHint('可以先为多个账号创建配置，逐个登录后再分配给 Dot。')
}
function canStart(target,name){
 const d=live.desktop
 return target?.enabled!==false&&d.profiles[name]&&!d.running.includes(name)&&!d.uncertain
}
function webBinding(link){
 const health=webHealth(link),{repo}=link,report=live.browser.reports[repo]
 const profile=profileOf(link)
 const time=report?new Date(report.checked).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):''
 const action=health.repair?'':health.kind==='login'?guideButton('show','去登录'+icon('up'),'insight-action soft',repo):
  health.kind==='permission'?guideButton('settings','站点权限','insight-action soft',repo):
  fleetButton('checkWeb',health.checking?'检查中…':health.ready?'复查':'重新检查',repo,'soft',health.checking)
 const status=health.ready?'received':health.checking?'muted':'warning'
 return `<div class="client-line web-binding"><div class="grow">
  <strong>Chrome · ${escapeText(profile?.name||link.profileName)} · ${escapeText(link.profile)}</strong>
  <small class="${status}">${escapeText(health.label)}${time?' · '+time:''}</small></div>${action}</div>`
}
function bindingRow(target){
 const d=live.desktop,{repo,enabled}=target,name=d.settings.bindings[repo],path=d.profiles[name]
 const link=enabled!==false&&linkFor(repo)
 const running=d.running.includes(name)
 const status=!name?'待绑定':!path?'配置已移除':d.starting.includes(name)?'启动中':running?
  (d.hidden.includes(name)?'运行中 · 已隐藏':'运行中'):d.uncertain?'进程待核实':d.failures[name]||'未运行'
 const change=clientButton('replace',name?'更换':'配置客户端',repo,name?'soft':'primary',!!d.starting.length)
 return `<div class="binding-row">
  ${dotLine(target,`<small class="${running?'received':'warning'}">${status}${enabled===false?' · 已暂停新单':''}</small>`)}
  <div class="client-line"><div class="grow">${name?`<strong>${escapeText(name)}${path?loginBadge(name):''}</strong>
   <small>${path?homePath(path):'找不到原配置，请重新选择'}</small>`:'<small>选择或新建一份本机配置</small>'}</div>${change}</div>
  ${link?webBinding(link):''}
  <div class="insight-meta">${originalDot(repo)}<span class="grow"></span>
  ${name?clientButton('unbind','解除绑定',repo,'subtle',!!d.starting.length):''}
  ${canStart(target,name)?fleetButton('start',link?'补开此账号':'启动客户端',repo,'soft',!!d.starting.length||!!(link&&webHealth(link).checking)):''}</div></div>`
}
function clientBindings(targets){
 const links=targets.filter(t=>t.enabled!==false).map(t=>linkFor(t.repo)).filter(Boolean)
 const checking=links.some(link=>webHealth(link).checking)
 return `<div class="insight-meta"><h2 class="grow">参与派单</h2>${fleetHeader()}</div>
 ${live.desktop.uncertain?'<p class="warning">有运行中的客户端无法识别，请核对配置。</p>':''}
 ${links.length&&live.browser.launcherPaused?clientHint('Chrome 自动唤起仍暂停，手动补开只对本次生效。'):''}
 ${targets.length?`<div class="paper">${targets.map(bindingRow).join('')}</div>`:clientHint('请先在账号设置里添加派单仓库。')}
 ${links.length?fleetButton('checkWeb',icon('refresh')+(checking?'正在检查网页…':'重新检查全部网页'),'','soft',checking):''}
 ${clientHint('运行状态只表示客户端进程已启动。请在 Dot 原会话核对 Mac 连接。')}`
}

function renderClients(){
 finishClientOperation()
 const d=live.desktop,targets=live.browser.targets,names=clientNames()
 const count=targets.filter(t=>d.profiles[d.settings.bindings[t.repo]]).length
 const error=live.browser.error||d.error
 const tabs=clientTabs('tab',clientTab,[['homes','本机配置 · '+names.length],['bindings','Dot 绑定 · '+count+'/'+targets.length]])
 const top=document.querySelector(`.client-page[data-tab="${clientTab}"]`)?.scrollTop||0
 const sheetTop=document.querySelector(`.client-sheet[data-view="${clientSheet?.view}"] .sheet-content`)?.scrollTop||0
 $('panel').innerHTML=`<div class="client-view"><div ${clientSheet?'inert':''}>
  <div class="guide-nav">${fleetButton('back',icon('back')+(fleetParent?'设置':'返回'))}<h1>客户端</h1>${clientButton('new',icon('plus')+'新建配置')}</div>
  <div class="insight-page client-page" data-tab="${clientTab}">
   ${tabs}${error?`<p class="warning">${escapeText(error)}</p>`:''}
   ${clientTab==='homes'?homeLibrary(names):clientBindings(targets)}
   ${fleetButton('refresh',icon('refresh')+'刷新')}
  </div></div>${clientSheet?clientDialog():''}</div>`
 document.querySelector('.client-page').scrollTop=top
 if(clientSheet)document.querySelector('.sheet-content').scrollTop=sheetTop
 send('resize',Math.ceil($('panel').getBoundingClientRect().height))
}

const newHomePath=name=>'~/'+live.desktop.homePrefix+name.trim()
function homeIssue(){
 const {name,path,mode}=clientSheet,value=name.trim()
 if(!value)return '请输入配置名称。'
 if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value))return '以字母或数字开头，可使用点、短横线和下划线。'
 if(Object.hasOwn(live.desktop.profiles,value))return '配置已存在，请从「已有配置」中选择。'
 if(mode==='attach'&&!/^~?\/.+/.test(path.trim()))return '请输入完整目录或以 ~/ 开头的路径。'
 return ''
}
function sharingHelp(source){
 if(!source)return '<small>独立配置有自己的设置、指令、规则和插件。登录和会话始终独立。</small>'
 const entries=live.desktop.shareable[source]||[]
 if(!entries.length)return `<small>「${escapeText(source)}」中没有可共享的文件，将创建独立配置。</small>`
 return `<div class="sharing-help">
  <small>和「${escapeText(source)}」共用以下设置、指令、规则或插件。任一方修改，双方都会生效。</small>
  <div>${entries.map(entry=>`<code>${escapeText(entry)}</code>`).join('')}</div>
  <small>只链接创建时已有的项目。登录、会话和桌面数据各自独立。</small>
 </div>`
}
function addHomeForm(){
 const {mode,path,name,repo,source,pending}=clientSheet
 const tabs=clientTabs('mode',mode==='create'?'create':'existing',[['create','新建配置'],['existing','已有配置']])
 const names=clientNames(),create=mode==='create'
 const target=clientTarget(repo)
 const head=(target?`<small>为「${escapeText(target.name)}」选择配置</small>`:'')+tabs
 if(mode==='existing')return head+`<div class="paper">${names.map(n=>
  `<button class="client-choice" data-client="use" data-value="${escapeText(n)}">${homeLine(n,icon('right'),loginBadge(n))}</button>`).join('')}</div>
  ${clientButton('mode',icon('plus')+'添加已有目录','attach','soft wide')}`
 const issue=homeIssue()
 return head+`<form class="home-form">
 <div class="paper"><div class="client-field">
 <label for="home-name">配置名称</label><input id="home-name" data-home-field="name" autocomplete="off" spellcheck="false" placeholder="例如 design" value="${escapeText(name)}">
 ${create?`<div class="client-path">${icon('folder')}<code id="home-location">${escapeText(newHomePath(name))}</code></div>`:
  `<label for="home-path">已有 CODEX_HOME</label><input id="home-path" data-home-field="path" spellcheck="false" autocomplete="off" placeholder="~/已有目录或完整路径" value="${escapeText(path)}">`}
 <small class="warning" id="home-issue" role="status">${name?issue:''}</small></div>
 ${create?`<div class="client-line"><label class="grow" for="home-source">配置来源</label><select id="home-source" data-home-field="source">
 <option value="">独立配置</option>${names.map(n=>`<option value="${escapeText(n)}" ${source===n?'selected':''}>与 ${escapeText(n)} 共享</option>`).join('')}</select></div>`:''}</div>
 ${create?`<div id="home-sharing">${sharingHelp(source)}</div>`:'<small>直接使用这个目录，保留原有文件。</small>'}
 <button class="insight-action primary wide" ${pending||issue?'disabled':''}>${pending?'正在保存…':create?'创建配置':'使用这个目录'}</button></form>`
}

function loginView(){
 const {name,pending,reauth}=clientSheet,account=live.desktop.accounts[name]
 const card=`<div class="paper">${homeLine(name)}${account?.identity?accountLine(name):''}</div>`
 if(pending)return card+`<h2>正在等待浏览器授权…</h2>${clientHint('完成后重新打开 DotCrew，继续核对账号和绑定。')}
  ${clientButton('cancelLogin','取消登录','','soft wide')}`
 if(!account)return card+'<small>正在检查登录状态…</small>'
 const reuse=account.identity&&!reauth
 return card+`${account.error?`<p class="warning">${escapeText(account.error)}</p>`:''}
 ${clientOwners(name).length?clientHint('重新登录会影响所有使用此配置的 Dot。'):''}
 ${reuse?clientButton('use','继续使用此账号',name,'primary wide')+clientButton('reauth','换账号'):
 clientButton('login','用 ChatGPT 登录 '+icon('up'),'','primary wide')}
 ${clientHint('登录仅用于此配置。启动客户端后，请再核对桌面账号。')}`
}
function manageView(){
 const {name}=clientSheet,account=live.desktop.accounts[name]
 return `<div class="paper">${homeLine(name)}${accountLine(name,clientButton('reauth',account?.identity?'重新登录':'登录'))}</div>
 <div class="paper">${clientOwners(name).map(t=>dotLine(t,clientButton('replace','更换配置',t.repo,'soft'))).join('')}</div>
 ${clientHint('重新登录会影响所有使用此配置的 Dot。')}
 ${clientButton('use','绑定其他 Dot',name,'primary wide',clientOwners(name).length===live.browser.targets.length)}`
}
function chooseDot(){
 const {name}=clientSheet,targets=live.browser.targets
 return clientLine(guideBadge(2,icon('tick')),escapeText(name),`<small>${escapeText(live.desktop.accounts[name]?.identity)} · 已登录</small>`)+
  (targets.length?`<div class="paper">${targets.map(t=>`<button class="client-choice" data-client="choose" data-value="${escapeText(t.repo)}"
  ${live.desktop.settings.bindings[t.repo]===name?'disabled':''}>${dotLine(t,icon('right'),true)}</button>`).join('')}</div>`:
  clientHint('配置已保存。请先在账号设置中添加派单仓库。'))
}
function confirmBinding(){
 const {name,repo,previous,view,pending}=clientSheet,target=clientTarget(repo)
 if(!target)return '<p class="warning">找不到这个 Dot，请取消后重新选择。</p>'
 const unbind=view==='unbind'
 const notes=[]
 if(unbind)notes.push('解除后将不再为此 Dot 补开客户端。原配置、会话和已打开的窗口都会保留。')
 else{
  if(previous===name)notes.push('已绑定这份配置。')
  else if(previous)notes.push('确认后将替换 '+escapeText(previous)+'，原配置和会话会保留。')
  const owners=clientOwners(name).filter(t=>t.repo!==repo)
  if(owners.length)notes.push('将与'+owners.map(t=>'「'+escapeText(t.name)+'」').join('、')+'共用同一个客户端和账号。')
 }
 return `<div class="paper transfer">${homeLine(name)}
 ${unbind?'':accountLine(name,clientButton('reauth','换账号'))}
 ${dotLine(target,unbind?'':clientButton('target','更换 Dot'),true)}</div>
 <small>${notes.join('')||'确认后，该 Dot 会使用这份配置启动客户端。'}</small>
 ${clientButton('confirm',pending?'正在确认…':unbind?'确认解除绑定':'绑定到「'+escapeText(target.name)+'」','','primary wide',
  !!pending||!!live.desktop.starting.length||!unbind&&(previous===name||!live.desktop.accounts[name]?.identity))}`
}
function boundView(){
 const {name,repo}=clientSheet,target=clientTarget(repo)
 const start=canStart(target,name)
 return `<div class="client-done">${guideBadge(2,icon('tick'))}<h2>已绑定到「${escapeText(target?.name||repo)}」</h2>
 <small>${live.desktop.running.includes(name)?'客户端已在运行。':start?'可立即启动，也可以稍后在队列页补开。':'请在「Dot 绑定」查看运行状态。'}</small></div>
 <div class="paper">${homeLine(name)}${accountLine(name)}</div>
 ${start?clientButton('launch','启动客户端','','primary wide'):''}
 ${clientButton('dismiss',start?'稍后启动':'完成','',start?'':'primary wide')}`
}
function removeHomeView(){
 const {name,trash,pending}=clientSheet,d=live.desktop
 const busy=d.running.includes(name)||d.starting.includes(name)
 const note=trash?'整个配置目录将移到废纸篓，包括其中的登录信息、会话和桌面数据。共享的源文件会保留。':
  '仅从 DotCrew 的本机配置列表移除。原目录、登录信息和会话都会保留。'
 return `<div class="paper">${homeLine(name)}</div><small>${note}</small>
  ${busy?'<p class="warning">请先退出使用此配置的客户端。</p>':''}
  ${clientButton('confirmRemove',pending?'正在处理…':trash?'移到废纸篓':'确认移除','','wide destructive',busy||!!pending)}`
}
function clientDialog(){
 const {view,issue,pending}=clientSheet
 const [title,cancel,body]={
  add:['添加配置','取消',addHomeForm],login:['登录 Codex','稍后登录',loginView],manage:['管理配置','关闭',manageView],
  target:['选择要绑定的 Dot','稍后绑定',chooseDot],bind:['绑定 Dot','取消',confirmBinding],
  remove:[clientSheet.trash?'删除配置？':'移除配置？','取消',removeHomeView],
  unbind:['解除绑定','取消',confirmBinding],done:['绑定完成','',boundView]
 }[view]
 return `<div class="client-layer"><div class="client-sheet" data-view="${view}" role="dialog" aria-modal="true" aria-label="${title}">
 ${cancel?`<div class="guide-nav">${clientButton('dismiss',cancel,'','',!!pending)}<h1>${title}</h1><span></span></div>`:''}
 <div class="sheet-content"><div class="sheet-body" ${pending&&view!=='login'?'inert':''}>
 ${issue?`<p class="warning" role="alert">${escapeText(issue)}</p>`:''}${body()}</div></div></div></div>`
}

function dismissClient(){
 if(!clientSheet?.pending)clientSheet=null
}
function selectClient(name,repo='',manage=false){
 const signedIn=!!live.desktop.accounts[name]?.identity
 const view=!signedIn?'login':repo?'bind':manage&&clientOwners(name).length?'manage':'target'
 clientSheet={name,repo,view,previous:live.desktop.settings.bindings[repo]||''}
}
function submitClient(action,values){
 const id=String(++clientSequence)
 clientSheet.pending={id,action}
 clientSheet.issue=''
 send('desktop',{action,id,...values})
}
function finishClientOperation(){
 const s=clientSheet,d=live.desktop
 if(!s?.pending||s.pending.id!==d.completed)return
 const {action}=s.pending
 s.pending=null
 if(d.issue){
  s.issue=d.issue
  if(action==='bind'&&s.view==='bind'&&!d.accounts[s.name]?.identity)s.view='login'
  return
 }
 if(action==='trash'||action==='forget')clientSheet=null
 else if(action==='bind'){
  clientTab='bindings'
  clientSheet=s.view==='unbind'?null:{view:'done',repo:s.repo,name:s.name}
 }else selectClient(s.name,s.repo,true)
}
function clientAction(action,value){
 const s=clientSheet
 if(action==='cancelLogin')return send('desktop',{action})
 if(s?.pending)return
 switch(action){
 case 'tab':clientTab=value;break
 case 'dismiss':dismissClient();break
 case 'new':case 'replace':
  clientSheet={view:'add',mode:value?'existing':'create',repo:value,name:'',path:'',source:''}
  break
 case 'mode':s.mode=value;s.issue='';break
 case 'signin':clientSheet={view:'login',name:value};break
 case 'manage':clientSheet={view:'manage',name:value};break
 case 'remove':
  clientSheet={view:'remove',name:value,path:live.desktop.profiles[value],trash:live.desktop.managedHomes.includes(value)}
  break
 case 'confirmRemove':
  submitClient(s.trash?'trash':'forget',{value:s.name,path:s.path})
  break
 case 'use':selectClient(value,s?.repo,s?.view==='add');break
 case 'reauth':clientSheet={view:'login',name:s.name,repo:s.repo,reauth:true};break
 case 'login':submitClient('login',{value:s.name});break
 case 'target':selectClient(s.name);break
 case 'choose':selectClient(s.name,value);break
 case 'unbind':{
  const name=live.desktop.settings.bindings[value]
  clientSheet={view:'unbind',repo:value,name,previous:name}
  break
 }
 case 'confirm':
  submitClient('bind',{repo:s.repo,previous:s.previous,value:s.view==='unbind'?'':s.name,
   identity:live.desktop.accounts[s.name]?.identity||''})
  break
 case 'launch':
  send('desktop',{action:'start',repo:s.repo})
  dismissClient()
  break
 }
}
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-client]')
 if(!button)return
 document.activeElement?.blur()
 const {client,value}=button.dataset
 clientAction(client,value)
 render()
 if(clientSheet?.view==='add'&&!clientSheet.pending)$('home-name')?.focus()
})
document.addEventListener('input',e=>{
 const field=e.target.dataset.homeField
 if(!field||field==='source')return
 clientSheet[field]=e.target.value
 if($('home-location'))$('home-location').textContent=newHomePath(clientSheet.name)
 const issue=homeIssue()
 $('home-issue').textContent=issue
 document.querySelector('.home-form .primary').disabled=!!issue
})
document.addEventListener('change',e=>{
 if(e.target.dataset.homeField!=='source')return
 clientSheet.source=e.target.value
 $('home-sharing').innerHTML=sharingHelp(clientSheet.source)
})
document.addEventListener('submit',e=>{
 if(!e.target.matches('.home-form'))return
 e.preventDefault()
 if(clientSheet.pending||homeIssue())return
 document.activeElement?.blur()
 const {mode,name,path,source}=clientSheet
 clientSheet.name=name.trim()
 submitClient(mode,{value:name.trim(),...(mode==='attach'?{path:path.trim()}:source?{source}:{})})
 render()
})
