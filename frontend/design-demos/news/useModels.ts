import { computed, onMounted, onUnmounted, reactive, ref, type Ref } from 'vue'
import { ElMessage } from 'element-plus'

interface DshModel {
  provider: string
  providerName: string
  id: string
  name: string
  isDefault?: boolean
}
export const followDsh = 'dsh:default'
export interface ModelProfile {
  id: string
  revision: string
  name: string
  model: string
  endpoint: string
}
interface ModelState {
  profiles: ModelProfile[]
  active: string | null
  persistent: boolean
}
interface Preferences {
  mode?: string
  model?: string
  endpoint?: string
  apiModel?: string
}

export function useModels(prefs: Ref<Preferences>, owner: string, request: <T>(path: string, data?: object) => Promise<T>) {
  const dshModels = ref<DshModel[]>([])
  const state = ref<ModelState>()
  const busy = ref(false)
  const failed = ref(false)
  const profiles = computed(() => state.value?.profiles ?? [])
  const dshId = (item: DshModel) => 'dsh:' + item.provider + '/' + item.id
  const dshLabel = (item: DshModel) => (item.name || item.id) + ' · ' + (item.providerName || item.provider)
  const dshDefault = computed(() => dshModels.value.find(item => item.isDefault))
  const active = computed(() => {
    if (!state.value) return ''
    if (state.value.active !== null) return state.value.active
    if (prefs.value.mode === 'custom' || prefs.value.mode === 'none') return ''
    if (dshModels.value.some(item => item.isDefault !== undefined)) return followDsh
    if (prefs.value.model) return 'dsh:' + prefs.value.model
    return dshModels.value.length === 1 ? dshId(dshModels.value[0]) : ''
  })
  const following = computed(() => active.value === followDsh)
  const selected = computed(() => following.value
    ? dshDefault.value
    : dshModels.value.find(item => dshId(item) === active.value))
  const profile = computed(() => profiles.value.find(item => item.id === active.value))
  const label = computed(() => selected.value ? dshLabel(selected.value) : profile.value?.name)
  const signature = computed(() => {
    if (profile.value) return profile.value.id + '/' + profile.value.revision
    return selected.value ? dshId(selected.value) : ''
  })
  const config = computed(() => {
    if (busy.value || failed.value) return
    if (profile.value) return { owner, profileId: profile.value.id, revision: profile.value.revision }
    if (selected.value) return {
      provider: selected.value.provider, model: selected.value.id, followDefault: following.value
    }
  })
  const legacy = computed(() => {
    if (profiles.value.length || (!prefs.value.apiModel && !prefs.value.endpoint)) return
    return { endpoint: prefs.value.endpoint || '', model: prefs.value.apiModel || '' }
  })
  const call = <T>(intent: string, input: object = {}) =>
    request<T>('./model-profiles', { owner, intent, ...input })

  let catalogRequest = 0
  async function refreshCatalog() {
    const seq = ++catalogRequest
    try {
      const list = await request<DshModel[]>('./models')
      if (seq === catalogRequest) dshModels.value = list
    } catch {
      if (seq !== catalogRequest) return
      dshModels.value = []
      ElMessage.error('无法获取 DSH 模型，请稍后刷新')
    }
  }
  function onFocus() {
    if (state.value && !busy.value) refreshCatalog()
  }
  onMounted(() => window.addEventListener('focus', onFocus))
  onUnmounted(() => window.removeEventListener('focus', onFocus))

  async function refresh() {
    if (busy.value) return
    busy.value = true
    try {
      const [, saved] = await Promise.all([refreshCatalog(), call<ModelState>('list')])
      state.value = saved
      failed.value = false
    } catch (error) {
      failed.value = true
      ElMessage.error(error instanceof Error ? error.message : '无法读取本机模型配置')
    } finally {
      busy.value = false
    }
  }

  async function change(intent: 'select' | 'save' | 'remove' | 'test', input: object) {
    if (busy.value || failed.value) return false
    busy.value = true
    try {
      if (intent === 'test') {
        await call('test', input)
        ElMessage.success('模型连接成功')
        return true
      }
      const updated = await call<ModelState>(intent, input)
      state.value = updated
      if (updated.active?.startsWith('dsh:')) {
        prefs.value.model = updated.active.slice(4)
        prefs.value.mode = 'dsh'
      } else prefs.value.mode = updated.active ? 'custom' : 'none'
      if (intent === 'save') {
        delete prefs.value.apiModel
        delete prefs.value.endpoint
      }
      if (intent === 'remove') ElMessage.success('已删除模型配置')
      else if (intent === 'select') ElMessage.success({ message: '已切换到 ' + label.value, duration: 1500 })
      else ElMessage.success(updated.persistent ? '模型配置已保存' : '模型配置已在本次运行中生效')
      return true
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : '模型配置操作失败')
      return false
    } finally {
      busy.value = false
    }
  }

  function select(id: string) {
    if (id !== active.value) return change('select', { id, revision: profiles.value.find(item => item.id === id)?.revision })
  }

  return reactive({
    dshModels, dshId, dshLabel, dshDefault, following, profiles, state, profile, busy, failed, active, label, signature, config, legacy,
    refresh, change, select
  })
}

export type ModelManager = ReturnType<typeof useModels>
