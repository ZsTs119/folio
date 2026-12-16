// Long-run counters for a disposable localhost build only. Never collect input
// values, URLs, cookies or identifiers. Do not use this page to judge timings.
(() => {
  if (!['localhost','127.0.0.1'].includes(location.hostname) ||
      !['18771','18772'].includes(location.port) ||
      !document.querySelector('meta[name="folio-lab"]')) return
  const root = document.getElementById('root')
  const panel = document.createElement('details')
  panel.id = 'perf-stats'
  panel.innerHTML = '<summary>资源</summary><pre></pre>'
  panel.style.cssText = 'position:fixed;top:1px;left:125px;z-index:2147483646;background:#33445a;color:white;font:11px/16px monospace;padding:1px 5px'
  panel.querySelector('summary').style.cssText = 'cursor:pointer;list-style:none'
  document.body.append(panel)
  const n = { signins:0, visits:0, searches:0, unique:0, scrubs:0, videos:0, pictures:0,
    pdfs:0, rendered:0, audio:0, waves:0, destroyed:0, audibleHover:0,  plays:0, hides:0, restores:0, created:0, revoked:0, workers:0,
    terminated:0, files:0, maxHover:0, maxPlayers:0, faults:0, reads:0, pending:0, peak:0 }
  const seen = new WeakSet(), hashes = new Uint8Array(100001), files = []
  // One row per 5 minutes with measured activity. A dormant tab must not
  // manufacture activity. No periodic task, media names or per-asset log.
  const history = new Map()
  const log = document.createElement('details')
  log.id='perf-periods'
  log.innerHTML='<summary>时段</summary><pre></pre>'
  log.style.cssText=panel.style.cssText+';left:190px'
  log.querySelector('summary').style.cssText='cursor:pointer;list-style:none'
  document.body.append(log)
  const elapsed=()=>Math.round(performance.now())
  const wallStart=Date.now()
  function recordProgress(){
    const ms=elapsed(), period=Math.floor(ms/300000)
    if(period>=288)return
    const values=[n.signins,n.visits,n.searches,n.unique,n.scrubs,n.videos,n.pictures,n.rendered,n.audio,n.files]
    const prev=history.get(period-1)
    if(!history.has(period)) {
      const old=prev || Array.from(history.values()).at(-1)
      history.set(period,{base:old?.end || values.map(()=>0),end:values})
    }else history.get(period).end=values
  }
  log.addEventListener('toggle',()=>{
    log.querySelector('pre').textContent=log.open?JSON.stringify({
      columns:['period','signins','visits','searches','unique','scrubs','videos','pictures','pdf','audio','files'],
      deltas:Array.from(history,([key,r])=>[key,...r.end.map((v,i)=>v-r.base[i])])
    }):''
  })
  const readyPages = new WeakSet()
  const record = (key,element) => {
    if (!element || seen.has(element)) return
    seen.add(element)
    n[key]++
  }
  // Optional signals emitted by the isolated build only. They carry no values.
  document.addEventListener('folio-wave-open',()=>{ n.waves++ })
  document.addEventListener('folio-wave-end',()=>{ n.destroyed++ })
  const make = URL.createObjectURL.bind(URL), release = URL.revokeObjectURL.bind(URL)
  URL.createObjectURL = blob => {
    const value = make(blob)
    n.created++
    return value
  }
  URL.revokeObjectURL = value => { n.revoked++; release(value) }
  const alive = new WeakSet(), end = Worker.prototype.terminate
  Worker.prototype.terminate = function () {
    if (alive.delete(this)) n.terminated++
    return end.call(this)
  }
  window.Worker = new Proxy(Worker,{
    construct(type,args,newTarget) {
      const value = Reflect.construct(type,args,newTarget)
      alive.add(value)
      n.workers++
      return value
    }
  })
  const send = window.fetch.bind(window)
  window.fetch = (...args) => {
    n.reads++
    n.peak = Math.max(n.peak,++n.pending)
    return send(...args).finally(()=>{ n.pending-- })
  }
  const timers = new Set(), intervals = new Set()
  const later = setTimeout.bind(window), cancel = clearTimeout.bind(window)
  const repeat = setInterval.bind(window)
  window.setTimeout = (callback,delay,...args) => {
    if(typeof callback !== 'function')return later(callback,delay,...args)
    const id = later(function(...values) {timers.delete(id);callback.apply(this,values)},delay,...args)
    timers.add(id)
    return id
  }
  window.setInterval = (...args) => {
    const id = repeat(...args)
    intervals.add(id)
    return id
  }
  window.clearTimeout = window.clearInterval = id => {
    timers.delete(id)
    intervals.delete(id)
    cancel(id)
  }
  window.addEventListener('error',()=>{n.faults++})
  window.addEventListener('unhandledrejection',()=>{n.faults++})
  document.addEventListener('visibilitychange',()=>{n[document.hidden?'hides':'restores']++})
  document.addEventListener('change',e=>{
    if(e.target instanceof HTMLInputElement && e.target.type==='file'){
      for(const file of e.target.files || []){
        if(files.length<2500)files.push(new WeakRef(file))
        n.files++
      }
    }
  },true)
  root.addEventListener('input',e=>{
    if(e.isTrusted && !e.isComposing && e.target.matches('.search input') && e.target.value) n.searches++
  },true)
  root.addEventListener('click',e=>{
    if(e.isTrusted && e.target.closest('.sidebar .nav-row') && !e.target.closest('.disclosure')) n.visits++
  },true)
  root.addEventListener('play',e=>{if(e.target.closest('.viewer'))n.plays++},true)
  root.addEventListener('loadeddata',e=>{
    if(e.target.closest('.viewer'))record(e.target.nodeName==='AUDIO'?'audio':'videos',e.target)
  },true)
  root.addEventListener('loadedmetadata',e=>{
    if(e.target.matches('.viewer audio'))record('audio',e.target)
  },true)
  root.addEventListener('load',e=>{
    if(e.target instanceof HTMLImageElement && e.target.naturalWidth && e.target.closest('.viewer .photo-view'))
      record('pictures',e.target.closest('.photo-view'))
    if(e.target instanceof HTMLImageElement && e.target.closest('.canvas'))schedule()
  },true)
  let frame=0
  const count=s=>root.querySelectorAll(s).length
  function measure(){
    frame=0
    if(document.hidden)return
    record('signins',root.querySelector('.workspace'))
    n.maxHover=Math.max(n.maxHover,count('.tile video'))
    n.maxPlayers=Math.max(n.maxPlayers,count('.viewer video,.viewer audio'))
    const reader=root.querySelector('.viewer .pdf-page canvas')
    if(reader?.width)record('pdfs',reader.closest('.reader'))
    if(reader?.dataset.measured==='ready'&&!readyPages.has(reader)){
      readyPages.add(reader)
      n.rendered++
    }
    const hovering=root.querySelector('.tile .timing.reading')
    if(hovering)record('scrubs',hovering.closest('.tile').querySelector('video'))
    if(Array.from(root.querySelectorAll('.tile video')).some(e=>!e.paused&&!e.muted&&e.volume>0))n.audibleHover++
    const grid=root.querySelector('.canvas')
    if(!grid||root.querySelector('.viewer,[role=dialog],.panel-mask'))return recordProgress()
    const bounds=grid.getBoundingClientRect()
    for(const cell of grid.querySelectorAll('[data-asset]')){
      const rank=Number(/^HYB-(\d{6})_/.exec(cell.getAttribute('aria-label')||'')?.[1])
      if(!rank||rank>=hashes.length||hashes[rank])continue
      const area=cell.getBoundingClientRect()
      if(!area.height||Math.min(area.bottom,bounds.bottom)-Math.max(area.top,bounds.top)<area.height*.3)continue
      const img=cell.querySelector('img')
      if(img?(!img.complete||!img.naturalWidth):!cell.querySelector('.file-glyph'))continue
      hashes[rank]=1
      n.unique++
    }
    recordProgress()
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(measure)}
  root.addEventListener('scroll',schedule,true)
  const observer = new MutationObserver(schedule)
  observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['class','data-asset','data-measured']})
  panel.addEventListener('toggle',()=>{
    recordProgress()
    const first=n.unique===0?0:hashes.indexOf(0,1)
    const gaps=[]
    if(panel.open&&first>0)for(let p=first;p<=10000&&gaps.length<20;){
      if(hashes[p]){p++;continue}
      const start=p++
      while(p<=10000&&!hashes[p])p++
      gaps.push([start,p-1])
    }
    panel.querySelector('pre').textContent = panel.open ? JSON.stringify({
      ms:elapsed(),wallMs:Date.now()-wallStart,...n,gaps,timers:timers.size,intervals:intervals.size,
      liveFiles:files.filter(f=>f.deref()).length,firstUnseen:first,
      canvasPixels:Array.from(root.querySelectorAll('canvas')).reduce((v,c)=>v+c.width*c.height,0),
      activePlayers:count('video,audio'),urls:n.created-n.revoked,
      liveWorkers:n.workers-n.terminated,taskRows:count('.progress-panel .task'),
    }) : ''
  })
})()
