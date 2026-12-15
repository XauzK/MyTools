'use strict'
const $=id=>document.getElementById(id)
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const code=n=>'CMOE'+String(n).padStart(3,'0')
const money=n=>'₹'+(n/100).toLocaleString('en-IN',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2})
const date=s=>s.split('-').reverse().join('/')
const total=rows=>rows.reduce((n,r)=>n+r.paise,0)
const conditions=['In use','In store','In repair','Unserviceable','Missing','Disposed','Unverified']
const headers=['Sl. No','Type of Asset','Date of Purchase','Purchase Value (Rs)','To Whom Issue','Sanction No','Asset Identification Number']
const values=(r,i)=>[i+1,r.type,date(r.purchased),r.paise/100,r.location,r.sanction,code(r.id)]
const options=list=>list.map(v=>'<option>'+esc(v)+'</option>').join('')
const unique=key=>[...new Set(rows.map(r=>r[key]))].sort()
const dialog=$('modal')
let rows=[],visible=[],view='all',selected=new Set(),pin=sessionStorage.getItem('xauz_session_pin')||'',generation=0
function panel(title,content,submit,save){
 dialog.innerHTML='<div class="row spread"><h2>'+esc(title)+'</h2><button id="close" aria-label="Close">✕</button></div><form>'+content+'<p id="err" role="alert"></p>'+(submit?'<button class="primary" id="save">'+submit+'</button>':'')+'</form>'
 $('close').onclick=()=>dialog.close()
 dialog.oncancel=e=>{if($('save')?.disabled)e.preventDefault()}
 dialog.querySelector('form').onsubmit=async e=>{
  e.preventDefault()
  if(!save||$('save').disabled)return
  const button=$('save')
  button.disabled=$('close').disabled=true
  try{await save(new FormData(e.target))}
  catch(err){$('err').textContent=err.message}
  finally{button.disabled=$('close').disabled=false}
 }
 if(!dialog.open)dialog.showModal()
}
function unlock(){
 panel('Office access','<p>Use your Office PIN to open the CMOE register.</p><label>Office PIN<input type="password" autocomplete="off" name="pin" required autofocus></label>','Unlock',async data=>{
  pin=String(data.get('pin')||'').trim()
  await load()
 })
}
async function api(body){
 const current=generation
 const res=await fetch('/api/assets',{method:body?'POST':'GET',cache:'no-store',headers:{'X-Office-Pin':pin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})
 if(current!==generation)throw Error('Register locked.')
 if(!res.headers.get('content-type')?.includes('application/json'))throw Error('Open this page through the Cloudflare Pages site.')
 const data=await res.json()
 if(current!==generation)throw Error('Register locked.')
 if(!res.ok)throw Error(data.error||'Unable to load assets.')
 return data.rows
}
function info(text){$('info').textContent=text}
async function load(){
 rows=await api()
 try{sessionStorage.setItem('xauz_session_pin',pin);sessionStorage.setItem('xauz_index_unlocked','1')}catch(_){}
 selected.clear()
 dialog.close()
 sync()
 info('Updated '+new Date().toLocaleTimeString())
 const linked=rows.find(r=>code(r.id)===location.hash.slice(1))
 if(linked)profile(linked)
}
async function save(body){
 const changes=await api(body)
 const map=new Map(rows.map(r=>[r.id,r]))
 for(const r of changes)map.set(r.id,r)
 rows=[...map.values()].sort((a,b)=>a.id-b.id)
 dialog.close()
 sync()
 clearFilters()
 info('Saved '+code(changes[0].id)+(changes.length>1?' – '+code(changes.at(-1).id):''))
}
function sync(){
 for(const [key,title,list] of [['type','All types',unique('type')],['location','All locations',unique('location')],['status','All conditions',conditions]]){
  const el=$(key),prev=el.value
  el.innerHTML='<option value="">'+title+'</option>'+options(list)
  if(list.includes(prev))el.value=prev
 }
 $('places').innerHTML=options(unique('location'))
 $('types').innerHTML=options(unique('type'))
 $('stats').innerHTML=[['Registered assets',rows.length],['Purchase value',money(total(rows))],['Locations',unique('location').length],['In repair',rows.filter(r=>r.status==='In repair').length]].map(([k,v])=>'<div class="card"><small>'+k+'</small><strong>'+v+'</strong></div>').join('')
 render()
}
function clearFilters(){
 for(const id of ['search','type','location','status'])$(id).value=''
 view='all'
 render()
}
function render(){
 const q=$('search').value.toLowerCase().trim()
 visible=rows.filter(r=>['type','location','status'].every(k=>!$(k).value||$(k).value===r[k])&&
   (q.startsWith('sanction:')?r.sanction.toLowerCase()===q.slice(9).trim():
   [code(r.id),r.type,r.model,r.serial,r.location,r.sanction].join(' ').toLowerCase().includes(q)))
 selected=new Set(visible.filter(r=>selected.has(r.id)).map(r=>r.id))
 document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',view===b.dataset.view))
 $('empty').hidden=!!visible.length
 $('empty').textContent=!pin?'Register locked.':rows.length?'No matching assets.':'Import Sheet1 from Excel or register your first asset.'
 const groups=view!=='all'
 const titles=groups?[view==='location'?'Issued to':'Sanction no.','Assets','Purchase value','']:['<input type="checkbox" id="every" aria-label="Select all visible">','Asset ID','Type of asset','Purchased','Issued to','Sanction no.','Purchase value','Condition']
 $('head').innerHTML='<tr>'+titles.map(t=>'<th class="'+(t==='Purchase value'?'num':'')+'">'+t+'</th>').join('')+'</tr>'
 if(groups){
  const list=new Map()
  visible.forEach(r=>{if(!list.has(r[view]))list.set(r[view],[]);list.get(r[view]).push(r)})
  $('body').innerHTML=[...list].map(([name,rs])=>'<tr><td>'+esc(name)+'</td><td>'+rs.length+'</td><td class="num">'+money(total(rs))+'</td><td><button data-group="'+esc(name)+'">View assets →</button></td></tr>').join('')
 }else{
  $('body').innerHTML=visible.map(r=>`<tr><td><input type="checkbox" aria-label="Select ${code(r.id)}" data-select="${r.id}" ${selected.has(r.id)?'checked':''}></td><td><button class="id" data-id="${r.id}">${code(r.id)}</button></td><td>${esc(r.type)}</td><td>${date(r.purchased)}</td><td>${esc(r.location)}</td><td>${esc(r.sanction)}</td><td class="num">${money(r.paise)}</td><td><span class="tag ${r.status==='In use'?'good':''}">${esc(r.status)}</span></td></tr>`).join('')
  $('every').checked=!!visible.length&&visible.length===selected.size
  $('every').indeterminate=selected.size>0&&selected.size<visible.length
  $('every').onchange=e=>{selected=new Set(e.target.checked?visible.map(r=>r.id):[]);render()}
 }
 $('summary').innerHTML='<div>'+visible.length+' assets · '+money(total(visible))+'</div><div>'+(selected.size?selected.size+' selected for output':'Output includes all visible assets')+'</div>'
 for(const id of ['print','excel','labels'])$(id).disabled=!visible.length
 for(const id of ['import','add'])$(id).disabled=!pin
}
$('body').onclick=e=>{
 const d=e.target.dataset
 if(d.id)profile(rows.find(r=>r.id===Number(d.id)))
 if(d.select){if(e.target.checked)selected.add(+d.select);else selected.delete(+d.select);render()}
 if(d.group){
  if(view==='location')$('location').value=d.group
  else $('search').value='Sanction: '+d.group
  view='all';render()
 }
}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;selected.clear();render()})
document.querySelector('.filters').oninput=()=>{selected.clear();render()}
$('reset').onclick=()=>{selected.clear();clearFilters()}
const field=(label,key,v='',attrs='')=>'<label>'+label+'<input name="'+key+'" maxlength="120" value="'+esc(v)+'" '+attrs+'></label>'
function profile(r){
 const fields={'Issued to':r.location,'Purchased':date(r.purchased),'Value':money(r.paise),'Sanction no.':r.sanction,Condition:r.status,Model:r.model,Serial:r.serial,Notes:r.notes}
 panel(code(r.id),'<h3>'+esc(r.type)+'</h3><dl>'+Object.entries(fields).map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v||'—')+'</dd>').join('')+'</dl><div class="row"><button type="button" id="edit">Edit</button><button type="button" id="move" class="primary">Transfer</button><button type="button" id="single">Print label</button></div><h3>Asset history</h3>'+r.history.slice().reverse().map(h=>'<p>'+esc(h.date?date(h.date):new Date(h.at).toLocaleDateString('en-GB'))+' · '+esc(h.event)+(h.to?' · '+esc(h.before.location)+' → '+esc(h.to)+' '+esc(h.reference):'')+(h.event==='Updated'?' · Previous condition: '+esc(h.before.status):'')+'</p>').join(''))
 $('edit').onclick=()=>entry(r)
 const supplies=document.createElement('div')
 supplies.className='row'
 supplies.innerHTML='<a href="stock.html?asset='+r.id+'">Consumable history ↗</a>'+(r.status==='Disposed'?'':'<a href="stock.html?asset='+r.id+'&issue=1">Issue consumable ↗</a>')
 $('single').parentElement.after(supplies)
 $('single').onclick=()=>{dialog.close();printRows([r],true)}
 $('move').onclick=()=>panel('Transfer '+code(r.id),'<p>From '+esc(r.location)+'</p><div class="fields">'+field('New location','location','','required list="places"')+field('Transfer date','date','','type="date" required min="'+r.purchased+'"')+field('Order / recipient','reference')+'</div>','Confirm transfer',data=>{
  if(data.get('location').trim()===r.location)throw Error('Choose a different location.')
  return save({action:'transfer',id:r.id,version:r.version,...Object.fromEntries(data)})
 })
}
function entry(r){
 panel(r?'Edit '+code(r.id):'New assets','<div class="fields">'+field('Type of asset','type',r?.type,'list="types" required')+field('Purchase date','purchased',r?.purchased,'type="date" required')+field('Unit price (₹)','price',r?r.paise/100:'','type="number" step=".01" min="0" required')+field('Sanction number','sanction',r?.sanction,'required')+field('Brand / model','model',r?.model)+'<label>Condition<select name="status">'+options(conditions)+'</select></label>'+field('Notes','notes',r?.notes)+(r?field('Serial number','serial',r.serial):field('Quantity','qty',1,'id="qty" type="number" min="1" max="100" required'))+'</div>'+(r?'<p>Use Transfer to change the location.</p>':'<div id="units"></div><p id="batch"></p>'),r?'Save changes':'Register assets',data=>{
  const row=Object.fromEntries(data)
  row.paise=Math.round(Number(row.price)*100)
  if(r)return save({action:'edit',id:r.id,version:r.version,row:{...row,location:r.location}})
  const {type,model,notes,paise,status,sanction,purchased}=row
  return save({action:'add',rows:Array.from({length:+row.qty},(_,i)=>({type,model,notes,paise,status,sanction,purchased,location:row['place'+i],serial:row['sn'+i]}))})
 })
 if(r){dialog.querySelector('select').value=r.status;return}
 const quantity=()=>{
  const n=Math.max(0,Math.min(100,Math.floor(+$('qty').value)))
  const units=$('units')
  while(units.children.length>n)units.lastElementChild.remove()
  for(let i=units.children.length;i<n;i++)units.insertAdjacentHTML('beforeend','<div class="fields">'+field((i+1)+'. Issued to','place'+i,'','list="places" required')+field('Serial number','sn'+i)+'</div>')
  $('batch').textContent='Total '+money(n*Math.round(+dialog.querySelector('[name=price]').value*100))+' · CMOE IDs assigned on save'
 }
 $('qty').oninput=quantity
 dialog.querySelector('[name=price]').oninput=quantity
 quantity()
}
$('add').onclick=()=>entry()
function importDate(v,format=''){
 if(v instanceof Date){
  // Sheets interpreted some D/M entries as M/D. Recover the displayed day first.
  const iso=v.toISOString().slice(0,10)
  if(/^m{1,2}\/d{1,2}\//i.test(format)&&v.getUTCDate()<=12){
   return iso.slice(0,5)+iso.slice(8)+'-'+iso.slice(5,7)
  }
  return iso
 }
 const match=String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d\d|\d{4})$/)
 if(!match)return ''
 const [,day,month,y]=match
 return (y.length===2?'20'+y:y)+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0')
}
$('import').onclick=()=>$('file').click()
$('file').onchange=async e=>{
 const file=e.target.files[0],current=generation
 e.target.value=''
 if(!file)return
 try{
  if(file.size>5000000)throw Error('Choose a workbook smaller than 5 MB.')
  const book=new ExcelJS.Workbook()
  await book.xlsx.load(await file.arrayBuffer())
  if(current!==generation)return
  const sheet=book.getWorksheet('Sheet1')
  if(!sheet||headers.some((h,i)=>sheet.getRow(1).getCell(i+1).text.trim()!==h))throw Error('Use Sheet1 with the seven original Asset Register headings.')
  const ids=new Set(rows.map(r=>r.id)),batch=[],issues=[]
  sheet.eachRow((row,n)=>{
   if(n===1)return
   const text=i=>row.getCell(i).text.trim()
   if(![2,3,4,5,6,7].some(i=>text(i)))return
   const id=Number(text(7).match(/^CMOE(\d+)$/i)?.[1]),v=row.getCell(3).value
   const purchased=importDate(v,row.getCell(3).numFmt)
   const price=Number(text(4).replace(/[₹,]/g,''))
   if(!id||code(id)!==text(7).toUpperCase()||ids.has(id))issues.push('Row '+n+' · duplicate or invalid ID '+text(7))
   ids.add(id)
   if(!text(2)||!text(4)||!text(5)||!text(6)||!Number.isFinite(price)||price<0||!purchased||isNaN(Date.parse(purchased))||new Date(purchased).toISOString().slice(0,10)!==purchased)issues.push('Row '+n+' · check purchase details')
   batch.push({id,type:text(2),purchased,paise:Math.round(price*100),location:text(5),sanction:text(6),status:'Unverified'})
  })
  if(issues.length||!batch.length||batch.length>500)throw Error(issues.slice(0,5).join(' · ')||'Choose 1–500 rows.')
  panel('Review Sheet1','<p>'+batch.length+' assets · '+money(total(batch))+' · Purchase dates use DD/MM/YYYY. Condition unverified. Other sheets are excluded.</p>'+
  '<div class="scroll"><table>'+batch.map(r=>'<tr><td>'+code(r.id)+'</td><td>'+esc(r.type)+'</td><td>'+esc(r.location)+'</td><td>'+money(r.paise)+'</td><td>'+date(r.purchased)+'</td><td>'+esc(r.sanction)+'</td></tr>').join('')+'</table></div>','Import '+batch.length+' assets',()=>save({action:'import',rows:batch}))
 }catch(err){panel('Import unavailable','<p>'+esc(err.message)+'</p>')}
}
const output=()=>selected.size?visible.filter(r=>selected.has(r.id)):visible
$('excel').onclick=async()=>{
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Sheet1',{views:[{state:'frozen',ySplit:1}]})
 sheet.addRow(headers)
 sheet.columns.forEach((c,i)=>c.width=[10,28,20,23,27,23,33][i])
 sheet.getColumn(4).numFmt='#,##0.00'
 const details=book.addWorksheet('Details')
 details.addRow(['ID','Model','Serial number','Condition','Notes'])
 output().forEach((r,i)=>{sheet.addRow(values(r,i));details.addRow([code(r.id),r.model,r.serial,r.status,r.notes])})
 details.columns.forEach(c=>c.width=26)
 for(const s of [sheet,details]){
  s.getRow(1).font={bold:true}
  s.getRow(1).eachCell(c=>c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFC6E0B4'}})
 }
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]))
 a.download='CMOE-Asset-Register.xlsx';a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function printRows(list,labels){
 $('paper').innerHTML=labels?list.map(r=>{
  const qr=qrcode(0,'M')
  qr.addData(location.origin+location.pathname+'#'+code(r.id));qr.make()
  return '<div class="sticker">'+qr.createSvgTag(4,16)+'<div>CMOE · OFFICE PROPERTY<br><b>'+code(r.id)+'</b><br>'+esc(r.type)+'</div></div>'
 }).join(''):'<h3>CMOE · Asset Register</h3><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+list.map((r,i)=>'<tr>'+values(r,i).map((v,j)=>'<td>'+(j===3?money(r.paise):esc(v))+'</td>').join('')+'</tr>').join('')+'</tbody></table><h4>'+list.length+' assets · '+money(total(list))+'</h4>'
 window.print()
}
window.onafterprint=()=>$('paper').replaceChildren()
$('print').onclick=()=>printRows(output(),false)
$('labels').onclick=()=>printRows(output(),true)
function lock(){
 generation++
 pin=''
 rows=[]
 selected.clear()
 $('paper').replaceChildren()
 sessionStorage.removeItem('xauz_session_pin')
 sessionStorage.removeItem('xauz_index_unlocked')
 info('')
 clearFilters();sync();unlock()
}
$('lock').onclick=lock
$('refresh').onclick=async()=>{
 if(!pin)return unlock()
 try{await load()}catch(e){lock();$('err').textContent=e.message}
}
dialog.addEventListener('close',()=>{if(!dialog.open)dialog.replaceChildren()})
window.addEventListener('hashchange',()=>{
 const r=rows.find(r=>code(r.id)===location.hash.slice(1))
 if(r)profile(r)
})
sync()
$('refresh').click()
