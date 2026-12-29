let guidePage = ''
let conflict = ''
let removing = ''
let showResult = false
const setupSteps = ['choose','profile','login','install','connect']
const accountIcon = '<svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2m3-14v6m-3-3h6"/></svg>'
const guideButton = (action, label, style='guide-link', key='') =>
 `<button class="${style}" data-guide="${action}" data-key="${escapeText(key)}">${label}</button>`
const guideText = (title, text) => `<div><h2>${title}</h2><p>${text}</p></div>`
const guideBadge = (i, text) => `<span class="guide-badge" style="--tone:var(--${tones[i%tones.length]})">${text}</span>`
const linkedName = link => live.browser.targets.find(d=>d.repo===link.repo)?.name??link.name
const profileOf = link => live.browser.profiles.find(p=>p.id===link.profile)

function guideEntry(){
 const b=live.browser
 if(!b)return ''
 const login=b.links.filter(l=>b.reports[l.repo]?.kind==='login'&&profileOf(l))
 const entry=guideButton('dispatch',accountIcon+'账号设置','guide-entry')
 if(login.length===1)return entry+guideButton('show',escapeText(linkedName(login[0]))+' · 去登录','guide-entry warning truncate',login[0].repo)
 if(login.length)return entry+guideButton('accounts',login.length+' 个需登录','guide-entry warning')
 return entry
}

function installHelp(p){
 if(p.issue==='wrongDirectory')return ['插件目录不匹配','请先停用这份资料里的旧版「Dot 网页审批提醒」，再加载 Finder 标出的文件夹。']
 if(p.issue==='disabled')return ['插件已停用','请在扩展管理页启用「Dot 网页审批提醒」，再点一次重新加载。']
 return ['尚未检测到插件','请在当前资料中加载 Finder 标出的整个 dot-approval-web 文件夹。']
}

function guideStatus(link,p,report){
 if(!p)return ['资料已移除','请重新选择 Chrome 个人资料','replace','重新选择']
 if(!p.installed)return [...installHelp(p),'reconnect','修复连接']
 if(report?.kind==='ready'){
  const time=new Date(report.checked).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
  if(report.approvals==null||report.questions==null)return ['已连接',time+' 检查 · 请在 Chrome 重新加载插件以显示待办数量','settings','账号与开关']
  return ['已连接',time+' 检查 · 自动允许 '+(report.autoAllow?'开':'关')+' · 自动选选项 '+(report.autoAnswer?'开':'关'),'settings','账号与开关']
 }
 if(report?.kind==='login')return ['需要登录','请在此资料的 Dot 标签里登录 ChatGPT','show','去登录 ↗']
 if(report?.kind==='loading')return ['正在加载','正在等 Dot 消息显示，稍后会自动复查','show','打开 Dot ↗']
 if(report?.kind==='permission')return ['缺少权限','在插件中允许访问 chatgpt.com，再点「立即检查」','settings','允许站点访问']
 if(!report)return ['待检查','插件暂未回应，请确认扩展已启用并重新连接','reconnect','重新连接']
 return ['待检查',report?.kind==='offline'?'网络已断开，恢复后会继续检查':'请检查插件是否启用，并打开唯一的 Dot 主对话','settings','重新检查']
}

function guideCard(link,i){
 const p=profileOf(link)
 const [label,reason,action,cta]=guideStatus(link,p,live.browser.reports[link.repo])
 const ok=label==='已连接'
 const used=link.repo.startsWith('web:')?'仅网页审批':link.repo
 const change=guideButton('replace','更换关联','guide-link minor',link.repo)
 const unlink=guideButton('unlink','解除','guide-link minor',link.repo)
 const removal=`<div style="padding:0 13px 12px"><p>仅移除关联和自动唤起，保留资料和登录。插件仍会在 Chrome 运行时工作。如需停止自动点击，请在插件中关闭两个开关。</p>
 ${guideButton('keep','保留关联')}${guideButton('remove','解除关联','guide-link danger',link.repo)}</div>`
 return `<div class="guide-card">
 <div class="guide-row">${guideBadge(i,icon(symbols[i%symbols.length]))}
 <div class="grow"><strong class="truncate">${escapeText(linkedName(link))} · ${escapeText(p?.name??link.profileName)}</strong>
 <small class="truncate">${escapeText(used)} · ${escapeText(link.profile)}</small></div>
 <span class="guide-step ${ok?'received':'warning'}">${icon(ok?'received':'info')}${label}</span></div>
 <p style="padding:0 13px 10px">${reason}</p>
 ${removing===link.repo?removal:`<div class="guide-actions">${guideButton(action,cta,'guide-link',link.repo)}
 <div class="grow">${action==='replace'?'':change}${unlink}</div></div>`}</div>`
}

