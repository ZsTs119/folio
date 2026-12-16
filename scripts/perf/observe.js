// Optional passive measurements in the private production-build copy only.
// No user inputs, filenames, URLs, IDs, cookies or tokens leave the page.
(() => {
  if (!['127.0.0.1', 'localhost'].includes(location.hostname) ||
    !['18771', '18772'].includes(location.port) || !document.querySelector('meta[name="folio-lab"]')) return
  const detailed = !!document.querySelector('meta[name="folio-detail"]')
  const $ = s => document.querySelector(s)
  const now = () => performance.now()
  const count = s => document.querySelectorAll(s).length
  const round = x => Math.round(x * 10) / 10
  const visible = (e, r) => {
    if (!e) return false
    const b = e.getBoundingClientRect()
    return b.height && b.width && b.top < r.bottom && b.bottom > r.top && b.right > r.left && b.left < r.right
  }
  const getPreview = () => $('.viewer .stage img,.viewer .stage video,.viewer .stage audio,.viewer .stage canvas,.viewer .stage .reader')
  const ready = e => e instanceof HTMLImageElement ? e.complete && e.naturalWidth > 0 :
    e instanceof HTMLMediaElement ? e.readyState >= 2 && !e.seeking : e instanceof HTMLCanvasElement ? e.width > 0 : !!e
  const history = []
  // Supplemental media and viewport observations only on the detailed page.
  // The callback is separate from readiness and never drives playback.
  const presented = new WeakMap()
  if(detailed)document.addEventListener('loadstart',e=>{
    const el=e.target
    if(!(el instanceof HTMLVideoElement)||!el.matches('.viewer .stage video')||!el.requestVideoFrameCallback)return
    el.requestVideoFrameCallback((at,info)=>{
      presented.set(el,{frameAt:round(at),frameTime:Math.round(info.mediaTime*1000)})
    })
  },true)
  let counters = {}, requests = 0, observers = [], frames = [], lastScroll = 0, previous = 0, gaps = 0, blank = 0
  let viewportSamples=0,emptySamples=0,placeholderOnly=0
  let peak = 0, longTasks = 0, worst = 0, interrupted = 0
  const panel = document.createElement('details')
  panel.id = 'perf-receipt'
  panel.innerHTML = '<summary>量测</summary><pre></pre>'
  panel.style.cssText = 'position:fixed;top:1px;right:1px;z-index:2147483646;font:11px/16px monospace;background:#143550;color:#fff;border-radius:5px;max-width:94vw'
  const output = panel.querySelector('summary')
  const log = panel.querySelector('pre')
  output.style.cssText = 'padding:1px 6px;cursor:pointer;list-style:none;white-space:nowrap'
  log.style.cssText = 'white-space:pre-wrap;user-select:text;overflow:auto;max-height:60vh;margin:8px;max-width:650px'
  document.body.append(panel)
  // A small passive sample of this document's actual compositor cadence.
  // Physical monitor refresh and OS scheduling are not controllable here.
  const cadence = []
  if(detailed) {
    let previousFrame = 0
    function observeInterval(at){
      if(previousFrame)cadence.push(round(at-previousFrame))
      previousFrame=at
      if(cadence.length<25) requestAnimationFrame(observeInterval)
    }
    requestAnimationFrame(observeInterval)
  }
  // Aggregate only public resource classes and timings. Never save the URL,
  // query, initiator, headers or body. Keep this out of all long-run probes.
  function phases(){
    const results = []
    for(const e of [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]){
      if(results.length>=42)break
      const u=new URL(e.name)
      if(u.origin!==location.origin||!u.pathname.startsWith('/folio/'))continue
      const path=u.pathname.slice(7)
      const k=e.entryType==='navigation'?'doc':
        path.startsWith('assets/')? (path.endsWith('.css')?'css':'js'):
        path==='api/v1/me'?'auth':path==='api/v1/catalog'?'tree':
        path==='api/v1/assets'?'list':/\/view\/(medium|thumb|preview)$/.test(path)?'image':
        path==='lab-observe.js'?'observer':''
      if(k)results.push([k,round(e.startTime),round(e.requestStart),round(e.responseStart),
        round(e.responseEnd),e.encodedBodySize,e.transferSize,e.decodedBodySize])
    }
    return results
  }
  const memory = () => ({
    ...(document.querySelector('meta[name="folio-phases"]')?{phases:phases()}:{}),
    ...(cadence.length===25?{medianFrameMs:cadence.slice().sort((a,b)=>a-b)[12]}:{}),
    jsMiB: performance.memory ? round(performance.memory.usedJSHeapSize / 1048576) : null,
    nodes: count('*'), media: count('audio,video'), canvas: count('canvas'), files: count('[data-asset]'),
    images: count('img'), longTasks, worst, interrupted, requests, counters,
    foreground: document.visibilityState === 'visible', dpr: devicePixelRatio, viewport: [innerWidth,innerHeight],
  })
  panel.addEventListener('toggle', () => {
    log.textContent = panel.open ? JSON.stringify({ memory: memory(), history }) : ''
  })
  function add(code, interval, other={}) {
    const ms = round(interval)
    history.push({code, ms, ...(detailed?{endMs:round(now())}:{}), ...other})
    if(history.length>240)history.shift()
    if(detailed)output.setAttribute('data-'+code.toLowerCase(),String(history.length))
    output.textContent = code + ' ' + ms + 'ms · ' + history.length
  }
  for (const type of ['resource','longtask']) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue
    const obs = new PerformanceObserver(list => {
      for(const e of list.getEntries()) {
        if (type === 'longtask') {
          longTasks++
          worst = Math.max(worst,round(e.duration))
          continue
        }
        if(!e.name.startsWith(location.origin + '/folio/api/v1/'))continue
        const url = new URL(e.name)
        let k = url.pathname.split('/')[4]
        if(k==='assets')k=url.pathname.includes('/view/') ? url.pathname.split('/').at(-1) :
          url.pathname.endsWith('/assets') ? url.searchParams.has('snapshot') ? 'snapshot' : 'pages' : 'detail'
        if(!['pages','snapshot','thumb','medium','source','preview','detail','catalog','uploads','selections','changes','me'].includes(k))k='other'
        const total=counters[k] ||= [0,0]
        total[0]++
        total[1]+=e.encodedBodySize
        requests++
      }
    })
    obs.observe({type,buffered:true})
    observers.push(obs)
  }
  const linked=()=>/^#\/asset\/([0-9a-f]{32})/.exec(location.hash)?.[1]
  const running = new Map()
  const wait = (code, check, start=now(), max=15000) => {
    const state = {start, since:requests}
    running.set(code,state)
    function tick(){
      if (running.get(code)!==state)return
      const duration=now()-start
      if(duration>max){
        running.delete(code)
        add(code+'-timeout',duration)
        return
      }
      const info=check()
      if(info){
        // One subsequent animation frame bounds the first paint opportunity.
        requestAnimationFrame(()=>{
          if(running.get(code)!==state)return
          if(!check())return tick()
          running.delete(code)
          add(code,now()-start,{...info,requests:requests-state.since})
        })
      }else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  function screen(){
    const root=$('.canvas')
    if(!root||!$('.workspace .toolbar')||!$('.sidebar .nav-row'))return false
    const r=root.getBoundingClientRect()
    const cells=Array.from(root.querySelectorAll('[data-asset]')).filter(v=>visible(v,r))
    if(detailed && cells.some(x=>x.querySelector('.tile.in-transit')))return false
    const images=cells.map(x=>x.querySelector('img.thumb-img')).filter(Boolean)
    const done=images.filter(ready).length
    return cells.length && cells.every(x=>x.querySelector('img.thumb-img,.tile svg,.file-glyph,.type-icon,.file-type')) &&
      done>=.9*images.length ? {visible:cells.length,loaded:done,images:images.length} : false
  }
  function share(start) {
    const id=linked()
    if(!id)return
    let first=0
    wait('T09',()=>{
      const player=getPreview()
      if(!ready(player)||detailed&&player instanceof HTMLVideoElement&&+getComputedStyle(player).opacity===0)return false
      if(!first)first=round(now()-start)
      const canvas=$('.canvas')
      const target=$('.file[data-asset="'+id+'"]')
      if(!canvas||!target||!visible(target,canvas.getBoundingClientRect()))return false
      return {preview:first,...(presented.get(player)||{}),pages:counters.pages?.[0]||0,metaBytes:counters.pages?.[1]||0}
    },start,60000)
  }
  if(linked())share(0)
  else {
    wait('T01',screen,0,20000)
    if (detailed) wait('T01-all',()=>{
      const info=screen()
      return info && info.images===info.loaded ? info : false
    },0,20000)
  }
  window.addEventListener('hashchange',()=>share(now()))
  const sig = () => [$('.heading h1')?.textContent, $('.heading .muted')?.textContent,
    $('.canvas .file')?.dataset.asset, $('.canvas .center-state strong')?.textContent].join('|')
  function transition(code,start){
    const prev=sig()
    wait(code,()=>{
      if(prev===sig())return false
      if($('.canvas .center-state strong'))return {empty:true}
      if(!$('.canvas .file,.canvas .folder-tile'))return false
      const r=screen()
      return r || false
    },start)
  }
  function preview(code, start, changed) {
    const old = changed ? $('.viewer .stage') : null
    wait(code,()=>{
      const stage=$('.viewer .stage'), e=getPreview()
      if(detailed && e instanceof HTMLVideoElement && +getComputedStyle(e).opacity===0)return false
      return stage && old!==stage && ready(e) && +getComputedStyle($('.viewer')).opacity>0.05 ?
        {media:e.tagName,...(presented.get(e)||{}),position:e instanceof HTMLMediaElement ? round(e.currentTime):null,
         ...(detailed && e instanceof HTMLImageElement ? {fresh:e.hasAttribute('data-fresh'),width:e.naturalWidth} : {})} : false
    },start)
  }
  function leave(start){
    const selected=$('.canvas .selected')
    const expectFocus=!!selected && !document.querySelector('.panel-mask')
    // DOM release is distinct from focus and from a presentation opportunity.
    const phases=detailed?{delivered:round(now()-start)}:{}
    if(detailed){
      const watch=new MutationObserver(()=>{
        if($('.viewer')||$('.workspace-content[inert]'))return
        phases.released=round(now()-start)
        phases.focusAtRelease=!!document.activeElement?.closest('.file')
        watch.disconnect()
        clearTimeout(limit)
      })
      watch.observe(document.getElementById('root'),{subtree:true,childList:true,attributes:true,attributeFilter:['inert']})
      const limit=setTimeout(()=>watch.disconnect(),3000)
      requestAnimationFrame(()=>{phases.firstFrame=round(now()-start)})
    }
    wait('T13',()=>{
      if($('.viewer')||!$('.canvas')||$('.workspace-content[inert]'))return false
      const focus=!!document.activeElement?.closest('.file')
      if(expectFocus && !focus && now()-start<600)return false
      return {focus,saved:!!selected?.isConnected,...phases}
    },start)
  }
  function all(start){
    wait('T10',()=>{
      const n=Number($('.selection-status span')?.textContent.match(/\d+/)?.[0])
      return n>1 && +getComputedStyle($('.selected-bar')).opacity>0.05 ? {n} : false
    },start,30000)
  }
  document.addEventListener('click',e=>{
    if(!e.isTrusted || panel.contains(e.target))return
    const node=e.target, start=e.timeStamp
    if(node.closest('.viewer button[aria-label="关闭"]'))leave(start)
    else if(node.closest('.viewer .next,.viewer .prev'))preview('T08',start,true)
    else if(node.closest('.history-buttons button'))transition('T02',start)
    else if(detailed && node.closest('.sidebar .tag-row'))transition('T04-tag',start)
    else if(node.closest('.sidebar .nav-row')&&!node.closest('.disclosure'))transition('T03',start)
    else if(node.closest('.bottom-bar button[aria-label^="已载入"]'))all(start)
    else if(node.closest('.file[data-asset]')&&e.detail===1){
      const item=node.closest('.file')
      if(item.getAttribute('aria-pressed')==='true')return
      wait('T05',()=>item.isConnected && item.getAttribute('aria-pressed')==='true'?{}:false,start,1200)
      if(detailed&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey) {
        const label=item.getAttribute('aria-label')
        wait('T05-info',()=>item.isConnected && item.getAttribute('aria-pressed')==='true' &&
          $('.item-info .inspector-img')?.getAttribute('aria-label')==='快速查看 '+label?{}:false,start,2200)
      }
    }
  },true)
  document.addEventListener('input',e=>{
    if(e.isTrusted && !e.isComposing && e.target.closest('.search input') && e.target.value)transition('T04',e.timeStamp)
  },true)
  document.addEventListener('dblclick',e=>{
    if(e.isTrusted && e.target.closest('.file[data-asset]'))preview('T07',e.timeStamp,false)
  },true)
  document.addEventListener('keydown',e=>{
    if(!e.isTrusted || e.target.matches('input,textarea,select') || e.isComposing)return
    if($('.viewer')){
      if(e.key==='Escape')leave(e.timeStamp)
      if(e.key==='ArrowRight'||e.key==='ArrowLeft')preview('T08',e.timeStamp,true)
      return
    }
    if(e.key===' '&&$('.canvas .selected'))preview('T07',e.timeStamp,false)
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a')all(e.timeStamp)
  },true)
  function renderFrames(now) {
    if(previous){
      const d=round(now-previous)
      if(d>0)frames.push(d)
      if(d>50)gaps++
      peak=Math.max(peak,d)
      if(frames.length%8===0){
        if(!$('.canvas .file:not(.skeleton)'))blank++
        const root=detailed&&$('.canvas')
        if(root){
          const bounds=root.getBoundingClientRect()
          const cells=Array.from(root.querySelectorAll('.file,.folder-tile')).filter(el=>visible(el,bounds))
          viewportSamples++
          if(!cells.length)emptySamples++
          else if(cells.every(el=>el.classList.contains('page-placeholder')))placeholderOnly++
        }
      }
    }
    previous=now
    if(now-lastScroll > 350 || frames.length>8000){
      const length=frames.reduce((a,b)=>a+b,0)
      const trace=detailed&&length>=1000?{deltas:frames.slice(),viewportSamples,emptySamples,placeholderOnly}:undefined
      frames.sort((a,b)=>a-b)
      if(frames.length>2)add('T06',length,{frames:frames.length,p95:frames[Math.ceil(frames.length*.95)-1],peak,gaps,blank,...trace})
      previous=lastScroll=peak=gaps=blank=0
      viewportSamples=emptySamples=placeholderOnly=0
      frames=[]
    }else requestAnimationFrame(renderFrames)
  }
  document.addEventListener('scroll',e=>{
    if(e.target instanceof Element && e.target.matches('.canvas')) {
      if(!lastScroll)requestAnimationFrame(renderFrames)
      lastScroll=now()
    }
  },true)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupted++})
})()
