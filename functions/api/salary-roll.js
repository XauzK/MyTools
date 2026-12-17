import {runTurso} from './reminders.js'
import {payrollAllowed} from '../_lib/payroll-access.js'

// One encrypted office archive. The first snapshot establishes its salt and verifier.
const schema = {sql: `CREATE TABLE IF NOT EXISTS salary_roll_versions (
  period TEXT NOT NULL, revision INTEGER NOT NULL, saved_at TEXT NOT NULL,
  salt TEXT NOT NULL, verifier TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(period,revision)
)`}
const reply = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
const invalid = () => reply({error:'Invalid salary archive request.'},400)
const limit = 4 * 1024 * 1024

export async function onRequest({request,env}){
  if(request.method!=='POST') return reply({error:'POST required.'},405)
  const origin=request.headers.get('Origin')
  if(origin && origin!==new URL(request.url).origin) return reply({error:'Invalid origin.'},403)
  if(!await payrollAllowed(request,env))return reply({error:'Salary Roll is locked. Reopen the page and enter the access password.'},401)
  if(!request.headers.get('Content-Type')?.startsWith('application/json')) return invalid()
  if(Number(request.headers.get('Content-Length'))>limit+2048) return invalid()
  const body=await request.json().catch(()=>null)
  if(!body||!['status','link','list','read','save'].includes(body.action)) return invalid()
  const {action,period,revision,payload,salt,proof}=body
  try{
    const [,rows]=await runTurso(env,[schema,{sql:'SELECT salt,verifier FROM salary_roll_versions LIMIT 1'}])
    const archive=rows[0]
    if(action==='status'){
      const [,keys]=await runTurso(env,[
        {sql:'CREATE TABLE IF NOT EXISTS salary_key_links (salt TEXT PRIMARY KEY, wrapped TEXT NOT NULL)'},
        {sql:'SELECT wrapped FROM salary_key_links WHERE salt=?',args:[archive?.salt||'']}
      ])
      return reply({salt:archive?.salt??null,wrapped:keys[0]?.wrapped??null})
    }
    if(typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof)||typeof salt!=='string'||!/^[a-f0-9]{32}$/.test(salt)) return invalid()
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(proof))
    const verifier=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
    if(archive&&(archive.salt!==salt||archive.verifier!==verifier)) return reply({error:'Check the payroll passphrase.'},403)
    if(action==='link'){
      if(!archive||typeof body.wrapped!=='string'||!/^[A-Za-z0-9+/]{123}=$/.test(body.wrapped))return invalid()
      await runTurso(env,[{sql:'INSERT OR REPLACE INTO salary_key_links(salt,wrapped) VALUES (?,?)',args:[salt,body.wrapped]}])
      return reply({linked:true})
    }
    if(action==='list'){
      const [versions]=await runTurso(env,[{sql:`SELECT period,revision,saved_at FROM salary_roll_versions
        WHERE verifier=? AND salt=? ORDER BY period DESC, revision DESC`,args:[verifier,salt]}])
      return reply({versions})
    }
    if(typeof period!=='string'||!/^(19|20|21)\d\d-(0[1-9]|1[0-2])$/.test(period)||
      !Number.isSafeInteger(revision)||revision<1) return invalid()
    if(action==='read'){
      const [results]=await runTurso(env,[{sql:`SELECT payload FROM salary_roll_versions
        WHERE period=? AND revision=? AND verifier=? AND salt=?`,args:[period,revision,verifier,salt]}])
      return results.length?reply(results[0]):reply({error:'Version unavailable.'},404)
    }
    if(typeof payload!=='string'||payload.length>limit||payload.length<40||payload.length%4||
      /[^A-Za-z0-9+/=]/.test(payload)) return invalid()
    // Check both the archive identity and the expected next revision in the write itself.
    const [saved]=await runTurso(env,[{sql:`INSERT INTO salary_roll_versions
      (period,revision,saved_at,salt,verifier,payload)
      SELECT ?,?,?,?,?,?
      WHERE NOT EXISTS (SELECT 1 FROM salary_roll_versions WHERE salt<>? OR verifier<>?)
        AND ?=(SELECT COALESCE(MAX(revision),0)+1 FROM salary_roll_versions WHERE period=?)
      RETURNING period,revision,saved_at`,
      args:[period,revision,new Date().toISOString(),salt,verifier,payload,salt,verifier,revision,period]}])
    return saved.length?reply(saved[0]):reply({error:'The archive changed. Reopen cloud history before saving again.'},409)
  }catch{
    return reply({error:'Turso is unavailable. Check cloud history before retrying. Your local workbook is unchanged.'},503)
  }
}
