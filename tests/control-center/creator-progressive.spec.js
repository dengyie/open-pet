const { test, expect } = require('@playwright/test')

const restoreCharacter = async (page, idleReady, restoredState = 'completed') => {
  await page.goto('/')
  await page.evaluate(async ({ ready, restoredState }) => {
    const { demoControlCenterAPI } = await import('/src/api/demo-control-center-api.ts')
    const state = await demoControlCenterAPI.getCreatorState()
    const available = ready ? ['idle'] : []
    const results = ready ? { idle: { ok: true, candidates: [] } } : {}
    const progress = {
      stages: [], actions: [], availableActionIds: available, failedActionIds: [],
      qualityFirst: { phase: ready ? 'ready_for_review' : 'identity-generation-failed', actionResults: results }
    }
    const run = {
      state: ready ? restoredState : 'review-required', mode: 'full-pet', runId: 'progressive-browser-run',
      message: 'Restored character', diagnostics: { progress }
    }
    window.progressiveActionRequests = []
    window.progressiveImportRequests = []
    window.controlCenterAPI = {
      ...demoControlCenterAPI,
      getCreatorState: async () => ({ ...state, lastRun: run, dashboard: { ...state.dashboard, available: false } }),
      importCreatorAvailableActions: async payload => {
        window.progressiveImportRequests.push(payload)
        const failed = window.progressiveImportRequests.length === 1
        return { ok: true, state: failed ? 'import-failed' : 'completed',
          code: failed ? 'published_pack_import_failed' : 'actions_imported',
          message: failed ? '动作包导入未完成，生成素材已保留；请重试导入以完成安装和激活。' : 'Native pet imported',
          run: { ...run, state: failed ? 'import-failed' : 'completed' }, diagnostics: { progress }, availableActionIds: available }
      },
      retryCreatorAction: async (payload) => {
        window.progressiveActionRequests.push(payload)
        results[payload.actionId] = { ok: true, candidates: [] }
        if (!available.includes(payload.actionId)) available.push(payload.actionId)
        return {
          ok: true, state: 'review-required', code: 'action_repair_review_required',
          message: 'Action ready for import', run, diagnostics: { progress }
        }
      }
    }
  }, { ready: idleReady, restoredState })
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByTestId('creator-result')).toContainText('Restored character')
}

test('restored idle character can add then replace one action without the details service', async ({ page }) => {
  await restoreCharacter(page, true)
  const manager = page.getByTestId('creator-action-manager')
  await expect(manager).toBeVisible()
  await expect(page.getByTestId('creator-manage-action-idle')).toHaveText('替换 默认待机')
  const waving = page.getByTestId('creator-manage-action-waving')
  await expect(waving).toHaveText('生成 挥手')
  await waving.click()
  await expect(waving).toHaveText('替换 挥手')
  await expect(waving).toBeEnabled()
  await waving.click()
  await expect(waving).toBeEnabled()
  expect(await page.evaluate(() => window.progressiveActionRequests)).toEqual([
    { runId: 'progressive-browser-run', actionId: 'waving' },
    { runId: 'progressive-browser-run', actionId: 'waving' }
  ])
  await expect(page.getByTestId('creator-manage-action-jumping')).toHaveText('生成 跳跃')
})

test('restored run without idle does not offer optional action generation', async ({ page }) => {
  await restoreCharacter(page, false)
  await expect(page.getByTestId('creator-action-manager')).toHaveCount(0)
  expect(await page.evaluate(() => window.progressiveActionRequests)).toEqual([])
})

test('published pet import failure stays retryable without generating any actions', async ({ page }) => {
  await restoreCharacter(page, true, 'review-required')
  const importButton = page.getByTestId('creator-import-available-actions')
  await importButton.click()
  await expect(page.getByTestId('creator-result')).toContainText('动作包导入未完成')
  await expect(importButton).toBeEnabled()
  await importButton.click()
  await expect(page.getByTestId('creator-result')).toContainText('Native pet imported')
  expect(await page.evaluate(() => window.progressiveImportRequests)).toEqual([
    { runId: 'progressive-browser-run', activate: true },
    { runId: 'progressive-browser-run', activate: true }
  ])
  expect(await page.evaluate(() => window.progressiveActionRequests)).toEqual([])
})
