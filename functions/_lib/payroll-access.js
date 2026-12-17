const enc=new TextEncoder()
const randomToken=()=>crypto.randomUUID()
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
async function sign(secret,text){
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  return hex(await crypto.subtle.sign('HMAC',key,enc.encode('salary-access-v1/'+text)))
}
function equal(a,b){
  if(a.length!==b.length)return false
  let diff=0
  for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i)
  return diff===0
}
export async function issueSession(secret,password){
  if(!secret?.trim()||typeof password!=='string'||password.length>512)return null
  const digest=s=>crypto.subtle.digest('SHA-256',enc.encode(s)).then(hex)
  if(!equal(await digest(secret),await digest(password)))return null
  const token=(Date.now()+8*3600000)+'.'+randomToken()
  return token+'.'+await sign(secret,token)
}
export async function payrollAllowed(request,env){
  const secret=env.SALARY_ROLL_PASSWORD
  const token=request.headers.get('X-Payroll-Session')||''
  if(!secret?.trim()||!/^\d{13}\.[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(token))return false
  const [until,nonce,sig]=token.split('.')
  return +until>Date.now()&&equal(sig,await sign(secret,until+'.'+nonce))
}
