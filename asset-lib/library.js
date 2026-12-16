const paths={star:'M12 3l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',list:'M3 5h3m3 0h12M3 12h3m3 0h12M3 19h3m3 0h12',book:'M3 3h6v18H3zM12 4l5-1 4 17-5 1z'}
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path stroke-linejoin="round" d="'+paths[k]+'"/></svg>'
let cats=[]
const tones=['#c8ff57','#83ceff','#d2a2ff','#ffb77d','#76e4ca']
const $ = id => document.getElementById(id)
const escapeHTML = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const date = d => d.issued ? d.issued.split('-').reverse().join('/') : new Date(d.created).toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata'})
const size = bytes => bytes >= 1048576 ? (bytes/1048576).toFixed(1)+' MB' : Math.ceil(bytes/1024)+' KB'
const ext = d => d.filename.split('.').pop().toLowerCase()
const modal = $('modal')
const exportButton = $('exportExcel')
let driveStatus='off'
let syncEnabled=false,syncing=false,syncSummary='',revision=0
const driveResult=new URLSearchParams(location.search).get('drive')
if(driveResult){
  const message=document.createElement('p')
  message.textContent=driveResult==='connected'?'Google Drive connected. Unlock again to continue.':
    driveResult==='account'?'Choose the configured office Google account.':
    driveResult==='permission'?'Allow both Drive permissions to enable sync. Your previous connection is unchanged.':'Drive connection incomplete. Unlock and reconnect to try again.'
  $('gate').prepend(message)
  history.replaceState(null,'',location.pathname)
}
let visibleDocs=[], exporting=false
let token='', docs=[], filter=0, expires, objectURL='', viewer=0, pdfTask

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
  revision++
  syncing=false
  syncSummary=''
  $('syncStatus').textContent=''
  clearTimeout(expires)
  docs=[]
  driveStatus='off'
  syncEnabled=false
  $('upload').disabled=true
  $('driveBar').hidden=true
  $('driveLabel').textContent=''
  $('driveInfo').textContent=''
  visibleDocs=[]
  exportButton.disabled=true
  exportButton.removeAttribute('title')
  cats=[]
  filter=0
  modal.close()
  closePreview()
  for(const id of ['side','cards','heading','notice','usage']) $(id).replaceChildren()
  $('query').value=''
  $('pin').value=''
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

async function refresh(initial=false){
  const version=++revision
  let next=[],after=0,nextCats,nextDrive
  do{
    const result=await api('list',{},'',after)
    if(version!==revision)return
    if(!after){
      nextCats=result.categories || []
      nextDrive=result.drive || 'off'
    }
    next.push(...result.docs)
    after=result.docs.length===150 ? result.docs.at(-1).cursor : 0
  }while(after)
  cats=nextCats
  docs=next
  if(initial || driveStatus!==nextDrive){
    driveStatus=nextDrive
    showDriveStatus(initial)
  }
  render()
}

async function showDriveStatus(initial=false){
  const session=token
  syncEnabled=false
  const display=(state,label,info)=>{
    if(!session || session!==token)return
    $('driveBar').dataset.state=state
    $('upload').disabled=state!=='connected'
    $('driveSettings').disabled=state==='checking' || driveStatus==='off'
    $('driveLabel').textContent=label
    $('driveInfo').textContent=info
  }
  if(driveStatus==='off')return display('error','Uploads paused','Google Drive is not configured.')
  if(driveStatus!=='connected')return display('ready','Uploads paused','Connect Google Drive in Settings.')
  display('checking','Google Drive','Checking connection…')
  try{
    const {email,sync}=await api('driveAccount')
    if(session!==token)return
    if(!email)throw new Error()
    syncEnabled=!!sync
    display('connected','Google Drive connected',email)
    if(initial && syncEnabled)syncDrive()
    else if(!syncEnabled)showSync('Reconnect in Settings to enable automatic sync.',true)
  }catch{
    display('error','Uploads paused','Open Settings to check the Drive connection.')
  }
}

$('driveSettings').onclick=()=>{
  const linked=driveStatus==='connected'
  const label=linked?'Reconnect Drive':'Connect Google Drive'
  openDialog('Settings','<h3>Google Drive</h3><p id="storageDescription"></p><div class="actions"><button class="primary" id="syncDrive">Sync from Drive</button><button id="driveConnect">'+label+'</button></div><p role="status" id="syncReport"></p>')
  $('storageDescription').textContent=$('driveBar').dataset.state==='error'?
    'Could not verify Drive access. Check the office folder and reconnect if needed.':
    syncEnabled?'New files sync automatically after each unlock. You can also sync now. Folder names become categories. Existing entries stay unchanged. Files you removed from the register can reappear if still in Drive.':
    'Connect the office account and allow both Drive permissions to enable sync. Google grants read access across Drive. This app scans only Xoffice Library and its private subfolders.'
  updateSyncControls()
  $('syncDrive').onclick=()=>syncDrive()
  $('driveConnect').onclick=connectDrive
}

