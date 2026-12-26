import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {preferencesStore} from './preferences.js'

test('analysis settings survive a plugin restart independently of the panel origin',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'news-preferences-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const env={LOCALAPPDATA:dir}
  const store=preferencesStore(env)
  assert.equal(await store.load(),null)
  const settings={fields:[{name:'摘要',prompt:'概括事实',enabled:false}],
    sourceRules:{ai:{override:true,names:[],auto:false},'wx:account':{override:true,names:[],auto:false}}}
  await store.save({...settings,apiKey:'must-not-persist'})
  assert.deepEqual(await preferencesStore(env).load(),settings)
  const file=join(dir,'NewsAssistant','analysis-preferences.json')
  assert.ok(!(await readFile(file,'utf8')).includes('must-not-persist'))
  await Promise.all([store.save({...settings,sourceRules:{}}),store.save(settings)])
  assert.deepEqual(await preferencesStore(env).load(),settings)
  assert.throws(()=>store.save({...settings,sourceRules:{ai:{names:'invalid'}}}),/无效/)
  await writeFile(file,'broken')
  await assert.rejects(preferencesStore(env).load(),SyntaxError)
})
