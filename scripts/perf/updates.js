// Standalone local-only observer for the two-session change journey.
// The comparison uses the local clock of the same machine as events.py.
(() => {
  if (!['localhost','127.0.0.1'].includes(location.hostname) || location.port!=='18772' ||
      !document.querySelector('meta[name="folio-lab"]')) return
  const root=document.getElementById('root')
  const tray=document.createElement('details')
  tray.id='perf-updates'
  tray.style.cssText='position:fixed;top:1px;left:1px;color:white;background:#24485a;z-index:2147483646;font:11px/16px monospace;padding:1px 5px'
  tray.innerHTML='<summary>变更</summary><pre></pre>'
  document.body.append(tray)
  const events=[]
  let last='',frame=0,start=0
  function add(value){
    if(events.length>=80)events.shift()
    events.push(value)
  }
  root.addEventListener('click',e=>{
    if(e.isTrusted&&e.target.closest('.incoming-notice')){
      start=e.timeStamp
      add({ms:Date.now(),click:true})
    }
  },true)
  function update(){
    frame=0
    const notice=root.querySelector('.incoming-notice')
    const label=notice?.offsetWidth ? notice.textContent : ''
    const count=Number(label.match(/\d+/)?.[0]||0)
    const mode=count?'pending':/失败|重试/.test(label)?'failed':/断开/.test(label)?'offline':
      /正在/.test(label)?'busy':label?'refresh':'hidden'
    const state=mode+count
    if(last===state)return
    last=state
    const c=root.querySelector('.canvas')
    const rect=c?.querySelector('[data-asset]')?.getBoundingClientRect()
    const ms=Math.round(performance.now())
    const item={ms:Date.now(),mode,count,top:c?.scrollTop,x:Math.round(rect?.left||0),y:Math.round(rect?.top||0),
      selected:Number(root.querySelector('.selection-status')?.textContent.match(/\d+/)?.[0]||0)}
    if(start&&mode!=='busy'){
      item.afterClick=Math.round(ms-start)
      start=0
    }
    add(item)
  }
  const observer=new MutationObserver(()=>{
    if(!frame)frame=requestAnimationFrame(update)
  })
  observer.observe(root,{subtree:true,childList:true,attributes:true,characterData:true,attributeFilter:['class','inert','aria-pressed']})
  tray.addEventListener('toggle',()=>{tray.querySelector('pre').textContent=tray.open?JSON.stringify(events):''})
})()
