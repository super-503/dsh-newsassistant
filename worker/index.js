import { DurableObject } from 'cloudflare:workers'
import { FeishuError } from './feishu.js'
import { NewsService, NewsError } from './service.js'

export class PersonalLibrary extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.service = new NewsService(ctx.storage.kv)
  }

  async run(input) {
    try {
      return { data: await this.service.handle(input) }
    } catch (error) {
      return { error: error instanceof NewsError || error instanceof FeishuError ? error.message : '处理失败，请检查 Worker 运行记录' }
    }
  }
}

function personal(env) {
  return env.LIBRARY.get(env.LIBRARY.idFromName('personal'))
}

export default {
  async fetch(request, env) {
    const respond = (body, status) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
    if (new URL(request.url).pathname !== '/v1/news' || request.method !== 'POST') return new Response(null, {status:404})
    if (!env.NEWS_TOKEN || env.NEWS_TOKEN.length < 32) return respond({error:'请先配置 Worker 密钥'}, 503)
    const encoder = new TextEncoder()
    const expected = encoder.encode('Bearer ' + env.NEWS_TOKEN)
    const actual = encoder.encode(request.headers.get('Authorization') || '')
    if (expected.length !== actual.length || !crypto.subtle.timingSafeEqual(expected, actual)) {
      return respond({error:'Worker 访问密钥无效'}, 401)
    }
    const input = await request.json().catch(() => null)
    if (!input || typeof input.action !== 'string' || input.action === 'tick') return respond({error:'请求格式错误'}, 400)
    const result = await personal(env).run(input)
    return respond(result, result.error ? 400 : 200)
  },

  async scheduled(event, env) {
    if (!env.NEWS_TOKEN || env.NEWS_TOKEN.length < 32) throw Error('请先配置 NEWS_TOKEN')
    const result = await personal(env).run({action:'tick'})
    if (result.error || result.data.failed) throw Error('采集或通知失败，请在 DSH 查看订阅和通知记录')
  }
}
