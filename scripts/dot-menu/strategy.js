// 策略只改变侧栏和后续选仓顺序。账号索引、颜色、浏览器关联及已选派单保持不变。
const strategyIcons={
 rotate:'M4 9a8.5 8.5 0 0 1 14-4l2 2M20 3v5h-5M20 15a8.5 8.5 0 0 1-14 4l-2-2M4 21v-5h5',
 order:'M5 4v16m-3-4 3 4 3-4M11 5h10M11 12h7M11 19h4',
 grip:'M4 7h16M4 12h16M4 17h16',undo:'M9 4 3 10l6 6M4 10h10a6 6 0 0 1 0 12h-3',
 ring:'M12 3a9 9 0 1 0 .1 0M12 8a4 4 0 1 0 .1 0'
}
const dragThreshold=4,scrollMargin=24,scrollStep=8
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)')
let savingStrategy=null,undoOrder=null,strategyError=''
let sorting=null,delayedLive=null

function hasStrategy(){
 const order=live.browser?.priority
 return order?.length>1&&order.length===live.accounts.length&&live.accounts.every(dot=>order.includes(dot.repo))
}
const currentStrategy=()=>savingStrategy??live.browser
const manualMode=()=>currentStrategy()?.strategy==='manual'
function sidebarOrder(){
 const indexes=live.accounts.map((_,i)=>i)
 if(!hasStrategy()||!manualMode())return indexes
 const rank=i=>currentStrategy().priority.indexOf(live.accounts[i].repo)
 return indexes.sort((a,b)=>rank(a)-rank(b))
}

function strategyTabs(){
 const option=(mode,symbol,label)=>`<button data-mode="${mode}" aria-pressed="${currentStrategy().strategy===mode}"
  ${savingStrategy?'disabled':''}>${icon(symbol)}${label}</button>`
 return `<div class="strategy-tabs" role="group" aria-label="派单策略" data-manual="${manualMode()}"><i></i>
   ${option('roundRobin','rotate','轮流派单')}${option('manual','order','手动排序')}</div>`
}

function strategyHelp(){
 const manual=manualMode()
 const hint=manual?'向上拖动优先派单，满员或暂停时顺延。':'优先在有空位的账号间轮流，全满后轮流排队。'
 const available=undoOrder&&undoOrder.length===live.accounts.length&&live.accounts.every(d=>undoOrder.includes(d.repo))
 return `<div class="strategy-help"><span id="sort-hint" role="status" class="truncate ${strategyError?'warning':''}">${escapeText(strategyError||hint)}</span>
  ${manual?`<button id="undo-order" ${available&&!savingStrategy?'':'disabled'}>${icon('undo')}撤销</button>`:''}</div>`
}

// 同一时刻只发起一次本地保存。读回成功前用新顺序预览，失败时恢复磁盘配置。
function saveStrategy(strategy,priority,undo){
 if(savingStrategy)return
 strategyError=''
 savingStrategy={strategy,priority,undo}
 render()
 send('settings',{id:'0',action:'strategy',strategy,priority:JSON.stringify(priority)})
}

window.strategyResult=(_,result)=>{
 if(!savingStrategy)return
 if(result.saved){
  undoOrder=savingStrategy.undo
  live.browser.strategy=savingStrategy.strategy
  live.browser.priority=savingStrategy.priority
 }else strategyError=result.error||'保存失败，请重试。'
 savingStrategy=null
 if(!guidePage){
  const focus=document.activeElement?.dataset.dot
  render()
  if(focus!=null)document.querySelector('[data-dot="'+focus+'"]')?.focus({preventScroll:true})
 }
}

function reorder(from,to){
 if(guidePage==='display'){
  const order=displayIndexes().map(i=>live.accounts[i].repo)
  order.splice(to,0,...order.splice(from,1))
  return saveDisplay({order})
 }
 const original=currentStrategy().priority
 const priority=original.slice()
 priority.splice(to,0,...priority.splice(from,1))
 saveStrategy('manual',priority,original)
}

document.addEventListener('click',e=>{
 const button=e.target.closest('button')
 if(!button||savingStrategy||sorting)return
 if(button.id==='undo-order'&&undoOrder)saveStrategy('manual',undoOrder,null)
 const mode=button.dataset.mode
 if(!mode||mode===currentStrategy().strategy)return
 saveStrategy(mode,currentStrategy().priority,undoOrder)
 if(e.detail&&!reduceMotion.matches){
  const knob=document.querySelector('.strategy-tabs i')
  knob.animate([{transform:mode==='manual'?'translateX(0)':'translateX(100%)'},
                {transform:mode==='manual'?'translateX(100%)':'translateX(0)'}],
               {duration:165,easing:'cubic-bezier(.2,.8,.25,1)'})
 }
})

function deferUpdate(data){
 if(!sorting)return false
 delayedLive=data
 return true
}

