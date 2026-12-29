// 跨账号视图只用本次快照。检查派单时才向原会话发起只读查询。
let attentionOpen=false,detailPage='',diagnosis=null,expandedSession,groupTop=0,todayOnly=false
const inspectable=()=>live.accounts.flatMap(dot=>allTickets(dot).filter(job=>job.task).map(job=>({job,dot})))
const byTicket=url=>inspectable().find(entry=>entry.job.url===url)
const insightAction=(action,text,symbol,url='',style='')=>`<button class="insight-action ${style}" data-insight="${action}" data-url="${escapeText(url)}">${icon(symbol)}${text}</button>`

function durationText(ms){
 const seconds=Math.round(ms/1000)
 if(seconds<60)return seconds+' 秒'
 if(seconds<3600)return Math.floor(seconds/60)+' 分钟'
 const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60)
 return hours+' 小时'+(minutes?' '+minutes+' 分':'')
}
function elapsed(stamp){
 const age=Date.now()-Date.parse(stamp)
 return age>=0?durationText(age):''
}

function webPending(report){
 if(report?.kind!=='ready')return ''
 const labels=[]
 if(report.approvals>0)labels.push('待审批 '+report.approvals)
 if(report.questions>0)labels.push('待回答 '+report.questions)
 if(!labels.length&&report.attention)labels.push('等待确认')
 return labels.join(' · ')
}

function attentionItems(){
 const blocked=[],slow=[],late=[],web=[]
 for(const {job,dot} of inspectable()){
  if(dot.error)continue
  if(job.status==='exited')blocked.push({dot,job,kind:'exited'})
  if(dot.longRuns?.includes(job.url)&&!dot.mutedRuns?.includes(job.url))slow.push({dot,job,kind:'slow'})
  if(dot.overdue?.includes(job.url))late.push({dot,job,kind:'overdue'})
 }
 if(live.desktop)web.push(...inboxEntries())
 else for(const link of live.browser?.links??[]){
  const report=live.browser.reports[link.repo]
  const label=webPending(report)
  if(label&&profileOf(link))web.push({kind:'web',link,report,label})
 }
 return [...blocked,...web,...late,...slow]
}

function accountAlerts(dot){
 const text=live.desktop?fleetAlert(dot):webPending(live.browser?.reports[dot.repo])
 const count=dot.error?0:allTickets(dot).filter(j=>j.status==='exited').length
 const slow=dot.error?0:(dot.longRuns?.length??0)-(dot.mutedRuns?.length??0)
 const parts=[]
 if(count)parts.push(`<span class="exited" data-filter="exited">未回执 ${count}</span>`)
 if(text)parts.push(`<span class="warning" ${text==='检查客户端'?'data-fleet="clients"':'data-web="'+escapeText(dot.repo)+'"'}>${text}</span>`)
 if(slow)parts.push(`<span class="warning" data-filter="running">长时运行 ${slow}</span>`)
 return parts.length?`<small class="account-alerts truncate" title="${escapeText([count?'未回执 '+count:'',text,slow?'长时间运行 '+slow:''].filter(Boolean).join(' · '))}">${parts.join(' · ')}</small>`:''
}

function attentionTab(count){
 return `<button class="attention-tab ${count?'':'quiet'}" data-insight="attention" aria-pressed="${attentionOpen}">${icon('bell')}${count?'需要关注<b>'+count+'</b>':'收件箱'}</button>`
}

function longRunAction(dot,job){
 if(dot.error||!dot.longRuns?.includes(job.url))return ''
 const muted=dot.mutedRuns?.includes(job.url)
 return insightAction('long',muted?'恢复提醒':'我知道了',muted?'undo':'tick',job.url)
}

function webCard({link,report,label}){
 const name=linkedName(link)
 const checked=new Date(report.checked).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
 return `<article class="attention-card">
  <div class="insight-meta"><b class="running">${icon('window')}${label}</b><small>${checked} 检查</small></div>
  <h2>${escapeText(name)}</h2><small>Chrome · ${escapeText(profileOf(link).name)} · ${escapeText(link.profile)}</small>
  <div class="insight-actions">${guideButton('show',icon('up')+'打开 Dot','insight-action soft',link.repo)}</div></article>`
}

