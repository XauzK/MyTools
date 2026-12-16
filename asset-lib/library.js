const paths={star:'M12 3l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',list:'M3 5h3m3 0h12M3 12h3m3 0h12M3 19h3m3 0h12',book:'M3 3h6v18H3zM12 4l5-1 4 17-5 1z'}
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path stroke-linejoin="round" d="'+paths[k]+'"/></svg>'
const cats=['Pay & Allowances','Leave Rules','GPF & Pension','Financial Rules','Service Rules']
const tones=['#c8ff57','#83ceff','#d2a2ff','#ffb77d','#76e4ca']
const $ = id => document.getElementById(id)
const escapeHTML = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const date = d => d.issued ? d.issued.split('-').reverse().join('/') : new Date(d.created).toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata'})
const size = bytes => bytes >= 1048576 ? (bytes/1048576).toFixed(1)+' MB' : Math.ceil(bytes/1024)+' KB'
const ext = d => d.filename.split('.').pop().toLowerCase()
const modal = $('modal')
let token='', docs=[], filter=0, expires, objectURL='', viewer=0, limit=0, pdfTask

function closePreview(){
  viewer++
  if(pdfTask) pdfTask.destroy().catch(()=>{})
  pdfTask=null
  if(objectURL) URL.revokeObjectURL(objectURL)
  objectURL=''
  $('detail').replaceChildren()
  $('caption').textContent=''
  $('problem').textContent=''
}

function lock(message=''){
  token=''
  clearTimeout(expires)
  docs=[]
  filter=0
  modal.close()
  closePreview()
  for(const id of ['side','cards','heading','notice','usage']) $(id).replaceChildren()
  $('query').value=''
  $('password').value=''
  $('loginError').textContent=message
  $('library').hidden=true
  $('gate').hidden=false
}
$('lock').onclick=()=>lock()
window.addEventListener('pagehide',()=>lock())
$('close').onclick=()=>modal.close()
modal.onclose=closePreview

async function api(action, body={}, id='', after=0){
  const session=token
  const form=body instanceof FormData
  const headers=form?{}:{'Content-Type':'application/json'}
  if(session) headers.Authorization='Bearer '+session
  const url='/api/library?'+new URLSearchParams({action,id,after})
  const response=await fetch(url,{method:'POST',headers,body:form?body:JSON.stringify(body),cache:'no-store',redirect:'error'})
  const data=action==='file' && response.ok ? await response.blob() : await response.json().catch(()=>null)
  if(session!==token) throw new Error('Session changed.')
  if(response.status===401 && session) lock('Session expired. Unlock to continue.')
  if(!response.ok || !data) throw new Error(data?.error || 'Library unavailable. Check your connection and try again.')
  return data
}

async function refresh(){
  let next=[],after=0
  do{
    const result=await api('list',{},'',after)
    next.push(...result.docs)
    limit=result.limit
    after=result.docs.length===150 ? result.docs.at(-1).cursor : 0
  }while(after)
  docs=next
  render()
}

$('gate').onsubmit=async event=>{
  event.preventDefault()
  const button=$('gate').querySelector('button')
  button.disabled=true
  button.textContent='Opening library…'
  $('loginError').textContent=''
  try{
    const result=await api('login',{password:$('password').value})
    token=result.token
    expires=setTimeout(()=>lock('Your one-hour session ended.'),3600000)
    await refresh()
    $('gate').hidden=true
    $('library').hidden=false
    $('query').focus()
  }catch(error){lock(error.message)}
  finally{
    $('password').value=''
    button.disabled=false
    button.textContent='Unlock library →'
  }
}
if(location.protocol==='file:'){
  $('gate').querySelector('button').disabled=true
  $('password').disabled=true
  $('loginError').textContent='Open Office Library on your deployed website. Local files cannot access the private database.'
}

