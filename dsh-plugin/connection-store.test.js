import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createWorker} from './worker.js'

test('Windows 用户重启后恢复已验证连接，失败重连不覆盖，主动断开清除', {skip:process.platform!=='win32'},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'news-store-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const env={LOCALAPPDATA:dir}
  const owner=crypto.randomUUID()
  const token='test-only-'.repeat(5)
  const address='https://personal-news.example.workers.dev'
  const file=join(dir,'NewsAssistant','connections',owner+'.dpapi')
  const input={owner,action:'connect',address,token}
  const run=createWorker(env)
  t.mock.method(globalThis,'fetch',async (url,opts)=>opts.headers.Authorization==='Bearer '+token ?
    Response.json({data:{version:1}}):Response.json({error:'无效密钥'},{status:401}))
  const state=await run(input)
  assert.equal(state.origin,address)
  assert.ok(!JSON.stringify(state).includes(token))
  const bytes=await readFile(file)
  for(const value of [token,address,Buffer.from(token).toString('base64')]) assert.ok(!bytes.includes(value))
  await assert.rejects(run({...input,token:'z'.repeat(40)}),/无效密钥/)
  assert.deepEqual(await readFile(file),bytes)
  const restore=()=>{
    const script=`
      import {createWorker} from '${new URL('./worker.js',import.meta.url).href}'
      globalThis.fetch=async(url,opts)=>{
        if(opts.headers.Authorization!=='Bearer '+'test-only-'.repeat(5))throw Error('bad token')
        return Response.json({data:{version:1}})
      }
      const run=createWorker({LOCALAPPDATA:process.argv[1]})
      console.log(JSON.stringify(await run({owner:process.argv[2],action:'state'})))
    `
    return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',script,dir,owner],{encoding:'utf8'}))
  }
  assert.equal(restore().origin,address)
  assert.deepEqual(await createWorker(env)({owner:crypto.randomUUID(),action:'state'}),{connected:false})
  await writeFile(file,'corrupt')
  await assert.rejects(createWorker(env)({owner,action:'state'}),/无法读取/)
  await createWorker(env)(input)
  await createWorker(env)({owner,action:'disconnect'})
  await assert.rejects(readFile(file),{code:'ENOENT'})
  assert.deepEqual(restore(),{connected:false})
})