function updateSyncControls(){
  if(!$('syncDrive'))return
  $('syncDrive').disabled=syncing || !syncEnabled
  $('driveConnect').disabled=syncing
  $('syncReport').textContent=syncSummary
}

function showSync(message,error=false,details=message){
  syncSummary=details
  $('syncStatus').textContent=message
  $('syncStatus').dataset.error=String(error)
  updateSyncControls()
}

async function syncDrive(){
  if(syncing || !token || !syncEnabled)return
  const session=token,queue=[null]
  syncing=true
  let added=0,existing=0,skipped=0,error=''
  showSync('Syncing from Drive…')
  try{
    while(queue.length && session===token){
      const page=await api('syncDrive',{cursor:queue.shift()})
      if(session!==token)return
      added+=page.added
      existing+=page.existing
      skipped+=page.skipped
      queue.push(...page.more)
      if(added)showSync('Syncing from Drive… '+added+' added')
    }
  }catch(e){error='Sync stopped. '+e.message}
  if(session!==token)return
  try{await refresh()}catch(e){error+=' Unlock again to refresh the register.'}
  if(session!==token)return
  syncing=false
  const totals=added+' added · '+existing+' already registered · '+skipped+' skipped'
  const time=new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})
  showSync(error || 'Synced at '+time+(added?' · '+added+' added':'')+(skipped?' · '+skipped+' skipped':''),!!error,
    (error?error+' ':'')+totals+(skipped?' (shared, unsupported, missing checksum or over 10 MB)':''))
}

async function connectDrive(event){
  const button=event.currentTarget
  button.disabled=true
  try{
    const {url}=await api('driveConnect')
    if(new URL(url).origin!=='https://accounts.google.com')throw new Error('Unexpected sign-in destination.')
    location.assign(url)
  }catch(error){if(modal.open && button.isConnected)$('problem').textContent=error.message}
  finally{button.disabled=false}
}

$('gate').onsubmit=async event=>{
  event.preventDefault()
  const button=$('gate').querySelector('button')
  button.disabled=true
  button.textContent='Opening library…'
  $('loginError').textContent=''
  try{
    const result=await api('login',{pin:$('pin').value})
    token=result.token
    expires=setTimeout(()=>lock('Your one-hour session ended.'),3600000)
    await refresh(true)
    if(!token)return
    $('gate').hidden=true
    $('library').hidden=false
    $('query').focus()
  }catch(error){lock(error.message)}
  finally{
    $('pin').value=''
    button.disabled=false
    button.textContent='Unlock library →'
  }
}
if(location.protocol==='file:'){
  $('gate').querySelector('button').disabled=true
  $('pin').disabled=true
  $('loginError').textContent='Open Office Library on your deployed website. Local files cannot access the private database.'
}

function categories(){return [...new Set([...cats,...docs.map(d=>d.category)])]}

function manageCategories(){
  const names=categories()
  const entries=names.map((name,i)=>{
    const count=docs.filter(d=>d.category===name).length
    return '<div class="categoryRow"><span>'+escapeHTML(name)+' <small>('+count+')</small></span>'+
      '<button data-rename="'+i+'">Rename</button><button class="danger" data-delete="'+i+'">Delete</button></div>'
  }).join('')
  openDialog('Manage categories','<form id="addCategory" class="categoryRow"><input aria-label="New category" placeholder="New category" maxlength="60" required><button class="primary">＋ Add</button></form>'+entries)
  $('addCategory').onsubmit=e=>{
    e.preventDefault()
    save(e.target.querySelector('button'),()=>api('category',{operation:'create',name:e.target.querySelector('input').value}))
  }
  for(const button of modal.querySelectorAll('[data-rename],[data-delete]')){
    button.onclick=()=>{
      const rename=button.hasAttribute('data-rename')
      const previous=names[button.dataset.rename ?? button.dataset.delete]
      const count=docs.filter(d=>d.category===previous).length
      const blocked=!rename && count && previous.toLowerCase()==='uncategorised'
      const message=blocked?'Move these documents to another category first.':
        count?'All '+count+' document(s) will move to Uncategorised. No files will be deleted.':'This category is empty.'
      openDialog(rename?'Rename category':'Delete category?',
        '<form id="changeCategory">'+(rename?'<label>Category name<input maxlength="60" required value="'+escapeHTML(previous)+'"></label>':
        '<p><b>'+escapeHTML(previous)+'</b></p><p>'+message+'</p>')+
        '<div class="actions"><button type="button" id="backCategories">Back</button>'+
        (blocked?'':'<button type="submit" class="'+(rename?'primary':'danger')+'">'+(rename?'Save name':'Delete category')+'</button>')+'</div></form>')
      $('backCategories').onclick=manageCategories
      const form=$('changeCategory')
      if(rename)form.querySelector('input').select()
      form.onsubmit=e=>{
        e.preventDefault()
        if(!blocked)save(form.querySelector('[type=submit]'),()=>api('category',{operation:rename?'rename':'delete',previous,name:form.querySelector('input')?.value}))
      }
    }
  }
}
$('manage').onclick=manageCategories

