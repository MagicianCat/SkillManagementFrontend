<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AgentChat from '../features/agent/AgentChat.vue'
import { useAgentStore } from '../features/agent/store'
import { useAuthStore } from '../stores/auth'
import { DialogPlugin } from 'tdesign-vue-next'
import AgentBatchDownloadDialog from '../features/agent/AgentBatchDownloadDialog.vue'
import { getAgentRun, getAgentCatalog, createAgentCatalogBundle, downloadAgentBundle } from '../features/agent/api'
import type { AgentRecommendation } from '../features/agent/types'

const store = useAgentStore()
const authStore = useAuthStore()
const route = useRoute()
const router = useRouter()
const batchVisible = ref(false)
const batchRunKey = ref<string | null>(null)
const batchRecommendation = ref<AgentRecommendation | null>(null)

const catalog = ref<Awaited<ReturnType<typeof getAgentCatalog>> | null>(null)
const catalogError = ref('')
const selectedCatalogIds = ref<number[]>([])
const catalogDownloadBusy = ref(false)
const catalogDownloadMessage = ref('')

async function downloadCatalog(all: boolean) {
  const key = route.query.catalogRun
  if (typeof key !== 'string' || !catalog.value) return
  if (all && !window.confirm(`打包当前目录的全部 ${catalog.value.total} 个 Skill？`)) return
  catalogDownloadMessage.value = ''
  catalogDownloadBusy.value = true
  try {
    const bundle = await createAgentCatalogBundle(key, {
      catalogId: typeof route.query.catalogId === 'string' ? route.query.catalogId : 't1',
      skillIds: all ? undefined : selectedCatalogIds.value,
      all,
      expectedTotal: all ? catalog.value.total : undefined,
    })
    if (bundle.status !== 'AVAILABLE') throw new Error('No downloadable bundle')
    const response = await downloadAgentBundle(bundle.id)
    const url = URL.createObjectURL(response.data)
    const link = document.createElement('a')
    link.href = url
    link.download = bundle.fileName || 'skill-catalog.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    if (bundle.failures?.length) catalogDownloadMessage.value = `已下载成功项，${bundle.failures.length} 项未打包。`
  } catch {
    catalogDownloadMessage.value = '无法生成下载包，请刷新目录并检查当前目标环境。'
  } finally {
    catalogDownloadBusy.value = false
  }
}
let catalogRequest = 0

async function loadCatalog() {
  const request = ++catalogRequest
  catalog.value = null
  selectedCatalogIds.value = []
  catalogDownloadMessage.value = ''
  catalogError.value = ''
  const key = route.query.catalogRun
  if (typeof key !== 'string') return
  const page = Math.max(0, Number.parseInt(String(route.query.catalogPage ?? '0'), 10) || 0)
  try {
    const result = await getAgentCatalog(key, page, typeof route.query.catalogId === 'string' ? route.query.catalogId : undefined)
    if (request === catalogRequest) catalog.value = result
  } catch {
    if (request === catalogRequest) catalogError.value = '目录暂时无法加载，请刷新后重试。'
  }
}

watch(() => [route.query.catalogRun, route.query.catalogPage, route.query.catalogId], () => void loadCatalog(), { immediate: true })

async function loadRequestedSession() {
  await store.refreshSessions()
  if (route.query.newSession === '1') {
    await store.newSession()
    if (store.current) await router.replace({ name: 'agent', query: { session: store.current.session.sessionKey } })
    return
  }
  const requested = typeof route.query.session === 'string' ? route.query.session : null
  if (requested) await store.selectSession(requested)
  else await store.ensureSession()
  const runKey = typeof route.query.runKey === 'string' ? route.query.runKey : null
  if (route.query.batchDownload === '1' && runKey) {
    const run = await getAgentRun(runKey)
    if (run.recommendation?.items.length) { batchRunKey.value = runKey; batchRecommendation.value = run.recommendation; batchVisible.value = true }
  }
}

async function select(key: string) {
  await store.selectSession(key)
  await router.replace({ name: 'agent', query: { session: key } })
}

async function create() {
  await store.newSession()
  if (store.current) await router.replace({ name: 'agent', query: { session: store.current.session.sessionKey } })
}

