<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import DOMPurify from 'dompurify'
import { renderMarkdown } from '../utils/markdown'
import { useAuthStore } from '../stores/auth'
import {
  downloadExternalZip, getAsdmToolStatus, getExternalAutoJob, getExternalDocument, getExternalImportJob,
  getExternalSnapshot, getRoleUpdateBatch, listAsdmCommands, listExternalDocuments, listExternalImports,
  listExternalResources, listExternalRoles, listExternalSnapshots, listExternalVersions, listRoleUpdateBatches,
  reconcileExternalResource, refreshAsdmToolLink, republishExternalSkill, retryExternalAutoJob,
  type AsdmCommand, type AsdmToolStatus, type DocumentEntry, type ExternalAutoJob, type ExternalImport,
  type ExternalResourceSnapshot, type ExternalSnapshotItem, type ExternalImportJob, type ExternalResource, type ExternalResourceType, type ExternalRole,
  type ExternalVersion, type RoleUpdateBatch, type RoleUpdateBatchDetail,
} from '../api/external-resources.api'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const roles = ref<ExternalRole[]>([])
const resources = ref<ExternalResource[]>([])
const versions = ref<ExternalVersion[]>([])
const imports = ref<ExternalImport[]>([])
const entries = ref<DocumentEntry[]>([])
const selected = ref<ExternalResource | null>(null)
const roleId = ref<number>()
const versionId = ref<number>()
const type = ref('')
const associationStatus = ref('')
const availabilityStatus = ref('')
const showSnapshots = ref(false)
const snapshots = ref<ExternalResourceSnapshot[]>([])
const snapshotItems = ref<ExternalSnapshotItem[]>([])
const activeSnapshotId = ref<number>()
const snapshotStates: Record<string, string> = {
  RECEIVING: '接收中', APPLIED: '已应用', PARTIAL_FAILED: '接收失败，保留旧关联',
  SUPERSEDED: '已被更新的快照取代', INTERRUPTED: '接收中断',
}
const keyword = ref('')
const page = ref(0)
const error = ref('')
const busy = ref(false)
const job = ref<ExternalAutoJob>()
const legacyJob = ref<ExternalImportJob>()
const batches = ref<RoleUpdateBatch[]>([])
const batch = ref<RoleUpdateBatchDetail>()
const showBatches = ref(false)
const batchItems = computed(() => batch.value?.items ?? [])
const previewPath = ref('')
const preview = ref('')
const safePreview = computed(() => DOMPurify.sanitize(renderMarkdown(preview.value), { FORBID_TAGS: ['img','iframe','script'] }))
const asdmStatus = ref<AsdmToolStatus | null>(null)
const asdmCommands = ref<AsdmCommand[]>([])
const asdmCommandsLoaded = ref(false)
const versionType = computed(() => versions.value.find((item) => item.id === versionId.value)?.resourceType ?? selected.value?.resourceType)
const isCurrentVersion = computed(() => versionId.value === selected.value?.currentVersionId)
const canPublishSkill = computed(() => auth.user?.roles?.includes('ADMIN') &&
  auth.user.permissions.includes('external:resource:skill:publish:direct'))
const canRepublishSkill = computed(() => canPublishSkill.value && versionType.value === 'SKILL' &&
  isCurrentVersion.value && Boolean(versionId.value))
const canRetry = computed(() => canPublishSkill.value &&
  ['FAILED','PARTIAL'].includes(job.value?.job.status ?? '') &&
  job.value?.current !== false)
