<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAgentStore } from './store'
import AgentBatchDownloadDialog from './AgentBatchDownloadDialog.vue'
import { renderAgentMarkdown } from './markdown'
import { citedWikiDocuments, isPlatformWikiDownload, platformWikiDocumentId, type AgentWikiDocument } from './wiki-downloads'
import { citedAsdmTools } from './asdm-downloads'
import { downloadWikiDocument, downloadWikiDocuments, getWikiDocumentMetadata } from '../../api/wiki.api'
import { http } from '../../api/http'
import { saveBlobResponse } from '../../utils/download'
import type { AgentMessage, AgentRecommendation, AgentResourceItem } from './types'

defineProps<{ compact?: boolean }>()
const store = useAgentStore()
const router = useRouter()
const input = ref('')
const stream = ref<null | { scrollTop: number; scrollHeight: number }>(null)
const batchVisible = ref(false)
const batchRunKey = ref<string | null>(null)
const batchRecommendation = ref<AgentRecommendation | null>(null)
type WikiRow = { key: string; title: string; sourceUrl?: string; citation?: AgentWikiDocument; item?: AgentResourceItem }
const selectedWiki = ref<Record<string, string[]>>({})
const downloadingWiki = ref(false)
const wikiTitles = ref<Record<number, string>>({})
const wikiTitleRequests = new Set<number>()
const asdmTitles = ref<Record<number, string>>({})
const asdmTitleRequests = new Set<number>()
const asdmKind = 'ASDM-TOOL'
const packageGroups = [
  { kind: asdmKind, title: 'ASDM 工具包', action: '下载工具包' },
  { kind: 'RULES', title: '规约包', action: '下载规约包' },
  { kind: 'CONTEXT', title: '上下文包', action: '下载上下文包' },
] as const
const catalogNames: Record<string, string> = {
  SKILL: 'Skill', DOCUMENT: 'Wiki', 'ASDM-TOOL': 'ASDM 工具包', RULES: '规约包', CONTEXT: '上下文包',
}
const deliveryByMessage = computed(() => new Map(store.visibleMessages
  .filter(message => message.resourceDelivery?.items.length)
  .map(message => {
    const items = message.resourceDelivery?.items ?? []
    return [message.sequence, {
      wiki: items.filter(item => item.type === 'DOCUMENT'),
      packages: packageGroups.map(group => ({ ...group, items: items.filter(item => item.type === group.kind) }))
        .filter(group => group.items.length),
    }]
  })))
const wikiByMessage = computed(() => new Map(store.visibleMessages
  .filter(message => message.role === 'ASSISTANT' && message.status !== 'STREAMING' && message.content && !deliveryByMessage.value.get(message.sequence)?.wiki.length)
  .map(message => [message.sequence, citedWikiDocuments(message.content)])))
const asdmByMessage = computed(() => new Map(store.visibleMessages
  .filter(message => message.role === 'ASSISTANT' && message.status !== 'STREAMING' && message.content
    && !deliveryByMessage.value.get(message.sequence)?.packages.some(group => group.kind === asdmKind))
  .map(message => [message.sequence, citedAsdmTools(message.content)])))
