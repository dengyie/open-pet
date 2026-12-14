const { test, expect } = require('@playwright/test')

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
)

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_1 = '1'.repeat(64)
const SHA_2 = '2'.repeat(64)

const jsonReply = (route, status, body) => route.fulfill({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body)
})

function createMockWebControlServer(page, overrides = {}) {
  const pageErrors = []
  page.on('pageerror', (error) => {
    pageErrors.push(error?.stack || error?.message || String(error))
  })

  const state = {
    validPassword: 'correct-password',
    token: 'web-token-1',
    healthStatus: 200,
    healthBody: { ok: true, data: { status: 'ok' } },
    creatorStateStatus: 200,
    creatorStateBody: { ok: true, data: { dashboard: { available: true } } },
    jobHandler: null,
    imageGenerateHandler: null,
    imagePreviewHandler: null,
    assetPreviewHandler: null,
    acceptIdentityHandler: null,
    requests: [],
    logoutCalls: [],
    ...overrides
  }

  const install = async () => {
    await page.route(
      (url) => url.pathname.startsWith('/__openpet/web/') || url.pathname.startsWith('/web/') || url.pathname.startsWith('/api/v1/'),
      async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        const pathname = url.pathname
        const method = request.method()
        const headers = request.headers()
        let jsonBody = null
        const rawBody = request.postData()
        if (rawBody) {
          try {
            jsonBody = JSON.parse(rawBody)
          } catch {
            jsonBody = rawBody
          }
        }

        state.requests.push({ method, pathname, search: url.search, headers, body: jsonBody })

        if (pathname === '/__openpet/web/login' && method === 'POST') {
          if (jsonBody?.password !== state.validPassword) {
            return jsonReply(route, 401, { ok: false, error: 'Web 密码错误' })
          }
          return jsonReply(route, 200, { ok: true, data: { token: state.token } })
        }

        if (pathname === '/__openpet/web/logout' && method === 'POST') {
          state.logoutCalls.push({
            authorization: headers.authorization || '',
            headers
          })
          return jsonReply(route, 200, { ok: true, data: {} })
        }

        if (pathname === '/api/v1/health' && method === 'GET') {
          const reply = typeof state.healthBody === 'function'
            ? state.healthBody({ headers, state })
            : { status: state.healthStatus, body: state.healthBody }
          if (reply && typeof reply.status === 'number' && 'body' in reply) {
            return jsonReply(route, reply.status, reply.body)
          }
          return jsonReply(route, state.healthStatus, state.healthBody)
        }

        if (pathname === '/api/v1/creator/state' && method === 'GET') {
          return jsonReply(route, state.creatorStateStatus, state.creatorStateBody)
        }

        if (pathname === '/api/v1/ai/images/web-generate' && method === 'POST') {
          if (state.imageGenerateHandler) {
            return state.imageGenerateHandler(route, { jsonBody, headers, url })
          }
          return jsonReply(route, 202, {
            ok: true,
            data: { jobId: 'image-generate:123e4567-e89b-42d3-a456-426614174000' }
          })
        }

        if (pathname.startsWith('/api/v1/jobs/') && method === 'GET') {
          const jobId = decodeURIComponent(pathname.slice('/api/v1/jobs/'.length))
          if (state.jobHandler) {
            return state.jobHandler(route, { jobId, headers, url })
          }
          return jsonReply(route, 200, {
            ok: true,
            data: {
              jobId,
              kind: 'creator.workflow',
              status: 'succeeded',
              progress: { phase: 'done', percent: 100 },
              result: { message: '任务完成' }
            }
          })
        }

        if (pathname === '/api/v1/ai/images/preview' && method === 'GET') {
          const relativePath = url.searchParams.get('relativePath') || ''
          if (state.imagePreviewHandler) {
            return state.imagePreviewHandler(route, { relativePath, headers, url })
          }
          return jsonReply(route, 200, {
            ok: true,
            data: { previewDataUrl: TINY_PNG_DATA_URL }
          })
        }

        if (pathname === '/api/v1/creator/assets/preview' && method === 'GET') {
          const runId = url.searchParams.get('runId') || ''
          const relativePath = url.searchParams.get('relativePath') || ''
          if (state.assetPreviewHandler) {
            return state.assetPreviewHandler(route, { runId, relativePath, headers, url })
          }
          return jsonReply(route, 200, {
            ok: true,
            data: { ok: true, previewDataUrl: TINY_PNG_DATA_URL }
          })
        }

        if (/^\/api\/v1\/creator\/runs\/[^/]+\/accept-identity$/.test(pathname) && method === 'POST') {
          const runId = decodeURIComponent(pathname.split('/')[5])
          if (state.acceptIdentityHandler) {
            return state.acceptIdentityHandler(route, { runId, jsonBody, headers })
          }
          return jsonReply(route, 202, {
            ok: true,
            data: { jobId: `creator.workflow:${runId}` }
          })
        }

        return jsonReply(route, 404, {
          ok: false,
          error: `Unexpected mocked route: ${method} ${pathname}`
        })
      }
    )
  }

  return { state, pageErrors, install }
}

