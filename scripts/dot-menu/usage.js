// 显示顺序与派单顺序独立。新账号按配置文件中的顺序追加，移除的账号不占位置。
function displayIndexes(){
 const ranks=new Map(live.display.order.map((repo,index)=>[repo,index]))
 const position=i=>ranks.get(live.accounts[i].repo)??ranks.size
 return live.accounts.map((_,i)=>i).sort((a,b)=>position(a)-position(b))
}

const displayTheme=matchMedia('(prefers-color-scheme: dark)')
let previewDay=false,ghostPath,usageImage

function usageLabel(dot){
 if(dot.error||!(dot.tracked>dot.pending)||dot.running==null||!dot.capacity)return '?'
 return String(dot.running)+(dot.pending?'?':'')
}

// 自选造型跟随控制仓库。未选择时按原始账号下标分配，不受两种排序影响。
function ghostForm(i){
 const choice=live.display.forms?.[live.accounts[i].repo]
 if(ghostConfig.forms.includes(choice))return choice
 return ghostConfig.forms[i%ghostConfig.forms.length]
}

function drawDot(c,x,y,r){
 c.beginPath()
 c.arc(x,y,r,0,Math.PI*2)
 c.fill()
}

function drawHeadwear(c,form,theme){
 c.save()
 switch(form){
  case '蝴蝶结':
   c.translate(5.95,5.05)
   c.rotate(-24*Math.PI/180)
   c.fillStyle=theme.bow
   c.fill(ghostConfig.bow)
   c.fillStyle=theme.knot
   drawDot(c,0,0,1.32)
   break
  case '尖角':
   c.fillStyle=theme.horns
   c.fill(ghostConfig.horns)
   break
  case '皇冠':
   c.translate(11,5)
   c.rotate(15*Math.PI/180)
   c.translate(-11,-5)
   c.fillStyle=theme.crown
   c.fill(ghostConfig.crown)
   drawDot(c,6.65,1.95,.83)
   drawDot(c,11.1,1.05,.89)
   drawDot(c,15.72,1.95,.83)
   break
  case '光环':
   c.strokeStyle=theme.halo
   c.lineWidth=1.34
   c.beginPath()
   c.ellipse(9,2.18,5.3,1.5,0,0,Math.PI*2)
   c.stroke()
 }
 c.restore()
}

function drawFace(c,load,uncertain){
 if(uncertain){
  c.strokeStyle=c.fillStyle
  c.lineWidth=1.45
  c.lineCap='round'
  drawDot(c,5.9,11.6,1.65)
  drawDot(c,12.2,12.8,1.15)
  c.stroke(ghostConfig.uncertainMouth)
 }else if(load===0||load===1){
  c.strokeStyle=c.fillStyle
  c.lineWidth=1.6
  c.lineCap=c.lineJoin='round'
  c.stroke(load===0?ghostConfig.idle:ghostConfig.full)
 }else{
  for(const x of [6.45,11.55]){
   c.save()
   c.translate(x,11.86)
   if(load>.5)c.rotate((x<9?-1:1)*Math.PI/9)
   c.beginPath()
   c.roundRect(-1.25,-2.33,2.5,4.66,1.25)
   c.fill()
   c.restore()
  }
 }
}

function drawGhost(c,i,theme,form=ghostForm(i)){
 const dot=live.accounts[i]
 const label=usageLabel(dot)
 const load=label==='?'?0:Math.min(1,dot.running/dot.capacity)
 c.save()
 c.fillStyle=theme.body
 c.fill(ghostConfig.body)
 if(load){
  const y=21.5-load*16.68
  c.save()
  c.clip(ghostConfig.body)
  c.fillStyle=theme.fill[Math.ceil(load*(theme.fill.length-1))]
  c.fill(new Path2D(`M0 ${y}q4.5 -1.45 9 0t9 0V22H0Z`))
  c.restore()
 }
 drawHeadwear(c,form,theme)
 c.fillStyle=theme.face
 drawFace(c,load,label.includes('?'))
 c.restore()
}

