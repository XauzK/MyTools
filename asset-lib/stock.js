'use strict'
const $=id=>document.getElementById(id)
const main=document.querySelector('main'),modal=$('modal')
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money=n=>'₹'+(n/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})
const qty=q=>String(q/1000)
const date=d=>d.split('-').reverse().join('/')
const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10)
const code=n=>'CMOE'+String(n).padStart(3,'0')
const sum=(list,key)=>list.reduce((s,r)=>s+r[key],0)
const item=id=>state.items.find(i=>i.id===Number(id))
const asset=id=>assets.find(a=>a.id===Number(id))
const doc=id=>state.docs.find(d=>d.id===Number(id))
const unique=a=>[...new Set(a.filter(Boolean))].sort()
const status=i=>!i.last?'No entries':!i.qty?'Empty':i.qty<=i.min?'Low':'In stock'
const outgoing=d=>['Issue','Damage','Decrease'].includes(d.kind)
const button=(action,title,id='',cls='')=>'<button type="button" class="'+cls+'" data-action="'+action+'" data-id="'+esc(id)+'">'+esc(title)+'</button>'
const field=(label,name,value='',attrs='')=>'<label>'+esc(label)+'<input name="'+name+'" maxlength="200" value="'+esc(value)+'" '+attrs+'></label>'
const options=(list,current='')=>list.map(entry=>{
 const [v,label]=Array.isArray(entry)?entry:[entry,entry]
 return '<option value="'+esc(v)+'" '+(String(v)===String(current)?'selected':'')+'>'+esc(label)+'</option>'
}).join('')
const catalog={
 'Paper & stationery':[['A4 paper','Reams'],['Legal paper','Reams'],['Envelopes','Nos.'],['Pens','Nos.'],['Staples','Boxes'],['File covers','Nos.'],['Adhesive tape','Rolls']],
 'Printer supplies':[['Toner cartridge','Nos.'],['Ink refill','Bottles'],['Printer drum','Nos.']],
 'IT & electrical':[['USB cable','Nos.'],['Batteries','Packs'],['LED bulb','Nos.'],['Mouse','Nos.'],['Keyboard','Nos.']],
 'Cleaning & hygiene':[['Floor cleaner','Litres'],['Hand wash','Litres'],['Tissue paper','Boxes'],['Bin liners','Rolls']],
 'Pantry':[['Drinking water','Bottles'],['Tea','Kg'],['Sugar','Kg']],
 'Other':[]
}
const templates=Object.entries(catalog).flatMap(([category,list])=>list.map(([name,unit])=>({category,name,unit})))
const nav=['Inventory','Receipts','Issues','Ledger','Locations','Summary','Purchase plan','Verification']
const kinds=['Opening','Receipt','Issue','Return','Increase','Decrease','Damage','Reversal']
let state,assets=[],pin=sessionStorage.getItem('xauz_session_pin')||'',view=nav[0],report,epoch=0,first=true
function panel(title,html,label,submit){
 modal.innerHTML='<div class="row spread"><h2>'+esc(title)+'</h2>'+button('close','✕')+'</div><form>'+html+'<p id="err" role="alert"></p>'+(label?'<button class="primary" id="save">'+label+'</button>':'')+'</form>'
 const form=modal.querySelector('form')
 modal.oncancel=e=>{if(form.ariaBusy==='true')e.preventDefault()}
 form.onsubmit=async e=>{
  e.preventDefault()
  if(!submit||form.ariaBusy==='true')return
  form.ariaBusy='true'
  modal.querySelectorAll('button').forEach(b=>b.disabled=true)
  try{await submit(Object.fromEntries(new FormData(form)),form)}
  catch(e){if($('err'))$('err').textContent=e.message}
  finally{form.ariaBusy='false';if(form.isConnected)modal.querySelectorAll('button').forEach(b=>b.disabled=false)}
 }
 if(!modal.open)modal.showModal()
 modal.scrollTop=0
}
async function api(resource,data){
 const version=epoch
 const response=await fetch('/api/'+resource,{cache:'no-store',method:data?'POST':'GET',headers:{'Content-Type':'application/json','X-Office-Pin':pin},body:data?JSON.stringify({...data,revision:state.revision}):undefined})
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Open the deployed Cloudflare site with the Stock API enabled.')
 const result=await response.json()
 if(version!==epoch)throw Error('Session ended.')
 if(!response.ok)throw Error(result.error||'Could not load the register.')
 return result
}
function lock(message=''){
 epoch++
 main.hidden=true
 state=null;assets=[];pin='';report=null
 for(const id of ['body','stats','locations','categories','paper','item','asset','place','summary','info','category','empty'])$(id).replaceChildren()
 $('search').value=''
 sessionStorage.removeItem('xauz_session_pin')
 sessionStorage.removeItem('xauz_index_unlocked')
 panel('Office access','<p>Enter your Office PIN to open the Stock Register.</p>'+field('Office PIN','pin','','type="password" autocomplete="off" autofocus required'),'Unlock',async data=>{pin=data.pin.trim();await load()})
 $('err').textContent=message
 modal.querySelector('[data-action=close]').hidden=true
 modal.oncancel=e=>e.preventDefault()
}
async function load(){
 const [stock,register]=await Promise.all([api('stock'),api('assets')])
 state=stock;assets=register.rows
 sessionStorage.setItem('xauz_session_pin',pin)
 modal.close();main.hidden=false
 $('info').textContent='Updated '+new Date().toLocaleTimeString('en-IN')+' · Oldest batches issued first'
 setup()
 const params=new URLSearchParams(location.search),linked=asset(params.get('asset'))
 if(first&&linked){
  switchView('Issues')
  $('asset').value=linked.id
  render()
  if(params.get('issue')==='1'&&state.items.some(i=>i.qty))movement('Issue',null,linked)
 }else switchView(view)
 first=false
}
async function post(payload){
 const result=await api('stock',payload)
 state=result
 modal.close()
 setup()
 const last=state.docs.at(-1)
 $('info').textContent=payload.kind==='Item'?'Item saved':'Saved '+last.number
 switchView(payload.kind==='Item'?'Inventory':payload.kind==='Issue'?'Issues':payload.kind==='Receipt'?'Receipts':'Ledger')
 if(payload.kind!=='Item')showDoc(last)
}
function setup(){
 const {items,docs}=state
 const places=unique([...assets.map(a=>a.location),...docs.map(d=>d.location)])
 $('locations').innerHTML=options(places)
 $('categories').innerHTML=options(unique([...Object.keys(catalog),...items.map(i=>i.category)]))
 $('units').innerHTML=options(unique(['Nos.','Packs','Packets','Sets','Rolls','Kg','Litres','Reams','Boxes','Bottles','Metres',...items.map(i=>i.unit)]))
 for(const [id,label,list] of [
  ['category','All categories',unique(items.map(i=>i.category))],['status','All levels',['No entries','In stock','Low','Empty']],
  ['place','All locations',places],['asset','All assets',assets.map(a=>[a.id,code(a.id)+' · '+a.type])],
  ['item','All items',items.map(i=>[i.id,i.name])],['kind','All movements',kinds]
 ])$(id).innerHTML=options([['',label],...list])
 $('stats').innerHTML=[['Item types',items.length],['Stock value',money(sum(items,'value'))],['Low stock',items.filter(i=>status(i)==='Low').length],['Out of stock',items.filter(i=>status(i)==='Empty').length]].map(([k,v])=>'<div class="card"><small>'+k+'</small><strong>'+v+'</strong></div>').join('')
 $('guide').hidden=items.some(i=>i.last)
 $('tabs').innerHTML=nav.map(n=>button('tab',n,n)).join('')
}
function switchView(name){
 view=name
 for(const el of document.querySelectorAll('.filters input,.filters select'))el.value=''
 for(const b of $('tabs').children)b.classList.toggle('active',b.dataset.id===view)
 render()
}
function render(){
 const inv=['Inventory','Purchase plan','Verification'].includes(view), ledger=view==='Ledger',issues=view==='Issues'
 for(const [id,show] of Object.entries({category:inv,status:inv,place:issues||ledger,asset:issues||ledger,item:!inv,kind:ledger,fromBox:!inv,toBox:!inv,month:!inv,fy:!inv}))$(id).hidden=!show
 const match=(id,val)=>!$(id).value||$(id).value===String(val)
 const q=$('search').value.trim().toLowerCase()
 const matches=(...parts)=>parts.join(' ').toLowerCase().includes(q)
 let titles,rows=[],html=[],summary=''
 const add=(cells,pretty={})=>{
  rows.push(cells)
  html.push('<tr>'+cells.map((c,i)=>'<td>'+(pretty[i]??esc(c))+'</td>').join('')+'</tr>')
 }
 if(inv){
  titles=view==='Inventory'?['Item','Category','Unit','On hand','Minimum','Stock value','Level','Issued to','Actions']:view==='Verification'?['Item','Storage','Unit','Recorded','Counted','Difference','Remarks']:['Item','On hand','Target','Order','Unit','Planning rate','Estimate']
  const destinations=new Map()
  if(view==='Inventory')for(const d of state.docs){
   if(d.voided||d.kind!=='Issue')continue
   for(const line of d.lines){
    const issued=sum(line.available,'qty')
    if(!issued)continue
    if(!destinations.has(line.id))destinations.set(line.id,new Map())
    const places=destinations.get(line.id)
    places.set(d.location,(places.get(d.location)||0)+issued)
   }
  }
  let cost=0,unknown=0
  for(const i of state.items){
   const level=status(i)
   if(!match('category',i.category)||!match('status',level)||!matches(i.name,i.model,i.bin,i.category))continue
   const link=button('detail',i.name,i.id,'id')
   if(view==='Inventory'){
    cost+=i.value
    const issuedTo=Array.from(destinations.get(i.id)||[],([place,n])=>place+' × '+qty(n)).join(', ')||'—'
    add([i.name,i.category,i.unit,qty(i.qty),qty(i.min),money(i.value),level,issuedTo,''],{0:link,6:'<span class="tag '+(level==='In stock'?'good':level==='Empty'?'bad':'')+'">'+level+'</span>',8:button('receive','Receive',i.id)+(i.qty?' '+button('issue','Issue',i.id):'')})
   }else if(view==='Verification')add([i.name,i.bin,i.unit,qty(i.qty),'','',''],{0:link})
   else if(i.qty<=i.min&&i.target>i.qty){
    const rate=i.rate??i.estimateRate,need=i.target-i.qty,estimate=Math.round(need*rate/1000)
    if(rate==null)unknown++;else cost+=estimate
    add([i.name,qty(i.qty),qty(i.target),qty(need),i.unit,rate==null?'—':money(rate),rate==null?'—':money(estimate)],{0:link})
   }
  }
  summary=view==='Verification'?'Print for physical counting · Record differences from each item profile':view==='Inventory'?'On hand · '+money(cost):'Estimated cost '+money(cost)+' · '+unknown+' missing rates'
 }else if(view==='Summary'){
  titles=['Item','Unit','Opening','Receipts','Issued','Returns','Adjustments','Damage','Closing','Value']
  let total=0
  for(const i of state.items){
   if(!match('item',i.id)||!matches(i.name,i.category,i.model))continue
   const counts={Opening:0,Receipt:0,Issue:0,Return:0,Increase:0,Decrease:0,Damage:0}
   let value=0,closing=0
   for(const d of state.docs){
    if(d.voided||d.kind==='Reversal'||($('to').value&&d.date>$('to').value))continue
    const l=d.lines.find(l=>l.id===i.id)
    if(!l)continue
    const sign=outgoing(d)?-1:1
    value+=sign*l.value
    closing+=sign*l.qty
    if(d.date<$('from').value)counts.Opening+=sign*l.qty
    else counts[d.kind]+=l.qty
   }
   total+=value
   add([i.name,i.unit,...[counts.Opening,counts.Receipt,counts.Issue,counts.Return,counts.Increase-counts.Decrease,counts.Damage,closing].map(qty),money(value)])
  }
  summary='Closing value '+money(total)+' · Reversed entries excluded'
 }else{
  const groups=new Map()
  titles=ledger?['Date','Voucher','Movement','Item','Unit','Change','Balance','Value','Details']:view==='Locations'?['Location','Issue vouchers','Net value issued','']:['Date','Voucher',issues?'Issued to':'Supplier',issues?'Received by':'Sanction',issues?'Asset':'Invoice','Items','Value','Status']
  let total=0
  for(const d of [...state.docs].reverse()){
   if((issues&&d.kind!=='Issue')||(view==='Receipts'&&d.kind!=='Receipt')||(view==='Locations'&&!['Issue','Return'].includes(d.kind)))continue
   if(!match('kind',d.kind)||!match('asset',d.asset)||!match('place',d.location)||($('from').value&&d.date<$('from').value)||($('to').value&&d.date>$('to').value))continue
   const detail=[d.location,d.supplier,d.asset&&code(d.asset),d.sanction,d.invoice,d.recipient,d.reference,d.notes].filter(Boolean).join(' · ')
   const lines=d.kind==='Reversal'?doc(d.original).lines:d.lines
   const filtered=lines.filter(l=>match('item',l.id)&&matches(d.number,l.name,detail,d.kind))
   if(!filtered.length)continue
   const value=sum(filtered,'value'), link=button('voucher',d.number,d.id,'id')
   if(view==='Locations'){
    if(d.voided)continue
    const g=groups.get(d.location)||{count:0,value:0}
    g.count+=d.kind==='Issue'?1:0;g.value+=d.kind==='Return'?-value:value
    groups.set(d.location,g)
   }else if(ledger){
    for(const l of filtered){
     const inactive=d.voided||d.kind==='Reversal'
     add([date(d.date),d.number,d.voided?'Reversed '+d.kind:d.kind,l.name,l.unit,inactive?'—':(outgoing(d)?'−':'+')+qty(l.qty),inactive?'—':qty(l.balance),inactive?'—':money(l.value),detail],{1:link})
    }
   }else{
    if(!d.voided)total+=value
    add([date(d.date),d.number,d.location||d.supplier,d.recipient||d.sanction,issues?(d.asset?code(d.asset):'—'):d.invoice,filtered.map(l=>l.name+' × '+qty(l.qty)).join(', '),money(value),d.voided?'Reversed':'Posted'],{1:link})
   }
  }
  for(const [name,g] of groups){total+=g.value;add([name,g.count,money(g.value),''],{3:button('place','View ledger',name)})}
  summary=ledger?'Balances after each movement · Reversed entries excluded':(view==='Locations'?'Issues less returns':'Posted lines')+' · '+money(total)
 }
 if(!inv)summary=($('from').value?date($('from').value):'Start')+' – '+($('to').value?date($('to').value):'Today')+' · '+summary
 if(!inv&&$('to').value&&$('from').value>$('to').value){rows=[];html=[];summary='Start date must precede the end date.'}
 report={titles,rows,summary,view}
 $('head').innerHTML='<tr>'+titles.map(t=>'<th>'+esc(t)+'</th>').join('')+'</tr>'
 $('body').innerHTML=html.join('')
 $('summary').textContent=rows.length+(rows.length===1?' row · ':' rows · ')+summary
 $('empty').hidden=!!rows.length
 $('empty').textContent=view==='Purchase plan'?'No matching items due for purchase. Set a minimum and target in the item profile.':state.items.length?'No matching entries.':'No stock recorded yet.'
 $('excel').disabled=$('print').disabled=!rows.length
}
const milli=v=>Math.round(Number(v)*1000)
const paise=v=>Math.round(Number(v)*100)
const quantity='type="number" required min="0" step="0.001" max="1000000"'
function choose(){
 panel('Choose a starter item','<p>Choose a template, then confirm the name and unit. Set the quantity and rate when you record stock.</p>'+Object.keys(catalog).map(group=>catalog[group].length?'<small>'+esc(group)+'</small><div class="pick">'+templates.map((t,n)=>t.category===group?button('template',t.name,n):'').join('')+'</div>':'').join('')+button('custom','＋ Custom item'))
}
function edit(i={}){
 panel(i.id?'Edit item':'New stock item','<div class="fields">'+field('Item name','name',i.name,'required')+field('Category','category',i.category,'required list="categories"')+field('Unit','unit',i.unit||'Nos.',i.id?'readonly':'list="units" required')+field('Store / shelf','bin',i.bin)+field('Minimum stock','min',qty(i.min||0),quantity)+field('Target stock','target',qty(i.target||0),quantity)+field('Compatible model (optional)','model',i.model)+field('Estimated unit rate (₹)','estimateRate',i.estimateRate==null?'':i.estimateRate/100,'type="number" min="0" step="0.01"')+'</div><p>Use a distinct name for each model or pack size. Set the target at or above the minimum. Leave both at zero to skip purchase suggestions.</p>','Save item',async data=>{
  await post({...data,id:i.id,kind:'Item',min:milli(data.min),target:milli(data.target),estimateRate:data.estimateRate===''?null:paise(data.estimateRate)})
  profile(item(i.id||state.revision))
 })
}
function profile(i){
 const moves=['Receipt',...(i.last?[]:['Opening']),'Issue','Increase','Decrease','Damage']
 panel(i.name,'<p>'+esc([i.category,i.bin,i.model].filter(Boolean).join(' · '))+'</p><h3>'+qty(i.qty)+' '+esc(i.unit)+' on hand · '+money(i.value)+'</h3><p>Target '+qty(i.target)+' '+esc(i.unit)+' · Planning rate '+((i.rate??i.estimateRate)==null?'—':money(i.rate??i.estimateRate))+'</p><div class="row">'+moves.filter(k=>i.qty||!['Issue','Damage','Decrease'].includes(k)).map(k=>button('move',k==='Opening'?'Enter opening balance':k,k,k==='Opening'?'primary':'')).join('')+'</div><p>Use Increase or Decrease for count differences. Record returns from the original issue voucher.</p><div class="row">'+button('edit','Edit item',i.id)+button('ledger','View ledger',i.id)+'</div><h3>Remaining batches</h3>'+i.lots.map(l=>'<p>'+date(l.date)+' · '+l.source+' · '+qty(l.qty)+' '+esc(i.unit)+' · '+money(l.value)+'</p>').join(''))
 modal.dataset.item=i.id
}
function movement(kind,initial,linked,original){
 const issue=kind==='Issue',ret=kind==='Return',receipt=kind==='Receipt'
 const inbound=['Opening','Receipt','Increase'].includes(kind)
 const available=i=>ret?sum(original.lines.find(l=>l.id===i.id)?.available||[],'qty'):i.qty
 const choices=state.items.filter(i=>kind==='Opening'?!i.last:inbound||available(i)>0)
 if(!choices.length)return panel(kind,'<p>'+(ret?'All items on this voucher have been returned.':inbound?'Create an item first.':'No stock available. Record your opening count or receive stock first.')+'</p>'+(ret?'':button('custom','New item')))
 const extra=receipt?field('Supplier','supplier','','required')+field('Sanction number','sanction')+field('Invoice number','invoice'):issue?
 field('Issue to','location',linked?.location,'required list="locations"')+'<label>Related asset<select id="equipment" name="asset"></select></label>'+field('Received by','recipient','','required')+field('Designation','designation')+field('Requisition number','reference'):''
 panel(kind==='Receipt'?'Receive stock':issue?'Issue stock':kind+' stock',(ret?'<p>'+esc(original.number+' · '+original.location)+'</p>':'')+'<div class="fields">'+field('Date','date',today(),'type="date" required max="'+today()+'"')+extra+field(inbound&&kind!=='Increase'||issue||ret?'Remarks':'Reason','notes','',['Increase','Decrease','Damage'].includes(kind)?'required':'')+'</div><div id="lines"></div><div class="row spread">'+button('line','＋ Add item')+'<div id="totals"></div></div>',issue?'Save issue voucher':'Confirm '+kind.toLowerCase(),async (data,form)=>{
  const lines=[...form.querySelectorAll('.line')].map(row=>({id:+row.querySelector('select').value,qty:milli(row.querySelector('input').value),rate:inbound?paise(row.querySelector('[data-rate]').value):undefined}))
  await post({...data,lines,kind,original:original?.id,asset:Number(data.asset)||null})
 })
 if(issue){
  const place=modal.querySelector('[name=location]')
  const fill=()=>{$('equipment').innerHTML=options([['','General supplies'],...assets.filter(a=>a.location===place.value.trim()&&a.status!=='Disposed').map(a=>[a.id,code(a.id)+' · '+a.type])],linked?.id)}
  place.oninput=fill;fill()
  if(linked?.model){
   const compatible=choices.filter(i=>i.model&&linked.model.toLowerCase()===i.model.toLowerCase())
   if(compatible.length===1)initial=compatible[0]
  }
 }
 function update(){
  let amount=0
  for(const row of $('lines').children){
   const i=item(row.querySelector('select').value),input=row.querySelector('input')
   const n=milli(input.value),max=available(i)
   if(!inbound)input.max=qty(max)
   const cost=inbound?Math.round(n*paise(row.querySelector('[data-rate]').value)/1000):0
   amount+=cost
   if(!inbound)row.querySelector('output').textContent=qty(i.qty+(ret?n:-n))+' left'
   row.querySelector('.hint').textContent=(ret?'Returnable ':'Available ')+qty(max)+' '+i.unit+(inbound?' · '+money(cost):'')+(i.model?' · '+i.model:'')+(i.date?' · Last entry '+date(i.date):'')
  }
  $('totals').textContent=inbound?money(amount):$('lines').children.length+' line(s)'
 }
 function addLine(){
  const used=[...$('lines').querySelectorAll('select')].map(el=>+el.value)
  const next=!used.length&&initial?initial:choices.find(i=>!used.includes(i.id))
  if(!next){$('err').textContent='Each available item is already listed.';return}
  $('err').textContent=''
  const row=document.createElement('div')
  row.className='line'
  row.innerHTML='<label>Item<select required>'+options(choices.map(i=>[i.id,i.name]),next.id)+'</select></label>'+field('Quantity','quantity',1,'required type="number" step=".001" min=".001" max="1000000"')+(inbound?field('Unit rate (₹)','rate','','data-rate type="number" min="0" step=".01" required'):'<output></output>')+button('remove','×')+'<div class="hint"></div>'
  row.querySelector('button').onclick=()=>{if($('lines').children.length>1)row.remove();update()}
  row.querySelector('select').onchange=()=>{if(inbound)row.querySelector('[data-rate]').value='';update()}
  $('lines').append(row)
  update()
 }
 modal.querySelector('[data-action=line]').onclick=addLine
 $('lines').oninput=update
 addLine()
}
function table(titles,rows){
 return '<table><thead><tr>'+titles.map(t=>'<th>'+esc(t)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
}
function voucher(d){
 const destination=d.location?'<p><b>'+(d.kind==='Return'?'Returned by':'Issued to')+'</b> '+esc(d.location)+'</p>':''
 return '<h3>'+esc(d.number)+' · '+date(d.date)+'</h3>'+destination+'<p>'+[d.supplier,d.invoice,d.sanction,d.recipient&&'Received by '+d.recipient,d.designation,d.asset&&code(d.asset),d.reference,d.notes].filter(Boolean).map(esc).join(' · ')+'</p>'+table(['Item','Quantity','Unit','Rate (₹)','Value'],d.lines.map(l=>[l.name,qty(l.qty),l.unit,l.rate==null?'FIFO':money(l.rate),money(l.value)]))+'<p>Total '+money(sum(d.lines,'value'))+'</p>'
}
function showDoc(d){
 const active=!d.voided&&d.kind!=='Reversal'
 panel(d.kind+(d.voided?' · Reversed':''),(d.kind==='Reversal'?'<p>'+esc(d.reference)+' · '+date(d.date)+' · '+esc(d.notes)+'</p>':'<div class="scroll">'+voucher(d)+'</div>')+'<div class="row">'+(active&&d.kind==='Issue'?button('return','Record return',d.id)+button('printDoc','Print voucher',d.id,'primary'):'')+(active&&d.lines.every(l=>item(l.id).last===d.id)?button('reverse','Reverse entry',d.id):'')+(d.asset?'<a href="assets.html#'+code(d.asset)+'">View asset ↗</a>':'')+'</div>')
}
function printHTML(html){
 $('paper').innerHTML=html
 window.print()
}
function printDoc(d){
 modal.close()
 const copies=d.lines.length<=3?['Office copy','Recipient copy']:['Issue voucher']
 printHTML(copies.map(label=>'<div class="voucher"><small>'+label+'</small><h2>CMOE · Issue voucher</h2>'+voucher(d)+'<p>Received the articles listed above.</p><div class="sign"><div>Received by</div><div>Issued by</div><div>Approved by</div></div></div>').join(''))
}
window.onafterprint=()=>$('paper').replaceChildren()
function reportData(){
 const indices=report.titles.flatMap((v,i)=>v&&v!=='Actions'?[i]:[])
 return [report.titles,...report.rows].map(row=>indices.map(i=>row[i]??''))
}
$('print').onclick=()=>{
 const [head,...rows]=reportData()
 printHTML('<h2>CMOE · '+report.view+'</h2><p>'+date(today())+' · '+esc(report.summary)+'</p><div class="wide">'+table(head,rows)+'</div>')
}
$('excel').onclick=async()=>{
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet(report.view,{views:[{state:'frozen',ySplit:1}]})
 const [head,...rows]=reportData()
 sheet.addRow(head)
 for(const row of rows)sheet.addRow(row.map((c,i)=>{
  if(['Value','Stock value','Planning rate','Estimate','Net value issued'].includes(head[i])&&String(c).startsWith('₹'))return Number(c.slice(1).replaceAll(',',''))
  if(['On hand','Minimum','Balance','Change','Order','Target','Recorded','Opening','Receipts','Issued','Returns','Adjustments','Damage','Closing'].includes(head[i])&&c!=='—')return Number(String(c).replace('−','-'))
  return c
 }))
 sheet.columns.forEach((c,i)=>c.width=i===0?35:21)
 if(report.view==='Purchase plan'){
  rows.forEach((row,i)=>{
   const r=i+2
   sheet.getCell('D'+r).value={formula:'MAX(0,C'+r+'-B'+r+')',result:Number(row[3])}
   if(row[5]!=='—')sheet.getCell('G'+r).value={formula:'ROUND(D'+r+'*F'+r+',2)',result:Math.round(Number(row[3])*sheet.getCell('F'+r).value*100)/100}
  })
  const last=rows.length+1
  const totals=sheet.addRow(['Total'])
  for(const col of ['D','G']){
   if(col==='D'&&new Set(rows.map(row=>row[4])).size>1)continue
   totals.getCell(col).value={formula:'SUM('+col+'2:'+col+last+')',result:rows.reduce((s,_,i)=>s+(sheet.getCell(col+(i+2)).value.result||0),0)}
  }
  totals.font={bold:true}
  for(const col of ['F','G'])sheet.getColumn(col).numFmt='"₹"#,##0.00'
  sheet.getRow(1).eachCell(c=>c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFC6E0B4'}})
 }
 sheet.getRow(1).font={bold:true}
 sheet.addRow([])
 if(report.view!=='Purchase plan')sheet.addRow([report.summary])
 const a=document.createElement('a')
 a.download='CMOE-'+report.view+'-'+today()+'.xlsx'
 a.href=URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]))
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
document.addEventListener('click',e=>{
 const {action,id}=e.target.dataset
 switch(action){
  case 'tab':return switchView(id)
  case 'close':return modal.close()
  case 'custom':return edit()
  case 'template':return edit(templates[id])
  case 'detail':return profile(item(id))
  case 'edit':return edit(item(id))
  case 'move':return movement(id,item(modal.dataset.item))
  case 'issue':return movement('Issue',item(id))
  case 'receive':return movement('Receipt',item(id))
  case 'voucher':return showDoc(doc(id))
  case 'return':return movement('Return',null,null,doc(id))
  case 'printDoc':return printDoc(doc(id))
  case 'reverse':return panel('Reverse voucher','<p>Undo all lines on '+esc(doc(id).number)+'. Both entries remain in the ledger.</p>'+field('Reason','notes','','required'),'Confirm reversal',data=>post({kind:'Reversal',original:+id,notes:data.notes,date:today()}))
  case 'ledger':switchView('Ledger');$('item').value=id;return render()
  case 'place':switchView('Ledger');$('place').value=id;return render()
 }
})
$('new').onclick=choose
$('choose').onclick=choose
$('receive').onclick=()=>movement('Receipt')
$('issue').onclick=()=>movement('Issue')
$('clear').onclick=()=>switchView(view)
$('month').onclick=()=>{$('from').value=today().slice(0,7)+'-01';$('to').value=today();render()}
$('fy').onclick=()=>{
 const now=today()
 $('from').value=(Number(now.slice(0,4))-(Number(now.slice(5,7))<4?1:0))+'-04-01'
 $('to').value=now
 render()
}
document.querySelector('.filters').oninput=render
$('lock').onclick=()=>lock()
$('refresh').onclick=()=>load().catch(e=>lock(e.message))
if(pin)$('refresh').click()
else lock()