async function loginToWorkspace(page, password = 'correct-password', { waitForOnline = true } = {}) {
  await page.goto('/')
  await expect(page.locator('main.login-page')).toBeVisible()
  await page.getByLabel('Web 密码').fill(password)
  await page.getByRole('button', { name: '进入控制台' }).click()
  await expect(page.getByRole('heading', { name: '新宠物生成工作台' })).toBeVisible()
  if (waitForOnline) {
    await expect(page.locator('.connection-pill', { hasText: 'Backend 在线' })).toHaveClass(/online/)
  }
}

test('1. login validation disables empty submit, surfaces 401 alert, and recovers on valid password', async ({ page }) => {
  const mock = createMockWebControlServer(page)
  await mock.install()

  await page.goto('/')
  await expect(page.locator('main.login-page')).toBeVisible()

  const passwordInput = page.getByLabel('Web 密码')
  const submitButton = page.getByRole('button', { name: '进入控制台' })

  await expect(submitButton).toBeDisabled()

  await passwordInput.fill('wrong-password')
  await expect(submitButton).toBeEnabled()
  await submitButton.click()

  const alertBanner = page.getByRole('alert')
  await expect(alertBanner).toBeVisible()
  await expect(alertBanner).toContainText('Web 密码错误')
  await expect(page.locator('main.login-page')).toBeVisible()

  await passwordInput.fill('correct-password')
  await submitButton.click()

  await expect(page.locator('main.app-shell')).toBeVisible()
  await expect(page.getByRole('heading', { name: '新宠物生成工作台' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.connection-pill', { hasText: 'Backend 在线' })).toHaveClass(/online/)

  const healthRequests = mock.state.requests.filter((entry) => entry.pathname === '/api/v1/health')
  expect(healthRequests.length).toBeGreaterThanOrEqual(1)
  expect(healthRequests[0].headers.authorization).toBe('Bearer web-token-1')
  expect(mock.pageErrors).toEqual([])
})

test('2. backend offline / 503 health gating disables generation submits and recovers on retry/refresh', async ({ page }) => {
  const mock = createMockWebControlServer(page, {
    healthStatus: 503,
    healthBody: { ok: false, error: 'Backend session is offline' },
    creatorStateBody: { ok: true, data: { dashboard: { available: false } } }
  })
  await mock.install()

  await loginToWorkspace(page, 'correct-password', { waitForOnline: false })

  const refreshAlert = page.getByRole('alert')
  await expect(refreshAlert).toBeVisible()
  await expect(refreshAlert).toContainText('Backend 状态刷新失败')
  await expect(refreshAlert).toContainText('桌面 Shell 尚未连接')
  await expect(page.locator('.connection-pill', { hasText: 'Backend 未连接' })).toBeVisible()

  await page.getByLabel('宠物名称').fill('Mango Fox')
  await page.getByLabel('形象与风格描述').fill('橘金色小狐狸，正面站立')
  await page.getByLabel('已有参考图（可选）').setInputFiles({
    name: 'reference.png',
    mimeType: 'image/png',
    buffer: TINY_PNG_BUFFER
  })

  const imageGenButton = page.getByRole('button', { name: '生成候选参考图（Backend）' })
  const fullGenButton = page.getByRole('button', { name: '提交 Backend 全流程生成' })
  await expect(imageGenButton).toBeDisabled()
  await expect(fullGenButton).toBeDisabled()

  // Also verify 200 payload with non-ok status keeps actions gated offline
  mock.state.healthStatus = 200
  mock.state.healthBody = { ok: true, data: { backendOnline: false, desktopConnected: false } }
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.connection-pill', { hasText: 'Backend 未连接' })).toBeVisible()
  await expect(imageGenButton).toBeDisabled()
  await expect(fullGenButton).toBeDisabled()

  // Recover to healthy backend + desktop session
  mock.state.healthBody = { ok: true, data: { status: 'ok' } }
  mock.state.creatorStateBody = { ok: true, data: { dashboard: { available: true } } }
  await page.getByRole('button', { name: '刷新状态' }).click()

  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.connection-pill', { hasText: 'Backend 在线' })).toHaveClass(/online/)
  await expect(page.locator('.connection-pill', { hasText: '桌面 Shell 在线' })).toHaveClass(/online/)
  await expect(imageGenButton).toBeEnabled()
  await expect(fullGenButton).toBeEnabled()
  expect(mock.pageErrors).toEqual([])
})

test('3. mid-session 401 Unauthorized auto-expires session back to login with status notice', async ({ page }) => {
  const mock = createMockWebControlServer(page)
  await mock.install()

  await loginToWorkspace(page)

  mock.state.healthStatus = 401
  mock.state.healthBody = { ok: false, error: 'Unauthorized' }
  await page.getByRole('button', { name: '刷新状态' }).click()

  await expect(page.locator('main.login-page')).toBeVisible()
  const statusNotice = page.getByRole('status')
  await expect(statusNotice).toBeVisible()
  await expect(statusNotice).toContainText('Web 登录会话已过期或失效')

  const storageState = await page.evaluate(() => ({
    localLength: window.localStorage.length,
    sessionLength: window.sessionStorage.length
  }))
  expect(storageState).toEqual({ localLength: 0, sessionLength: 0 })

  // Re-login issues a fresh token cleanly
  mock.state.token = 'web-token-2'
  mock.state.healthStatus = 200
  mock.state.healthBody = { ok: true, data: { status: 'ok' } }
  await page.getByLabel('Web 密码').fill('correct-password')
  await page.getByRole('button', { name: '进入控制台' }).click()
  await expect(page.getByRole('heading', { name: '新宠物生成工作台' })).toBeVisible()

  const latestHealthRequest = mock.state.requests.filter((entry) => entry.pathname === '/api/v1/health').at(-1)
  expect(latestHealthRequest.headers.authorization).toBe('Bearer web-token-2')
  expect(mock.pageErrors).toEqual([])
})

test('4. image candidate generation uses non-overlapping job polling, fetches previews, and selects candidate', async ({ page }) => {
  const jobId = 'image-generate:123e4567-e89b-42d3-a456-426614174000'
  const candidate1Path = `creator-web/runs/${jobId}/candidate-1.png`
  const candidate2Path = `creator-web/runs/${jobId}/candidate-2.png`
  let inFlightJobPolls = 0
  let maxConcurrentJobPolls = 0
  let jobPollCount = 0
  const previewCalls = []

  const mock = createMockWebControlServer(page, {
    imageGenerateHandler: async (route, { jsonBody }) => {
      expect(jsonBody).toEqual({
        prompt: '橘金色的小狐狸，明亮像素风，正面站立',
        candidateCount: 2
      })
      return jsonReply(route, 202, { ok: true, data: { jobId } })
    },
    jobHandler: async (route, { jobId: requestedId }) => {
      expect(requestedId).toBe(jobId)
      jobPollCount += 1
      inFlightJobPolls += 1
      maxConcurrentJobPolls = Math.max(maxConcurrentJobPolls, inFlightJobPolls)
      try {
        if (jobPollCount === 1) {
          return jsonReply(route, 200, {
            ok: true,
            data: {
              jobId,
              kind: 'image.generate',
              status: 'running',
              progress: { phase: 'generating', percent: 45 }
            }
          })
        }
        if (jobPollCount === 2) {
          // Hold the running poll longer than the 1500ms interval to prove inFlight prevents overlap
          await new Promise((resolve) => setTimeout(resolve, 1750))
          return jsonReply(route, 200, {
            ok: true,
            data: {
              jobId,
              kind: 'image.generate',
              status: 'running',
              progress: { phase: 'generating', percent: 75 }
            }
          })
        }
        return jsonReply(route, 200, {
          ok: true,
          data: {
            jobId,
            kind: 'image.generate',
            status: 'succeeded',
            progress: { phase: 'done', percent: 100 },
            result: {
              outputs: [
                { dataRelativePath: candidate1Path, sha256: SHA_A },
                { dataRelativePath: candidate2Path, sha256: SHA_B }
              ]
            }
          }
        })
      } finally {
        inFlightJobPolls -= 1
      }
    },
    imagePreviewHandler: async (route, { relativePath }) => {
      previewCalls.push(relativePath)
      return jsonReply(route, 200, {
        ok: true,
        data: { previewDataUrl: TINY_PNG_DATA_URL }
      })
    }
  })
  await mock.install()

  await loginToWorkspace(page)

  await page.getByLabel('形象与风格描述').fill('橘金色的小狐狸，明亮像素风，正面站立')
  await page.getByLabel('候选数量').selectOption('2')
  await page.getByRole('button', { name: '生成候选参考图（Backend）' }).click()

  await expect(page.locator('.image-run-summary')).toContainText('generating')
  await expect(page.locator('.reference-candidate-grid .candidate-card')).toHaveCount(2, { timeout: 10_000 })

  expect(jobPollCount).toBe(3)
  expect(maxConcurrentJobPolls).toBe(1)
  expect(previewCalls.sort()).toEqual([candidate1Path, candidate2Path].sort())

  const previewImg1 = page.getByAltText('候选参考图 1')
  const previewImg2 = page.getByAltText('候选参考图 2')
  await expect(previewImg1).toHaveAttribute('src', TINY_PNG_DATA_URL)
  await expect(previewImg2).toHaveAttribute('src', TINY_PNG_DATA_URL)

  const secondChoiceButton = page.locator('.reference-candidate-grid .candidate-card').nth(1).locator('button.candidate-choice')
  await secondChoiceButton.click()
  await expect(secondChoiceButton).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.reference-candidate-grid .candidate-card').nth(1)).toHaveClass(/selected/)

  await page.getByLabel('宠物名称').fill('Mango Fox')
  await expect(page.getByRole('button', { name: '以选中候选图继续完整宠物流程' })).toBeEnabled()

  const storedSession = await page.evaluate(() => JSON.parse(window.sessionStorage.getItem('openpet.creator.image-candidates.v1') || 'null'))
  expect(storedSession).toEqual({
    jobId,
    prompt: '橘金色的小狐狸，明亮像素风，正面站立',
    selectedRelativePath: candidate2Path
  })
  expect(mock.pageErrors).toEqual([])
})

test('5. creator identity candidate override confirmation and CreatorPackagePreview with and without package', async ({ page }) => {
  const acceptCalls = []
  const mock = createMockWebControlServer(page, {
    creatorStateBody: {
      ok: true,
      data: {
        dashboard: { available: true },
        backendLastRun: {
          runId: 'run-e2e-1',
          creatorExecution: 'backend',
          workflowState: 'identity-review',
          qualityFirst: {
            phase: 'identity-review',
            omittedActionIds: ['sleeping', 'playing'],
            identityReview: {
              status: 'pending',
              candidates: [
                {
                  candidateId: 'cand-rec',
                  sha256: SHA_1,
                  relativePath: 'runs/run-e2e-1/candidates/rec.png',
                  previewable: true,
                  technicalEligible: true,
                  recommended: true,
                  score: 95
                },
                {
                  candidateId: 'cand-warn',
                  sha256: SHA_2,
                  relativePath: 'runs/run-e2e-1/candidates/warn.png',
                  previewable: true,
                  technicalEligible: true,
                  recommended: false,
                  score: 72,
                  qualityWarningCodes: ['silhouette_asymmetry', 'low_contrast']
                }
              ]
            },
            package: {
              spritesheetRelativePath: 'runs/run-e2e-1/package/spritesheet.png',
              visualEvaluation: {
                recommended: false,
                qualityWarningCodes: ['tail_clipping'],
                boardRelativePath: 'runs/run-e2e-1/package/review-board.png'
              }
            }
          }
        }
      }
    },
    acceptIdentityHandler: async (route, { runId, jsonBody }) => {
      acceptCalls.push({ runId, jsonBody })
      return jsonReply(route, 202, {
        ok: true,
        data: { jobId: `creator.workflow:${runId}` }
      })
    }
  })
  await mock.install()

  await loginToWorkspace(page)

  // Verify CreatorPackagePreview when qualityFirst.package is present
  const packagePanel = page.locator('.package-preview-panel')
  await expect(packagePanel).toBeVisible()
  await expect(packagePanel.getByAltText('完整动作图')).toHaveAttribute('src', TINY_PNG_DATA_URL)
  await expect(packagePanel.getByAltText('最终评估图')).toHaveAttribute('src', TINY_PNG_DATA_URL)
  await expect(packagePanel).toContainText('最终评估提示：tail_clipping')
  await expect(packagePanel).toContainText('质量门省略动作：sleeping · playing')

  // Verify identity candidates and non-recommended override confirmation
  const reviewPanel = page.locator('.review-panel', { hasText: '选择形象候选' })
  await expect(reviewPanel).toBeVisible()
  const nonRecCard = reviewPanel.locator('.candidate-card', { hasText: 'cand-warn' })
  await expect(nonRecCard).toContainText('silhouette_asymmetry · low_contrast')

  await nonRecCard.locator('button.candidate-choice').click()
  const overrideBox = nonRecCard.locator('.override-confirmation')
  await expect(overrideBox).toBeVisible()
  await expect(overrideBox).toContainText('仍采用未达推荐标准的候选？')

  await overrideBox.getByRole('button', { name: '返回' }).click()
  await expect(overrideBox).toHaveCount(0)

  await nonRecCard.locator('button.candidate-choice').click()
  await expect(overrideBox).toBeVisible()
  await overrideBox.getByRole('button', { name: '确认并继续' }).click()

  await expect.poll(() => acceptCalls.length).toBe(1)
  expect(acceptCalls[0]).toEqual({
    runId: 'run-e2e-1',
    jsonBody: {
      candidateId: 'cand-warn',
      sha256: SHA_2,
      qualityOverride: true,
      acknowledgedWarningCodes: ['silhouette_asymmetry', 'low_contrast']
    }
  })

  // Wait for creator job completion & refresh, then test qualityFirst.package === null with omittedActionIds
  mock.state.creatorStateBody = {
    ok: true,
    data: {
      dashboard: { available: true },
      backendLastRun: {
        runId: 'run-e2e-2',
        creatorExecution: 'backend',
        workflowState: 'recovery-required',
        qualityFirst: {
          phase: 'recovery-required',
          package: null,
          omittedActionIds: ['sleeping']
        }
      }
    }
  }
  await page.getByRole('button', { name: '刷新状态' }).click()

  await expect(packagePanel).toBeVisible()
  await expect(packagePanel.locator('.package-empty-state')).toContainText('当前 run 没有可预览的最终包')
  await expect(packagePanel).toContainText('质量门省略动作：sleeping')

  // Test qualityFirst.package === null without omittedActionIds (panel unmounts cleanly without crash)
  mock.state.creatorStateBody = {
    ok: true,
    data: {
      dashboard: { available: true },
      backendLastRun: {
        runId: 'run-e2e-3',
        creatorExecution: 'backend',
        workflowState: 'identity-review',
        qualityFirst: {
          phase: 'identity-review',
          package: null,
          omittedActionIds: []
        }
      }
    }
  }
  await page.getByRole('button', { name: '刷新状态' }).click()
  await expect(packagePanel).toHaveCount(0)
  expect(mock.pageErrors).toEqual([])
})

test('6. explicit logout and pagehide keepalive logout revoke token with Bearer header', async ({ page }) => {
  const mock = createMockWebControlServer(page, {
    token: 'web-token-explicit'
  })
  await mock.install()

  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    window.__logoutFetchCalls = []
    window.fetch = (input, init = {}) => {
      const url = typeof input === 'string' ? input : input?.url || ''
      if (url.includes('/__openpet/web/logout')) {
        const headers = new Headers(init?.headers || undefined)
        window.__logoutFetchCalls.push({
          url,
          method: init?.method || 'GET',
          keepalive: Boolean(init?.keepalive),
          authorization: headers.get('authorization') || ''
        })
      }
      return originalFetch(input, init)
    }
  })

  // Part A: Explicit Logout
  await loginToWorkspace(page)
  await page.getByRole('button', { name: '退出' }).click()

  await expect(page.locator('main.login-page')).toBeVisible()
  expect(mock.state.logoutCalls).toHaveLength(1)
  expect(mock.state.logoutCalls[0].authorization).toBe('Bearer web-token-explicit')

  // Part B: pagehide keepalive logout
  mock.state.token = 'web-token-keepalive'
  await page.getByLabel('Web 密码').fill('correct-password')
  await page.getByRole('button', { name: '进入控制台' }).click()
  await expect(page.getByRole('heading', { name: '新宠物生成工作台' })).toBeVisible()

  const keepaliveLogoutPromise = page.waitForRequest(
    (request) => request.url().includes('/__openpet/web/logout') && request.method() === 'POST'
  )
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'))
  })
  const keepaliveRequest = await keepaliveLogoutPromise
  expect(keepaliveRequest.headers().authorization).toBe('Bearer web-token-keepalive')

  const recordedCalls = await page.evaluate(() => window.__logoutFetchCalls)
  expect(recordedCalls.at(-1)).toEqual({
    url: '/__openpet/web/logout',
    method: 'POST',
    keepalive: true,
    authorization: 'Bearer web-token-keepalive'
  })
  expect(mock.pageErrors).toEqual([])
})