function alertCard(entry){
 if(entry.kind==='inbox')return inboxCard(entry)
 if(entry.kind==='web')return webCard(entry)
 const {dot,job,kind}=entry
 const label={exited:'已完成未回执',slow:'长时间运行',overdue:'接单超时'}[kind]
 const time=kind==='slow'?elapsed(job.startedAt):kind==='exited'&&job.exitedAt?elapsed(job.exitedAt)+'前':dateFormat.format(new Date(job.created))
 const extra=kind==='slow'?longRunAction(dot,job):kind==='overdue'?insightAction('overdue','查看派单','right',job.url):sessionLink(job,live.desktop?'原 Codex':'原会话')
 return `<article class="attention-card">
  <div class="insight-meta"><b class="${kind==='exited'?'exited':'warning'}">${icon(kind==='slow'?'clock':kind)}${label}</b><small>${time}</small></div>
  <h2><a href="${escapeText(job.url)}" title="${escapeText(job.title)}">${escapeText(job.title)}</a></h2>
  <small>${escapeText(dot.name)} · PR #${job.pr}${job.stopURL?' · 已请求停止':''}</small>
  <div class="insight-actions">${job.session?insightAction('diagnose',kind==='exited'?'检查回执':'检查状态','search',job.url,'soft'):''}${extra}${live.desktop?originalDot(dot.repo):''}</div>
 </article>`
}

function incomplete(){
 return live.accounts.some(dot=>dot.error||dot.pending)?'<p class="partial warning">部分账号数据不全，请刷新后核对。</p>':''
}

function attentionPanel(alerts){
 return `<div class="paper recent">
 <div class="list-head"><h2>全部账号 · ${alerts.length} 项</h2>${live.desktop?historyToggle():''}</div>
 <div class="attention-list">${incomplete()}${live.browser?.error?'<p class="partial warning">'+escapeText(live.browser.error)+'</p>':''}
 ${(live.desktop&&showHistory?inboxEntries(true):alerts).map(alertCard).join('')||'<div class="message">暂无事项</div>'}</div></div>`
}

function openDiagnosis(url){
 const found=byTicket(url)
 if(!found?.job.session)return
 diagnosis={url,...found,back:detailPage==='sessions'?'sessions':diagnosis?.back??'',result:null}
 detailPage='diagnosis'
 render()
 send('diagnose',url)
}
window.diagnosisResult=(url,result)=>{
 if(diagnosis?.url!==url)return
 diagnosis.result=result
 if(detailPage==='diagnosis')render()
}

function checkRow(symbol,tone,title,body){
 return `<div class="check-row">${icon(symbol,tone)}<div class="grow"><h2>${title}</h2><small>${escapeText(body)}</small></div></div>`
}

function evidenceRows(result){
 if(!result)return checkRow('clock','running','正在检查…','先核对 GitHub 原单，再查询原会话。')
 if(!result.github)return checkRow('info','warning','无法核实原单','请检查 GitHub 登录、网络、原 PR 和会话。未查询本机消息。')
 const label=result.github==='waiting'?'未见启动或结束标记':labels[result.github]
 const rows=[checkRow('received','received','GitHub 原单已核对','账号、派单 ID、控制 PR 和会话匹配。'),
  checkRow(result.github,result.github,label,result.github==='running'?'已标记启动，无法从本机确认执行者的实时进度。':'仅反映原评论上的状态标记。')]
 if(result.pending==null){
  rows.push(checkRow('info','warning','队列和历史暂时无法核实','请检查 Codex CLI 和原会话是否可用。'))
 }else{
  const total=result.pending+result.history
  const conflict=total>1||(total===1&&!result.linked)
  for(const [name,n] of [['原会话队列',result.pending],['会话历史',result.history]]){
   rows.push(checkRow(n&&!conflict?'received':'info',n?(conflict?'warning':'received'):'muted',name,
    n?n+' 条同 ID 消息'+(conflict?'，请核对原会话。':'，原派单链接一致。'):'未找到本轮消息。'))
  }
  if(conflict)rows.push(checkRow('exited','exited','记录待核实','发现重复记录或原单链接不匹配，请勿重复发送。'))
  if(!total&&result.github==='received')rows.push(checkRow('info','warning','记录不一致','GitHub 已标记收件，原会话暂未查到。请先核对，不要重复发送。'))
 }
 return rows.join('')
}