function remove(key: string) {
  const dialog = DialogPlugin.confirm({ header: '删除会话', body: '删除后会话将立即从列表中隐藏，180 天后永久清理。确定继续吗？', confirmBtn: '删除', theme: 'warning', onConfirm: async () => { await store.removeSession(key); if (!store.current) await store.ensureSession(); await router.replace({ name: 'agent', query: store.current ? { session: store.current.session.sessionKey } : {} }); dialog.destroy() }, onCancel: () => dialog.destroy() })
}

function changeContextValue(kind: 'platform' | 'osType', value: string | number | undefined) {
  const next = String(value ?? '')
  store.setContext(kind === 'platform' ? next : store.platform, kind === 'osType' ? next : store.osType)
}

function changePlatform(value: string | number | undefined) { changeContextValue('platform', value) }
function changeOsType(value: string | number | undefined) { changeContextValue('osType', value) }

onMounted(() => void loadRequestedSession())
watch(() => route.query.session, () => void loadRequestedSession())
</script>

<template>
  <div class="agent-page">
    <aside class="agent-sessions">
      <div class="agent-sessions__header">
        <strong>会话列表</strong><button @click="create">+</button>
      </div>
      <button
        v-for="session in store.sessions"
        :key="session.sessionKey"
        class="session-item"
        :class="{ 'is-active': session.sessionKey === store.current?.session.sessionKey }"
        @click="select(session.sessionKey)"
      >
        <strong>{{ session.title || '新会话' }}</strong>
        <small>{{ session.status === 'ACTIVE' ? '进行中' : '已关闭' }}<t-button variant="text" theme="danger" size="small" @click.stop="remove(session.sessionKey)">删除</t-button></small>
      </button>
    </aside>
    <section class="agent-workspace">
      <div v-if="authStore.feishuDocumentAccess !== 'AUTHORIZED'" class="agent-knowledge-notice">
        <span>当前可使用 Skill 与团队 Wiki 推荐；授权飞书文档后，DSH 还能结合你有权访问的项目资料回答问题。</span>
        <RouterLink :to="{ name: 'login', query: { redirect: '/agent' } }">授权飞书文档</RouterLink>
      </div>
      <header><div><h1>研途助手</h1><p>研发全流程助手 · Skill 推荐、公司资料问答与研发知识支持</p></div><div class="agent-selectors"><t-select :value="store.platform" label="平台" :options="[{ label: '默认', value: '' }, { label: 'CodeBuddy', value: 'CODEBUDDY' }, { label: 'OpenCode', value: 'OPENCODE' }]" @change="changePlatform" /><t-select :value="store.osType" label="系统" :options="[{ label: '默认', value: '' }, { label: '通用', value: 'ANY' }, { label: 'Windows', value: 'WINDOWS' }, { label: 'macOS', value: 'MACOS' }, { label: 'Linux', value: 'LINUX' }]" @change="changeOsType" /></div></header>
      <section v-if="typeof route.query.catalogRun === 'string'" class="context-card">
        <h2>资源目录</h2>
        <p v-if="catalogError" role="alert">{{ catalogError }}</p>
        <template v-else-if="catalog">
          <p>共 {{ catalog.total }} 项 · 第 {{ catalog.page + 1 }} 页</p>
          <ul>
            <li v-for="item in catalog.items" :key="item.id">
              <input v-if="item.skillKey" v-model="selectedCatalogIds" type="checkbox" :value="item.id" :aria-label="`选择 ${item.title}`" />
              <a v-if="item.sourceUrl" :href="item.sourceUrl">{{ item.title }}</a>
              <span v-else>{{ item.title }}</span>
              <span v-if="item.roleNames?.length"> · {{ item.roleNames.join('、') }}</span>
              <a v-if="item.downloadUrl" :href="item.downloadUrl"> · 下载工具包</a>
            </li>
          </ul>
          <div v-if="catalog.items.some(item => item.skillKey)">
            <button :disabled="catalogDownloadBusy || !selectedCatalogIds.length" @click="downloadCatalog(false)">下载所选 Skill</button>
            <button :disabled="catalogDownloadBusy" @click="downloadCatalog(true)">下载目录全部 Skill</button>
            <p v-if="catalogDownloadMessage" role="status">{{ catalogDownloadMessage }}</p>
          </div>
          <RouterLink v-if="catalog.page > 0" :to="{ query: { ...route.query, catalogPage: catalog.page - 1 } }">上一页</RouterLink>
          <RouterLink v-if="(catalog.page + 1) * catalog.pageSize < catalog.total" :to="{ query: { ...route.query, catalogPage: catalog.page + 1 } }">下一页</RouterLink>
        </template>
        <p v-else>正在加载目录…</p>
      </section>
      <AgentChat v-else />
    </section>
    <aside class="agent-context">
      <h2>推荐上下文</h2>
      <div class="context-card">
        <strong>当前能力</strong>
        <p>按需求检索、分析并推荐已发布 Skill。</p>
      </div>
      <div class="context-card">
        <strong>安全边界</strong>
        <p>Agent 只提出推荐，不会自动下载、编辑、发布或审核 Skill。</p>
      </div>
      <RouterLink class="market-link" :to="{ name: 'skills' }">打开 Skill 市场</RouterLink>
    </aside>
    <AgentBatchDownloadDialog v-model:visible="batchVisible" :run-key="batchRunKey" :recommendation="batchRecommendation" :default-platform="store.platform" :default-os-type="store.osType" />
  </div>