test('7. multi-mode creation selector submits creationMode/decomposeBackend and renders Rig QA 7-gate panel', async ({ page }) => {
  const generatePayloads = []
  const previewCalls = []
  const rigQaResult = {
    ok: true,
    renderMode: 'live2d-open',
    rigType: 'live2d-open',
    contactSheetRelativePath: 'qa/contact-sheet.png',
    gates: [
      { id: 'schema-valid', ok: true, detail: 'openpet-rig-v1 valid' },
      { id: 'mesh-integrity', ok: true, detail: '16 parts loaded' },
      { id: 'alpha-coverage', ok: true, detail: 'coverage=42.10%' },
      { id: 'motion-distinctness', ok: true, detail: 'lookDiff=2.90%' },
      { id: 'physics-stability', ok: true, detail: 'maxAngleDeg=12.40' },
      { id: 'ik-validity', ok: true, detail: '9 bones finite' },
      { id: 'hit-areas-valid', ok: true, detail: 'centerHit=true' }
    ]
  }

  const mock = createMockWebControlServer(page, {
    assetPreviewHandler: async (route, { runId, relativePath }) => {
      previewCalls.push({ runId, relativePath })
      return jsonReply(route, 200, { ok: true, data: { ok: true, previewDataUrl: TINY_PNG_DATA_URL } })
    },
    jobHandler: async (route, { jobId }) => jsonReply(route, 200, {
      ok: true,
      data: {
        jobId,
        kind: 'creator.workflow',
        status: 'succeeded',
        progress: { phase: 'done', percent: 100 },
        result: {
          message: 'Rig 生成完成',
          run: {
            runId: 'run-web-rig-1',
            workflowState: 'ready_for_review',
            diagnostics: { progress: { rigQa: rigQaResult } }
          }
        }
      }
    })
  })
  await mock.install()

  await page.route('**/api/v1/creator/characters/generate', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    generatePayloads.push(body)
    return jsonReply(route, 202, { ok: true, data: { jobId: 'creator.character:web-rig-1' } })
  })

  await loginToWorkspace(page)

  await expect(page.getByTestId('web-creation-mode-selector')).toBeVisible()
  await expect(page.getByTestId('web-decompose-backend-select')).toHaveCount(0)

  await page.getByTestId('web-creation-mode-live2d-rig').click()
  const backendSelect = page.getByTestId('web-decompose-backend-select')
  await expect(backendSelect).toBeVisible()
  await backendSelect.selectOption('fixture')

  await page.getByLabel('宠物名称').fill('Mochi Rig')
  await page.getByLabel('形象与风格描述').fill('软萌蓝猫 Live2D')
  await page.getByRole('button', { name: '提交 Backend 全流程生成' }).click()

  await expect.poll(() => generatePayloads.length).toBe(1)
  expect(generatePayloads[0]).toMatchObject({
    characterName: 'Mochi Rig',
    stylePrompt: '软萌蓝猫 Live2D',
    creationMode: 'live2d-rig',
    decomposeBackend: 'fixture'
  })

  const qaPanel = page.getByTestId('web-rig-qa-panel')
  await expect(qaPanel).toBeVisible()
  await expect(qaPanel).toContainText('live2d-open')
  for (const gate of rigQaResult.gates) {
    await expect(page.getByTestId(`web-rig-qa-gate-${gate.id}`)).toContainText('通过')
  }
  await expect(page.getByTestId('web-rig-qa-contact-sheet')).toHaveAttribute('src', TINY_PNG_DATA_URL)
  expect(previewCalls).toContainEqual({ runId: 'run-web-rig-1', relativePath: 'qa/contact-sheet.png' })
  expect(mock.pageErrors).toEqual([])
})