watch(asdmByMessage, groups => {
  for (const tools of groups.values()) for (const tool of tools) {
    if (asdmTitleRequests.has(tool.assetId)) continue
    asdmTitleRequests.add(tool.assetId)
    void http.get<{ wikiTitle: string; filename: string }>(`/asdm-tool-assets/${tool.assetId}`)
      .then(response => { asdmTitles.value[tool.assetId] = response.data.wikiTitle || response.data.filename })
      .catch(() => { asdmTitles.value[tool.assetId] = '工具包已不可访问' })
  }
}, { immediate: true })
watch(wikiByMessage, groups => {
  for (const documents of groups.values()) for (const wiki of documents) {
    if (wikiTitleRequests.has(wiki.id) || wikiTitles.value[wiki.id]) continue
    wikiTitleRequests.add(wiki.id)
    void getWikiDocumentMetadata(wiki.id)
      .then(metadata => { wikiTitles.value[wiki.id] = metadata.title })
      .catch(() => { wikiTitles.value[wiki.id] = '文档已不可访问' })
  }
}, { immediate: true })
const thinkingMessages = ['正在理解你的问题…', '正在分析相关上下文…', '正在检索相关信息…', '正在组织回答…']
const thinkingIndex = ref(0)
const elapsedSeconds = ref(0)
const thinkingText = computed(() => store.toolStatus || thinkingMessages[thinkingIndex.value] || thinkingMessages[0])
const elapsedText = computed(() => {
  const minutes = Math.floor(elapsedSeconds.value / 60)
  const seconds = elapsedSeconds.value % 60
  return minutes ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`
})
const waitHint = computed(() => elapsedSeconds.value >= 45 ? '复杂问题通常需要 1–2 分钟，结果完成后会自动展示' : '')
const phaseLabel = computed(() => ({
  STARTING: '准备中',
  CONTEXT: '确认权限',
  SEARCHING_KNOWLEDGE: '检索 Skill',
  SEARCHING_DOCUMENTS: '检索资料',
  READING_DOCUMENTS: '阅读资料',
  COMPOSING: '整理回答',
}[store.phase || 'STARTING']))
const showThinking = computed(() => {
  const lastMessage = store.visibleMessages.at(-1)
  return store.busy && !store.streamingText && lastMessage?.role !== 'ASSISTANT' && !store.error
})
let thinkingTimer: ReturnType<typeof setInterval> | undefined
let elapsedTimer: ReturnType<typeof setInterval> | undefined

function stopThinkingRotation() {
  if (thinkingTimer) clearInterval(thinkingTimer)
  thinkingTimer = undefined
}

function stopElapsedTimer() {
  if (elapsedTimer) clearInterval(elapsedTimer)
  elapsedTimer = undefined
}

async function submit() { const value = input.value; if (!value.trim() || store.busy) return; input.value = ''; await store.send(value) }
async function openSkill(item: { skillKey: string; platform?: string | null; osType?: string | null; resourceAccessPath?: string }) {
  if (item.resourceAccessPath) {
    try { await http.get(item.resourceAccessPath) }
    catch { await MessagePlugin.error('该角色资源已下架或版本已更新，请重新查询'); return }
  }
  const platform = item.platform || store.platform
  const osType = item.osType || store.osType
  await router.push({ name: 'skill-detail', params: { skillKey: item.skillKey },
    query: { ...(platform ? { platform } : {}), ...(osType ? { osType } : {}) } })
  store.floatingOpen = false
}
function openBatch(runKey: string | null | undefined, recommendation: AgentRecommendation | null | undefined) { if (!runKey || !recommendation?.items.length) return; batchRunKey.value = runKey; batchRecommendation.value = recommendation; batchVisible.value = true }
function wikiDocuments(sequence: number): WikiRow[] {
  const delivered = deliveryByMessage.value.get(sequence)?.wiki
  if (delivered?.length) {
    return delivered.map(item => ({ key: item.itemId, title: item.title, sourceUrl: item.sourceUrl, item }))
  }
  return (wikiByMessage.value.get(sequence) ?? []).map(citation => ({
    key: String(citation.id), title: wikiTitle(citation), sourceUrl: citation.sourceUrl, citation,
  }))
}
function recommendation(message: AgentMessage) {
  return message.recommendation ?? (message.status === 'STREAMING' ? store.streamingRecommendation : null)
}
function asdmTools(sequence: number) { return asdmByMessage.value.get(sequence) ?? [] }
function asdmTitle(tool: { assetId: number; title: string }) { return asdmTitles.value[tool.assetId] || (/^https?:\/\//i.test(tool.title) ? '正在读取工具包名称…' : tool.title) }
function wikiTitle(wiki: AgentWikiDocument) { return wikiTitles.value[wiki.id] || (wiki.title.startsWith('Wiki 文档 #') ? '正在读取文档名称…' : wiki.title) }
function wikiKey(sequence: number) { return `${store.current?.session.sessionKey ?? 'unknown'}:${sequence}` }
function selectedWikiIds(sequence: number) { return selectedWiki.value[wikiKey(sequence)] ?? wikiDocuments(sequence).map(document => document.key) }
function selectAllWiki(sequence: number) { selectedWiki.value[wikiKey(sequence)] = wikiDocuments(sequence).map(document => document.key) }
function toggleWiki(sequence: number, id: string) {
  const selected = new Set(selectedWikiIds(sequence))
  if (selected.has(id)) selected.delete(id)
  else selected.add(id)
  selectedWiki.value[wikiKey(sequence)] = [...selected]
}
async function downloadOneWiki(id: number) {
  if (downloadingWiki.value) return
  downloadingWiki.value = true
  try { saveBlobResponse(await downloadWikiDocument(id), `wiki-${id}.md`) }
  catch { await MessagePlugin.error('文档下载失败，请确认仍有访问权限') }
  finally { downloadingWiki.value = false }
}
async function downloadSelectedWiki(message: AgentMessage) {
  const ids = new Set(selectedWikiIds(message.sequence))
  const rows = wikiDocuments(message.sequence).filter(document => ids.has(document.key))
  if (!rows.length || downloadingWiki.value) return
  downloadingWiki.value = true
  try {
    if (rows[0]?.item && message.runKey) {
      const itemIds = rows.map(row => row.key)
      const file = await http.post<Blob>(`/agent/runs/${message.runKey}/wiki-downloads`, { itemIds }, { responseType: 'blob' })
      saveBlobResponse(file, 'wiki-documents.zip')
    } else {
      saveBlobResponse(await downloadWikiDocuments(rows.map(row => Number(row.key))), 'wiki-documents.zip')
    }
  }
  catch { await MessagePlugin.error('批量下载失败，请确认所选文档仍可访问') }
  finally { downloadingWiki.value = false }
}
const downloadingAsdm = ref(false)
const downloadingPackage = ref<string | null>(null)
async function downloadDelivered(item: AgentResourceItem) {
  const isWiki = item.type === 'DOCUMENT'
  if (isWiki ? downloadingWiki.value : downloadingPackage.value) return
  if (isWiki) downloadingWiki.value = true
  else downloadingPackage.value = item.itemId
  try {
    const file = await http.get<Blob>(item.downloadUrl.replace(/^\/api\/v1(?=\/)/, ''), { responseType: 'blob', timeout: 120_000 })
    saveBlobResponse(file, item.title + (isWiki ? '.md' : '.zip'))
  } catch {
    await MessagePlugin.error('下载失败，请确认资源仍可访问')
  } finally {
    if (isWiki) downloadingWiki.value = false
    else downloadingPackage.value = null
  }
}
function downloadWikiRow(row: WikiRow) {
  if (row.item) return downloadDelivered(row.item)
  if (row.citation) return downloadOneWiki(row.citation.id)
}
async function downloadAsdmTool(assetId: number) {
  if (downloadingAsdm.value) return
  downloadingAsdm.value = true
  try {
    const metadata = await http.get<{ filename: string }>(`/asdm-tool-assets/${assetId}`)
    const file = await http.get<Blob>(`/asdm-tool-assets/${assetId}/download`, { responseType: 'blob', timeout: 120_000 })
    saveBlobResponse(file, metadata.data.filename)
  } catch { await MessagePlugin.error('工具包下载失败，请确认仍有访问权限') }
  finally { downloadingAsdm.value = false }
}
async function openResourceOrigin(item: AgentResourceItem, runKey: string, href: string) {
  try {
    await http.get(`/agent/runs/${runKey}/resource-access/${item.itemId}`)
    window.location.assign(href)
  } catch {
    await MessagePlugin.error('该角色资源已下架或版本已更新，请重新查询')
  }
}
function handleAnswerClick(event: MouseEvent, message: AgentMessage) {
  const target = event.target
  const link = target instanceof Element ? target.closest('a[href]') : null
  if (!link) return
  const href = link.getAttribute('href') ?? ''
  let url: URL
  try { url = new URL(href, window.location.href) }
  catch { return }
  if (url.origin !== window.location.origin) return
  const items = message.resourceDelivery?.items ?? []
  const asdm = /^\/asdm-tools\/download\/([1-9]\d*)\/?$/.exec(url.pathname)
  if (asdm) {
    event.preventDefault()
    const assetId = Number(asdm[1])
    const item = items.find(item => item.type === 'ASDM-TOOL' && item.assetId === assetId)
    if (item) void downloadDelivered(item)
    else void downloadAsdmTool(assetId)
    return
  }
  const skill = recommendation(message)?.items.find(item =>
    item.resourceAccessPath && url.pathname === `/skills/${item.skillKey}`)
  if (skill) {
    event.preventDefault()
    void openSkill(skill)
    return
  }
  const wikiId = platformWikiDocumentId(href)
  if (wikiId === null) return
  const item = items.find(item => item.type === 'DOCUMENT' && item.sourceUrl && platformWikiDocumentId(item.sourceUrl) === wikiId)
  if (isPlatformWikiDownload(href) !== null) {
    event.preventDefault()
    if (item) void downloadDelivered(item)
    else void downloadOneWiki(wikiId)
  } else if (item && message.runKey) {
    event.preventDefault()
    void openResourceOrigin(item, message.runKey, href)
  }
}
function openWikiRow(event: MouseEvent, wiki: WikiRow, message: AgentMessage) {
  if (!wiki.item || !message.runKey || !wiki.sourceUrl) return
  event.preventDefault()
  void openResourceOrigin(wiki.item, message.runKey, wiki.sourceUrl)
}
watch(showThinking, (visible) => {
  stopThinkingRotation()
  thinkingIndex.value = 0
  if (visible) thinkingTimer = setInterval(() => { thinkingIndex.value = (thinkingIndex.value + 1) % thinkingMessages.length }, 1600)
}, { immediate: true })
watch(() => store.busy, (busy) => {
  stopElapsedTimer()
  elapsedSeconds.value = busy && store.runStartedAt ? Math.max(0, Math.floor((Date.now() - store.runStartedAt) / 1000)) : 0
  if (busy) elapsedTimer = setInterval(() => {
    elapsedSeconds.value = store.runStartedAt ? Math.max(0, Math.floor((Date.now() - store.runStartedAt) / 1000)) : elapsedSeconds.value + 1
  }, 1000)
}, { immediate: true })
watch(() => [store.visibleMessages.length, store.streamingText, showThinking.value, thinkingText.value], async () => { await nextTick(); if (stream.value) stream.value.scrollTop = stream.value.scrollHeight })
onUnmounted(() => { stopThinkingRotation(); stopElapsedTimer() })
</script>

<template>
  <div class="agent-chat" :class="{ 'is-compact': compact }">
    <div ref="stream" class="agent-chat__stream" aria-live="polite">
      <div v-if="!store.visibleMessages.length && !store.busy" class="agent-welcome"><span class="agent-avatar">AI</span><div><p>你好！我是研途助手，你的研发全流程助手。</p><p>我可以根据研发需求推荐有权限访问的平台 Skill，基于你有权限查看的飞书云文档回答公司内部业务问题，也可以结合已有知识回答研发基础问题。</p><p class="agent-context-reminder">我不会编造答案；公司资料会标明文档来源，无法确认的内容会明确说明。</p><p v-if="!store.platform || !store.osType" class="agent-context-reminder">如需按运行环境筛选 Skill，可在上方选择平台和操作系统，也可以在问题中说明，例如“推荐 OpenCode + Windows 的测试 Skill”。</p><div class="agent-prompts"><t-button size="small" variant="outline" @click="store.send('推荐后端编码阶段可用的 Skill')">推荐后端编码 Skill</t-button><t-button size="small" variant="outline" @click="store.send('帮我找支持 pytest 的测试 Skill')">查找 pytest Skill</t-button></div></div></div>
      <template v-for="message in store.visibleMessages" :key="`${message.sequence}-${message.status}`">
        <div class="agent-message" :class="`is-${message.role.toLowerCase()}`"><span v-if="message.role === 'ASSISTANT'" class="agent-avatar">AI</span><div v-if="message.role === 'ASSISTANT' && message.content" class="agent-message__bubble markdown-body" v-html="renderAgentMarkdown(message.content)" @click="handleAnswerClick($event, message)"></div><div v-else-if="message.role === 'USER'" class="agent-message__bubble">{{ message.content }}</div></div>
        <section v-if="message.role === 'ASSISTANT' && wikiDocuments(message.sequence).length" class="agent-wiki-downloads" aria-label="引用的 Wiki 文档">
          <div class="agent-wiki-downloads__heading"><strong>引用的 Wiki 文档</strong><div><t-button size="small" variant="text" @click="selectAllWiki(message.sequence)">全选</t-button><t-button size="small" variant="outline" :disabled="!selectedWikiIds(message.sequence).length || downloadingWiki" :loading="downloadingWiki" @click="downloadSelectedWiki(message)">一键下载（{{ selectedWikiIds(message.sequence).length }}）</t-button></div></div>
          <div v-for="wiki in wikiDocuments(message.sequence)" :key="wiki.key" class="agent-wiki-downloads__item">
            <label><input type="checkbox" :checked="selectedWikiIds(message.sequence).includes(wiki.key)" @change="toggleWiki(message.sequence, wiki.key)"><span>{{ wiki.title }}</span></label>
            <div><a v-if="wiki.sourceUrl" :href="wiki.sourceUrl" target="_blank" rel="noopener noreferrer" @click="openWikiRow($event, wiki, message)">查看原文</a><button type="button" :disabled="downloadingWiki" @click="downloadWikiRow(wiki)">下载</button></div>
          </div>
        </section>
        <section v-if="message.role === 'ASSISTANT' && asdmTools(message.sequence).length" class="agent-wiki-downloads" aria-label="ASDM 工具包下载">
          <div class="agent-wiki-downloads__heading"><strong>ASDM 工具包</strong></div>
          <div v-for="tool in asdmTools(message.sequence)" :key="tool.assetId" class="agent-wiki-downloads__item">
            <span>{{ asdmTitle(tool) }}</span>
            <t-button size="small" theme="primary" :disabled="downloadingAsdm || asdmTitles[tool.assetId] === '工具包已不可访问'" :loading="downloadingAsdm" @click="downloadAsdmTool(tool.assetId)">下载工具包</t-button>
          </div>
        </section>
        <section v-for="group in deliveryByMessage.get(message.sequence)?.packages" :key="group.kind" class="agent-wiki-downloads" :aria-label="group.title">
          <div class="agent-wiki-downloads__heading"><strong>{{ group.title }}</strong></div>
          <div v-for="item in group.items" :key="item.itemId" class="agent-wiki-downloads__item">
            <span>{{ item.title }}</span>
            <t-button size="small" theme="primary" :disabled="!!downloadingPackage" :loading="downloadingPackage === item.itemId" @click="downloadDelivered(item)">{{ group.action }}</t-button>
          </div>
        </section>
        <section v-if="message.role === 'ASSISTANT' && recommendation(message)" class="agent-recommendations" aria-label="本轮 Skill 推荐">
          <div class="recommendation-heading"><strong>本轮推荐 Skill</strong><t-button size="small" variant="outline" @click="openBatch(message.runKey, recommendation(message))">批量下载</t-button></div>
          <p v-if="recommendation(message)?.summary">{{ recommendation(message)?.summary }}</p>
          <article v-for="item in recommendation(message)?.items" :key="item.skillKey" class="recommendation-card"><div><strong>{{ item.displayName || item.skillKey }}</strong><span>{{ ({ REQUIRED: '必选', RECOMMENDED: '推荐', OPTIONAL: '可选' } as Record<string, string>)[item.priority || ''] || '推荐' }}</span></div><p v-if="item.description || item.reason">{{ item.description || item.reason }}</p><small v-if="item.version">版本 {{ item.version }}</small><t-button size="small" theme="primary" @click="openSkill(item)">查看详情</t-button></article>
        </section>
        <div v-if="message.resourceDelivery?.catalogs?.length" class="agent-recommendations">
          <a v-for="catalog in message.resourceDelivery.catalogs" :key="catalog.id" :href="catalog.url">查看 {{ catalogNames[catalog.type] || catalog.type }}目录</a>
        </div>
      </template>
      <div v-if="showThinking" class="agent-message is-assistant agent-thinking" role="status" aria-live="polite" aria-atomic="true">
        <span class="agent-avatar">AI</span>
        <div class="agent-message__bubble agent-thinking__bubble">
          <Transition name="thinking-copy" mode="out-in"><span :key="thinkingText">{{ thinkingText }}</span></Transition>
          <span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>
        </div>
      </div>
      <div v-if="store.busy" class="agent-progress" role="status" aria-live="polite">
        <span class="agent-progress__phase">{{ phaseLabel }}</span>
        <span>{{ store.toolStatus || thinkingText }}</span>
        <time>已处理 {{ elapsedText }}</time>
        <small v-if="waitHint">{{ waitHint }}</small>
      </div>
      <div v-if="store.error" class="agent-error"><span>{{ store.error }}</span><RouterLink :to="{ name: 'skills' }">使用普通搜索</RouterLink></div>
    </div>
    <form class="agent-chat__composer" @submit.prevent="submit"><t-input v-model="input" :disabled="store.busy" maxlength="10000" placeholder="描述你的研发场景或 Skill 需求..." /><t-button v-if="store.running" type="button" theme="danger" @click="store.cancel">停止</t-button><t-button v-else type="submit" theme="primary" :loading="store.loading" :disabled="store.loading || !input.trim()">发送</t-button></form>
    <AgentBatchDownloadDialog v-model:visible="batchVisible" :run-key="batchRunKey" :recommendation="batchRecommendation" :default-platform="store.platform" :default-os-type="store.osType" />
  </div>
</template>

<style scoped>
.agent-chat{display:flex;min-height:0;flex:1;flex-direction:column;background:var(--surface-overlay);backdrop-filter:blur(20px) saturate(140%)}.agent-chat__stream{flex:1;overflow:auto;padding:24px}.agent-message,.agent-welcome{display:flex;gap:10px;margin:0 auto 18px;max-width:820px}.agent-message.is-user{justify-content:flex-end}.agent-avatar{display:grid;width:32px;height:32px;flex:0 0 32px;place-items:center;border-radius:50%;color:var(--accent-400);background:var(--accent-soft);font-size: var(--font-meta);font-weight:800}.agent-message__bubble,.agent-welcome>div{min-width:0;max-width:75%;padding:12px 14px;border:1px solid var(--border-1);border-radius:12px;background:var(--surface-1);color:var(--text-1);font-size:14px;line-height:1.65;overflow-wrap:anywhere;word-break:break-word}.agent-message.is-user .agent-message__bubble{border-color:var(--border-accent);color:var(--text-on-accent);background:var(--accent-500)}.agent-thinking__bubble{display:flex;min-width:190px;align-items:center;gap:9px;color:var(--text-2)}.thinking-copy-enter-active,.thinking-copy-leave-active{transition-property:opacity,transform;transition-duration:150ms;transition-timing-function:ease-out}.thinking-copy-enter-from{opacity:0;transform:translateY(3px)}.thinking-copy-leave-to{opacity:0;transform:translateY(-3px)}.thinking-dots{display:inline-flex;align-items:center;gap:3px}.thinking-dots i{width:4px;height:4px;border-radius:50%;background:var(--accent-400);animation:thinking-pulse 1.1s ease-in-out infinite}.thinking-dots i:nth-child(2){animation-delay:.16s}.thinking-dots i:nth-child(3){animation-delay:.32s}@keyframes thinking-pulse{0%,70%,100%{opacity:.25;transform:translateY(0)}35%{opacity:1;transform:translateY(-2px)}}.markdown-body :deep(p){margin:0 0 8px}.markdown-body :deep(p:last-child){margin-bottom:0}.markdown-body :deep(pre){padding:10px;overflow:auto;border-radius:6px;background:var(--surface-2)}.markdown-body :deep(code){font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.agent-prompts{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.agent-progress{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;margin:0 auto 14px;padding:8px 10px;max-width:820px;border:1px solid var(--border-1);border-radius:9px;color:var(--text-2);background:var(--surface-1);font-size:12px}.agent-progress__phase{padding:2px 7px;border-radius:999px;color:var(--accent-400);background:var(--accent-soft);font-weight:700}.agent-progress time{color:var(--text-3);white-space:nowrap}.agent-progress small{grid-column:2 / -1;color:var(--text-3)}.agent-recommendations{display:grid;gap:10px;margin:0 auto 18px;max-width:820px}.recommendation-heading{display:flex;align-items:center;justify-content:space-between}.agent-recommendations>p{margin:0;color:var(--text-1);font-size:13px}.recommendation-card{padding:13px;border:1px solid var(--border-1);border-radius:10px;background:var(--surface-1)}.recommendation-card>div{display:flex;justify-content:space-between;gap:10px}.recommendation-card strong{color:var(--text-1)}.recommendation-card span{color:var(--accent-300);font-size: var(--font-meta)}.recommendation-card p{margin:7px 0;color:var(--text-2);font-size:12px}.recommendation-card small{color:var(--text-3)}.recommendation-card .t-button{float:right}.agent-error{display:flex;justify-content:space-between;gap:12px;margin:0 auto;padding:10px 12px;max-width:820px;border-radius:8px;color:var(--error);background:var(--error-soft);font-size:12px}.agent-chat__composer{display:flex;gap:10px;padding:16px;border-top:1px solid var(--border-1);background:var(--surface-1)}.agent-chat__composer .t-input{min-width:0;flex:1}.is-compact .agent-chat__stream{padding:14px}.is-compact .agent-message__bubble,.is-compact .agent-welcome>div{max-width:88%;padding:9px 11px;font-size:12px}.is-compact .agent-avatar{width:26px;height:26px;flex-basis:26px}.is-compact .agent-prompts{display:grid}.is-compact .agent-progress{grid-template-columns:auto 1fr}.is-compact .agent-progress time{grid-column:2}.is-compact .agent-chat__composer{padding:10px}@media(prefers-reduced-motion:reduce){.thinking-copy-enter-active,.thinking-copy-leave-active{transition-duration:0s}.thinking-dots i{animation:none;opacity:.65}}
.agent-wiki-downloads{display:grid;gap:8px;margin:0 auto 18px;padding:12px;max-width:820px;border:1px solid var(--border-1);border-radius:10px;background:var(--surface-1)}
.agent-wiki-downloads__heading,.agent-wiki-downloads__item,.agent-wiki-downloads__item>div{display:flex;align-items:center;justify-content:space-between;gap:10px}
.agent-wiki-downloads__heading>div{display:flex;align-items:center;gap:4px}
.agent-wiki-downloads__heading strong{font-size:13px;color:var(--text-1)}
.agent-wiki-downloads__item{padding:7px 0;border-top:1px solid var(--border-1);font-size:12px}
.agent-wiki-downloads__item label{display:flex;align-items:center;gap:8px;min-width:0;color:var(--text-1);cursor:pointer}
.agent-wiki-downloads__item label span{overflow-wrap:anywhere}
.agent-wiki-downloads__item input{accent-color:var(--accent-500)}
.agent-wiki-downloads__item>div{flex-shrink:0}
.agent-wiki-downloads__item a,.agent-wiki-downloads__item button{color:var(--accent-400);font:inherit}
.agent-wiki-downloads__item button{padding:0;border:0;background:none;cursor:pointer}
.agent-wiki-downloads__item button:disabled{opacity:.5;cursor:default}
@media(max-width:640px){.agent-wiki-downloads__item{align-items:flex-start;flex-direction:column}}
</style>
