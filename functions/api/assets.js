import {runTurso, isPinAuthorized} from "./reminders.js";

const schema = {sql: `CREATE TABLE IF NOT EXISTS cmoe_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, record TEXT NOT NULL,
  history TEXT NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 1
)`};
const reply = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const invalid = message => {throw new TypeError(message)};
function cleanText(value,limit=120){
  if(typeof value !== "string" || value.length>limit) invalid("Invalid or oversized field.");
  return value.trim();
}
function date(s){
  if(!/^\d{4}-\d\d-\d\d$/.test(s)||isNaN(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s) invalid("Check the date.");
  return s;
}
function record(row){
  const {paise,status}=row;
  if(!Number.isSafeInteger(paise)||paise<0||paise>1e13) invalid("Check purchase value.");
  if(!["In use","In store","In repair","Unserviceable","Missing","Disposed","Unverified"].includes(status)) invalid("Invalid condition.");
  const data={paise,status,purchased:date(row.purchased)};
  for(const key of ["type","location","sanction","serial","model","notes"]){
    data[key]=cleanText(row[key]??"", key==="notes"?500:120);
  }
  if(!data.type||!data.location||!data.sanction) invalid("Type, destination and sanction are required.");
  return data;
}
function identifier(id){
  if(!Number.isInteger(id)||id<1||id>999999999) invalid("Invalid CMOE number.");
  return id;
}
export async function onRequest({request,env}){
  if(!isPinAuthorized(request,env)) return reply({error:"Enter your Office PIN."},401);
  const read=request.method==="GET";
  if(!read&&request.method!=="POST") return reply({error:"Method not allowed."},405);
  let stmt={sql:"SELECT * FROM cmoe_assets ORDER BY id"};
  if(!read){
    try{
      const body=await request.json();
      const at=new Date().toISOString();
      if(body.action==="add"||body.action==="import"){
        const importing=body.action==="import";
        if(!Array.isArray(body.rows)||!body.rows.length||body.rows.length>500) invalid("Choose 1–500 records.");
        const rows=body.rows.map(row=>({
          id:importing?identifier(row.id):null, data:record(row)
        }));
        // One atomic statement. Duplicate imported IDs abort the whole batch.
        stmt={sql:`INSERT INTO cmoe_assets(id,record,history)
          SELECT json_extract(value,'$.id'),json_extract(value,'$.data'),?
          FROM json_each(?) ORDER BY key RETURNING *`,
          args:[JSON.stringify([{at,event:importing?"Imported":"Registered"}]),JSON.stringify(rows)]};
      }else if(body.action==="transfer"||body.action==="edit"){
        const transfer=body.action==="transfer";
        const event={at,event:transfer?"Transferred":"Updated"};
        if(transfer){
          event.date=date(body.date);
          event.reference=cleanText(body.reference||"");
          event.to=cleanText(body.location);
          if(!event.to) invalid("Choose a new location.");
        }
        const data=transfer?event.to:JSON.stringify(record(body.row));
        const change=transfer?"json_set(record,'$.location',?)":"json_set(?, '$.location',json_extract(record,'$.location'))";
        stmt={sql:`UPDATE cmoe_assets SET record=${change},
          history=json_insert(history,'$[#]',json_set(?, '$.before',json(record))),version=version+1
          WHERE id=? AND version=? RETURNING *`,
          args:[data,JSON.stringify(event),identifier(body.id),identifier(body.version)]};
      }else invalid("Unknown action.");
    }catch(e){return reply({error:e instanceof TypeError?e.message:"Check the submitted data."},400)}
  }
  try{
    const [,rows]=await runTurso(env,[schema,stmt]);
    if(!read&&!rows.length) return reply({error:"Record changed. Refresh before trying again."},409);
    return reply({rows:rows.map(({id,record,version,history})=>({...JSON.parse(record),id,version,history:JSON.parse(history)}))});
  }catch(e){
    if(/unique constraint/i.test(e.message)) return reply({error:"A CMOE number already exists. No rows imported."},409);
    return reply({error:"Database unavailable. Refresh to check saved records before retrying."},503);
  }
}