const typeLabels: Record<ExternalResourceType, string> = {
  SKILL: 'Skill', DOCUMENT: '文档 ZIP', RULES: '规约', CONTEXT: '上下文', 'ASDM-TOOL': 'ASDM 工具',
}
const statusLabels: Record<string, string> = {
  PENDING: '排队中', RUNNING: '发布中', RETRY_WAIT: '等待重试', SUCCEEDED: '发布成功', PARTIAL: '部分失败',
  FAILED: '失败', SUPERSEDED: '已被后续更新取代', COMPLETED: '已完成', STORED_ONLY: '原包已保存',
  LEGACY: '历史接收记录', CREATED: '新增', UPDATED: '更新',
  UNCHANGED: '未变化', SPECIALIZED: '专项处理成功', SPECIALIZED_FAILED: '专项处理失败', COMPENSATE: '历史补发', RETRY: '故障重试', OPEN: '收集中', SEALED: '等待发布完成', READY: '已汇总',
  SKIPPED: '无需通知', SENT: '已发送', SKIPPED_NO_OPEN_ID: '缺少飞书账号',
  INDEX_DISABLED: '索引已停用', INDEXED: '已建立索引', INDEX_FAILED: '索引失败', INDEX_PENDING: '等待索引',
}
function statusText(key?: string) { return key ? statusLabels[key] ?? key : '' }
function mappingStatusText(status?: string | null) {
  const labels: Record<string, string> = { NOT_PROVIDED: '未提供工具集分类', PENDING: '待同步', SYNCED: '已同步', OUTDATED: '待同步（元数据已变化）', FAILED: '同步失败' }
  return status ? labels[status] ?? status : ''
}
function message(cause: unknown) {
  const failure = cause as { response?: { data?: { message?: string } }; message?: string }
  return failure.response?.data?.message || failure.message || '操作失败'
}
async function report(action: () => Promise<void>) {
  error.value = ''
  try { await action() } catch (cause) { error.value = message(cause) }
}

let listRequest = 0
let versionRequest = 0
let timer: ReturnType<typeof setInterval> | undefined
async function loadResources() {
  const request = ++listRequest
  const items = roleId.value ? await listExternalResources(roleId.value, type.value || undefined, keyword.value || undefined, page.value, 50,
    associationStatus.value || undefined, availabilityStatus.value || undefined) : []
  if (request !== listRequest) return
  resources.value = items
  if (selected.value) selected.value = items.find((item) => item.id === selected.value?.id) ?? selected.value
}
async function load() {
  await report(async () => {
    roles.value = await listExternalRoles()
    roleId.value ??= roles.value[0]?.id
    await loadResources()
    const current = resources.value.find((item) => item.id === selected.value?.id)
    if (current) await selectResource(current)
  })
}
async function search() { page.value = 0; await report(loadResources) }
async function movePage(offset: number) { page.value += offset; await report(loadResources) }

