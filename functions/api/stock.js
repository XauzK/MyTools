import { runTurso, isPinAuthorized } from './reminders.js'

const schema = {sql: 'CREATE TABLE IF NOT EXISTS cmoe_stock_events (revision INTEGER PRIMARY KEY, payload TEXT NOT NULL)'}
const read = {sql:'SELECT revision,payload FROM cmoe_stock_events ORDER BY revision'}
// CMOE Sheet2 lists requirements. Seed only catalogue entries, never receipts.
// A single statement initializes a new ledger once, even with concurrent opens.
const starter = [
  ['HP P1108',1500],['Canon LBP60308',1500],['Canon IR 2224',5600],
  ['Canon LBP 2900B',1500],['Ricoh M2701',5800],['Epson L 130',2200],['Epson L 3250',2200]
].map(([model,rate],index)=>({
  kind:'Item',id:index+1,item:{
    name:model+' supplies',model,category:'Printer supplies',unit:'Nos.',bin:'',
    min:0,target:2000,estimateRate:rate*100
  }
}))
const initialize={
  sql:`INSERT INTO cmoe_stock_events(revision,payload)
       SELECT key+1,value FROM json_each(?)
       WHERE NOT EXISTS (SELECT 1 FROM cmoe_stock_events)`,
  args:[JSON.stringify(starter)]
}
const reply = (data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
class Invalid extends Error {}
function requireValue(ok,message){ if(!ok) throw new Invalid(message) }
function text(v='',required=false){
  requireValue(typeof v==='string' && v.length<=200 && (!required||v.trim()),'Check the required fields (maximum 200 characters).')
  return v.trim()
}
function integer(n,min=0,max=1e9){
  requireValue(Number.isSafeInteger(n)&&n>=min&&n<=max,'Check quantities and rates.')
  return n
}
const find = (list,id)=>list.find(x=>x.id===id)
const incoming = ['Opening','Receipt','Increase']
const outgoing = ['Issue','Damage','Decrease']
function balance(item){
  item.qty=item.lots.reduce((n,l)=>n+l.qty,0)
  item.value=item.lots.reduce((n,l)=>n+l.value,0)
  integer(item.value,0,Number.MAX_SAFE_INTEGER)
}
// Quantities are thousandths of a unit and money is in paise.
// Consume the final paise with the last part of a batch to avoid rounding drift.
function consume(lots,quantity){
  const portions=[]
  for(const lot of lots){
    if(!quantity) break
    const qty=Math.min(quantity,lot.qty)
    if(!qty) continue
    const value=qty===lot.qty?lot.value:Math.round(lot.value*(qty/lot.qty))
    lot.qty-=qty
    lot.value-=value
    portions.push({qty,value})
    quantity-=qty
  }
  requireValue(!quantity,'Quantity exceeds the available balance.')
  return portions
}
function replay(events){
  const items=[],docs=[],cancelled=new Set()
  for(const e of events){
    if(e.kind==='Item'){
      const previous=find(items,e.id)
      if(previous) Object.assign(previous,e.item)
      else {
        // Items entered through the original form have no estimated rate.
        // Match only the exact Sheet2 entries. An explicitly cleared rate stays null.
        const seed=starter.find(({item})=>item.name===e.item.name &&
          item.model===e.item.model && item.category===e.item.category && item.unit===e.item.unit)
        items.push({id:e.id,estimateRate:seed?.item.estimateRate,...e.item,lots:[],qty:0,value:0})
      }
    }
    if(e.kind==='Reversal') cancelled.add(e.original)
  }
  for(const e of events){
    if(e.kind==='Item')continue
    const doc={...e,voided:cancelled.has(e.id)}
    docs.push(doc)
    if(doc.voided||e.kind==='Reversal')continue
    for(const line of e.lines){
      const item=find(items,line.id)
      if(outgoing.includes(e.kind)){
        const portions=consume(item.lots,line.qty)
        if(e.kind==='Issue')line.available=portions
      }else{
        if(e.kind==='Return')consume(find(find(docs,e.original).lines,line.id).available,line.qty)
        item.lots.push({qty:line.qty,value:line.value,source:e.number,date:e.date})
        item.rate=line.rate??item.rate
      }
      item.lots=item.lots.filter(l=>l.qty)
      item.last=e.id
      item.date=e.date
      balance(item)
    }
  }
  return {items,docs,revision:events.length}
}
function prepare(body,state,assets){
  const {items,docs,revision}=state
  const id=revision+1,kind=body.kind,at=new Date().toISOString()
  if(kind==='Item'){
    const name=text(body.name,true),unit=text(body.unit,true),category=text(body.category,true)
    const old=find(items,body.id)
    requireValue(!body.id||old,'Item not found.')
    requireValue(!old||old.unit===unit,'The unit cannot change. Create a separate item.')
    requireValue(!items.some(x=>x!==old&&x.name.toLowerCase()===name.toLowerCase()),'That item already exists.')
    const min=integer(body.min),target=integer(body.target,min)
    const estimateRate=body.estimateRate===null?null:body.estimateRate===undefined?old?.estimateRate:integer(body.estimateRate,0,1e10)
    return {kind,at,id:old?.id||id,item:{name,unit,category,min,target,estimateRate,model:text(body.model),bin:text(body.bin)}}
  }
  const date=text(body.date,true)
  const today=new Date(Date.now()+19800000).toISOString().slice(0,10)
  requireValue(/^\d{4}-\d\d-\d\d$/.test(date)&&!isNaN(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&date<=today,'Choose a valid date up to today.')
  const year=Number(date.slice(0,4))-(Number(date.slice(5,7))<4?1:0)
  const prefix={Opening:'OB',Receipt:'RC',Issue:'IS',Return:'RT',Damage:'DM',Increase:'AD',Decrease:'AD',Reversal:'RV'}[kind]
  requireValue(typeof prefix==='string','Invalid transaction.')
  const base='CMOE/'+prefix+'/'+year+'-'+String(year+1).slice(-2)+'/'
  const number=base+String(1+docs.filter(d=>d.number.startsWith(base)).length).padStart(3,'0')
  const doc={kind,date,at,id,number,notes:text(body.notes,['Damage','Increase','Decrease','Reversal'].includes(kind)),lines:[]}
  const original=find(docs,body.original)
  if(kind==='Reversal'||kind==='Return'){
    requireValue(original&&!original.voided&&date>=original.date,'Check the original voucher and date.')
    doc.original=original.id
    doc.reference=original.number
    if(kind==='Reversal'){
      requireValue(original.kind!=='Reversal'&&original.lines.every(l=>find(items,l.id).last===original.id),'Reverse later transactions for these items first.')
      return doc
    }
    requireValue(original.kind==='Issue','Select an issue voucher.')
    doc.location=original.location
    doc.asset=original.asset
  }
  if(kind==='Receipt'){
    doc.supplier=text(body.supplier,true)
    doc.invoice=text(body.invoice)
    doc.sanction=text(body.sanction)
  }
  if(kind==='Issue'){
    doc.location=text(body.location,true)
    doc.recipient=text(body.recipient,true)
    doc.designation=text(body.designation)
    doc.reference=text(body.reference)
    if(body.asset){
      const asset=find(assets,body.asset)
      requireValue(asset&&asset.location===doc.location&&asset.status!=='Disposed','Check the current asset location.')
      doc.asset=asset.id
    }
  }
  requireValue(Array.isArray(body.lines)&&body.lines.length&&body.lines.length<=100,'Enter 1–100 items.')
  for(const input of body.lines){
    const item=find(items,input.id)
    requireValue(item&&!find(doc.lines,input.id),'Select each item only once.')
    requireValue(!item.last||item.date<=date,'Use a date on or after the last movement for '+item.name+'.')
    requireValue(kind!=='Opening'||!item.last,'Opening balances are only for items without movements.')
    const qty=integer(input.qty,1)
    const line={id:item.id,name:item.name,unit:item.unit,qty}
    if(incoming.includes(kind)){
      line.rate=integer(input.rate,0,1e10)
      integer(qty*line.rate,0,Number.MAX_SAFE_INTEGER)
      line.value=Math.round(qty*line.rate/1000)
    }else{
      const lots=kind==='Return'?find(original.lines,item.id)?.available:item.lots
      requireValue(lots,'This item was not issued on the selected voucher.')
      line.value=consume(lots,qty).reduce((s,l)=>s+l.value,0)
    }
    line.balance=item.qty+(outgoing.includes(kind)?-qty:qty)
    doc.lines.push(line)
  }
  return doc
}
export async function onRequest({env,request}){
  if(!isPinAuthorized(request,env))return reply({error:'Check your Office PIN.'},401)
  if(!['GET','POST'].includes(request.method))return reply({error:'Unsupported method.'},405)
  try{
    const [,,records]=await runTurso(env,[schema,initialize,read])
    const events=records.map(r=>JSON.parse(r.payload))
    const state=replay(events)
    if(request.method==='GET')return reply(state)
    const body=await request.json()
    const conflict=()=>reply({error:'The register has changed. Close this form and refresh before trying again.'},409)
    if(body.revision!==state.revision)return conflict()
    let assets=[]
    if(body.kind==='Issue'&&body.asset){
      const [list]=await runTurso(env,[{sql:'SELECT id,record FROM cmoe_assets WHERE id=?',args:[integer(body.asset,1)]}])
      assets=list.map(r=>({id:r.id,...JSON.parse(r.record)}))
    }
    const event=prepare(body,state,assets)
    // The unique next revision serializes complete multi-line vouchers across devices.
    const next=replay([...records.map(r=>JSON.parse(r.payload)),event])
    const [written]=await runTurso(env,[{sql:'INSERT INTO cmoe_stock_events(revision,payload) VALUES (?,?) ON CONFLICT(revision) DO NOTHING RETURNING revision',args:[next.revision,JSON.stringify(event)]}])
    return written.length?reply(next):conflict()
  }catch(err){
    if(err instanceof Invalid||err instanceof SyntaxError||err instanceof TypeError)return reply({error:err instanceof Invalid?err.message:'Invalid form data.'},400)
    return reply({error:'Unable to confirm the database result. Refresh before submitting again.'},503)
  }
}
