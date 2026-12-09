import { http } from './http'
import type { WikiKnowledgeCategory } from '../types/skill'

export interface ExternalRole { id: number; sourceSystem: string; externalRoleId: string; roleName: string; status: 'ACTIVE' | 'INACTIVE' }
export type ExternalResourceType = 'SKILL' | 'DOCUMENT' | 'ASDM-TOOL' | 'RULES' | 'CONTEXT'
export interface ExternalResource { associationStatus?: string; availabilityStatus?: string; lastSeenAt?: string; inactiveAt?: string; id: number; roleId: number; sourceSystem: string; externalResourceId: string; resourceType: ExternalResourceType; desiredGeneration: number; publishedGeneration?: number; autoPublishStatus: string; autoPublishJobId?: number; lastErrorCode?: string; lastErrorMessage?: string; name: string; description?: string; developmentStage?: string | null; subStageKey?: string | null; currentVersionId: number; externalVersion?: string; sizeBytes: number; receivedAt: string }
export type AsdmCommandMappingStatus = 'NOT_PROVIDED' | 'PENDING' | 'SYNCED' | 'OUTDATED' | 'FAILED'
export interface AsdmToolStatus { imported: boolean; resourceVersionId: number; assetId: number | null; wikiDocumentId: number | null; wikiActive: boolean; toolFilename: string | null; downloadUrl: string | null; importedAt: string | null; wikiVersionNo: number | null; commandMappingStatus: AsdmCommandMappingStatus; commandMappingCount: number }
export interface AsdmToolImportResult { status: 'CREATED' | 'UPDATED' | 'UNCHANGED'; resourceVersionId: number; assetId: number; wikiDocumentId: number; wikiTitle: string; toolFilename: string; toolSizeBytes: number; downloadUrl: string; wikiUrl: string; commandMappingStatus: AsdmCommandMappingStatus; commandMappingCount: number }
export interface AsdmCommand { id: number; toolName: string; firstCategoryCode: string; developmentStage: string; status: 'ACTIVE' | 'SUPERSEDED'; sourceKind: string; sourceSystem: string; externalResourceId: string; resourceVersionId: number; assetId: number; importedAt: string }
export interface ExternalVersion { id: number; resourceType: ExternalResourceType; externalVersion?: string; fileName: string; sizeBytes: number; sha256: string; developmentStage?: string | null; subStageKey?: string | null; receivedAt: string }
export interface ExternalImport { id: number; entryPath?: string; targetType: string; targetId: number; action?: string; result: string; createdAt: string }
export interface SkillPreparation { skillKey?: string; fileCount: number; exists: boolean; skillId?: number; activeDraftVersionId?: number }
export interface DocumentEntry { path: string; sizeBytes: number }
export interface Readiness { ready: boolean; pendingSkills: { id: number; name: string; externalResourceId: string; versionId: number }[]; skillIds: number[] }
export interface ExternalWikiParentOption { id: number; title: string; teamId: number | null; scopeLabel: string; sourceType: 'DOCUMENT' | 'ASDM-TOOL'; sourceResourceId: string; sourceEntryPath: string; publishedAt: string; label: string }
export interface ExternalWikiParentPage { items: ExternalWikiParentOption[]; page: number; size: number; total: number }
export interface ExternalImportJob { job: { id: number; roleId: number; kind: 'SKILL' | 'DOCUMENT' | 'ASDM_TOOL'; publicationMode: 'REVIEW' | 'DIRECT_PLATFORM'; status: string; knowledgeCategory: WikiKnowledgeCategory | null; totalCount: number; successCount: number; failureCount: number; errorMessage?: string | null }; items: Array<{ resourceId: number; versionId: number; entryPath?: string | null; status: string; targetId?: number | null; errorCode?: string | null; errorMessage?: string | null }> }