// 菜单栏与预览共用同一张图。图形按 4 倍分辨率绘制，布局尺寸使用 pt。
function drawUsage(indexes,dark,hidden=0,form){
 const {width:unit,height,gap,scale}=ghostConfig
 const extra=hidden?'+'+hidden:''
 const width=Math.max(1,indexes.length)*(unit+gap)-gap+(extra?6+extra.length*8:0)
 const canvas=document.createElement('canvas')
 canvas.width=width*scale
 canvas.height=height*scale
 const c=canvas.getContext('2d')
 c.scale(scale,scale)
 c.fillStyle=dark?'white':'black'
 if(!indexes.length){
  c.translate(0,2)
  c.fill(ghostPath,'evenodd')
 }
 for(const i of indexes){
  drawGhost(c,i,dark?ghostConfig.dark:ghostConfig.light,form)
  c.translate(unit+gap,0)
 }
 if(extra){
  c.font='600 12px -apple-system, sans-serif'
  c.fillText(extra,4,14.5)
 }
 return {src:canvas.toDataURL(),width}
}

function usageTip(i){
 const dot=live.accounts[i]
 const text=usageLabel(dot)
 const waiting=waitingCount(dot)
 const wait=waiting||dot.pending?`，待接单 ${waiting}${dot.pending?'?':''}`:''
 const detail=text==='?'?'状态未知':`运行 ${text}/${dot.capacity}${wait}，排队 ${dot.queued}${dot.pending?'?':''}`
 return dot.name+'（'+ghostForm(i)+'）　'+detail
}

function updateUsage(){
 if(!live.ghostSVG)return
 if(!ghostPath){
  const svg=new DOMParser().parseFromString(live.ghostSVG,'image/svg+xml')
  ghostPath=new Path2D(svg.querySelector('path').getAttribute('d'))
 }
 const {limit,more}=live.display
 const indexes=displayIndexes().slice(0,limit)
 const hidden=more?live.accounts.length-indexes.length:0
 const tip=[document.title,...indexes.map(usageTip)].join('\n')
 if(usageImage?.tip===tip&&usageImage.hidden===hidden)return
 const light=drawUsage(indexes,false,hidden)
 const dark=drawUsage(indexes,true,hidden)
 usageImage={light:light.src,dark:dark.src,width:light.width,tip,hidden}
 send('usage',{width:light.width,light:light.src.split(',')[1],dark:dark.src.split(',')[1],tip})
}

function saveDisplay(patch){
 const next={...live.display,...patch}
 send('display',next)
 live.display=next
 updateUsage()
 renderDisplay()
}

function formPicker(i){
 const current=ghostForm(i)
 const choices=ghostConfig.forms.map(form=>{
  const ghost=drawUsage([i],displayTheme.matches,0,form)
  return `<label title="${form}">
   <input type="radio" name="ghost-${i}" value="${form}" aria-label="${form}" ${form===current?'checked':''}>
   <img draggable="false" width="18" height="22" alt="" src="${ghost.src}">
  </label>`
 })
 return `<div class="forms" role="radiogroup" aria-label="${escapeText(live.accounts[i].name)}的造型">${choices.join('')}</div>`
}

function displayRow(i,index){
 const dot=live.accounts[i]
 const visible=index<live.display.limit
 const text=usageLabel(dot)
 const waiting=waitingCount(dot)
 return `<div class="account ${visible?'':'off'}" data-dot="${i}" tabindex="${live.accounts.length>1?0:-1}" title="${escapeText(usageTip(i))}">
  <span class="rank">${visible?index+1:'–'}</span>
  <div class="grow truncate">${escapeText(dot.name)}
   <small class="truncate">${text==='?'?'状态未知':`${text} / ${dot.capacity}`}
    ${text!=='?'&&waiting?`<span class="waiting">待接单 ${waiting}</span>`:''}
    ${text!=='?'&&dot.queued?`<span class="queue">排队 ${dot.queued}${dot.pending?'?':''}</span>`:''}
   </small>
  </div>
  ${formPicker(i)}
  ${live.accounts.length>1?icon('grip','grip'):''}</div>`
}

