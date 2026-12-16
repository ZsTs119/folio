// Separate upload diagnostic page. Only numeric counts, no file names, tokens, paths or request bodies.
(() => {
  if (!['127.0.0.1', 'localhost'].includes(location.hostname) ||
    !['18771', '18772'].includes(location.port) || !document.querySelector('meta[name="folio-lab"]')) return
  const files = [], live = new Set(), counts = {}
  const make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL)
  const totals = {made:0,revoked:0,selected:0,bytes:0,puts:0,finished:0,acceptedMs:0,startMs:0,lastCheckMs:0}
  const review = { start:0, actions:[], long:[] }
  if (document.querySelector('meta[name="folio-detail"]')) {
    const since = t=>Math.round(t-review.start)
    if(PerformanceObserver.supportedEntryTypes.includes('longtask')){
      const delays=new PerformanceObserver(list=>{
        for(const e of list.getEntries())if(review.start && review.long.length<60)
          review.long.push([since(e.startTime),Math.round(e.duration)])
      })
      delays.observe({type:'longtask'})
    }
    document.addEventListener('click',e=>{
      if(!e.isTrusted||!review.start||review.actions.length>=50)return
      const button=e.target.closest('button')
      if(button?.closest('.review,.prompt'))review.actions.push([since(e.timeStamp),
        /放弃整理/.test(button.textContent)?3:/取消/.test(button.textContent)?2:
        /^上传 \d+ 项/.test(button.textContent)?4:1])
    },true)
  }
  const view = document.createElement('details')
  view.id = 'perf-upload'
  view.innerHTML = '<summary>传输观测</summary><pre></pre>'
  view.style.cssText='position:fixed;left:1px;top:1px;z-index:2147483646;color:white;background:#265947;font:11px/16px monospace;padding:1px 5px'
  view.querySelector('summary').style.cssText='cursor:pointer'
  document.body.append(view)
  window.addEventListener('change', e=>{
    if(!(e.target instanceof HTMLInputElement) || e.target.type!=='file') return
    review.start=e.timeStamp
    review.actions.length=review.long.length=0
    for(const f of e.target.files || []){
      files.push(new WeakRef(f))
      totals.selected++
      totals.bytes+=f.size
    }
  },true)
  URL.createObjectURL = obj => {
    const key = make(obj)
    if(obj instanceof File) {
      live.add(key)
      totals.made++
    }
    return key
  }
  URL.revokeObjectURL = key => {
    if(live.delete(key))totals.revoked++
    drop(key)
  }
  // Only a review that was deliberately abandoned is timed. Never retain
  // the trigger or the contents of the draft.
  document.addEventListener('click',e=>{
    if(!e.isTrusted||e.target.closest('button')?.textContent.trim()!=='放弃整理')return
    const began=e.timeStamp
    const check=()=>{
      if(!document.querySelector('.review')){
        requestAnimationFrame(()=>{totals.dismissMs=Math.round(performance.now()-began)})
      }else if(performance.now()-began<10000)requestAnimationFrame(check)
      else totals.dismissTimeout=true
    }
    requestAnimationFrame(check)
  },true)
  let start = null
  document.addEventListener('click', e=>{
    if(e.target.closest('.review button') && /^上传 \d+ 项/.test(e.target.textContent)){
      start=e.timeStamp
      totals.startMs=Math.round(start)
    }
  },true)
  const requests = new PerformanceObserver(list=>{
    for(const e of list.getEntries()){
      if(!e.name.startsWith(location.origin+'/folio/api/v1/')) continue
      const path = new URL(e.name).pathname
      if(path.includes('/parts/'))totals.puts++
      if(path.endsWith('/finish')){
        totals.finished++
        if(start!==null)totals.acceptedMs=Math.round(e.responseEnd-start)
      }
      // Last readiness response, not the worker's internal completion time.
      if(start!==null && path.endsWith('/uploads/states'))totals.lastCheckMs=Math.round(e.responseEnd-start)
      const key = path.endsWith('/catalog')?'catalog':path.endsWith('/assets')?'list':
        path.includes('/uploads/plan')?'plan':path.includes('/uploads')?'transfer':
        path.includes('/view/')?'view':'other'
      const values = counts[key] ||= [0,0,0]
      values[0]++
      values[1]+=e.encodedBodySize
      if(e.responseStatus===0)values[2]++
    }
  })
  requests.observe({type:'resource',buffered:true})
  view.addEventListener('toggle',()=>{
    view.querySelector('pre').textContent=view.open ?
      JSON.stringify({totals,live:live.size,files:files.filter(ref=>!!ref.deref()).length,counts,review}) : ''
  })
})()