function beginSort(e){
 if(e.target.closest('.forms,[data-filter],[data-web]'))return
 const item=e.target.closest('.ranked .account')
 if(!item||savingStrategy||sorting||e.button!==0||!e.isPrimary)return
 const list=item.parentElement
 const rows=[...list.children]
 if(rows.length<2)return
 const from=rows.indexOf(item)
 const step=rows[1].offsetTop-rows[0].offsetTop
 const offset=item.getBoundingClientRect().top-list.getBoundingClientRect().top+list.scrollTop-item.offsetTop
 sorting={item,list,rows,from,to:from,step,offset,start:e.clientY,y:e.clientY,scroll:list.scrollTop,pointer:e.pointerId}
 item.setPointerCapture(e.pointerId)
}

function placeRow(){
 const g=sorting
 if(!g?.active)return
 const {item,list,rows,from,step}=g
 const delta=g.y-g.start+list.scrollTop-g.scroll+g.offset
 const limit=Math.max(-from*step,Math.min(delta,(rows.length-1-from)*step))
 const excess=delta-limit
 item.style.transform=`translateY(${limit+excess/(2+Math.abs(excess)/12)}px)`
 const to=from+Math.round(limit/step)
 if(to===g.to)return
 g.to=to
 rows.forEach((row,i)=>{
  const shift=i>from&&i<=to?-1:i<from&&i>=to?1:0
  if(i!==from)row.style.transform=`translateY(${shift*step}px)`
  const rank=(i===from?to:i+shift)+1
  if(guidePage==='display')row.classList.toggle('off',rank>live.display.limit)
  row.querySelector('.rank').textContent=row.classList.contains('off')?'–':rank
 })
 $('sort-hint').textContent=live.accounts[item.dataset.dot].name+' · 第 '+(to+1)+' 位'
}

// 账号超出侧栏时，在边缘继续滚动，鼠标仍然可以把最后一行拖到第一位。
function scrollWhileSorting(){
 const g=sorting
 if(!g?.active)return
 const box=g.list.getBoundingClientRect()
 const direction=g.y<box.top+scrollMargin?-1:g.y>box.bottom-scrollMargin?1:0
 const before=g.list.scrollTop
 g.list.scrollTop+=direction*scrollStep
 g.frame=0
 if(g.list.scrollTop!==before){
  placeRow()
  g.frame=requestAnimationFrame(scrollWhileSorting)
 }
}

function moveSort(e){
 const g=sorting
 if(!g||g.pointer!==e.pointerId)return
 g.y=e.clientY
 if(!g.active){
  if(Math.abs(g.y-g.start)<dragThreshold)return
  g.active=true
  g.item.classList.add('held')
  g.list.classList.add('moving')
  g.item.getAnimations().forEach(animation=>animation.cancel())
 }
 placeRow()
 if(!g.frame)g.frame=requestAnimationFrame(scrollWhileSorting)
}

function finishSort(cancel){
 const g=sorting
 if(!g)return
 sorting=null
 if(g.frame)cancelAnimationFrame(g.frame)
 if(g.item.hasPointerCapture(g.pointer))g.item.releasePointerCapture(g.pointer)
 if(g.active){
  const oldTop=g.item.getBoundingClientRect().top
  if(cancel||g.from===g.to)render()
  else reorder(g.from,g.to)
  const item=document.querySelector('[data-dot="'+g.item.dataset.dot+'"]')
  if(item&&!reduceMotion.matches){
   const shift=oldTop-item.getBoundingClientRect().top
   item.animate([{transform:`translateY(${shift}px)`},{transform:'translateY(0)'}],{duration:150,easing:'cubic-bezier(.2,.8,.25,1)'})
  }
 }
 if(delayedLive){
  const state=delayedLive
  delayedLive=null
  window.setLive(state)
 }
}
function cancelSort(){finishSort(true)}

document.addEventListener('pointerdown',beginSort)
document.addEventListener('pointermove',moveSort)
document.addEventListener('pointerup',e=>{
 if(sorting?.pointer!==e.pointerId)return
 if(sorting.active)moveSort(e)
 finishSort(false)
})
for(const event of ['pointercancel','lostpointercapture']){
 document.addEventListener(event,e=>{if(sorting?.pointer===e.pointerId)cancelSort()})
}
window.addEventListener('blur',cancelSort)
document.addEventListener('keydown',e=>{
 if(sorting){
  e.preventDefault()
  if(e.key==='Escape')cancelSort()
  return
 }
 const item=e.target.closest('.ranked .account')
 if(!item||e.target.closest('.forms')||savingStrategy||!['ArrowUp','ArrowDown'].includes(e.key))return
 e.preventDefault()
 const from=[...item.parentElement.children].indexOf(item)
 const to=from+(e.key==='ArrowUp'?-1:1)
 if(to<0||to>=live.accounts.length)return
 reorder(from,to)
 const moved=document.querySelector('[data-dot="'+item.dataset.dot+'"]')
 moved.focus({preventScroll:true})
 moved.scrollIntoView({block:'nearest'})
})
