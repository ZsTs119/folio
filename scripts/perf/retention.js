// Optional diagnostics on a separate local build copy. Do not load in timed runs.
// Track objects weakly. A surviving sample is a lead, never proof of a retained path.
(() => {
  if (!['127.0.0.1', 'localhost'].includes(location.hostname) ||
      !['18771', '18772'].includes(location.port) || !document.querySelector('meta[name="folio-lab"]') ||
      typeof WeakRef !== 'function') return
  const observed = new WeakSet()
  const pool = []
  const totals = Object.create(null)
  const selector = '.file[data-asset],.viewer,.tile,video,audio,canvas,img,.workspace,.progress-panel,.task,.review,.review-strip,[data-draft],.modal,.task-window,.virtual'
  const panel = document.createElement('details')
  panel.id = 'perf-weak'
  panel.innerHTML = '<summary>对象</summary><pre></pre>'
  panel.style.cssText='position:fixed;left:1px;top:1px;z-index:2147483646;background:#304b33;color:white;font:11px/16px monospace;padding:1px 5px'
  panel.querySelector('summary').style.cssText='list-style:none;cursor:pointer'
  document.body.append(panel)

  function watch(node) {
    if (observed.has(node)) return
    const kind = node.tagName === 'VIDEO' ? (node.closest('.tile') ? 'hover' : 'player') :
      node.tagName === 'AUDIO' ? 'audio' : node.tagName === 'CANVAS' ? 'canvas' :
      node.tagName === 'IMG' ? 'image' : node.matches('.file') ? 'file' :
      node.matches('.viewer') ? 'dialog' : node.matches('.tile') ? 'tile' :
      node.matches('[data-draft]') ? 'draft' : node.matches('.modal.review') ? 'review' :
      node.matches('.modal') ? 'modal' : node.matches('.virtual') ? 'virtual' :
      node.matches('.task-window') ? 'tasks' : node.matches('.task') ? 'task' :
      node.matches('.workspace') ? 'workspace' : node.matches('.review-strip') ? 'strip' : 'progress'
    observed.add(node)
    totals[kind] = (totals[kind] || 0)+1
    pool.push([kind,new WeakRef(node)])
    if (pool.length > 50000) pool.splice(0,5000)
  }

  const obs = new MutationObserver(changes=>{
    for (const change of changes) {
      for (const node of change.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.matches(selector)) watch(node)
        for (const child of node.querySelectorAll(selector)) watch(child)
      }
    }
  })
  obs.observe(document.getElementById('root'),{childList:true, subtree:true})
  // The upload review is a portal. Ignore all other content outside Folio.
  const modals=new MutationObserver(changes=>{
    for(const change of changes)for(const node of change.addedNodes){
      if(!(node instanceof Element)||!node.matches('.surface.modal,.dialog-layer'))continue
      if(node.matches('.surface.modal'))watch(node)
      for(const child of node.querySelectorAll(selector))watch(child)
    }
  })
  modals.observe(document.body,{childList:true})
  panel.addEventListener('toggle',()=>{
    const text = panel.querySelector('pre')
    if (!panel.open) {
      text.textContent=''
      return
    }
    const states = {}
    for (const [kind,ref] of pool) {
      const e = ref.deref()
      const s = states[kind] ||= {total:totals[kind],live:0,detached:0,src:0,playing:0,sourced:0,decoded:0,area:0}
      if (!e) continue
      if (e.isConnected) s.live++
      else {
        s.detached++
        if(e instanceof HTMLCanvasElement)s.area+=e.width*e.height
        if(e instanceof HTMLImageElement && e.hasAttribute('src'))s.sourced++
        if(e instanceof HTMLMediaElement){
          if(e.currentSrc)s.src++
          if(e.hasAttribute('src')||e.querySelector('source'))s.sourced++
          if(e.readyState>0)s.decoded++
          if(!e.paused)s.playing++
        }
      }
    }
    text.textContent=JSON.stringify(states,null,1)
  })
})()