function categories(){return [...new Set([...cats,...docs.map(d=>d.category)])]}
function cover(d){
  return '<div class="cover" aria-hidden="true"><div class="sheet">'+escapeHTML(d.dept || d.kind)+'<br>'+escapeHTML(d.ref || date(d))+'<strong>'+escapeHTML(d.kind.toUpperCase())+'</strong>'+escapeHTML(d.title)+'</div></div>'
}

function render(){
  const categoriesNow=categories()
  const groups=['All documents','Favourites',...categoriesNow]
  if(filter>=groups.length) filter=0
  const match=(d,n)=>n===0 || (n===1 ? d.fav : d.category===groups[n])
  $('side').innerHTML=groups.map((g,n)=>(n===2?'<div class="label">Categories</div>':'')+
    '<button data-filter="'+n+'" class="'+(filter===n?'active':'')+'">'+(n<2?icon(n?'star':'book'):'<i style="--tone:'+tones[(n-2)%tones.length]+'"></i>')+
    escapeHTML(g)+'<span>'+docs.filter(d=>match(d,n)).length+'</span></button>').join('')
  const q=$('query').value.toLowerCase().trim()
  const items=docs.filter(d=>match(d,filter)&&[d.title,d.dept,d.ref,date(d),d.kind,d.category,d.filename,d.tags,d.notes].join(' ').toLowerCase().includes(q))
  const order=$('order').selectedIndex
  const byDate=d=>d.issued || new Date(d.created+19800000).toISOString().slice(0,10)
  items.sort((a,b)=>order===2?a.title.localeCompare(b.title):order===3?b.created-a.created:
    (byDate(a).localeCompare(byDate(b)) || a.created-b.created)*(order===1?1:-1))
  $('usage').textContent=size(docs.reduce((total,d)=>total+d.size,0))+' of '+(limit/1e9)+' GB file budget'
  $('heading').innerHTML=escapeHTML(groups[filter])+'<span id="count">'+items.length+'</span>'
  $('cards').innerHTML=items.map(d=>'<article class="card" tabindex="0" data-id="'+d.id+'" style="--tone:'+tones[categoriesNow.indexOf(d.category)%tones.length]+'">'+cover(d)+
    '<button class="star '+(d.fav?'on':'')+'" aria-label="Favourite '+escapeHTML(d.title)+'" aria-pressed="'+Boolean(d.fav)+'">'+icon('star')+'</button>'+
    '<div class="info"><small>'+escapeHTML(d.category)+'</small><h3>'+escapeHTML(d.title)+'</h3><p>'+escapeHTML(d.dept||d.kind)+'</p>'+
    '<div class="cardfoot"><span>'+(d.issued?'':'Added ')+date(d)+'</span><span>'+escapeHTML(ext(d).toUpperCase())+' · '+size(d.size)+'</span></div></div></article>').join('') ||
    (docs.length?'<div id="empty"><h3>No matching documents</h3><button id="reset">Show all documents</button></div>':
    '<div id="empty">'+icon('book')+'<h3>Your collection is empty</h3><p>Add a circular, order or reference file to get started.</p><button id="first">Upload a document</button></div>')
}

$('side').onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  filter=Number(b.dataset.filter)
  render()
  $('side').querySelector('.active').scrollIntoView({block:'nearest',inline:'nearest'})
}
$('cards').onclick=async e=>{
  if(e.target.id==='first')return editor()
  if(e.target.id==='reset'){filter=0;$('query').value='';return render()}
  const card=e.target.closest('article')
  if(!card)return
  const d=docs.find(item=>item.id===card.dataset.id)
  const button=e.target.closest('button')
  if(!button)return preview(d)
  button.disabled=true
  $('notice').textContent=''
  try{
    const fav=!d.fav
    await api('favourite',{fav},d.id)
    d.fav=fav
    render()
  }catch(error){$('notice').textContent=error.message;button.disabled=false}
}
$('cards').onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('article'))e.target.click()}
for(const b of [$('grid'),$('list')]){
  b.innerHTML=icon(b.id)
  b.onclick=()=>{
    $('cards').classList.toggle('list',b.id==='list')
    for(const id of ['grid','list']) $(id).classList.toggle('active',id===b.id)
  }
}
$('query').oninput=$('order').onchange=render
document.onkeydown=e=>{
  if(token&&e.key==='/'&&!modal.open&&document.activeElement!==$('query')){e.preventDefault();$('query').focus()}
}

