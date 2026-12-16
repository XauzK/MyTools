import {driveSchema,officeDrive} from '../_lib/drive.js'

const MB = 1024 * 1024
const LIMIT = 3500000000
const CHUNK = MB / 2
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const json = (data, status = 200) => Response.json(data, { status, headers })
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const encode = new TextEncoder()
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
const hash = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes))

function argument(value) {
  if (typeof value === 'number') return { type: 'integer', value: String(value) }
  if (value instanceof Uint8Array) {
    if (value.toBase64) return { type: 'blob', base64: value.toBase64() }
    let binary = ''
    for (let i = 0; i < value.length; i += 8192) binary += String.fromCharCode(...value.subarray(i, i + 8192))
    return { type: 'blob', base64: btoa(binary) }
  }
  return { type: 'text', value }
}

function database(env) {
  const endpoint = env.LIBRARY_TURSO_URL?.trim().replace(/^libsql:/, 'https:').replace(/\/$/, '')
  const token = env.LIBRARY_TURSO_TOKEN?.trim()
  if (!token || !/^https:\/\/[a-z0-9.-]+\.turso\.io$/.test(endpoint)) fail(503, 'Library database settings are missing.')
  return async (...statements) => {
    const requests = statements.map(([sql, ...args]) => ({ type: 'execute', stmt: { sql, args: args.map(argument) } }))
    requests.push({ type: 'close' })
    const response = await fetch(endpoint + '/v2/pipeline', {
      method: 'POST', redirect: 'manual',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests })
    }).catch(() => fail(502, 'Could not reach the library database. Please retry.'))
    if (response.status >= 300 && response.status < 400) fail(502, 'Unexpected database redirect. Check LIBRARY_TURSO_URL.')
    if (!response.ok) fail(502, 'Library database unavailable. Check the library credentials and usage limits.')
    const { results } = await response.json().catch(() => ({}))
    if (!Array.isArray(results)) fail(502, 'Unexpected response from the library database.')
    let rows
    for (let i = 0; i < statements.length; i++) {
      const result = results[i]?.response?.result
      if (!result) {
        if (/UNIQUE constraint failed: library_categories/i.test(results[i]?.error?.message)) fail(409, 'This category already exists.')
        if (/UNIQUE constraint/.test(results[i]?.error?.message)) fail(409, 'This file is already in your library.')
        fail(502, 'The database could not complete this operation.')
      }
      rows = (result.rows ?? []).map(row => Object.fromEntries(row.map((v, j) => [
        result.cols[j].name, v.type === 'integer' ? Number(v.value) : v.type === 'blob' ? v.base64 : v.value
      ])))
    }
    return rows
  }
}

const schema = [
  ['CREATE TABLE IF NOT EXISTS library_docs (id TEXT PRIMARY KEY, title TEXT, category TEXT, dept TEXT, ref TEXT, issued TEXT, tags TEXT, kind TEXT, notes TEXT, filename TEXT, size INTEGER, digest TEXT UNIQUE, fav INTEGER DEFAULT 0, created INTEGER)'],
  ['CREATE TABLE IF NOT EXISTS library_chunks (doc TEXT, part INTEGER, data BLOB, created INTEGER, PRIMARY KEY(doc, part))'],
  ['CREATE INDEX IF NOT EXISTS library_chunk_time ON library_chunks(created,doc)'],
  ['CREATE TRIGGER IF NOT EXISTS library_remove AFTER DELETE ON library_docs BEGIN DELETE FROM library_chunks WHERE doc=OLD.id; END'],
  ['CREATE TABLE IF NOT EXISTS library_categories (name TEXT PRIMARY KEY COLLATE NOCASE NOT NULL)'],
  ['CREATE TABLE IF NOT EXISTS library_migrations (name TEXT PRIMARY KEY)'],
  [`INSERT OR IGNORE INTO library_categories(name)
    SELECT column1 FROM (VALUES ('Pay & Allowances'),('Leave Rules'),('GPF & Pension'),('Financial Rules'),('Service Rules'))
    WHERE NOT EXISTS (SELECT 1 FROM library_migrations WHERE name='categories')`],
  [`INSERT OR IGNORE INTO library_categories(name) SELECT DISTINCT category FROM library_docs
    WHERE NOT EXISTS (SELECT 1 FROM library_migrations WHERE name='categories')`],
  ["INSERT OR IGNORE INTO library_migrations VALUES ('categories')"],
  ...['INSERT','UPDATE OF category'].map((event,i)=>[
    `CREATE TRIGGER IF NOT EXISTS library_tag_${i} AFTER ${event} ON library_docs
     BEGIN INSERT OR IGNORE INTO library_categories(name) VALUES (NEW.category); END`
  ]),
  [`CREATE TRIGGER IF NOT EXISTS library_rename AFTER UPDATE OF name ON library_categories
    BEGIN UPDATE library_docs SET category=NEW.name WHERE category=OLD.name COLLATE NOCASE; END`],
  [`CREATE TRIGGER IF NOT EXISTS library_unfile AFTER DELETE ON library_categories
    BEGIN UPDATE library_docs SET category='Uncategorised' WHERE category=OLD.name COLLATE NOCASE; END`]
]