export async function listExternalRoles() { return (await http.get<ExternalRole[]>('/external-resources/roles')).data }
export async function listExternalResources(roleId?: number, type?: string, keyword?: string, page = 0, size = 50, associationStatus?: string, availabilityStatus?: string) { return (await http.get<ExternalResource[]>('/external-resources', { params: { roleId, type, keyword, page, size, associationStatus, availabilityStatus } })).data }
export async function listExternalVersions(id: number) { return (await http.get<ExternalVersion[]>(`/external-resources/${id}/versions`)).data }
export async function listExternalImports(id: number) { return (await http.get<ExternalImport[]>(`/external-resource-versions/${id}/imports`)).data }
export async function downloadExternalZip(id: number) { return (await http.get<Blob>(`/external-resource-versions/${id}/download`, { responseType: 'blob' })).data }
export async function prepareExternalSkill(id: number, skillKey?: string) { return (await http.post<SkillPreparation>(`/external-resource-versions/${id}/skill:prepare`, null, { params: { skillKey } })).data }
export async function republishExternalSkill(id: number) {
  const { data } = await http.post<{ skillKey: string; skillId: number; draftVersionId: number }>(
    `/external-resource-versions/${id}/skill:republish`, null, { timeout: 120_000 },
  )
  return data
}
export async function importExternalSkill(id: number, request: { skillKey: string; displayName: string; description: string; categoryId: number | null; teamId: number | null; confirmExisting: boolean; reimport: boolean }) { return (await http.post<{ skillKey: string; skillId: number; draftVersionId: number }>(`/external-resource-versions/${id}/skill:import-draft`, request)).data }
export async function listExternalDocuments(id: number) { return (await http.get<DocumentEntry[]>(`/external-resource-versions/${id}/documents`)).data }
export async function getExternalDocument(id: number, path: string) { return (await http.get<string>(`/external-resource-versions/${id}/documents/content`, { params: { path }, responseType: 'text' })).data }
export async function getExternalReadiness(roleId: number) { return (await http.get<Readiness>(`/external-resources/roles/${roleId}/import-readiness`)).data }
export async function listExternalRoleWikiParents(roleId: number, params: { scope: 'PLATFORM' | 'TEAM'; teamId?: number; keyword?: string; page?: number; size?: number }) { return (await http.get<ExternalWikiParentPage>(`/external-resources/roles/${roleId}/wiki-parent-options`, { params })).data }
export async function startBulkSkillImport(roleId: number, resourceIds: number[]) { return (await http.post<{ jobId: number }>(`/external-resources/roles/${roleId}/skills:import-all`, { resourceIds })).data }
export async function startBulkSkillPublish(roleId: number, resourceIds: number[]) { return (await http.post<{ jobId: number }>(`/external-resources/roles/${roleId}/skills:publish-all`, { resourceIds })).data }
export async function startBulkWikiImport(roleId: number, request: { teamId: number | null; parentWikiId: number | null; linkRoleSkills: boolean; knowledgeCategory: WikiKnowledgeCategory; selections: Array<{ resourceId: number; paths: string[] }> }) { return (await http.post<{ jobId: number }>(`/external-resources/roles/${roleId}/wikis:import-all`, request)).data }
export async function getExternalImportJob(id: number) { return (await http.get<ExternalImportJob>(`/external-import-jobs/${id}`)).data }
export async function getAsdmToolStatus(versionId: number) { return (await http.get<AsdmToolStatus>(`/external-resource-versions/${versionId}/asdm-tool/status`)).data }
export async function listAsdmCommands(versionId: number) { return (await http.get<AsdmCommand[]>(`/external-resource-versions/${versionId}/asdm-tool/commands`)).data }
export async function importAsdmTool(versionId: number, body: { confirmUpdate: boolean; expectedWikiVersionNo: number | null }, roleId?: number) { return (await http.post<AsdmToolImportResult>(`/external-resource-versions/${versionId}/asdm-tool:import-wiki`, body, { params: { roleId } })).data }
export async function refreshAsdmToolLink(versionId: number, roleId?: number) { return (await http.post<AsdmToolImportResult>(`/external-resource-versions/${versionId}/asdm-tool:refresh-link`, null, { params: { roleId } })).data }

export interface ExternalAutoJob {
  current?: boolean
  job: { id: number; status: string; generation: number; attempt_count: number; success_count: number; failure_count: number; last_error_code?: string; last_error_message?: string }
  items: Array<{ item_key: string; entry_path?: string; status: string; target_id?: number; target_revision?: number; indexStatus?: string; error_code?: string; error_message?: string }>
}
export interface RoleUpdateBatch { id: number; role_name: string; source_system: string; status: string; opened_at: string; cardId?: number; cardStatus?: string }
export interface RoleUpdateBatchDetail {
  batch: RoleUpdateBatch
  items: Array<{ requestRowId: number; ordinal: number; externalResourceId?: string; name?: string; type: ExternalResourceType; previousType?: ExternalResourceType; version?: string; receiveStatus: string; publishStatus?: string; jobId?: number; errorCode?: string; errorMessage?: string }>
  deliveries: Array<{ id: number; status: string; last_error?: string }>
}
export async function getExternalAutoJob(id: number) {
  return (await http.get<ExternalAutoJob>(`/external-auto-publish-jobs/${id}`)).data
}
export async function retryExternalAutoJob(id: number) {
  return (await http.post<ExternalAutoJob>(`/external-auto-publish-jobs/${id}:retry`)).data
}
export async function listRoleUpdateBatches(roleId?: number) {
  return (await http.get<RoleUpdateBatch[]>('/external-role-update-batches', { params: { roleId } })).data
}
export async function getRoleUpdateBatch(id: number) {
  return (await http.get<RoleUpdateBatchDetail>(`/external-role-update-batches/${id}`)).data
}


export interface ExternalResourceSnapshot {
  id: number
  generation: number
  status: string
  request_id: string
  started_at: string
  expected_count: number
  success_count: number
  failure_count: number
  added_count: number
  reactivated_count: number
  inactivated_count: number
}

export interface ExternalSnapshotItem {
  ordinal: number
  external_resource_id?: string
  receive_status: string
  error_message?: string
}

export async function listExternalSnapshots(roleId: number) {
  return (await http.get<ExternalResourceSnapshot[]>('/external-role-resource-snapshots', { params: { roleId } })).data
}

export async function getExternalSnapshot(id: number) {
  return (await http.get<{ snapshot: ExternalResourceSnapshot; items: ExternalSnapshotItem[] }>(
    `/external-role-resource-snapshots/${id}`,
  )).data
}


export async function reconcileExternalResource(id: number, republishDocument = false) {
  await http.post(`/external-resources/${id}:reconcile`, null, { params: { republishDocument } })
}
