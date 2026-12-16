const base='https://www.googleapis.com/drive/v3'
const redirect='https://xoffice.pages.dev/api/library'
const scope='https://www.googleapis.com/auth/drive.file'
const encoder=new TextEncoder()
const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
const nonce=()=>encode(crypto.getRandomValues(new Uint8Array(32)))
const fail=message=>{throw Object.assign(new Error(message),{status:502})}
const cookie='__Host-office-drive'
const office='cmoeacct@gmail.com'
const cookieValue=request=>request.headers.get('Cookie')?.split(/; */).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1)
const setProof=(value='',seconds=0)=>cookie+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+seconds
const folderType='application/vnd.google-apps.folder'

export const driveSchema=[
  ['CREATE TABLE IF NOT EXISTS library_drive_config (id INTEGER PRIMARY KEY, sealed TEXT, root TEXT)'],
  ['CREATE TABLE IF NOT EXISTS library_drive_files (doc TEXT PRIMARY KEY, remote TEXT UNIQUE, folder TEXT)'],
  ['CREATE TRIGGER IF NOT EXISTS library_unlink AFTER DELETE ON library_docs BEGIN DELETE FROM library_drive_files WHERE doc=OLD.id; END']
]

async function google(url,options={}){
  const response=await fetch(url,{...options,redirect:'manual'}).catch(()=>fail('Could not reach Google Drive. Try again.'))
  if(!response.ok){
    if(response.status===401 || url.startsWith('https://oauth2.googleapis.com/')) fail('Reconnect the office Google Drive account.')
    if(response.status===404) fail('Google Drive file or folder unavailable. Check the office account and trash.')
    if(response.status===403) fail('Google Drive denied access. Check permissions and available storage.')
    fail('Google Drive could not complete the request. Try again.')
  }
  return response
}