function renderDisplay(){
 const top=$('display-order')?.scrollTop||0
 const focus=document.activeElement
 const {limit,more}=live.display
 const count=Math.min(limit,live.accounts.length)
 const full=count===live.accounts.length
 $('panel').innerHTML=`<div class="guide-nav">${guideButton('queue','‹ 返回','guide-back')}
  <h1>菜单栏显示</h1><small><button class="guide-link" id="display-reset">还原</button></small></div>
  <div class="usage">
   ${displayPreview()}
   <div class="paper">
    <div class="control">最多显示<div class="stepper">
     <button id="display-less" aria-label="少显示一个账号" ${count<=1?'disabled':''}>−</button>
     <output>${count} 个</output>
     <button id="display-add" aria-label="多显示一个账号" ${full?'disabled':''}>+</button>
    </div></div>
    <label class="control switch-field">用 +N 显示其余账号数<input type="checkbox" role="switch" id="display-more"
     ${more?'checked':''} ${full?'disabled':''}></label>
   </div>
   <div class="row-title"><h2>幽灵造型${live.accounts.length>1?'与顺序':''}</h2><small id="sort-hint" role="status">点击选择造型${live.accounts.length>1?'，拖动排序':''}</small></div>
   <div class="paper ${live.accounts.length>1?'ranked':''}" id="display-order">${displayIndexes().map(displayRow).join('')}</div>
   <div class="hint">${live.displayError?`<span class="warning">${escapeText(live.displayError)}</span>`:
    '水位越高，运行数越多　<strong>?</strong> 状态待核实'}</div>
  </div>`
 $('display-order').scrollTop=top
 if(focus.type==='radio')document.querySelector(`[name="${focus.name}"]:checked`)?.focus({preventScroll:true})
 else if(focus.dataset.dot!=null)document.querySelector('[data-dot="'+focus.dataset.dot+'"]')?.focus({preventScroll:true})
 $('display-order').onchange=e=>{
  const repo=live.accounts[e.target.closest('.account').dataset.dot].repo
  saveDisplay({forms:{...live.display.forms,[repo]:e.target.value}})
 }
 $('display-reset').onclick=()=>send('display',{})
 $('display-less').onclick=()=>saveDisplay({limit:count-1})
 $('display-add').onclick=()=>saveDisplay({limit:count+1})
 $('display-more').onchange=e=>saveDisplay({more:e.target.checked})
 $('display-theme').onclick=()=>{previewDay=!previewDay;renderDisplay()}
 editorSize()
}
displayTheme.addEventListener('change',()=>{if(guidePage==='display'&&!sorting)renderDisplay()})

function displayPreview(){
 const src=previewDay?usageImage.light:usageImage.dark
 return `<div class="landscape ${previewDay?'day':''}">
  <svg viewBox="0 0 380 78" preserveAspectRatio="none" aria-hidden="true">
   <circle cx="278" cy="54" r="12" fill="#fff3cf" opacity=".94"/>
   <path fill="#a17898" d="M0 73L0 52 27 41 45 45 79 39 107 50 131 46 151 54 188 40 205 41 224 47 242 46 257 52 273 55 286 51 293 53 315 46 380 59V78H0Z"/>
   <path fill="#52538a" d="M0 38Q27 39 64 52L128 44 167 53 190 51 239 61 273 59 317 49 360 41 380 43V78H0Z"/>
   <path fill="#29396b" d="M0 44L55 54 93 51 136 61 176 58 213 64 256 67 290 61 323 57 368 47 380 48V78H0Z"/>
   <path fill="#142852" d="M0 48Q80 64 109 62T199 71Q290 73 324 64T380 55V78H0Z"/>
  </svg>
  <div class="strip"><img src="${src}" width="${usageImage.width}" height="22" alt="用量预览">
   ${icon('wifi','wifi')}${icon('toggles','toggles')}9:41</div>
  <div class="preview-details"><span>图标宽度　${usageImage.width} pt</span>
   <button id="display-theme" aria-label="切换预览背景" title="切换预览背景">${icon(previewDay?'moon':'sun')}</button></div>
 </div>`
}