function openDialog(title,html,large=false){
  closePreview()
  modal.classList.toggle('viewer',large)
  $('caption').textContent=title
  $('detail').innerHTML=html
  if(!modal.open) modal.showModal()
  modal.scrollTop=0
}

function editor(d){
  const options=categories().map(name=>'<option value="'+escapeHTML(name)+'"></option>').join('')
  const field=(key,label,max,extra='',wide=false)=>'<label class="'+(wide?'wide':'')+'">'+label+'<input name="'+key+'" maxlength="'+max+'" value="'+escapeHTML(d?.[key])+'" '+extra+'></label>'
  openDialog(d?'Edit document':'Upload Document','<form id="record">'+(d?'':'<label class="drop"><span id="filename">↑ Drop a file here or click to browse</span><p>PDF, Word, Excel, JPG, PNG or WebP · Up to 10 MB</p><input aria-label="Choose file" name="file" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp" required></label>')+
    '<div class="fields">'+field('title','Document title *',180,'required',true)+
    field('category','Category *',60,'list="categories" required placeholder="Choose or type a category"')+
    '<datalist id="categories">'+options+'</datalist>'+
    field('kind','Document type',60,'list="kinds" placeholder="e.g. Circular"')+
    '<datalist id="kinds"><option>Office Memorandum</option><option>Notification</option><option>Circular</option><option>Office Order</option><option>Manual</option></datalist>'+
    field('dept','Department',120)+field('ref','Memo number',120)+
    field('issued','Issue date',10,'type="date"')+field('tags','Tags',240,'placeholder="DA, salary"')+
    '<label class="wide">Remarks<textarea name="notes" maxlength="1000" rows="2">'+escapeHTML(d?.notes)+'</textarea></label></div>'+
    '<button class="primary">'+(d?'Save changes':'Upload document')+'</button></form>')
  const form=$('record')
  if(!d){
    if(filter>=2)form.elements.category.value=categories()[filter-2]
    form.elements.file.onchange=()=>{
      const file=form.elements.file.files[0]
      if(!file)return
      $('filename').textContent=file.name+' · '+size(file.size)
      form.elements.title.value=file.name.replace(/\.[^.]+$/,'').slice(0,180)
      $('problem').textContent=file.size>10485760?'File exceeds 10 MB.':''
    }
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const data=new FormData(form)
    if(!d&&data.get('file').size>10485760){$('problem').textContent='File exceeds 10 MB.';return}
    await save(form.querySelector('button'),()=>d?api('edit',Object.fromEntries(data),d.id):api('upload',data))
  }
}
$('upload').onclick=()=>editor()

async function save(button,operation){
  const original=button.textContent
  button.disabled=$('close').disabled=true
  modal.oncancel=e=>e.preventDefault()
  button.textContent='Saving…'
  $('problem').textContent=''
  try{
    await operation()
    filter=0
    $('query').value=''
    $('notice').textContent=''
    modal.close()
    await refresh()
  }catch(error){
    if(modal.open)$('problem').textContent=error.message
    else $('notice').textContent='Unlock again to refresh the collection. '+error.message
  }finally{
    button.disabled=$('close').disabled=false
    modal.oncancel=null
    button.textContent=original
  }
}