function accountsPage(b){
 return guideText('网页审批','每份 Chrome 个人资料独立登录。点「账号与开关」查看 ChatGPT 身份，或在 Chrome 的拼图菜单中点「Dot 网页审批提醒」。')+
 (b.draft?guideButton('resume','继续设置 · '+escapeText(linkedName(b.draft)),'primary'):'')+
 (b.links.length?`<div class="paper">${b.links.map(guideCard).join('')}</div>`:'')+
 (!b.draft?guideButton('add','＋ 关联 Chrome 资料','primary'):'')+
 '<p>网页状态不影响 GitHub 派单和回执。</p>'
}

function choosePage(b){
 const rows=b.targets.map((dot,i)=>{
  const active=b.links.find(l=>l.repo===dot.repo)
  return guideButton(active?'accounts':'choose',guideBadge(i,icon(symbols[i%symbols.length]))+
   `<div class="grow"><strong class="truncate">${escapeText(dot.name)}</strong><small class="truncate">${escapeText(dot.repo)}</small></div>
   <small>${active?'已关联':'未关联'} ›</small>`,'guide-row',dot.repo)
 })
 rows.push(guideButton('choose',guideBadge(rows.length,'＋')+'<div class="grow"><strong>仅接入网页审批</strong><small>还没有派单仓库，也可以先接入 Chrome</small></div>›','guide-row'))
 return guideText('选择 Dot','每个 ChatGPT 账号使用一份 Chrome 个人资料。已有插件的资料可以直接连接。')+
  `<div class="paper">${rows.join('')}</div>${guideButton('dispatch','管理派单仓库')}`
}

function profilePage(b){
 const taken=b.links.find(l=>l.profile===conflict)
 if(taken){
  return guideText('更换关联？',`这份资料已关联「${escapeText(linkedName(taken))}」。新连接成功后将替换原关联。原资料的登录和自动点击设置会保留。`)+
   guideButton('confirm','更换关联','primary',conflict)+guideButton('stay','选择其他资料','secondary')
 }
 const rows=b.profiles.map((p,i)=>{
  const owner=b.links.find(l=>l.profile===p.id)
  const status=owner?linkedName(owner)+' · 已用':p.installed?'已装插件':'可用'
  return guideButton('select',guideBadge(i,escapeText([...p.name][0]||'P'))+
   `<div class="grow"><strong class="truncate">${escapeText(p.name)}</strong><small>${escapeText(p.id)}</small></div>
   <small class="truncate" style="max-width:46%">${escapeText(status)} ›</small>`,'guide-row',p.id)
 })
 return guideText('选择 Chrome 个人资料','每个账号选不同的资料。新建时可用 Dot 名称和颜色区分。')+
  `<div class="sketch"><i>头像</i>→<b>添加 Chrome 个人资料</b>→<b>不登录账号继续</b></div>
   <p>点 Chrome 右上角头像新建，无需 Google 账号。已有资料可直接选。</p>
   <div class="paper profile-list">${rows.join('')||'<p class="message">尚未读取到个人资料，请先打开 Chrome</p>'}</div>`+
   guideButton('chrome','打开 Chrome ↗','secondary')
}

function setupPage(b,d){
 if(d.step==='profile')return profilePage(b)
 const p=profileOf(d)
 if(!p)return guideText('找不到这份资料','请检查 Chrome 个人资料是否已移除。')+guideButton('backProfile','重新选择','primary')
 const warning='<p class="alert">插件默认自动允许审批、提交问题的第一项。点插件图标可分别关闭。</p>'
 if(d.step==='login'&&p.installed)return guideText('已找到网页审批插件','如果刚升级，请先在扩展管理页找到「Dot 网页审批提醒」，点一次重新加载。已有登录会保留。')+
  '<div class="sketch"><b>Dot 网页审批提醒</b>→<b class="outlined">↻ 重新加载</b></div>'+warning+
  guideButton('next','连接现有插件 ↗','primary')+guideButton('extensions','打开扩展管理页 ↗','secondary')+
  '<p>等待插件连接。连接后如需登录，可直接回到对应的 Dot 页面。</p>'
 if(d.step==='login')return guideText('登录 ChatGPT','用这个账号原来的方式登录，然后打开它的 Dot 主对话。已经打开就直接继续。')+
  '<div class="sketch"><b>ChatGPT</b>→<b>你的 Dot</b>→<b>主对话</b></div>'+
  guideButton('login','打开此资料登录 ↗','primary')+
  guideButton('next','已登录，下一步','secondary')+
  '<p>等待插件连接。回来后点菜单栏的小幽灵继续。</p>'
 if(d.step==='install'){
  if(p.installed)return guideText('已检测到插件','当前资料已启用正确目录的插件。')+warning+guideButton('pair','连接菜单栏 ↗','primary')
  const disabled=p.issue==='disabled'
  return guideText(...installHelp(p))+
  (disabled?'':'<div class="sketch"><b>开发者模式</b><i class="switch"></i>→<b class="outlined">加载已解压的扩展程序</b></div>')+warning+
  guideButton('extensions','打开扩展管理页 ↗','primary')+guideButton('finder','在 Finder 显示插件目录','secondary')+
  guideButton('pair','重新检测插件')
 }
 return guideText('允许插件连接菜单栏','在打开的页面点「允许连接菜单栏」，再按 Chrome 提示允许。完成后回到小幽灵查看结果。')+
  '<div class="sketch"><b>允许连接菜单栏</b>→<i>允许</i>→<b>已连接</b></div>'+
  '<p>连接后 Mac 会在登录桌面及 Chrome 退出后自动唤起已关联的资料。账号和聊天内容留在浏览器。</p>'+
  guideButton('pair','重新打开连接页 ↗','primary')+
  '<p>没看到按钮？在扩展管理页找到「Dot 网页审批提醒」，启用并点一次重新加载，再打开连接页。</p>'+
  guideButton('extensions','打开扩展管理页 ↗','secondary')
}