function diagnosisPage(){
 const {url,job,dot,result}=diagnosis
 const current=byTicket(url)
 return `<h1>${escapeText(job.title)}</h1><p class="insight-caption">${escapeText(dot.name)} · PR #${job.pr} · ${dateFormat.format(new Date(job.created))}</p>
 <div class="paper checks">${evidenceRows(result)}</div>
 <div class="insight-actions"><a class="insight-action soft" href="${escapeText(url)}">${icon('up')}原派单</a>${sessionLink(job,'原会话')}
 ${result&&current?insightAction('diagnose','重新检查','refresh',url,'soft'):''}
 ${current?longRunAction(current.dot,current.job):''}</div>
 <p class="insight-caption">仅核对消息 ID 和原单链接。检查不会发送回执或更改派单状态。</p>`
}

function sessionRows(){
 const groups=new Map()
 const jobs=inspectable().filter(({dot,job})=>!dot.error&&job.session)
 jobs.sort((a,b)=>b.job.created.localeCompare(a.job.created))
 for(const record of jobs){
  const session=record.job.session
  if(!groups.has(session))groups.set(session,[])
  groups.get(session).push({...record,status:ticketStatus(record.dot,record.job)})
 }
 return groups
}

function sessionCard(session,rows){
 const job=rows[0].job
 const count=rows.filter(row=>row.job.status==='received').length
 const open=expandedSession===session
 const title=job.sessionName||job.title
 const progress=rows.map(({status})=>`<i class="${status}"></i>`).join('')
 const tickets=open?rows.map(({job,dot,status})=>{
  const color=tones[live.accounts.indexOf(dot)%tones.length]
  return `<button class="session-row" data-insight="diagnose" data-url="${escapeText(job.url)}" title="${escapeText(job.title)}">
   ${icon(status,status)}<span class="grow truncate">${escapeText(job.title)}</span>
   <small class="truncate" style="color:var(--${color})">${escapeText(dot.name)}</small>
   <span class="tag ${status}">${labels[status]??'待核实'}</span>${icon('right','link')}</button>`
 }).join(''):''
 return `<div class="paper session-card">
 <button class="session-head" aria-expanded="${open}" data-insight="expand" data-url="${escapeText(session)}">
  ${icon(open?'down':'right','muted')}<div class="grow"><h2 class="truncate" title="${escapeText(title)}">${escapeText(title)}</h2>
  <div class="session-progress">${progress}</div></div><small>已回执 ${count}/${rows.length}</small></button>
 ${open?`<div class="session-rows">${tickets}</div><div class="insight-meta"><small>${rows.length} 条派单</small>${sessionLink(job,'返回 Codex')}</div>`:''}</div>`
}

function sessionsPage(){
 const groups=sessionRows()
 if(expandedSession===undefined)expandedSession=groups.keys().next().value
 return incomplete()+([...groups].map(([session,rows])=>sessionCard(session,rows)).join('')||'<div class="message">暂无可分组的派单</div>')
}

// 按本地自然日归入派单当日。缺标记的任务不进入耗时分母。
function statistics(accounts,days,now){
 const dates=Array.from({length:days},(_,i)=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-days+1+i))
 const rows=accounts.map(dot=>{
  const bins=dates.map(()=>0),starts=[],receipts=[]
  if(!dot.error)for(const job of allTickets(dot)){
   const created=Date.parse(job.created)
   if(!job.task||!(created>=dates[0]&&created<=now))continue
   const day=dates.findLastIndex(d=>created>=d)
   bins[day]++
   const start=Date.parse(job.startedAt)-created
   const receipt=Date.parse(job.receivedAt)-created
   if(start>=0)starts.push(start)
   if(receipt>=0)receipts.push(receipt)
  }
  return {dot,bins,starts,receipts}
 })
 const totals=dates.map((_,i)=>rows.reduce((sum,row)=>sum+row.bins[i],0))
 return {rows,dates,totals,starts:rows.flatMap(row=>row.starts),receipts:rows.flatMap(row=>row.receipts)}
}
function averageTime(values){
 if(!values.length)return '—'
 const ms=values.reduce((a,b)=>a+b,0)/values.length
 const seconds=Math.round(ms/1000)
 return seconds>=60&&seconds<3600&&seconds%60?Math.floor(seconds/60)+' 分 '+seconds%60+' 秒':durationText(ms)
}

