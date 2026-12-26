import {build} from 'vite'
import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {zipSync} from 'fflate'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const [{output}] = await build({
  configFile:false,plugins:[vue()],logLevel:'error',
  define:{'process.env.NODE_ENV':JSON.stringify('production')},
  resolve:{alias:{'@':fileURLToPath(new URL('../../src',import.meta.url))}},
  build:{write:false,lib:{entry:'main.js',formats:['iife'],name:'NewsIndex'}}
})
const script=output.find(o=>o.type==='chunk').code.replaceAll('</script','<\\/script')
const style=output.find(o=>o.fileName.endsWith('.css')).source
// 部署包只包含 Worker 运行文件和安装工具。
const workerFiles = [
  'index.js', 'service.js', 'catalog.js', 'social.js', 'sources.js', 'rss.js', 'feishu.js', 'digest.js',
  'package.json', 'package-lock.json', 'wrangler.jsonc', 'setup.mjs', 'result.ps1',
  '一键部署.cmd', '升级服务.cmd', 'README.md'
]
const worker = Object.fromEntries(workerFiles.map(file => {
  const data = fs.readFileSync('../../../worker/' + file)
  return [file, file.endsWith('.cmd') ? Buffer.from(data.toString().replace(/\r?\n/g, '\r\n')) : data]
}))
fs.writeFileSync('../../../dsh-plugin/personal-worker-bundle.zip', zipSync({ worker }))
for (const file of ['catalog.js','social.js','sources.js']) {
  fs.copyFileSync('../../../worker/'+file,'../../../dsh-plugin/'+file)
}
fs.writeFileSync('../../../dsh-plugin/panel.html',`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>资讯助手</title><style>${style}</style><body data-app="personal"><div id="root"></div><script>${script}</script></body></html>`)