async function selectResource(item: ExternalResource) {
  selected.value = item
  versions.value = []
  versionId.value = undefined
  const request = ++versionRequest
  await report(async () => {
    const history = await listExternalVersions(item.id)
    if (request !== versionRequest) return
    versions.value = history
    await selectVersion(item.currentVersionId)
  })
}
async function selectVersion(id: number) {
  const request = ++versionRequest
  versionId.value = id
  entries.value = []
  imports.value = []
  previewPath.value = ''
  preview.value = ''
  asdmStatus.value = null
  asdmCommands.value = []
  asdmCommandsLoaded.value = false
  job.value = undefined
  await report(async () => {
    const [history, asdm, result] = await Promise.all([
      listExternalImports(id),
      versionType.value === 'ASDM-TOOL' ? getAsdmToolStatus(id) : null,
      isCurrentVersion.value && selected.value?.autoPublishJobId ? getExternalAutoJob(selected.value.autoPublishJobId) : null,
    ])
    if (request !== versionRequest) return
    imports.value = history
    asdmStatus.value = asdm
    job.value = result ?? undefined
  })
}
async function download() {
  const id = versionId.value
  if (!id) return
  await report(async () => {
    const url = URL.createObjectURL(await downloadExternalZip(id))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = versions.value.find((item) => item.id === id)?.fileName ?? 'resource.zip'
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  })
}
async function openDocuments() {
  const id = versionId.value
  if (!id) return
  await report(async () => {
    const documents = await listExternalDocuments(id)
    if (id === versionId.value) entries.value = documents
  })
}
async function showDocument(path: string) {
  const id = versionId.value
  if (!id) return
  previewPath.value = path
  preview.value = ''
  await report(async () => {
    const content = await getExternalDocument(id, path)
    if (id === versionId.value && path === previewPath.value) preview.value = content
  })
}
async function runAsdm(action: (id: number) => Promise<unknown>) {
  const id = versionId.value
  if (!id || !isCurrentVersion.value || busy.value) return
  busy.value = true
  try { await report(async () => { await action(id); if (id === versionId.value) await selectVersion(id) }) }
  finally { busy.value = false }
}
async function refreshAsdmLink() {
  if (window.confirm('重新生成 Wiki 中的工具包下载链接？')) await runAsdm((id) => refreshAsdmToolLink(id, roleId.value))
}
async function loadAsdmCommands() {
  const id = versionId.value
  if (!id) return
  await report(async () => {
    const commands = await listAsdmCommands(id)
    if (id !== versionId.value) return
    asdmCommands.value = commands
    asdmCommandsLoaded.value = true
  })
}
async function reconcileResource(republishDocument = false) {
  const id = selected.value?.id
  if (!id || busy.value) return
  busy.value = true
  try {
    await report(async () => {
      await reconcileExternalResource(id, republishDocument)
      await loadResources()
      await MessagePlugin.success(republishDocument ? '已提交 Wiki 关联重发布' : '已重算可用状态并请求刷新索引')
    })
  } finally {
    busy.value = false
  }
}
async function republishSkill() {
  const id = versionId.value
  const resource = selected.value
  if (!canRepublishSkill.value || !id || !resource || busy.value) return
  if (!window.confirm(`将「${resource.name}」的当前 ZIP 手动发布到全平台。若已有活动草稿或审核，将替换草稿内容并撤回审核。确认继续？`)) return
  busy.value = true
  try {
    await report(async () => {
      await republishExternalSkill(id)
      await MessagePlugin.success('Skill 手动发布成功')
      await loadResources()
      if (selected.value?.id === resource.id && versionId.value === id) await selectVersion(id)
    })
  } finally {
    busy.value = false
  }
}
async function retry() {
  if (!canRetry.value || !job.value || busy.value) return
  const id = job.value.job.id
  busy.value = true
  try { await report(async () => { job.value = await retryExternalAutoJob(id); await loadResources() }) }
  finally { busy.value = false }
}
async function loadSnapshots() {
  const id = roleId.value
  activeSnapshotId.value = undefined
  snapshotItems.value = []
  snapshots.value = []
  if (!id) return
  await report(async () => {
    const rows = await listExternalSnapshots(id)
    if (roleId.value === id) snapshots.value = rows
  })
}
async function toggleSnapshots() {
  showSnapshots.value = !showSnapshots.value
  if (showSnapshots.value) await loadSnapshots()
}
async function openSnapshot(id: number) {
  activeSnapshotId.value = id
  snapshotItems.value = []
  await report(async () => {
    const detail = await getExternalSnapshot(id)
    if (activeSnapshotId.value === id) snapshotItems.value = detail.items
  })
}
async function toggleBatches() {
  showBatches.value = !showBatches.value
  if (showBatches.value) await report(async () => { batches.value = await listRoleUpdateBatches(roleId.value) })
}
async function openBatch(id: number) {
  await router.replace({ query: { ...route.query, batchId: String(id) } })
}
async function openJob(id: number) {
  await report(async () => {
    const previous = job.value?.job
    const result = await getExternalAutoJob(id)
    job.value = result
    const version = versionId.value
    if (version && versionType.value === 'ASDM-TOOL' && selected.value?.autoPublishJobId === id
      && result.job.status === 'SUCCEEDED' && (previous?.id !== id || previous.status !== 'SUCCEEDED')) {
      const [status, history] = await Promise.all([getAsdmToolStatus(version), listExternalImports(version)])
      if (version === versionId.value) {
        asdmStatus.value = status
        imports.value = history
      }
    }
  })
}
async function syncQuery() {
  const batchId = Number(route.query.batchId)
  const legacyId = Number(route.query.jobId)
  if (Number.isSafeInteger(batchId) && batchId > 0) await report(async () => { batch.value = await getRoleUpdateBatch(batchId) })
  else batch.value = undefined
  if (Number.isSafeInteger(legacyId) && legacyId > 0) await report(async () => { legacyJob.value = await getExternalImportJob(legacyId) })
  else legacyJob.value = undefined
}

