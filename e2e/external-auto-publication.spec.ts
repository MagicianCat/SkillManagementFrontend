import { test, expect } from '@playwright/test'

test('shows automatic publication, failure retry, and historical version type', async ({
  page,
}) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accessToken: 'e2e-token',
        user: {
          id: 1,
          displayName: 'E2E Admin',
          roles: ['ADMIN'],
          permissions: [
            'admin:identity',
            'skill:browse',
            'external:resource:skill:publish:direct',
          ],
        },
      },
    }),
  )
  await page.route('**/api/v1/auth/feishu/document-access', (route) =>
    route.fulfill({ json: { status: 'NOT_AVAILABLE' } }),
  )
  await page.route('**/api/v1/external-resources/roles', (route) =>
    route.fulfill({
      json: [
        {
          id: 31,
          sourceSystem: 'external-fixture',
          externalRoleId: 'role-31',
          roleName: 'Fixture role',
          status: 'ACTIVE',
        },
      ],
    }),
  )
  let retried = false
  await page.route(/\/api\/v1\/external-resources(?:\?|$)/, (route) =>
    route.fulfill({
      json: [
        {
          id: 41,
          roleId: 31,
          resourceType: 'DOCUMENT',
          name: 'Release notes',
          currentVersionId: 52,
          autoPublishJobId: 71,
          autoPublishStatus: retried ? 'PENDING' : 'PARTIAL',
          externalVersion: '2',
        },
      ],
    }),
  )
  await page.route('**/api/v1/external-resources/41/versions', (route) =>
    route.fulfill({
      json: [
        {
          id: 52,
          resourceType: 'DOCUMENT',
          externalVersion: '2',
          fileName: 'doc.zip',
          receivedAt: '2026-12-03',
        },
        {
          id: 51,
          resourceType: 'RULES',
          externalVersion: '1',
          fileName: 'rules.zip',
          receivedAt: '2026-12-02',
        },
      ],
    }),
  )
  const failed = {
    job: { id: 71, status: 'PARTIAL', success_count: 1, failure_count: 1 },
    items: [
      {
        item_key: 'md:guide.md',
        entry_path: 'guide.md',
        status: 'SUCCEEDED',
        target_id: 12,
      },
      {
        item_key: 'md:rules.md',
        entry_path: 'rules.md',
        status: 'FAILED',
        error_message: '目标 Wiki 存在人工修订',
      },
    ],
  }
  await page.route('**/api/v1/external-auto-publish-jobs/71', (route) =>
    route.fulfill({
      json: retried
        ? { ...failed, job: { ...failed.job, status: 'PENDING' } }
        : failed,
    }),
  )
  await page.route('**/api/v1/external-auto-publish-jobs/71:retry', (route) => {
    retried = true
    return route.fulfill({
      json: { ...failed, job: { ...failed.job, status: 'PENDING' } },
    })
  })

  await page.goto('/admin/external-resources')
  await expect(
    page
      .getByRole('combobox', { name: '资源类型' })
      .getByRole('option', { name: '上下文' }),
  ).toBeAttached()
  await page.getByRole('button', { name: /Release notes/ }).click()
  await expect(page.getByText('目标 Wiki 存在人工修订')).toBeVisible()
  await expect(page.getByRole('link', { name: '查看 Wiki' })).toHaveAttribute(
    'href',
    /documentId=12/,
  )
  await page.getByRole('button', { name: '重试失败项' }).click()
  await expect(page.getByText(/排队中 · 成功/)).toBeVisible()
  await page.getByLabel('原始版本').selectOption('51')
  await expect(page.getByText('原始 ZIP 已保存')).toBeVisible()
  await expect(page.getByRole('button', { name: '查看文档' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '下载原始 ZIP' })).toBeEnabled()
})

test('shows the ASDM Wiki and asset when automatic publication completes', async ({
  page,
}) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accessToken: 'e2e-token',
        user: {
          id: 1,
          displayName: 'E2E Admin',
          roles: ['ADMIN'],
          permissions: ['admin:identity', 'skill:browse'],
        },
      },
    }),
  )
  await page.route('**/api/v1/auth/feishu/document-access', (route) =>
    route.fulfill({ json: { status: 'NOT_AVAILABLE' } }),
  )
  await page.route('**/api/v1/external-resources/roles', (route) =>
    route.fulfill({
      json: [
        {
          id: 31,
          sourceSystem: 'external-fixture',
          externalRoleId: 'role-31',
          roleName: 'Fixture role',
          status: 'ACTIVE',
        },
      ],
    }),
  )
  let published = false
  await page.route(/\/api\/v1\/external-resources(?:\?|$)/, (route) =>
    route.fulfill({
      json: [
        {
          id: 42,
          roleId: 31,
          sourceSystem: 'external-fixture',
          externalResourceId: 'asdm-fixture',
          resourceType: 'ASDM-TOOL',
          name: 'Automatic ASDM bundle',
          currentVersionId: 53,
          autoPublishJobId: 72,
          autoPublishStatus: published ? 'SUCCEEDED' : 'PENDING',
        },
      ],
    }),
  )
  await page.route('**/api/v1/external-resources/42/versions', (route) =>
    route.fulfill({
      json: [
        {
          id: 53,
          resourceType: 'ASDM-TOOL',
          externalVersion: '1.0',
          fileName: 'asdm.zip',
          receivedAt: '2026-12-03',
        },
      ],
    }),
  )
  await page.route(
    '**/api/v1/external-resource-versions/53/asdm-tool/status',
    (route) =>
      route.fulfill({
        json: published
          ? {
              imported: true,
              wikiActive: true,
              wikiDocumentId: 73,
              assetId: 74,
              toolFilename: 'tool.zip',
              commandMappingCount: 2,
              commandMappingStatus: 'SYNCED',
            }
          : {
              imported: false,
              wikiActive: false,
              commandMappingCount: 0,
              commandMappingStatus: 'PENDING',
            },
      }),
  )
  await page.route('**/api/v1/external-auto-publish-jobs/72', (route) =>
    route.fulfill({
      json: {
        job: {
          id: 72,
          status: published ? 'SUCCEEDED' : 'PENDING',
          success_count: published ? 1 : 0,
          failure_count: 0,
        },
        items: published
          ? [
              {
                item_key: '@asdm',
                entry_path: 'ASDM-TOOL',
                status: 'SUCCEEDED',
                target_id: 73,
              },
            ]
          : [],
      },
    }),
  )

  await page.goto('/admin/external-resources')
  await page.getByRole('button', { name: /Automatic ASDM bundle/ }).click()
  await expect(page.getByText(/排队中 · 成功/)).toBeVisible()
  published = true
  await expect(
    page.getByRole('link', { name: '下载 ASDM 工具包' }),
  ).toHaveAttribute('href', /asdm-tools\/download\/74/)
  await expect(
    page.getByRole('link', { name: '查看平台 Wiki' }),
  ).toHaveAttribute('href', /documentId=73/)
  await expect(page.getByRole('button', { name: '重建下载链接' })).toBeEnabled()
  await expect(
    page.getByRole('button', {
      name: /导入为新平台 Wiki|更新平台 Wiki|同步工具集分类/,
    }),
  ).toHaveCount(0)
})
