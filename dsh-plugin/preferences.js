import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'

// Personal analysis fields and source rules belong to the current OS user.
export function preferencesStore(env = process.env) {
  const dir = join(env.LOCALAPPDATA || join(homedir(), '.config'), 'NewsAssistant')
  const file = join(dir, 'analysis-preferences.json')
  let pending = Promise.resolve()
  return {
    async load() {
      await pending
      try { return JSON.parse(await readFile(file, 'utf8')) }
      catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
      }
    },
    save({fields, sourceRules}) {
      if (!Array.isArray(fields) || fields.some(f => typeof f.name !== 'string' ||
          typeof f.prompt !== 'string' || typeof f.enabled !== 'boolean') ||
          !sourceRules || typeof sourceRules !== 'object' || Array.isArray(sourceRules) ||
          Object.values(sourceRules).some(r => !r || typeof r !== 'object' ||
            (r.override !== undefined && typeof r.override !== 'boolean') ||
            (r.auto !== undefined && typeof r.auto !== 'boolean') ||
            (r.names !== undefined && (!Array.isArray(r.names) || r.names.some(n => typeof n !== 'string'))))) {
        throw Error('无效的分析字段设置')
      }
      const data = JSON.stringify({
        fields: fields.map(({name,prompt,enabled}) => ({name,prompt,enabled})),
        sourceRules: Object.fromEntries(Object.entries(sourceRules).map(([id,{override,auto,names}]) =>
          [id,{override,auto,names}]))
      })
      const task = pending.then(async () => {
        await mkdir(dir, {recursive:true})
        const temp = file + '.' + randomUUID()
        try {
          await writeFile(temp, data, {flag:'wx',mode:0o600})
          await rename(temp, file)
        } finally { await rm(temp, {force:true}) }
        return {saved:true}
      })
      pending = task.catch(() => {})
      return task
    }
  }
}
