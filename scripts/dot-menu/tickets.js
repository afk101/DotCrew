// 只对点击时看到的原评论生效。批量操作和撤销都不能包含后来出现的提醒。
let ticketUndo,noticeTimer

const allTickets=dot=>dot.items.concat(dot.olderItems??[])
const ticketByURL=(dot,url)=>allTickets(dot).find(j=>j.url===url)

// 快照中的 acknowledged 只含当前待接单的确认。显示时单列，撤回和名额估算仍用原状态。
const waitingCount=dot=>dot.waiting-(dot.acknowledged?.length??0)
const ticketStatus=(dot,job)=>job.status==='waiting'&&dot.acknowledged?.includes(job.url)?'acknowledged':job.status

function closeTicketMenu(){
 document.querySelector('.ticket-menu')?.remove()
}

function showTicketMenu(anchor,job,dot){
 const item=(action,symbol,label)=>`<button data-ticket-act="${action}">${icon(symbol)}${label}</button>`
 const ack=dot.error?'':dot.overdue?.includes(job.url)?item('ack','tick','我知道了，保留派单'):
  dot.acknowledged?.includes(job.url)?item('restore','undo','恢复提醒'):''
 const editable=!dot.error&&job.session&&job.task
 const busy=live.updatingTickets?.includes(job.url)
 const canWithdraw=editable&&['waiting','queued'].includes(job.status)
 const stop=job.stopURL?`<a href="${escapeText(job.stopURL)}">${icon('up')}查看停止请求</a>`:
  canWithdraw&&!busy?item('withdraw','stop','撤回派单…'):''
 const mark=busy?'<button disabled>正在更新派单…</button>':
  editable&&job.status==='running'?item('mark-received','received','标记为已回执'):''
 const menu=document.createElement('div')
 menu.className='ticket-menu'
 menu.dataset.ticket=job.url
 menu.innerHTML=`<p>${escapeText(job.title)}</p>${mark}${ack}${stop}${mark||ack||stop?'<hr>':''}
  ${job.task&&job.session?item('diagnose','search','检查状态'):''}
  ${longRunAction(dot,job)}
  ${sessionLink(job,'打开原 Codex 会话')}
  <a href="${escapeText(job.url)}">${icon('up')}打开 GitHub 派单</a><hr>
  ${item('url','chain','复制派单链接')}${job.session?item('session','thread','复制会话链接'):''}
  ${item('title','copy','复制完整标题')}`
 $('panel').append(menu)
 const rect=anchor.getBoundingClientRect()
 menu.style.right=Math.max(8,innerWidth-rect.right)+'px'
 menu.style.top=Math.min(innerHeight-menu.offsetHeight-8,rect.bottom+3)+'px'
 menu.querySelector('button:not(:disabled),a').focus({preventScroll:true})
}

function confirmWithdrawal(dot,job){
 const dialog=document.createElement('dialog')
 dialog.className='withdraw-dialog'
 dialog.setAttribute('aria-labelledby','withdraw-title')
 dialog.innerHTML=`<form method="dialog">
  <h2 id="withdraw-title">撤回这条派单？</h2>
  <small>${escapeText(dot.name)} · PR #${job.pr} · ${dateFormat.format(new Date(job.created))}</small>
  <p>${escapeText(job.title)}</p>
  <div>将向原 GitHub PR 发送停止请求。若 Dot 刚刚接单，本轮执行也可能停止。结果会发回原 Codex 会话。</div>
  <footer><button value="cancel" autofocus>取消</button><button value="withdraw">确认撤回</button></footer>
 </form>`
 dialog.onclose=()=>{
  dialog.remove()
  if(dialog.returnValue==='withdraw'){
   ticketNotice('正在核对原派单…')
   send('withdraw',{repo:dot.repo,url:job.url,task:job.task})
  }
 }
 document.body.append(dialog)
 dialog.showModal()
}

function ticketNotice(text,undo=null){
 clearTimeout(noticeTimer)
 document.querySelector('.ticket-notice')?.remove()
 ticketUndo=undo
 const el=document.createElement('div')
 el.className='ticket-notice'
 el.setAttribute('role','status')
 el.innerHTML=icon('info')+escapeText(text)+(undo?'<button data-ticket-act="undo">撤销</button>':'')
 document.body.append(el)
 noticeTimer=setTimeout(()=>el.remove(),undo?6500:3000)
}

function remindersSaved({repo,urls,value,undo,longRun}){
 if(!urls.length)return ticketNotice('派单状态已变化，请查看最新记录')
 if(undo)return ticketNotice('已撤销')
 const text=longRun?(value?'已确认提醒，任务继续运行':'已恢复长时间运行提醒'):value?`已确认 ${urls.length} 条提醒，派单仍有效`:'已恢复超时提醒'
 ticketNotice(text,{repo,urls,value:!value,undo:true,longRun})
}

document.addEventListener('contextmenu',event=>{
 const row=event.target.closest('.ticket[data-ticket],.reminder[data-ticket]')
 const dot=live.accounts[selected]
 if(!row||!dot||guidePage)return
 const job=ticketByURL(dot,row.dataset.ticket)
 if(!job)return
 event.preventDefault()
 window.getSelection()?.removeAllRanges()
 closeTicketMenu()
 showTicketMenu(row.querySelector('[data-ticket-act=more]'),job,dot)
})

document.addEventListener('click',event=>{
 const button=event.target.closest('[data-ticket-act]')
 const action=button?.dataset.ticketAct
 const url=button?.closest('[data-ticket]')?.dataset.ticket
 const previous=document.querySelector('.ticket-menu')?.dataset.ticket
 closeTicketMenu()
 if(!action)return
 if(action==='undo'&&ticketUndo)return send('reminders',ticketUndo)
 const dot=live.accounts[selected]
 if(!dot||guidePage)return
 if(action==='acknowledged'){
  selectFilter('acknowledged')
  return
 }
 if(action==='all')return send('reminders',{repo:dot.repo,urls:dot.overdue,value:true})
 const job=ticketByURL(dot,url)
 if(!job)return
 if(action==='more'){
  if(previous!==url)showTicketMenu(button,job,dot)
 }else if(action==='diagnose'){
  openDiagnosis(job.url)
 }else if(action==='withdraw'){
  confirmWithdrawal(dot,job)
 }else if(action==='mark-received'&&!dot.error&&job.status==='running'){
  ticketNotice('正在核对原派单…')
  send(action,{repo:dot.repo,url,task:job.task})
 }else if(action==='ack'||action==='restore'){
  send('reminders',{repo:dot.repo,urls:[url],value:action==='ack'})
 }else if(['url','session','title'].includes(action)){
  send('copyTicket',job[action])
 }
})

document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&document.querySelector('.ticket-menu')){
  event.preventDefault()
  closeTicketMenu()
 }
})