watch(roleId, () => {
  ++versionRequest
  selected.value = null
  job.value = undefined
  if (showBatches.value) void report(async () => { batches.value = await listRoleUpdateBatches(roleId.value) })
  if (showSnapshots.value) void loadSnapshots()
  void search()
})
watch([type, associationStatus, availabilityStatus], () => { void search() })
watch(() => [route.query.batchId,route.query.jobId], () => { void syncQuery() })
onMounted(() => {
  void load()
  void syncQuery()
  timer = setInterval(() => {
    if (resources.value.some((item) => ['PENDING','RUNNING','RETRY_WAIT'].includes(item.autoPublishStatus))) void report(loadResources)
    if (job.value && (['PENDING','RUNNING','RETRY_WAIT'].includes(job.value.job.status)
      || job.value.items.some((item) => item.indexStatus === 'INDEX_PENDING'))) void openJob(job.value.job.id)
    if (batch.value && ['OPEN','SEALED'].includes(batch.value.batch.status)) void syncQuery()
  }, 3000)
})
onUnmounted(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <main class="external-page">
    <header>
      <h1>外部资源接入</h1>
      <div class="actions"><t-button size="small" variant="outline" @click="toggleSnapshots">{{ showSnapshots ? '收起快照历史' : '查看快照历史' }}</t-button><t-button size="small" variant="outline" @click="toggleBatches">{{ showBatches ? '收起更新批次' : '查看更新批次' }}</t-button><t-button size="small" variant="outline" @click="load(); syncQuery()">刷新</t-button></div>
    </header>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <section v-if="showSnapshots" class="panel">
      <h2>角色资源快照</h2>
      <p v-if="!snapshots.length">当前角色暂无快照</p>
      <div v-for="snapshot in snapshots" :key="snapshot.id">
        <button type="button" class="row" :aria-pressed="activeSnapshotId === snapshot.id" @click="openSnapshot(snapshot.id)">
          #{{ snapshot.generation }} · {{ snapshotStates[snapshot.status] || snapshot.status }} · {{ snapshot.started_at }}
          <small>接收 {{ snapshot.success_count }}/{{ snapshot.expected_count }} · 新增 {{ snapshot.added_count }} · 恢复 {{ snapshot.reactivated_count }} · 下架 {{ snapshot.inactivated_count }}</small>
        </button>
        <div v-if="activeSnapshotId === snapshot.id">
          <p>请求 ID {{ snapshot.request_id }}</p>
          <p v-for="item in snapshotItems" :key="item.ordinal">
            {{ item.external_resource_id || '资源' }} · {{ statusText(item.receive_status) }} {{ item.error_message || '' }}
          </p>
        </div>
      </div>
    </section>
    <section v-if="showBatches" class="panel">
      <h2>更新批次</h2>
      <button v-for="row in batches" :key="row.id" class="row" @click="openBatch(row.id)">{{ row.role_name }} · {{ row.opened_at }} · {{ statusText(row.status) }}</button>
      <p v-if="!batches.length">当前角色暂无更新批次</p>
    </section>
    <section v-if="batch" class="panel">
      <h2>更新批次 #{{ batch.batch.id }} · {{ batch.batch.role_name }}</h2>
      <p>{{ batch.batch.source_system }} · {{ statusText(batch.batch.status) }}</p>
      <div v-for="item in batchItems" :key="item.requestRowId + ':' + item.ordinal" class="result-row">
        <strong>{{ item.name || item.externalResourceId || '资源' }}</strong>
        <span>{{ item.previousType && item.previousType !== item.type ? typeLabels[item.previousType] + ' → ' : '' }}{{ typeLabels[item.type] || item.type }} · {{ statusText(item.receiveStatus) }} {{ statusText(item.publishStatus) }} {{ item.version || '' }}</span>
        <small v-if="item.errorMessage">{{ item.errorMessage }}</small>
        <t-button size="small" variant="outline" v-if="item.jobId" @click="openJob(item.jobId)">查看发布任务</t-button>
      </div>
      <details v-if="batch.deliveries.length">
        <summary>飞书投递（{{ batch.deliveries.length }}）</summary>
        <p v-for="delivery in batch.deliveries" :key="delivery.id">{{ statusText(delivery.status) }} {{ delivery.last_error }}</p>
      </details>
    </section>
    <section v-if="legacyJob" class="panel">
      <h2>历史导入任务 #{{ legacyJob.job.id }}</h2>
      <p>{{ statusText(legacyJob.job.status) }} · 成功 {{ legacyJob.job.successCount }} · 失败 {{ legacyJob.job.failureCount }}</p>
      <p v-for="item in legacyJob.items" :key="item.resourceId + ':' + item.entryPath">{{ item.entryPath || item.resourceId }} · {{ statusText(item.status) }} {{ item.errorMessage }}</p>
    </section>
    <div class="layout">
      <aside class="panel role-panel">
        <h2>来源与角色</h2>
        <button v-for="role in roles" :key="role.id" type="button" class="row" :aria-pressed="roleId === role.id" :class="{ active: roleId === role.id }" @click="roleId = role.id">
          <small>{{ role.sourceSystem }}</small>
          <span class="role-heading"><strong>{{ role.roleName }}</strong><span class="role-status" :class="role.status === 'ACTIVE' ? 'role-status--active' : 'role-status--inactive'">{{ role.status === 'ACTIVE' ? '启用 · ACTIVE' : '停用 · INACTIVE' }}</span></span>
          <small>{{ role.externalRoleId }}</small>
        </button>
        <p v-if="!roles.length">暂无外部角色</p>
      </aside>
      <section class="panel resource-panel">
        <h2>资源</h2>
        <div class="actions"><t-input v-model="keyword" class="search-input" size="small" aria-label="搜索名称或外部 ID" placeholder="搜索名称或外部 ID" @enter="search" /><select v-model="type" aria-label="资源类型"><option value="">全部类型</option><option v-for="(label, key) in typeLabels" :key="key" :value="key">{{ label }}</option></select><t-button size="small" theme="primary" @click="search">搜索</t-button></div>
        <div class="actions">
          <select v-model="associationStatus" aria-label="角色关联状态"><option value="">全部角色关联</option><option value="ACTIVE">已关联</option><option value="INACTIVE">已下架</option></select>
          <select v-model="availabilityStatus" aria-label="全平台可用状态"><option value="">全部可用状态</option><option value="ACTIVE">全平台可用</option><option value="INACTIVE">全平台下架</option></select>
        </div>
        <button v-for="item in resources" :key="item.id" type="button" class="row" :aria-pressed="selected?.id === item.id" :class="{ active: selected?.id === item.id }" @click="selectResource(item)">
          <span class="resource-heading"><strong>{{ item.name }}</strong><t-tag size="small" variant="light">{{ typeLabels[item.resourceType] }}</t-tag></span>
          <small>版本 {{ item.externalVersion || '未标记' }} · {{ statusText(item.autoPublishStatus) }} · {{ item.associationStatus === 'INACTIVE' ? '角色已下架' : '已关联角色' }} · {{ item.availabilityStatus === 'INACTIVE' ? '全平台下架' : '全平台可用' }}</small>
        </button>
        <p v-if="!resources.length">当前角色暂无资源</p>
        <div class="actions"><t-button size="small" variant="outline" :disabled="page === 0" @click="movePage(-1)">上一页</t-button><span>第 {{ page + 1 }} 页</span><t-button size="small" variant="outline" :disabled="resources.length < 50" @click="movePage(1)">下一页</t-button></div>
      </section>
      <section class="panel detail-panel">
        <template v-if="selected">
          <h2>{{ selected.name }}</h2>
          <small v-if="selected.inactiveAt">角色下架时间 {{ selected.inactiveAt }}</small>
          <p v-if="selected.description">{{ selected.description }}</p>
          <div class="actions">
            <label>原始版本 <select v-model.number="versionId" @change="versionId && selectVersion(versionId)"><option v-for="entry in versions" :key="entry.id" :value="entry.id">{{ typeLabels[entry.resourceType] }} · {{ entry.externalVersion || '无版本号' }} · {{ entry.receivedAt }}</option></select></label>
            <t-button size="small" variant="outline" :disabled="!versionId" @click="download">下载原始 ZIP</t-button>
            <t-button v-if="auth.user?.roles?.includes('ADMIN')" size="small" variant="outline" :disabled="busy" @click="reconcileResource()">重算可用状态</t-button>
            <t-button v-if="auth.user?.roles?.includes('ADMIN') && selected.resourceType === 'DOCUMENT' && selected.availabilityStatus === 'ACTIVE'" size="small" variant="outline" :disabled="busy" @click="reconcileResource(true)">重发 Wiki 关联</t-button>
            <t-button v-if="canRepublishSkill" size="small" theme="primary" :disabled="busy || ['PENDING', 'RUNNING', 'RETRY_WAIT'].includes(selected.autoPublishStatus)" @click="republishSkill">手动重推 Skill</t-button>
          </div>
          <template v-if="versionType === 'DOCUMENT'">
            <h3>ZIP 内 Markdown</h3>
            <t-button size="small" variant="outline" @click="openDocuments">查看文档</t-button>
            <button v-for="entry in entries" :key="entry.path" class="row" @click="showDocument(entry.path)">{{ entry.path }}</button>
            <div v-if="previewPath">
              <h4>{{ previewPath }}</h4>
              <details><summary>查看 Markdown 原文</summary><pre>{{ preview }}</pre></details>
              <!-- eslint-disable-next-line vue/no-v-html -- safePreview sanitizes the rendered Markdown. -->
              <div class="markdown-body" v-html="safePreview"></div>
            </div>
          </template>
          <template v-else-if="versionType === 'ASDM-TOOL'">
            <h3>ASDM 工具包</h3>
            <p>来源 {{ selected.sourceSystem }} · 资源 ID {{ selected.externalResourceId }}</p>
            <p v-if="asdmStatus?.imported && asdmStatus.wikiActive">已发布平台 Wiki #{{ asdmStatus.wikiDocumentId }} · {{ asdmStatus.toolFilename }}</p>
            <p v-else-if="asdmStatus?.imported">原 Wiki #{{ asdmStatus.wikiDocumentId }} 已归档</p>
            <p v-else-if="asdmStatus?.wikiDocumentId">当前版本尚未发布 · 已有 Wiki #{{ asdmStatus.wikiDocumentId }}</p>
            <p v-if="asdmStatus">工具集分类 {{ asdmStatus.commandMappingCount }} 条 · {{ mappingStatusText(asdmStatus.commandMappingStatus) }}</p>
            <div v-if="asdmStatus?.imported && asdmStatus.wikiActive" class="actions">
              <RouterLink v-if="asdmStatus.wikiDocumentId" :to="{ name: 'wiki', query: { documentId: asdmStatus.wikiDocumentId } }">查看平台 Wiki</RouterLink>
              <RouterLink v-if="asdmStatus.assetId" :to="{ name: 'asdm-tool-download', params: { assetId: asdmStatus.assetId } }">下载 ASDM 工具包</RouterLink>
              <t-button size="small" variant="outline" v-if="isCurrentVersion" :disabled="busy" @click="refreshAsdmLink">重建下载链接</t-button>
            </div>
            <t-button size="small" variant="outline" v-if="asdmStatus?.imported" :disabled="busy" @click="loadAsdmCommands">{{ asdmCommandsLoaded ? '刷新工具集分类' : '查看工具集分类' }}</t-button>
            <div v-if="asdmCommandsLoaded" class="command-list">
              <p v-if="!asdmCommands.length">该工具包当前没有工具集分类映射。</p>
              <p v-for="item in asdmCommands" :key="item.id">工具集 {{ item.toolName }} → {{ item.firstCategoryCode }} · {{ item.developmentStage }} · {{ item.status === 'ACTIVE' ? '生效' : '已替代' }}</p>
            </div>
          </template>
          <p v-else-if="versionType === 'RULES' || versionType === 'CONTEXT'">原始 ZIP 已保存</p>
          <template v-if="imports.length"><h3>发布与导入记录</h3><p v-for="row in imports" :key="row.id">{{ row.createdAt }} · {{ row.targetType }} {{ row.entryPath || '' }} → {{ row.targetId }} · {{ row.action === 'MANUAL_PUBLISH' ? '手动发布成功' : statusText(row.result) }}</p></template>
        </template>
        <p v-else>选择资源查看版本和发布结果。</p>
        <div v-if="job" class="job">
          <h3>发布任务 #{{ job.job.id }}</h3>
          <p>{{ statusText(job.job.status) }} · 成功 {{ job.job.success_count }} · 失败 {{ job.job.failure_count }}</p>
          <p v-if="job.job.last_error_message">{{ job.job.last_error_message }}</p>
          <t-button size="small" theme="primary" v-if="canRetry" :disabled="busy" @click="retry">重试失败项</t-button>
          <div v-for="item in job.items" :key="item.item_key" class="result-row">
            <strong>{{ item.entry_path || 'Skill' }}</strong>
            <span>{{ statusText(item.status) }} <RouterLink v-if="item.entry_path && item.target_id" :to="{ name: 'wiki', query: { documentId: item.target_id } }">查看 Wiki</RouterLink></span>
            <small v-if="item.error_message">{{ item.error_message }}</small>
            <small v-if="item.indexStatus">{{ statusText(item.indexStatus) }}</small>
          </div>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.external-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 24px;
  color: var(--text-1);
}
header, .actions, .role-heading, .resource-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
header, .role-heading, .resource-heading { justify-content: space-between; }
h1, h2, h3 { margin: 0; }
h1 { font-size: var(--font-display, 24px); }
h2 { margin-bottom: 14px; font-size: var(--font-title, 16px); }
h3 { margin: 20px 0 10px; font-size: var(--font-title, 16px); }
p { margin: 10px 0; }
.layout {
  display: grid;
  grid-template-columns: minmax(180px, .85fr) minmax(260px, 1.2fr) minmax(300px, 1.65fr);
  gap: 16px;
  align-items: start;
}
.panel {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  background: var(--surface-1);
}
.role-panel { max-height: 72vh; overflow: auto; }
.row, .result-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  width: 100%;
  text-align: left;
  overflow-wrap: anywhere;
}
.row {
  appearance: none;
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius-sm, 6px);
  color: inherit;
  background: var(--surface-1);
  font: inherit;
  cursor: pointer;
}
.row:hover, .row.active {
  border-color: var(--accent-400);
  background: color-mix(in srgb, var(--accent-400) 8%, var(--surface-1));
}
.row.active strong, a { color: var(--accent-400); }
.row:focus-visible, select:focus-visible { outline: 2px solid var(--accent-400); outline-offset: 2px; }
.search-input { flex: 1 1 150px; min-width: 0; }
.actions label { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
select {
  max-width: 100%;
  min-height: 28px;
  padding: 3px 8px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius-sm, 6px);
  background: var(--surface-1);
  color: var(--text-1);
  font: inherit;
  font-size: 13px;
}
small { color: var(--text-2); }
.result-row { padding: 10px 0; border-top: 1px solid var(--border-1); }
.result-row :deep(.t-button) { align-self: start; }
.role-status { font-size: 12px; }
.role-status--active { color: var(--td-success-color); }
.role-status--inactive, .alert { color: var(--td-error-color); }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.command-list { max-height: 260px; overflow: auto; }
.job { margin-top: 16px; border-top: 1px solid var(--border-1); }
@media (max-width: 980px) {
  .layout { grid-template-columns: 1fr; }
  .role-panel { max-height: 40vh; }
}
</style>