export function officeDrive(env,db){
  const client_id=env.GOOGLE_CLIENT_ID?.trim()
  const client_secret=env.GOOGLE_CLIENT_SECRET?.trim()
  const email=env.GOOGLE_DRIVE_EMAIL?.trim().toLowerCase()
  const configured=Boolean(client_id && client_secret && email===office)
  const config=async()=> (await db(['SELECT sealed,root FROM library_drive_config WHERE id=1']))[0]
  const key=async()=>crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',encoder.encode('office-drive-v1/'+client_secret)),'AES-GCM',false,['encrypt','decrypt'])
  async function seal(value){
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(),encoder.encode(JSON.stringify(value)))
    return encode(iv)+'.'+encode(data)
  }
  async function open(value){
    try{
      const [iv,data]=value.split('.').map(decode)
      return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},await key(),data)))
    }catch{fail('Reconnect Google Drive from Office Library.')}
  }
  async function exchange(fields){
    return (await google('https://oauth2.googleapis.com/token',{
      method:'POST',body:new URLSearchParams({client_id,client_secret,...fields})
    })).json()
  }
  async function start(origin,login=false){
    if(!configured || origin!==new URL(redirect).origin)fail('Google Drive setup is incomplete.')
    const state=nonce(),verifier=nonce()
    const challenge=encode(await crypto.subtle.digest('SHA-256',encoder.encode(verifier)))
    const url='https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({
      client_id,redirect_uri:redirect,response_type:'code',
      ...(login?{scope:'openid email',prompt:'select_account'}:{scope,access_type:'offline',prompt:'consent',login_hint:email}),
      state,code_challenge:challenge,code_challenge_method:'S256'
    })
    const proof=await seal({state,verifier,login,expires:Date.now()+600000})
    return Response.json({url},{headers:{'Cache-Control':'no-store','Set-Cookie':setProof(proof,600)}})
  }
  async function verified(request){
    try{
      const proof=cookieValue(request)
      if(!configured || !proof)return false
      const saved=await open(proof)
      return saved.verified===office && saved.expires>Date.now()
    }catch{return false}
  }
  async function callback(request){
    const url=new URL(request.url)
    const finish=(status,proof)=>new Response(null,{status:303,headers:{
      Location:'/library?drive='+status,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
      'Set-Cookie':proof?setProof(proof,300):setProof()
    }})
    try{
      const proof=cookieValue(request)
      if(!configured || !proof || url.origin+url.pathname!==redirect)return finish('failed')
      const {state,verifier,expires,login}=await open(proof)
      const code=url.searchParams.get('code')
      if(!code || !state || state!==url.searchParams.get('state') || expires<Date.now())return finish('failed')
      const tokens=await exchange({code,code_verifier:verifier,grant_type:'authorization_code',redirect_uri:redirect})
      if(login){
        const profile=await (await google('https://openidconnect.googleapis.com/v1/userinfo',{
          headers:{Authorization:'Bearer '+tokens.access_token}
        })).json()
        if(profile.email_verified!==true || profile.email?.toLowerCase()!==office)return finish('account')
        return finish('verified',await seal({verified:office,expires:Date.now()+300000}))
      }
      if(login!==false)return finish('failed')
      if(!tokens.refresh_token || !tokens.scope?.split(' ').includes(scope))return finish('failed')
      const options={headers:{Authorization:'Bearer '+tokens.access_token}}
      const about=await (await google(base+'/about?fields=user(emailAddress)',options)).json()
      if(about.user?.emailAddress?.toLowerCase()!==email)return finish('account')
      const old=await config()
      let root=old?.root
      if(root){
        const folder=await (await google(base+'/files/'+root+'?fields=id,trashed,shared',options)).json()
        if(folder.trashed || folder.shared)return finish('folder')
      }else{
        const folder=await (await google(base+'/files?fields=id',{
          method:'POST',headers:{...options.headers,'Content-Type':'application/json'},
          body:JSON.stringify({name:'Xoffice Library',mimeType:folderType})
        })).json()
        root=folder.id
      }
      if(!root)return finish('failed')
      const sealed=await seal({email,refresh:tokens.refresh_token})
      await db(['INSERT INTO library_drive_config VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET sealed=excluded.sealed',sealed,root])
      return finish('connected')
    }catch{return finish('failed')}
  }
  let access
  async function client(){
    if(access)return access
    const row=await config()
    if(!row)return null
    if(!configured)fail('Restore the Google Drive configuration before uploading.')
    const saved=await open(row.sealed)
    if(saved.email!==email)fail('Office account mismatch. Check the Google Drive configuration.')
    const tokens=await exchange({refresh_token:saved.refresh,grant_type:'refresh_token'})
    const headers={Authorization:'Bearer '+tokens.access_token}
    const root=await (await google(base+'/files/'+row.root+'?fields=id,shared,trashed', {headers})).json()
    if(root.trashed || root.shared)fail('Restore the private Xoffice Library folder before continuing.')
    access={headers,root:row.root}
    return access
  }
  async function folderFor(category){
    const {root,headers}=await client()
    const marker=encode(await crypto.subtle.digest('SHA-256',encoder.encode(category.toLowerCase())))
    const q="'"+root+"' in parents and trashed=false and mimeType='"+folderType+"' and appProperties has { key='category' and value='"+marker+"' }"
    const {files}=await (await google(base+'/files?'+new URLSearchParams({q,fields:'files(id,shared)'}),{headers})).json()
    if(files[0]?.shared)fail('This category folder is shared. Restore private access first.')
    if(files.length)return files[0].id
    return (await (await google(base+'/files?fields=id',{
      method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({name:category,parents:[root],mimeType:folderType,appProperties:{category:marker}})
    })).json()).id
  }
  async function put(file,bytes){
    const {headers}=await client()
    const folder=await folderFor(file.category)
    const start=await google('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,sha256Checksum',{
      method:'POST',headers:{...headers,'Content-Type':'application/json','X-Upload-Content-Length':String(bytes.length)},
      body:JSON.stringify({name:file.filename,parents:[folder],appProperties:{libraryId:file.id}})
    })
    const location=new URL(start.headers.get('Location'))
    if(location.origin!=='https://www.googleapis.com')fail('Unexpected Google upload destination.')
    const saved=await (await google(location.href,{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream'},body:bytes})).json()
    if(!saved.id || Number(saved.size)!==bytes.length || saved.sha256Checksum!==file.digest)fail('Drive verification failed. Check the Drive folder before retrying.')
    return {remote:saved.id,folder}
  }
  async function read(remote,size){
    const connection=await client()
    if(!connection)fail('Google Drive is disconnected.')
    const {headers}=connection
    const info=await (await google(base+'/files/'+remote+'?fields=size,trashed',{headers})).json()
    if(info.trashed || Number(info.size)!==size)fail('The Drive file has changed or was moved to trash.')
    return new Uint8Array(await (await google(base+'/files/'+remote+'?alt=media',{headers})).arrayBuffer())
  }
  async function status(){
    const row=await config()
    return row?'connected':configured?'ready':'off'
  }
  return {start,callback,put,read,status,verified,clearProof:setProof()}
}