function renderGuide(){
 if(guidePage==='receipts'||guidePage==='reminders')return renderPreferences()
 if(guidePage==='display')return renderDisplay()
 if(guidePage==='editor')return renderEditor()
 const b=live.browser
 if(guidePage==='setup'&&!b.draft){guidePage='accounts';showResult=true}
 let d=guidePage==='setup'?b.draft:null
 if(d&&['login','connect'].includes(d.step)){
  const p=profileOf(d)
  if(p&&!p.installed&&(d.step==='connect'||p.issue!=='missing'))d={...d,step:'install'}
 }
 const step=setupSteps.indexOf(d?.step??guidePage)
 const heading=step<0?'设置':'关联 Chrome 资料'
 const progress=step<0?'':`<div class="guide-steps">${setupSteps.map((_,i)=>`<i class="${i<=step?'on':''}"></i>`).join('')}</div>`
 const dot=d?`<small class="eyebrow truncate">${escapeText(linkedName(d))}${d.profile?'  /  '+escapeText(d.profileName)+' · '+escapeText(d.profile):''}</small>`:''
 const back=step<0?'queue':step===0?'accounts':step===1?'backChoose':'backProfile'
 const warning=b.launcherError?'<p class="alert">自动唤起未开启。请确认项目目录仍可用。</p>'+guideButton('retry','重试开启'):''
 const body=d?setupPage(b,d):step>=0?choosePage(b):
  settingsTabs()+(guidePage==='dispatch'?dispatchPage(b):accountsPage(b))
 const previous=document.querySelector('.guide')
 const top=previous?.dataset.page===(d?.step??guidePage)?previous.scrollTop:0
 $('panel').innerHTML=`<div class="guide-nav">${guideButton(back,step<0?'‹ 队列':'‹ 返回','guide-back')}
 <h1>${heading}</h1><small>${step<0?'':(step+1)+' / 5'}</small></div>
 <div class="guide">${progress}${dot}${warning}${b.error?'<p class="alert">'+escapeText(b.error)+'</p>':''}${body}
 ${d?guideButton('cancel','取消设置','guide-link minor'):''}</div>`
 document.querySelector('.guide').dataset.page=d?.step??guidePage
 document.querySelector('.guide').scrollTop=top
 send('resize',Math.ceil($('panel').getBoundingClientRect().height))
}

document.addEventListener('click',e=>{
 const button=e.target.closest('[data-guide]')
 if(!button)return
 const {guide:a,key}=button.dataset
 savedMessage=''
 const b=live.browser
 const sendAction=(action,repo=key,profile='')=>send('browser',{action,repo,profile})
 showResult=false
 removing=''
 if(a==='queue')guidePage=''
 else if(a==='receipts'||a==='reminders')return openPreferences(a)
 else if(a==='dispatch'||a==='display')guidePage=a
 else if(a==='add')guidePage='choose'
 else if(a==='accounts')guidePage='accounts'
 else if(a==='resume')guidePage='setup'
 else if(a==='unlink')removing=key
 else if(a==='stay')conflict=''
 else if(a==='reconnect'){
  guidePage='setup'
  return sendAction('reconnect')
 }else if(a==='choose'||a==='replace'||a==='backProfile'){
  guidePage='setup'
  conflict=''
  const repo=a==='backProfile'?b.draft.repo:key
  return sendAction('choose',repo.startsWith('web:')?'':repo)
 }else if(a==='select'||a==='confirm'){
  const owner=b.links.find(l=>l.profile===key)
  if(a==='select'&&owner&&(owner.repo===b.draft.repo||!b.draft.repo)){
   guidePage='accounts'
   return sendAction('cancel')
  }
  if(a==='select'&&owner)conflict=key
  else {conflict='';return sendAction('select','',key)}
 }else if(a==='backChoose'||a==='cancel'){
  guidePage=a==='cancel'?'accounts':'choose'
  return sendAction('cancel')
 }else if(a!=='keep')return sendAction(a)
 render()
})