function statsPage(){
 const {rows,dates,totals,starts,receipts}=statistics(live.accounts,todayOnly?1:live.statsDays,new Date())
 const peak=Math.max(1,...totals)
 const total=totals.reduce((a,b)=>a+b,0)
 const chart=dates.map((date,i)=>{
  const cells=rows.map(({bins},index)=>`<i style="height:${100*bins[i]/peak}%;background:var(--${tones[index%tones.length]})"></i>`).join('')
  return `<div title="${date.toLocaleDateString()} · ${totals[i]} 单"><b>${totals[i]}</b><div class="segments">${cells}</div><small>${date.getMonth()+1}/${date.getDate()}</small></div>`
 }).join('')
 const breakdown=rows.map(({dot,bins,receipts},i)=>`<div class="insight-meta">
 <span class="truncate" style="color:var(--${tones[i%tones.length]})">${escapeText(dot.name)}</span>
 <small>${dot.error?'数据不可用':bins.reduce((a,b)=>a+b,0)+' 单 · 平均回执 '+averageTime(receipts)}</small></div>`).join('')
 const delayed=starts.filter(ms=>ms>live.slowStartSeconds*1000).length
 const rate=starts.length?(100*delayed/starts.length).toFixed(1)+'%':'—'
 const metric=(label,value)=>`<div class="paper"><small>${label}</small><b>${value}</b></div>`
 return `${incomplete()}<div class="insight-meta"><h2>全部账号</h2><div class="period">
 <button aria-pressed="${!todayOnly}" data-insight="week">近 ${live.statsDays} 天</button>
 <button aria-pressed="${todayOnly}" data-insight="today">今天</button></div></div>
 <div class="metrics">${metric('派单总数',rows.some(r=>!r.dot.error)?total+' 单':'—')}${metric('平均接单',averageTime(starts))}${metric('平均回执',averageTime(receipts))}</div>
 <div class="paper stats-card"><div class="daily">${chart}</div>${breakdown}</div>
 <div class="insight-meta"><h2>派单后超过 ${live.slowStartSeconds/60} 分钟启动（含排队）</h2><b class="warning">${rate}</b></div>
 <p class="insight-caption">仅统计开放控制 PR 中有派单 ID 的任务。接单和回执耗时从派单算到对应表情的标记时间，有效样本分别为 ${starts.length} 单和 ${receipts.length} 单。</p>`
}

function renderDetail(){
 const previous=document.querySelector('.insight-page')
 const top=previous?.dataset.page===detailPage?previous.scrollTop:detailPage==='sessions'?groupTop:0
 const [name,body]={sessions:['按会话查看',sessionsPage],stats:['派单统计',statsPage],diagnosis:['检查派单',diagnosisPage]}[detailPage]
 $('panel').innerHTML=`<div class="guide-nav">${insightAction('back','返回','back')}<h1>${name}</h1>
 ${detailPage==='diagnosis'?'<small>只读</small>':tool('refresh','refresh','刷新')}</div>
 <div class="insight-page" data-page="${detailPage}">${body()}</div>`
 document.querySelector('.insight-page').scrollTop=top
 send('resize',Math.ceil($('panel').getBoundingClientRect().height))
}
function backFromDetail(){
 detailPage=detailPage==='diagnosis'?diagnosis.back:''
 diagnosis=null
 render()
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-insight]')
 if(!button)return
 const {insight:action,url}=button.dataset
 if(action==='attention'){
  attentionOpen=!attentionOpen
  if(live.desktop)showHistory=false
  render()
  rememberPosition()
  return
 }
 if(action==='diagnose'){
  if(detailPage==='sessions')groupTop=document.querySelector('.insight-page').scrollTop
  return openDiagnosis(url)
 }
 if(action==='back')return backFromDetail()
 if(action==='overdue'||action==='long'){
  const found=byTicket(url)
  if(!found)return
  const {dot}=found
  if(action==='overdue')return selectAccount(live.accounts.indexOf(dot),'overdue')
  return send('reminders',{repo:dot.repo,urls:[url],value:!dot.mutedRuns?.includes(url),longRun:true})
 }
 if(action==='expand')expandedSession=expandedSession===url?null:url
 else if(action==='week'||action==='today')todayOnly=action==='today'
 else if(action==='sessions'||action==='stats'){detailPage=action;groupTop=0}
 render()
})
document.addEventListener('keydown',event=>{
 if(detailPage&&event.key==='Escape'){
  event.preventDefault()
  backFromDetail()
 }
})