async function showPDF(file,generation,target){
  const [pdfjs, data]=await Promise.all([import('./pdf.min.mjs'),file.arrayBuffer()])
  if(generation!==viewer)return
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('asset-lib/pdf.worker.min.mjs',location.href).href
  pdfTask=pdfjs.getDocument({data,isEvalSupported:false,useWasm:false,useSystemFonts:true})
  const pdf=await pdfTask.promise
  if(generation!==viewer)return
  target.innerHTML='<div class="actions"><button id="prevPage">← Prev</button><p id="pageNo"></p><button id="nextPage">Next →</button><button id="zoom">Zoom in</button></div><div class="paper"><canvas></canvas></div>'
  const canvas=target.querySelector('canvas')
  const previous=$('prevPage'),next=$('nextPage'),label=$('pageNo')
  let current=1
  async function page(number){
    previous.disabled=next.disabled=true
    try{
      const sheet=await pdf.getPage(number)
      if(generation!==viewer)return
      const bounds=sheet.getViewport({scale:1})
      const viewport=sheet.getViewport({scale:Math.min(1600/bounds.width,2400/bounds.height)})
      canvas.width=Math.ceil(viewport.width)
      canvas.height=Math.ceil(viewport.height)
      await sheet.render({canvas,viewport}).promise
      sheet.cleanup()
      current=number
      label.textContent=number+' / '+pdf.numPages
      canvas.parentNode.scrollTo(0,0)
    }catch{
      if(generation===viewer)label.textContent='Page unavailable. Download the PDF to view it.'
    }finally{
      previous.disabled=current===1
      next.disabled=current===pdf.numPages
    }
  }
  previous.onclick=()=>page(current-1)
  next.onclick=()=>page(current+1)
  $('zoom').onclick=e=>{e.target.textContent=canvas.classList.toggle('large')?'Fit width':'Zoom in'}
  await page(1)
}

async function preview(d){
  openDialog(d.title,'<p id="details"></p><div id="preview"></div><div class="actions"><button class="primary" id="download">Download</button><button id="edit">Edit details</button><button class="danger" id="remove">Delete</button></div>',true)
  $('details').textContent=[ [d.category,d.kind,d.dept].filter(Boolean).join(' · '),[d.ref,d.issued?date(d):'',d.filename,size(d.size)].filter(Boolean).join(' · '),d.tags,d.notes ].filter(Boolean).join('\n')
  $('edit').onclick=()=>editor(d)
  $('remove').onclick=()=>{
    openDialog('Delete document?','<p>Permanently delete “'+escapeHTML(d.title)+'” and the attached file? This cannot be undone.</p><div class="actions"><button id="cancel">Cancel</button><button class="danger" id="confirm">Delete permanently</button></div>')
    $('cancel').onclick=()=>preview(d)
    $('confirm').onclick=e=>save(e.target,()=>api('delete',{},d.id))
  }
  const generation=viewer
  let content
  const mime={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'}[ext(d)]
  const download=$('download')
  async function load(){
    if(content)return generation===viewer
    download.disabled=true
    $('problem').textContent=''
    try{
      const file=await api('file',{},d.id)
      if(generation!==viewer)return false
      content=file.slice(0,file.size,mime||'application/octet-stream')
      objectURL=URL.createObjectURL(content)
      return true
    }catch(error){
      if(generation===viewer)$('problem').textContent=error.message
      return false
    }finally{download.disabled=false}
  }
  download.onclick=async()=>{
    if(!await load())return
    const link=document.createElement('a')
    link.href=objectURL
    link.download=d.filename
    link.click()
  }
  if(!mime){$('preview').textContent='Download this file to open it in Word or Excel.';return}
  const target=$('preview')
  target.textContent='Loading preview…'
  if(!await load()){target.textContent='';return}
  if(ext(d)==='pdf'){
    try{await showPDF(content,generation,target)}
    catch{target.textContent='Preview unavailable. Download the PDF to open it.'}
    return
  }
  const element=document.createElement('img')
  element.title=element.alt=d.title
  element.src=objectURL
  target.replaceChildren(element)
}