</template>

<style scoped>
.agent-page{display:flex;height:100%;min-height:0;min-width:0;background:var(--surface-1)}.agent-sessions{width:220px;flex:0 0 220px;min-width:0;overflow:auto;border-right:1px solid var(--border-1);background:var(--surface-1)}.agent-sessions__header{display:flex;height:52px;align-items:center;justify-content:space-between;gap:8px;padding:0 14px;border-bottom:1px solid var(--border-1);font-size:13px}.agent-sessions__header strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.agent-sessions__header button{flex:0 0 auto;border:0;background:transparent;font-size:20px;cursor:pointer}.session-item{display:grid;width:calc(100% - 12px);gap:3px;margin:6px;padding:10px;border:0;border-radius:7px;color:var(--text-2);background:transparent;text-align:left;cursor:pointer}.session-item:hover,.session-item.is-active{color:var(--accent-500);background:var(--accent-softer)}.session-item strong{overflow:hidden;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.session-item small{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:6px;font-size: var(--font-meta)}.agent-workspace{display:flex;min-width:0;flex:1;flex-direction:column}.agent-workspace>header{display:flex;min-height:76px;align-items:center;justify-content:space-between;gap:14px;padding:10px 22px;border-bottom:1px solid var(--border-1);flex-wrap:wrap}.agent-workspace>header>div:first-child{min-width:0}.agent-workspace h1{margin:0;color:var(--text-1);font-size:20px;white-space:nowrap}.agent-workspace p{margin:3px 0 0;color:var(--text-3);font-size: var(--font-meta)}.agent-selectors{display:flex;flex-wrap:wrap;gap:10px;padding:7px 10px;border:1px solid var(--border-1);border-radius:12px;background:var(--surface-1);backdrop-filter:blur(12px);box-shadow:var(--shadow-md)}.agent-selectors :deep(.t-select__wrap){width:132px}.agent-knowledge-notice{display:flex;justify-content:space-between;gap:14px;padding:9px 22px;color:var(--warning);background:var(--warning-soft);font-size:12px;line-height:1.5}.agent-knowledge-notice a{flex:0 0 auto;color:var(--accent-500);font-weight:700}.agent-context{width:260px;flex:0 0 260px;min-width:0;overflow:auto;padding:18px;border-left:1px solid var(--border-1);background:var(--surface-1)}.agent-context h2{margin:0 0 14px;color:var(--text-1);font-size:13px}.context-card{margin-bottom:12px;padding:12px;border:1px solid var(--border-1);border-radius:8px;overflow-wrap:anywhere}.context-card strong{color:var(--text-1);font-size:12px}.context-card p{margin:6px 0 0;color:var(--text-2);font-size: var(--font-meta);line-height:1.6}.market-link{display:block;padding:9px;border-radius:7px;color:var(--text-on-accent);background:var(--accent-500);font-size:12px;text-align:center;text-decoration:none}
/* 中等宽度：先收掉右侧上下文栏 */
@media(max-width:1280px){.agent-context{display:none}}
/* 较窄：会话栏变窄 */
@media(max-width:1050px){.agent-sessions{width:180px;flex-basis:180px}}
/* 窄屏：会话栏隐藏，header 纵向排列 */
@media(max-width:820px){.agent-sessions{display:none}.agent-workspace>header{align-items:stretch;flex-direction:column;gap:10px}.agent-selectors{justify-content:stretch}.agent-selectors :deep(.t-select__wrap){flex:1;min-width:120px}}
</style>
