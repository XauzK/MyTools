import {issueSession} from '../_lib/payroll-access.js'
import page from '../_lib/salary-page.js'

export async function onRequest({request,env}){
  const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
  const fail=(status,error)=>Response.json({error},{status,headers})
  if(request.method!=='POST')return fail(405,'POST required.')
  if(request.headers.get('Origin')!==new URL(request.url).origin||
    !request.headers.get('Content-Type')?.startsWith('application/json'))return fail(403,'Open Salary Roll from Xoffice.')
  if(!env.SALARY_ROLL_PASSWORD?.trim())return fail(503,'Salary Roll is locked until the administrator sets the access password.')
  if(Number(request.headers.get('Content-Length'))>4096)return fail(400,'Invalid request.')
  const body=await request.json().catch(()=>null)
  const session=await issueSession(env.SALARY_ROLL_PASSWORD,body?.password)
  if(!session)return fail(401,'Incorrect Salary Roll access password.')
  return new Response(page,{headers:{...headers,'Content-Type':'text/plain; charset=utf-8','X-Payroll-Session':session}})
}