async function manageCategory(request, db) {
  const {operation, name, previous} = await request.json()
  const clean = value => typeof value === 'string' ? value.trim() : ''
  const current = clean(previous)
  const next = clean(name)
  if (operation !== 'delete' && (!next || next.length > 60)) fail(400,'Enter a category of 1–60 characters.')
  let statement
  if (operation === 'create') statement = ['INSERT INTO library_categories(name) VALUES (?) RETURNING name',next]
  if (operation === 'rename') statement = ['UPDATE library_categories SET name=? WHERE name=? RETURNING name',next,current]
  if (operation === 'delete') statement = [`DELETE FROM library_categories WHERE name=?
    AND (name!='Uncategorised' OR NOT EXISTS (SELECT 1 FROM library_docs WHERE category='Uncategorised' COLLATE NOCASE))
    RETURNING name`,current]
  if (!statement) fail(400,'Unknown category operation.')
  if (!(await db(statement)).length) fail(409,'Category unavailable. Move documents out of Uncategorised before deleting it.')
  return json({ok:true})
}

async function auth(request, env, db, login) {
  const pin = env.LIBRARY_PIN
  const validPin = value => typeof value === 'string' && /^[0-9]{6,12}$/.test(value)
  if (!validPin(pin)) fail(503, 'Set LIBRARY_PIN as a production secret with 6–12 digits, then redeploy.')
  const key = await crypto.subtle.importKey('raw', encode.encode(env.LIBRARY_TURSO_TOKEN), {name:'HMAC', hash:'SHA-256'}, false, ['sign','verify'])
  const sign = async value => hex(await crypto.subtle.sign('HMAC', key, encode.encode(value)))
  const now = Date.now()
  if (login) {
    const input = await request.json()
    if (!validPin(input?.pin)) fail(400, 'Enter a library PIN of 6–12 digits.')
    const [attempt] = await db(
      ['CREATE TABLE IF NOT EXISTS library_attempts (client TEXT PRIMARY KEY, attempts INTEGER, expires INTEGER)'],
      ['DELETE FROM library_attempts WHERE expires <= ?', now],
      [`INSERT INTO library_attempts VALUES ('library',1,?)
        ON CONFLICT(client) DO UPDATE SET attempts=attempts+1, expires=excluded.expires
        WHERE attempts<5 RETURNING attempts`, now+600000]
    )
    if (!attempt) fail(429, 'Too many attempts. Try again in ten minutes.')
    const expected = await crypto.subtle.sign('HMAC', key, encode.encode('pin/'+pin))
    if (!await crypto.subtle.verify('HMAC', key, expected, encode.encode('pin/'+input.pin))) {
      fail(401, attempt.attempts===5 ? 'Incorrect PIN. Try again in ten minutes.' : 'Incorrect library PIN.')
    }
    await db(...schema, ...driveSchema, ["DELETE FROM library_attempts WHERE client='library'"])
    const session = (now + 3600000) + '.' + crypto.randomUUID()
    return json({token: session + '.' + await sign('library-office-v2/'+session+'/'+pin)})
  }
  const bearer = request.headers.get('Authorization') || ''
  const match = /^Bearer (\d{13}\.[a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(bearer)
  if (!match || Number(match[1].split('.')[0]) <= now ||
      !await crypto.subtle.verify('HMAC', key, Uint8Array.from(match[2].match(/../g), h=>parseInt(h,16)), encode.encode('library-office-v2/'+match[1]+'/'+pin))) {
    fail(401, 'Unlock your library to continue.')
  }
}

function metadata(data) {
  const fields = {title:180, category:60, dept:120, ref:120, issued:10, tags:240, kind:60, notes:1000}
  const values = Object.entries(fields).map(([key,max]) => {
    const value = data[key]?.trim() || ''
    if (value.length > max) fail(400, 'Check the length of the ' + key + ' field.')
    return value
  })
  const [title, category,,,issued] = values
  if (!title || !category) fail(400,'Enter a title and category.')
  if (issued && (!/^\d{4}-\d\d-\d\d$/.test(issued) || !Number.isFinite(Date.parse(issued)) || new Date(issued).toISOString().slice(0,10)!==issued)) fail(400,'Check the issue date.')
  return values
}

async function upload(request, db, drive) {
  const form = await request.formData()
  const fields = metadata(Object.fromEntries(form))
  const file = form.get('file')
  if (!file?.size || file.size > 10*MB || !/\.(pdf|docx?|xlsx?|png|jpe?g|webp)$/i.test(file.name)) fail(400,'Choose a PDF, Word, Excel or image file up to 10 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const digest = await hash(bytes)
  const id = crypto.randomUUID()
  const now = Date.now()
  const [duplicate] = await db(
    ['DELETE FROM library_chunks WHERE created < ? AND NOT EXISTS (SELECT 1 FROM library_docs WHERE id=doc)',now-86400000],
    ['SELECT title FROM library_docs WHERE digest=?',digest]
  )
  if (duplicate) fail(409,'Already saved as “'+duplicate.title+'”.')
  if(await drive.status()==='connected'){
    const {remote,folder}=await drive.put({id,category:fields[1],filename:file.name,digest},bytes)
    try{
      await db(['INSERT INTO library_drive_files VALUES (?,?,?)',id,remote,folder])
      await db([`INSERT INTO library_docs
        (id,title,category,dept,ref,issued,tags,kind,notes,filename,size,digest,created)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,...fields,file.name,file.size,digest,now])
    }catch{
      fail(502,'File uploaded to Drive, but its library entry could not be confirmed. Refresh and check Drive before retrying.')
    }
    return json({id},201)
  }
  try {
    for (let offset=0; offset<bytes.length; offset+=CHUNK) {
      await db(['INSERT INTO library_chunks VALUES (?,?,?,?)', id, offset/CHUNK, bytes.subarray(offset,offset+CHUNK), now])
    }
    const rows = await db([`INSERT INTO library_docs
      (id,title,category,dept,ref,issued,tags,kind,notes,filename,size,digest,created)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(size),0) FROM library_docs)+?<=?
      AND (SELECT SUM(length(data)) FROM library_chunks WHERE doc=?)=? RETURNING id`,
      id,...fields,file.name,file.size,digest,now,file.size,LIMIT,id,file.size])
    if (!rows.length) fail(409,'Upload incomplete or library storage limit reached.')
    return json({id},201)
  } catch (error) {
    await db(['DELETE FROM library_chunks WHERE doc=? AND NOT EXISTS (SELECT 1 FROM library_docs WHERE id=?)',id,id]).catch(()=>{})
    throw error
  }
}

async function download(db,id,drive,copy=false) {
  const [file] = await db(['SELECT d.id,d.filename,d.category,d.size,d.digest,f.remote FROM library_docs d LEFT JOIN library_drive_files f ON d.id=f.doc WHERE d.id=?',id])
  if (!file) fail(404,'File no longer available.')
  if(copy && file.remote)fail(409,'This file is already in Drive.')
  const bytes = file.remote ? await drive.read(file.remote,file.size) : new Uint8Array(file.size)
  for (let offset=0;!file.remote && offset<file.size;offset+=CHUNK) {
    const [part] = await db(['SELECT data FROM library_chunks WHERE doc=? AND part=?',id,offset/CHUNK])
    if (!part) fail(502,'Missing file data.')
    if (Uint8Array.fromBase64) bytes.set(Uint8Array.fromBase64(part.data),offset)
    else {
      const binary = atob(part.data)
      for(let j=0;j<binary.length;j++) bytes[offset+j]=binary.charCodeAt(j)
    }
  }
  if (await hash(bytes)!==file.digest) fail(502,'File verification failed.')
  if(copy){
    if(await drive.status()!=='connected')fail(409,'Connect Google Drive first.')
    const {remote,folder}=await drive.put(file,bytes)
    await db(['INSERT INTO library_drive_files SELECT id,?,? FROM library_docs WHERE id=?',remote,folder,id])
    return json({id})
  }
  return new Response(bytes,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':'attachment'}})
}

export async function onRequest({request,env}) {
  try {
    const url = new URL(request.url)
    const action = url.searchParams.get('action')
    const id = url.searchParams.get('id')
    if(request.method==='GET' && url.searchParams.has('state')){
      return await officeDrive(env,database(env)).callback(request)
    }
    if (request.method!=='POST') fail(405,'Use POST.')
    if (request.headers.get('Origin')!==url.origin) fail(403,'Open the library from this site.')
    if (Number(request.headers.get('Content-Length')) > (action==='upload'?11*MB:16384)) fail(413,'Request too large.')
    const db = database(env)
    const drive=officeDrive(env,db)
    if(action==='officeLogin')return await drive.start(url.origin,true)
    if(action==='login' && !await drive.verified(request))fail(403,'Verify your office Google account first.')
    const login = await auth(request,env,db,action==='login')
    if (login) {
      login.headers.set('Set-Cookie',drive.clearProof)
      return login
    }
    if (action==='driveConnect') return await drive.start(url.origin)
    if (action==='upload') return await upload(request,db,drive)
    if (action==='category') return await manageCategory(request,db)
    if (action==='list') {
      const after = Number(url.searchParams.get('after')||0)
      const categories = after ? undefined : (await db(['SELECT name FROM library_categories ORDER BY rowid'])).map(row=>row.name)
      const docs = await db([`SELECT d.rowid AS cursor,id,title,COALESCE(c.name,d.category) AS category,dept,ref,issued,tags,kind,notes,filename,size,fav,created, f.remote AS driveId
        FROM library_docs d LEFT JOIN library_categories c ON c.name=d.category
        LEFT JOIN library_drive_files f ON f.doc=d.id
        WHERE d.rowid>? ORDER BY d.rowid LIMIT 150`, after])
      return json({docs,categories,limit:LIMIT,drive:after?undefined:await drive.status()})
    }
    if (!/^[a-f0-9-]{36}$/.test(id||'')) fail(400,'Invalid document.')
    if (action==='file' || action==='copyDrive') return await download(db,id,drive,action==='copyDrive')
    let stmt
    if (action==='edit') stmt=['UPDATE library_docs SET title=?,category=?,dept=?,ref=?,issued=?,tags=?,kind=?,notes=? WHERE id=? RETURNING id',...metadata(await request.json()),id]
    if (action==='favourite') stmt=['UPDATE library_docs SET fav=? WHERE id=? RETURNING id',(await request.json()).fav?1:0,id]
    if (action==='delete') stmt=['DELETE FROM library_docs WHERE id=? RETURNING id',id]
    if (!stmt) fail(400,'Unknown operation.')
    if (!(await db(stmt)).length) fail(404,'Document no longer available.')
    return json({id})
  } catch (error) {
    return json({error:error.status ? error.message : 'Unable to complete the library request. Please retry.'},error.status || 500)
  }
}