function listRow(d,star,tone){
  return `<article class="card fileRow" tabindex="0" data-id="${d.id}" style="--tone:${tone}">
    <div class="fileName"><h3>${escapeHTML(d.title)}</h3><p>${escapeHTML(d.filename)}</p></div>
    <div class="fileCategory">${escapeHTML(d.category)}</div>
    <div class="fileRef">${escapeHTML(d.ref||'—')}<p>${escapeHTML(d.dept||d.kind)}</p></div>
    <div class="fileDate">${d.issued?'':'Added '}${date(d)}</div>
    <div class="fileSize">${escapeHTML(ext(d).toUpperCase())}<p>${size(d.size)}</p></div>
    ${star}</article>`
}
function cover(d){
  return '<div class="cover" aria-hidden="true"><div class="sheet">'+escapeHTML(d.dept || d.kind)+'<br>'+escapeHTML(d.ref || date(d))+'<strong>'+escapeHTML(d.kind.toUpperCase())+'</strong>'+escapeHTML(d.title)+'</div></div>'
}

const indiaDate = timestamp => new Date(timestamp+19800000).toISOString().slice(0,10)

exportButton.onclick=async()=>{
  if(!token || exporting || !visibleDocs.length)return
  const session=token
  exporting=true
  exportButton.disabled=true
  exportButton.textContent='Preparing Excel…'
  $('notice').textContent=''
  try{
    const book=new ExcelJS.Workbook()
    const sheet=book.addWorksheet('Office Library',{
      views:[{state:'frozen',xSplit:1,ySplit:1}],
      pageSetup:{orientation:'landscape',paperSize:8,fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:1'}
    })
    const columns=[
      ['Document title',40],['Category',24],['Memo number',26],['Issue date',17],
      ['Department',28],['Document type',24],['Filename',36],['File type',14],
      ['Size (KB)',16],['Uploaded',17],['Favourite',15],['Tags',28],['Remarks',45]
    ]
    sheet.columns=columns.map(([header,width])=>({header,width}))
    const header=sheet.getRow(1)
    header.height=26
    header.font={bold:true,color:{argb:'FFC8FF57'}}
    header.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF16191D'}}
    header.alignment={vertical:'middle'}
    for(const d of visibleDocs){
      const row=sheet.addRow([
        d.title,d.category,d.ref,d.issued?new Date(d.issued):null,d.dept,d.kind,
        d.filename,ext(d).toUpperCase(),d.size/1024,new Date(indiaDate(d.created)),
        d.fav?'Yes':'No',d.tags,d.notes
      ])
      row.alignment={vertical:'middle',wrapText:true}
      if(row.number%2===0)row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF1F6EB'}}
      row.getCell(4).numFmt=row.getCell(10).numFmt='dd/mm/yyyy'
      row.getCell(9).numFmt='#,##0.00'
    }
    sheet.autoFilter={from:'A1',to:{row:sheet.rowCount,column:columns.length}}
    const data=await book.xlsx.writeBuffer()
    if(session!==token)return
    const link=document.createElement('a')
    const url=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
    link.href=url
    link.download='Office-Library-'+indiaDate(Date.now())+'.xlsx'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }catch{
    if(session===token)$('notice').textContent='Could not create the Excel file. Reload the library and try again.'
  }finally{
    exporting=false
    exportButton.disabled=!visibleDocs.length
    exportButton.textContent='↓ Export Excel'
  }
}

function render(){
  const categoriesNow=categories()
  const groups=['All documents','Favourites',...categoriesNow]
  if(filter>=groups.length) filter=0
  const match=(d,n)=>n===0 || (n===1 ? d.fav : d.category===groups[n])
  $('side').innerHTML=groups.map((g,n)=>(n===2?'<div class="label">Categories</div>':'')+
    '<button data-filter="'+n+'" class="'+(filter===n?'active':'')+'">'+(n<2?icon(n?'star':'book'):'<i style="--tone:'+tones[(n-2)%tones.length]+'"></i>')+
    escapeHTML(g)+'<span>'+docs.filter(d=>match(d,n)).length+'</span></button>').join('')
  const terms=$('query').value.toLowerCase().trim().split(/\s+/)
  const items=docs.filter(d=>{
    const text=[d.title,d.dept,d.ref,date(d),d.kind,d.category,d.filename,d.tags,d.notes].join(' ').toLowerCase()
    return match(d,filter)&&terms.every(term=>text.includes(term))
  })
  const order=$('order').selectedIndex
  const byDate=d=>d.issued || indiaDate(d.created)
  items.sort((a,b)=>order===2?a.title.localeCompare(b.title):order===3?b.created-a.created:
    (byDate(a).localeCompare(byDate(b)) || a.created-b.created)*(order===1?1:-1))
  visibleDocs=items
  exportButton.disabled=exporting || !items.length
  exportButton.title='Export the current list ('+items.length+' documents)'
  const linked=docs.filter(d=>d.driveId).length
  $('driveBar').hidden=false
  $('usage').textContent=driveStatus==='connected'?linked+' in Drive · '+(docs.length-linked)+' in Turso only':
    docs.length+' documents · uploads paused'
  $('heading').innerHTML=escapeHTML(groups[filter])+'<span id="count">'+items.length+'</span>'
  const list=$('cards').classList.contains('list')
  const head=list&&items.length?'<div class="fileRow fileHead"><span>Document / File</span><span>Category</span><span>Memo / Department</span><span>Date</span><span>File type</span></div>':''
  const emptyCategory=filter>=2 && !$('query').value.trim()
  $('cards').innerHTML=head+items.map(d=>{
    const tone=tones[categoriesNow.indexOf(d.category)%tones.length]
    const star='<button class="star '+(d.fav?'on':'')+'" aria-label="Favourite '+escapeHTML(d.title)+'" aria-pressed="'+Boolean(d.fav)+'">'+icon('star')+'</button>'
    if(list)return listRow(d,star,tone)
    return '<article class="card" tabindex="0" data-id="'+d.id+'" style="--tone:'+tone+'">'+cover(d)+star+
    '<div class="info"><small>'+escapeHTML(d.category)+'</small><h3>'+escapeHTML(d.title)+'</h3><p>'+escapeHTML(d.dept||d.kind)+'</p>'+
    '<div class="cardfoot"><span>'+(d.issued?'':'Added ')+date(d)+'</span><span>'+escapeHTML(ext(d).toUpperCase())+' · '+size(d.size)+'</span></div></div></article>'
  }).join('') ||
    (emptyCategory?'<div id="empty"><h3>This category is empty</h3><button id="first">Upload to this category</button></div>':
    docs.length?'<div id="empty"><h3>No matching documents</h3><button id="reset">Show all documents</button></div>':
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
function view(mode){
  $('cards').classList.toggle('list',mode==='list')
  for(const id of ['grid','list']){
    $(id).classList.toggle('active',id===mode)
    $(id).setAttribute('aria-pressed',String(id===mode))
  }
}
view('list')
try{if(localStorage.getItem('library-view')==='grid')view('grid')}catch{}
for(const b of [$('grid'),$('list')]){
  b.innerHTML=icon(b.id)
  b.onclick=()=>{
    view(b.id)
    try{localStorage.setItem('library-view',b.id)}catch{}
    render()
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
  if(d.driveId){
    $('remove').textContent='Remove from library'
    const link=document.createElement('a')
    link.href='https://drive.google.com/open?id='+encodeURIComponent(d.driveId)
    link.target='_blank'
    link.rel='noopener noreferrer'
    link.textContent='Open in Drive ↗'
    $('download').after(link)
  }else if(driveStatus==='connected'){
    const copy=document.createElement('button')
    copy.textContent='Copy to Drive'
    $('download').after(copy)
    copy.onclick=()=>{
      openDialog('Copy to office Drive?','<p>Save a copy of '+escapeHTML(d.filename)+' in Xoffice Library. After verification, the library will read from Drive. The original stays in Turso.</p><button id="copyNow">Copy and verify</button>')
      $('copyNow').onclick=e=>save(e.target,()=>api('copyDrive',{},d.id))
    }
  }
  $('remove').onclick=()=>{
    openDialog('Delete document?','<p>Permanently delete “'+escapeHTML(d.title)+'” and the attached file? This cannot be undone.</p><div class="actions"><button id="cancel">Cancel</button><button class="danger" id="confirm">Delete permanently</button></div>')
    $('cancel').onclick=()=>preview(d)
    if(d.driveId){
      $('caption').textContent='Remove from library?'
      $('detail').querySelector('p').textContent='Remove “'+d.title+'” and any Turso backup from the register? The file stays in Drive and will return on the next sync unless you move it outside Xoffice Library.'
      $('confirm').textContent='Remove from library'
    }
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
