const { test, expect } = require('@playwright/test')

const DEMO_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const ALL_7_QA_GATES = [
  'schema-valid',
  'mesh-integrity',
  'alpha-coverage',
  'motion-distinctness',
  'physics-stability',
  'ik-validity',
  'hit-areas-valid'
]

test.describe('OpenPet 2.0 Live2D & Spine UI', () => {
  test('supports 4-way Creation Mode, Decomposition Backend selector, and Rig QA 7-gate review panel', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/')
    await page.getByRole('button', { name: 'Create', exact: true }).click()

    const modeSelector = page.getByTestId('creator-creation-mode-selector')
    await expect(modeSelector).toBeVisible()
    await expect(page.getByTestId('creator-creation-mode-video-sprite')).toHaveClass(/active/)
    await expect(page.getByTestId('creator-decompose-backend-select')).toHaveCount(0)

    await page.getByTestId('creator-creation-mode-image-sprite').click()
    await expect(page.getByTestId('creator-creation-mode-image-sprite')).toHaveClass(/active/)
    await expect(page.getByTestId('creator-decompose-backend-select')).toHaveCount(0)

    await page.getByTestId('creator-creation-mode-live2d-rig').click()
    const backendSelect = page.getByTestId('creator-decompose-backend-select')
    await expect(backendSelect).toBeVisible()
    await backendSelect.selectOption('fixture')

    await page.getByLabel('Character name').fill('Mochi Live2D')
    const generateBtn = page.getByTestId('creator-generate-new-character')
    await expect(generateBtn).toBeEnabled()
    await generateBtn.click()

    const qaPanel = page.getByTestId('creator-rig-qa-panel')
    await expect(qaPanel).toBeVisible()
    await expect(qaPanel).toContainText('live2d-open')
    await expect(page.getByTestId('creator-rig-qa-overall')).toHaveText('QA 通过')

    for (const gateId of ALL_7_QA_GATES) {
      const gate = page.getByTestId(`creator-rig-qa-gate-${gateId}`)
      await expect(gate).toBeVisible()
      await expect(gate).toContainText('通过')
    }

    const contactSheet = page.getByTestId('creator-rig-qa-contact-sheet')
    await expect(contactSheet).toBeVisible()
    await expect(contactSheet).toHaveAttribute('src', /^data:image\/png;base64,/)

    await page.getByTestId('creator-creation-mode-skeleton-spine').click()
    await expect(backendSelect).toHaveValue('fixture')
    await page.getByLabel('Character name').fill('Mochi Spine')
    await generateBtn.click()

    await expect(qaPanel).toContainText('skeleton-spine')
    expect(pageErrors).toEqual([])
  })

  test('renders v2 Pet Pack renderMode badges, single-image previews, and community rigSummary / BYO Cubism warnings', async ({ page }) => {
    await page.addInitScript((previewUrl) => {
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        petPacks: {
          activePackId: 'mochi-live2d',
          packs: [
            {
              id: 'mochi-live2d',
              displayName: 'Mochi Live2D',
              version: '2.0.0',
              source: 'local',
              rootPath: '/demo/packs/mochi-live2d',
              active: true,
              renderMode: 'live2d-open',
              actionCount: 6,
              defaultAction: 'idle',
              clickAction: 'waving',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 16,
                boneCount: 14,
                ikCount: 1,
                animationCount: 6,
                requiresCubismCore: false
              }
            },
            {
              id: 'hero-spine',
              displayName: 'Hero Spine',
              version: '2.0.0',
              source: 'local',
              rootPath: '/demo/packs/hero-spine',
              active: false,
              renderMode: 'skeleton-spine',
              actionCount: 8,
              defaultAction: 'idle',
              clickAction: 'jumping',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 12,
                boneCount: 20,
                ikCount: 2,
                animationCount: 8,
                requiresCubismCore: false,
                interopReport: {
                  warnings: ['Mesh weights normalized to 4 influences']
                }
              }
            },
            {
              id: 'community-cubism',
              displayName: 'Community Cubism',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/community-cubism',
              active: false,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'click',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 24,
                boneCount: 18,
                requiresCubismCore: true,
                coreAvailable: false
              }
            },
            {
              id: 'legacy-cat',
              displayName: 'Legacy Cat',
              version: '1.0.0',
              source: 'built-in',
              rootPath: '/demo/packs/legacy-cat',
              active: false,
              actionCount: 3,
              defaultAction: 'idle',
              clickAction: 'wave'
            }
          ]
        }
      }))
    }, DEMO_PNG_DATA_URL)

    await page.goto('/')

    await page.evaluate(async (previewUrl) => {
      const { demoControlCenterAPI } = await import('/src/api/demo-control-center-api.ts')
      let inspectCount = 0
      window.controlCenterAPI = {
        ...demoControlCenterAPI,
        inspectPetPackDirectory: async () => {
          inspectCount += 1
          if (inspectCount === 1) {
            return {
              canceled: false,
              selectionId: 'sel-cubism-1',
              folderName: 'hiyori-cubism',
              valid: true,
              errors: [],
              warnings: ['Live2D Cubism Core not configured; preview image will be shown'],
              pack: {
                id: 'hiyori-cubism',
                displayName: 'Hiyori Cubism',
                version: '1.0.0',
                source: 'local',
                renderMode: 'live2d-cubism',
                actionCount: 2,
                defaultAction: 'idle',
                clickAction: 'click',
                previewSprite: previewUrl,
                previewAction: null,
                rigSummary: {
                  partCount: 24,
                  boneCount: 18,
                  requiresCubismCore: true,
                  coreAvailable: false
                }
              }
            }
          }
          return {
            canceled: false,
            selectionId: 'sel-spine-2',
            folderName: 'spineboy-42',
            valid: true,
            errors: [],
            warnings: [],
            pack: {
              id: 'spineboy-42',
              displayName: 'Spineboy 4.2',
              version: '1.0.0',
              source: 'local',
              renderMode: 'skeleton-spine',
              actionCount: 5,
              defaultAction: 'idle',
              clickAction: 'jump',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 14,
                boneCount: 22,
                ikCount: 2,
                animationCount: 5,
                interopReport: {
                  warnings: ['Path constraint converted to linear fallback']
                }
              }
            }
          }
        }
      }
    }, DEMO_PNG_DATA_URL)

    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    await expect(page.getByTestId('pet-pack-render-mode-mochi-live2d')).toHaveText('Live2D')
    await expect(page.getByTestId('pet-pack-render-mode-hero-spine')).toHaveText('Spine')
    await expect(page.getByTestId('pet-pack-render-mode-community-cubism')).toHaveText('Cubism')
    await expect(page.getByTestId('pet-pack-render-mode-legacy-cat')).toHaveText('Sprite')

    const mochiImg = page.locator('.pet-pack-row', { hasText: 'Mochi Live2D' }).locator('img.pet-pack-thumb')
    await expect(mochiImg).toHaveAttribute('src', DEMO_PNG_DATA_URL)
    await expect(mochiImg).toHaveAttribute('alt', 'Mochi Live2D')

    // Installed non-sprite pack rows display rigSummary stats, interop warnings, and BYO Cubism notice inline
    const mochiRowSummary = page.getByTestId('pet-pack-row-mochi-live2d-rig-summary')
    await expect(mochiRowSummary).toContainText('bones 14')
    await expect(mochiRowSummary).toContainText('parts 16')
    await expect(mochiRowSummary).toContainText('IK 1')
    await expect(mochiRowSummary).toContainText('animations 6')

    const heroRowSummary = page.getByTestId('pet-pack-row-hero-spine-rig-summary')
    await expect(heroRowSummary).toContainText('bones 20')
    await expect(heroRowSummary).toContainText('parts 12')
    await expect(page.getByTestId('pet-pack-row-hero-spine-spine-warnings')).toContainText('Mesh weights normalized to 4 influences')

    const cubismRowSummary = page.getByTestId('pet-pack-row-community-cubism-rig-summary')
    await expect(cubismRowSummary).toContainText('bones 18')
    await expect(cubismRowSummary).toContainText('parts 24')
    await expect(page.getByTestId('pet-pack-row-community-cubism-byo-cubism-note')).toContainText('BYO Cubism Core')
    await expect(page.locator('.pet-pack-row', { hasText: 'Legacy Cat' }).locator('.pet-pack-rig-summary')).toHaveCount(0)

    // Selecting an action with active Live2D pack renders Live2dRigPreviewCard instead of empty sprite placeholder
    await page.locator('.action-row', { hasText: 'Wave' }).click()
    const rigPreview = page.getByTestId('rig-action-preview')
    await expect(rigPreview).toBeVisible()
    await expect(page.getByTestId('rig-action-preview-mode')).toHaveText('Live2D')
    await expect(page.getByTestId('rig-action-preview-loop')).toHaveText('One-shot')
    await expect(rigPreview.locator('img.rig-preview-image')).toHaveAttribute('src', DEMO_PNG_DATA_URL)
    await expect(rigPreview).toContainText('Wave')
    await expect(page.getByTestId('rig-action-preview-capabilities')).toContainText('bones 14')
    await expect(page.getByTestId('rig-action-preview-capabilities')).toContainText('parts 16')
    await expect(rigPreview).not.toContainText('无预览图片')
    await expect(rigPreview).not.toContainText('0 frames')

    // Inspect Community Cubism pack
    const petPackPanel = page.locator('.pet-pack-panel')
    await petPackPanel.getByRole('button', { name: '选择并检查' }).click()
    await expect(page.getByTestId('pet-pack-inspection-render-mode')).toHaveText('Cubism')
    await expect(page.locator('.inspection-report img.pet-pack-thumb')).toHaveAttribute('src', DEMO_PNG_DATA_URL)
    await expect(page.getByTestId('pet-pack-rig-summary')).toContainText('bones 18')
    await expect(page.getByTestId('pet-pack-rig-summary')).toContainText('parts 24')
    await expect(page.getByTestId('pet-pack-byo-cubism-note')).toContainText('BYO Cubism Core')
    await expect(petPackPanel.getByRole('button', { name: '导入整包' })).toBeEnabled()

    // Inspect Spine pack with interopReport.warnings
    await petPackPanel.getByRole('button', { name: '选择并检查' }).click()
    await expect(page.getByTestId('pet-pack-inspection-render-mode')).toHaveText('Spine')
    await expect(page.getByTestId('pet-pack-rig-summary')).toContainText('bones 22')
    await expect(page.getByTestId('pet-pack-rig-summary')).toContainText('IK 2')
    await expect(page.getByTestId('pet-pack-spine-warnings')).toContainText('Path constraint converted to linear fallback')
  })

  test('configures BYO Live2D Cubism Core and See-through GPU Worker in ServicePane', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Service', exact: true }).click()

    const card = page.getByTestId('service-live2d-rig-worker-card')
    await expect(card).toBeVisible()
    await expect(page.getByTestId('live2d-core-status')).toContainText('未配置')
    await expect(page.getByTestId('live2d-core-license-note')).toContainText('MIT')
    await expect(page.getByTestId('live2d-core-license-note')).toContainText('live2dcubismcore.min.js')

    await card.getByRole('button', { name: '选择 Core JS' }).click()
    await expect(page.getByTestId('live2d-core-status')).toContainText('已配置: live2dcubismcore.min.js')

    await page.getByTestId('rig-worker-url-input').fill('http://127.0.0.1:8788')
    await page.getByTestId('rig-worker-timeout-input').fill('120000')
    await page.getByTestId('rig-worker-token-input').fill('seethrough-secret-token')
    await card.getByRole('button', { name: '保存 Rig Worker' }).click()

    await expect(page.getByTestId('rig-worker-token-input')).toHaveValue('')
    await expect(page.getByTestId('rig-worker-token-status')).toHaveText('已配置')
    await expect(page.getByText('seethrough-secret-token')).toHaveCount(0)

    await card.getByRole('button', { name: '测试连接' }).click()
    await expect(page.getByTestId('rig-worker-test-result')).toContainText('low-vram-rtx-8gb')

    await page.reload()
    await page.getByRole('button', { name: 'Service', exact: true }).click()
    await expect(page.getByTestId('live2d-core-status')).toContainText('已配置: live2dcubismcore.min.js')
    await expect(page.getByTestId('rig-worker-url-input')).toHaveValue('http://127.0.0.1:8788')
    await expect(page.getByTestId('rig-worker-timeout-input')).toHaveValue('120000')
    await expect(page.getByTestId('rig-worker-token-status')).toHaveText('已配置')

    await card.getByRole('button', { name: '清除', exact: true }).click()
    await expect(page.getByTestId('live2d-core-status')).toContainText('未配置')
  })

  test('renders non-sprite rig action metadata without frame dimensions, BYO Cubism preview warning, and placeholder fallback', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript((previewUrl) => {
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'tap',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, clipId: 'idle-clip' },
            { id: 'tap', label: 'Tap', kind: 'click', loop: false, motionGroup: 'TapBody', motionIndex: 1, durationMs: 850 }
          ]
        },
        petPacks: {
          activePackId: 'hero-spine',
          packs: [
            {
              id: 'hero-spine',
              displayName: 'Hero Spine',
              version: '2.0.0',
              source: 'local',
              rootPath: '/demo/packs/hero-spine',
              active: true,
              renderMode: 'skeleton-spine',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'tap',
              previewSprite: '',
              previewAction: null,
              rigSummary: {
                partCount: 12,
                boneCount: 20,
                ikCount: 2,
                animationCount: 5,
                requiresCubismCore: false
              }
            },
            {
              id: 'community-cubism',
              displayName: 'Community Cubism',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/community-cubism',
              active: false,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'tap',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 24,
                boneCount: 0,
                ikCount: 0,
                animationCount: 2,
                requiresCubismCore: true,
                coreAvailable: false
              }
            }
          ]
        }
      }))
    }, DEMO_PNG_DATA_URL)

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    const rigPreview = page.getByTestId('rig-action-preview')
    await expect(rigPreview).toBeVisible()
    await expect(page.getByTestId('rig-action-preview-mode')).toHaveText('Spine')
    await expect(page.getByTestId('rig-action-preview-loop')).toHaveText('Loop')
    await expect(page.getByTestId('rig-action-preview-placeholder')).toContainText('Hero Spine')
    await expect(page.getByTestId('rig-action-preview-motion')).toContainText('Rig clip')
    await expect(page.getByTestId('rig-action-preview-motion')).toContainText('clip: idle-clip')
    await expect(rigPreview).not.toContainText('无预览图片')
    await expect(rigPreview).not.toContainText('0 frames')

    await page.locator('.action-row', { hasText: 'Tap' }).click()
    await expect(page.getByTestId('rig-action-preview-loop')).toHaveText('One-shot')
    await expect(page.getByTestId('rig-action-preview-motion')).toContainText('Rig clip · 850ms')
    await expect(page.getByTestId('rig-action-preview-motion')).toContainText('motion: TapBody #1')

    const cubismRow = page.locator('.pet-pack-row', { hasText: 'Community Cubism' })
    await cubismRow.getByRole('button', { name: '启用' }).click()
    await expect(page.getByTestId('rig-action-preview-mode')).toHaveText('Cubism')
    await expect(rigPreview.locator('img.rig-preview-image')).toHaveAttribute('src', DEMO_PNG_DATA_URL)
    await expect(page.getByTestId('rig-action-preview-byo-cubism-note')).toContainText('BYO Cubism Core')
    expect(pageErrors).toEqual([])
  })

  test('renders Wave 18 Live2D Studio Workbench capability chips, expression chips, motion groups, and interactive gaze crosshair pad', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript((previewUrl) => {
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 1, expression: 'happy', durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'hiyori-studio',
          packs: [
            {
              id: 'hiyori-studio',
              displayName: 'Hiyori Studio',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/hiyori-studio',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 3,
                requiresCubismCore: true,
                coreAvailable: true,
                cubismVersion: 4,
                expressionCount: 3,
                expressions: ['normal', 'happy', 'surprised'],
                motionGroups: ['Idle', 'Wave', 'TapBody'],
                parameterCount: 18,
                hitAreaCount: 2,
                hasPhysics: true,
                hasPose: true,
                hasDisplayInfo: true
              }
            }
          ]
        }
      }))
    }, DEMO_PNG_DATA_URL)

    await page.goto('/')
    await page.evaluate(async (previewUrl) => {
      const { demoControlCenterAPI } = await import('/src/api/demo-control-center-api.ts')
      window.controlCenterAPI = {
        ...demoControlCenterAPI,
        inspectPetPackDirectory: async () => ({
          canceled: false,
          selectionId: 'sel-studio-inspect',
          folderName: 'haru-studio',
          valid: true,
          errors: [],
          warnings: [],
          pack: {
            id: 'haru-studio',
            displayName: 'Haru Studio',
            version: '1.0.0',
            source: 'local',
            renderMode: 'live2d-cubism',
            actionCount: 2,
            defaultAction: 'idle',
            clickAction: 'wave',
            previewSprite: previewUrl,
            previewAction: null,
            rigSummary: {
              partCount: 2,
              boneCount: 0,
              ikCount: 0,
              animationCount: 4,
              requiresCubismCore: true,
              coreAvailable: true,
              cubismVersion: 4,
              expressionCount: 2,
              expressions: ['normal', 'smile'],
              motionGroups: ['Idle', 'TapBody'],
              parameterCount: 12,
              hitAreaCount: 2,
              hasPhysics: true,
              hasPose: true,
              hasDisplayInfo: true
            }
          }
        })
      }
    }, DEMO_PNG_DATA_URL)

    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    // Enriched capability chips on installed pack row and Live2dRigPreviewCard
    const rowSummary = page.getByTestId('pet-pack-row-hiyori-studio-rig-summary')
    for (const expectedChip of ['Cubism v4', 'expressions 3', 'params 18', 'hitAreas 2', 'Physics', 'Pose', 'CDI']) {
      await expect(rowSummary).toContainText(expectedChip)
      await expect(page.getByTestId('rig-action-preview-capabilities')).toContainText(expectedChip)
    }

    // Expression Chip Selector defaults to expressions[0] when action has no expression, updates on click & action switch
    const exprChips = page.getByTestId('rig-expression-chips')
    await expect(exprChips).toBeVisible()
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('normal')
    await exprChips.getByRole('button', { name: 'surprised' }).click()
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('surprised')
    await expect(exprChips.getByRole('button', { name: 'surprised' })).toHaveAttribute('aria-pressed', 'true')

    await page.locator('.action-row', { hasText: 'Wave' }).click()
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('happy')

    // Motion Groups pills highlight current action's motionGroup
    const motionGroups = page.getByTestId('rig-motion-groups')
    await expect(motionGroups).toBeVisible()
    await expect(motionGroups).toContainText('Idle')
    await expect(motionGroups).toContainText('Wave')
    await expect(motionGroups).toContainText('TapBody')
    await expect(motionGroups.locator('.rig-motion-pill.active')).toHaveText('Wave')

    // Interactive Gaze / Look-At Crosshair Preview Pad (pointer click/drag, keyboard Arrow/Enter, and reset)
    const gazePad = page.getByTestId('rig-gaze-pad')
    const gazeReadout = page.getByTestId('rig-gaze-readout')
    await expect(gazePad).toBeVisible()
    await gazePad.scrollIntoViewIfNeeded()
    await expect(gazeReadout).toContainText('nx 0.00')
    await expect(gazeReadout).toContainText('ParamAngleX 0.0°')
    await expect(gazeReadout).toContainText('ParamAngleY 0.0°')
    await expect(gazeReadout).toContainText('ParamBodyAngleX 0.0°')

    const padBox = await gazePad.boundingBox()
    expect(padBox).toBeTruthy()
    await page.mouse.click(padBox.x + padBox.width * 0.85, padBox.y + padBox.height * 0.2)
    await expect(gazeReadout).not.toContainText('nx 0.00')
    await expect(gazeReadout).not.toContainText('ParamAngleX 0.0°')
    await expect(gazeReadout).not.toContainText('ParamAngleY 0.0°')
    await expect(gazeReadout).not.toContainText('ParamBodyAngleX 0.0°')

    await page.getByTestId('rig-gaze-reset').click()
    await expect(gazeReadout).toContainText('nx 0.00')
    await expect(gazeReadout).toContainText('ny 0.00')
    await expect(gazeReadout).toContainText('ParamAngleX 0.0°')
    await expect(gazeReadout).toContainText('ParamAngleY 0.0°')
    await expect(gazeReadout).toContainText('ParamBodyAngleX 0.0°')

    // Keyboard Arrow + Enter support on Gaze Pad
    await gazePad.focus()
    await gazePad.press('ArrowRight')
    await expect(gazeReadout).toContainText('nx 0.20')
    await expect(gazeReadout).toContainText('ParamAngleX 6.0°')
    await expect(gazeReadout).toContainText('ParamBodyAngleX 1.5°')
    await gazePad.press('ArrowUp')
    await expect(gazeReadout).toContainText('ny 0.20')
    await expect(gazeReadout).toContainText('ParamAngleY 4.4°')
    await gazePad.press('Enter')
    await expect(gazeReadout).toContainText('nx 0.00')
    await expect(gazeReadout).toContainText('ny 0.00')
    await gazePad.press('Enter')
    await expect(gazeReadout).toContainText('nx 0.40')
    await page.getByTestId('rig-gaze-reset').click()
    await expect(gazeReadout).toContainText('nx 0.00')

    // Pre-import inspection report displays enriched Wave 18 capability chips
    await page.locator('.pet-pack-panel').getByRole('button', { name: '选择并检查' }).click()
    const inspectionSummary = page.getByTestId('pet-pack-rig-summary')
    for (const expectedChip of ['Cubism v4', 'expressions 2', 'params 12', 'hitAreas 2', 'Physics', 'Pose', 'CDI']) {
      await expect(inspectionSummary).toContainText(expectedChip)
    }

    expect(pageErrors).toEqual([])
  })

  test('dispatches Wave 19 Live Motion & Physics Workbench actions, facing, impulses, toggles, expressions, and throttled gaze to playPetAction', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript((previewUrl) => {
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 1, expression: 'happy', durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'hiyori-studio',
          packs: [
            {
              id: 'hiyori-studio',
              displayName: 'Hiyori Studio',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/hiyori-studio',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 3,
                requiresCubismCore: true,
                coreAvailable: true,
                cubismVersion: 4,
                expressionCount: 3,
                expressions: ['normal', 'happy', 'surprised'],
                motionGroups: ['Idle', 'Wave', 'TapBody'],
                parameterCount: 18,
                hitAreaCount: 2,
                hasPhysics: true,
                hasPose: true,
                hasDisplayInfo: true
              }
            }
          ]
        }
      }))
    }, DEMO_PNG_DATA_URL)

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    const workbench = page.getByTestId('rig-motion-workbench')
    await expect(workbench).toBeVisible()
    await expect(page.getByTestId('rig-facing-right')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-facing-left')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('rig-toggle-autonomous-micro-life')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('rig-toggle-physics-enabled')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('rig-toggle-auto-blink')).toHaveAttribute('aria-checked', 'true')

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // Expression chip click syncs live preview
    await page.getByTestId('rig-expression-chips').getByRole('button', { name: 'surprised' }).click()
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('surprised')
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({ actionId: '', options: { expression: 'surprised' } })

    // Facing left toggle
    await page.getByTestId('rig-facing-left').click()
    await expect(page.getByTestId('rig-facing-left')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-facing-right')).toHaveAttribute('aria-pressed', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({ actionId: '', options: { facing: -1 } })

    // Physics quick-triggers
    await page.getByTestId('rig-physics-shake').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({ actionId: '', options: { physicsImpulse: { x: 24, y: -12 } } })

    await page.getByTestId('rig-physics-bounce').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({
      actionId: '',
      options: { motionState: { landingImpact: 0.9 }, physicsImpulse: { x: 0, y: 20 } }
    })

    // Runtime switches
    await page.getByTestId('rig-toggle-autonomous-micro-life').click()
    await expect(page.getByTestId('rig-toggle-autonomous-micro-life')).toHaveAttribute('aria-checked', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({
      actionId: '',
      options: { runtimeOptions: { autonomousMicroLife: false, physicsEnabled: true, autoBlink: true } }
    })

    await page.getByTestId('rig-toggle-physics-enabled').click()
    await expect(page.getByTestId('rig-toggle-physics-enabled')).toHaveAttribute('aria-checked', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({
      actionId: '',
      options: { runtimeOptions: { autonomousMicroLife: false, physicsEnabled: false, autoBlink: true } }
    })

    await page.getByTestId('rig-toggle-auto-blink').click()
    await expect(page.getByTestId('rig-toggle-auto-blink')).toHaveAttribute('aria-checked', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({
      actionId: '',
      options: { runtimeOptions: { autonomousMicroLife: false, physicsEnabled: false, autoBlink: false } }
    })

    // Rapid gaze pad drag throttles IPC calls (>= 80ms) while preserving final trailing lookAt
    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })
    const gazePad = page.getByTestId('rig-gaze-pad')
    await gazePad.scrollIntoViewIfNeeded()
    const padBox = await gazePad.boundingBox()
    expect(padBox).toBeTruthy()
    await page.mouse.move(padBox.x + padBox.width * 0.25, padBox.y + padBox.height * 0.25)
    await page.mouse.down()
    for (const frac of [0.35, 0.45, 0.55, 0.65, 0.8]) {
      await page.mouse.move(padBox.x + padBox.width * frac, padBox.y + padBox.height * 0.25)
    }
    await page.mouse.up()
    await page.waitForTimeout(140)
    const gazeDispatches = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(gazeDispatches.length).toBeGreaterThanOrEqual(1)
    expect(gazeDispatches.length).toBeLessThan(6)
    const lastGazeDispatch = gazeDispatches.at(-1)
    expect(lastGazeDispatch.actionId).toBe('')
    expect(lastGazeDispatch.options.lookAt.x).toBeGreaterThan(0.4)
    expect(lastGazeDispatch.options.lookAt.y).toBeGreaterThan(0.3)

    // Full playback dispatch ("在桌宠播放") includes actionId + expression + facing + lookAt + runtimeOptions
    await page.getByTestId('rig-play-live-btn').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({
      actionId: 'idle',
      options: {
        expression: 'surprised',
        facing: -1,
        lookAt: {
          x: lastGazeDispatch.options.lookAt.x,
          y: lastGazeDispatch.options.lookAt.y
        },
        runtimeOptions: {
          autonomousMicroLife: false,
          physicsEnabled: false,
          autoBlink: false
        }
      }
    })

    // Gaze reset immediately dispatches lookAt { x: 0, y: 0 }
    await page.getByTestId('rig-gaze-reset').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({ actionId: '', options: { lookAt: { x: 0, y: 0 } } })

    // Facing right toggle
    await page.getByTestId('rig-facing-right').click()
    await expect(page.getByTestId('rig-facing-right')).toHaveAttribute('aria-pressed', 'true')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({ actionId: '', options: { facing: 1 } })

    expect(pageErrors).toEqual([])
  })

  test('dispatches Wave 20 petting/dizzy/walk-preview, debugOverlay switch, parameter override sliders, resetOverrides, and pack-switch resets', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript((previewUrl) => {
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 1, expression: 'happy', durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'hiyori-studio',
          packs: [
            {
              id: 'hiyori-studio',
              displayName: 'Hiyori Studio',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/hiyori-studio',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 3,
                requiresCubismCore: true,
                coreAvailable: true,
                cubismVersion: 4,
                expressionCount: 3,
                expressions: ['normal', 'happy', 'surprised'],
                motionGroups: ['Idle', 'Wave'],
                parameterCount: 18,
                hitAreaCount: 2,
                hasPhysics: true,
                hasPose: true,
                hasDisplayInfo: true
              }
            },
            {
              id: 'mochi-live2d',
              displayName: 'Mochi Live2D',
              version: '2.0.0',
              source: 'local',
              rootPath: '/demo/packs/mochi-live2d',
              active: false,
              renderMode: 'live2d-open',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 16,
                boneCount: 14,
                ikCount: 1,
                animationCount: 2,
                requiresCubismCore: false
              }
            }
          ]
        }
      }))
    }, DEMO_PNG_DATA_URL)

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    const pettingBtn = page.getByTestId('rig-motion-petting')
    const dizzyBtn = page.getByTestId('rig-motion-dizzy')
    const walkPreviewBtn = page.getByTestId('rig-motion-walk-preview')
    const debugOverlaySwitch = page.getByTestId('rig-toggle-debug-overlay')
    const paramStudio = page.getByTestId('rig-param-studio')

    await expect(pettingBtn).toBeVisible()
    await expect(dizzyBtn).toBeVisible()
    await expect(walkPreviewBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(debugOverlaySwitch).toHaveAttribute('role', 'switch')
    await expect(debugOverlaySwitch).toHaveAttribute('aria-checked', 'false')
    await expect(paramStudio).toBeVisible()

    for (const paramId of ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamMouthOpenY', 'ParamCheek']) {
      await expect(page.getByTestId(`rig-param-slider-${paramId}`)).toHaveValue('0')
    }

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // 1. Petting, Dizzy, Walk Preview triggers
    await pettingBtn.click()
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      motionState: { petting: 1 },
      expression: 'happy',
      physicsImpulse: { x: 8, y: -4 }
    })

    await dizzyBtn.click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      motionState: { dizzy: 1 },
      physicsImpulse: { x: 26, y: -6 }
    })

    await walkPreviewBtn.click()
    await expect(walkPreviewBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(walkPreviewBtn).toHaveClass(/active/)
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      motionState: { moving: true, velocityX: 140, velocityY: 0 }
    })

    await page.getByTestId('rig-facing-left').click()
    await expect(walkPreviewBtn).toHaveAttribute('aria-pressed', 'true')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      facing: -1,
      motionState: { moving: true, velocityX: -140, velocityY: 0 }
    })

    await walkPreviewBtn.click()
    await expect(walkPreviewBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(walkPreviewBtn).not.toHaveClass(/active/)
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      motionState: { moving: false, velocityX: 0, velocityY: 0 }
    })

    // 2. Debug overlay switch + handlePlayLive inclusion
    await debugOverlaySwitch.click()
    await expect(debugOverlaySwitch).toHaveAttribute('aria-checked', 'true')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      runtimeOptions: {
        autonomousMicroLife: true,
        physicsEnabled: true,
        autoBlink: true,
        debugOverlay: true
      }
    })

    await page.getByTestId('rig-play-live-btn').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)).toMatchObject({
      actionId: 'idle',
      options: {
        runtimeOptions: {
          autonomousMicroLife: true,
          physicsEnabled: true,
          autoBlink: true,
          debugOverlay: true
        }
      }
    })

    await debugOverlaySwitch.click()
    await expect(debugOverlaySwitch).toHaveAttribute('aria-checked', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      runtimeOptions: {
        autonomousMicroLife: true,
        physicsEnabled: true,
        autoBlink: true,
        debugOverlay: false
      }
    })

    // 3. Parameter Studio sliders + trailing throttle + resetOverrides
    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })
    const sliderAngleZ = page.getByTestId('rig-param-slider-ParamAngleZ')
    const sliderCheek = page.getByTestId('rig-param-slider-ParamCheek')
    await sliderAngleZ.scrollIntoViewIfNeeded()
    await sliderAngleZ.fill('12')
    await expect(page.getByTestId('rig-param-value-ParamAngleZ')).toHaveText('12°')
    await sliderCheek.fill('0.65')
    await expect(page.getByTestId('rig-param-value-ParamCheek')).toHaveText('0.65')
    await page.waitForTimeout(140)

    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    const dispatchedParamOverrides = playbacks.reduce(
      (acc, entry) => Object.assign(acc, entry?.options?.parameterOverrides || {}),
      {}
    )
    expect(dispatchedParamOverrides).toMatchObject({ ParamAngleZ: 12, ParamCheek: 0.65 })

    // Rapid slider scrub is throttled while preserving final trailing value
    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })
    const sliderAngleX = page.getByTestId('rig-param-slider-ParamAngleX')
    for (const val of ['4', '8', '14', '18']) {
      await sliderAngleX.fill(val)
    }
    await page.waitForTimeout(140)
    const rapidParamDispatches = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(rapidParamDispatches.length).toBeGreaterThanOrEqual(1)
    expect(rapidParamDispatches.length).toBeLessThan(4)
    expect(rapidParamDispatches.at(-1)?.actionId).toBe('')
    expect(rapidParamDispatches.at(-1)?.options).toEqual({
      parameterOverrides: { ParamAngleX: 18 }
    })
    await expect(page.getByTestId('rig-param-value-ParamAngleX')).toHaveText('18°')

    await page.getByTestId('rig-param-reset').click()
    for (const paramId of ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamMouthOpenY', 'ParamCheek']) {
      await expect(page.getByTestId(`rig-param-slider-${paramId}`)).toHaveValue('0')
    }
    await expect(page.getByTestId('rig-param-value-ParamAngleX')).toHaveText('0°')
    await expect(page.getByTestId('rig-param-value-ParamAngleZ')).toHaveText('0°')
    await expect(page.getByTestId('rig-param-value-ParamCheek')).toHaveText('0.00')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      resetOverrides: true
    })

    // 4. Switching active pet pack resets walkPreviewActive, debugOverlay, and slider values
    await walkPreviewBtn.click()
    await debugOverlaySwitch.click()
    await page.getByTestId('rig-param-slider-ParamMouthOpenY').fill('0.5')
    await page.waitForTimeout(120)
    await expect(walkPreviewBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(debugOverlaySwitch).toHaveAttribute('aria-checked', 'true')

    const mochiRow = page.locator('.pet-pack-row', { hasText: 'Mochi Live2D' })
    await mochiRow.getByRole('button', { name: '启用' }).click()
    await expect(page.getByTestId('rig-action-preview-mode')).toHaveText('Live2D')
    await expect(walkPreviewBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(debugOverlaySwitch).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByTestId('rig-param-slider-ParamMouthOpenY')).toHaveValue('0')

    expect(pageErrors).toEqual([])
  })

  test('dispatches Wave 21 posture presets, overlay actions, throttled physics tuning, QA 12/12 diagnostics, and pack-switch resets', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    const qaGates12 = [
      { id: 'schema-valid', ok: true, detail: 'openpet-rig-v1 valid' },
      { id: 'mesh-integrity', ok: true, detail: '8 parts loaded' },
      { id: 'alpha-coverage', ok: true, detail: 'coverage=32.40% nan=false' },
      { id: 'motion-distinctness', ok: true, detail: 'lookDiff=4.20%' },
      { id: 'physics-stability', ok: true, detail: 'maxAngleDeg=14.80' },
      { id: 'ik-validity', ok: true, detail: '12 bones finite' },
      { id: 'hit-areas-valid', ok: true, detail: 'centerHit=true(head)' },
      { id: 'facing-mirror-symmetry', ok: true, detail: 'mirrorCov=32.40%' },
      { id: 'curve-transition-smoothness', ok: true, detail: 'maxJump=3.10' },
      { id: 'secondary-motion-response', ok: true, detail: 'peak=12.40' },
      { id: 'mesh-contour-efficiency', ok: true, detail: 'utilization=78.5% badParts=0' },
      { id: 'layered-blend-stability', ok: true, detail: 'base=walking overlay=waving diff=3.20%' }
    ]

    await page.addInitScript(({ previewUrl, qaGates }) => {
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 1, expression: 'happy', durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'hiyori-studio',
          packs: [
            {
              id: 'hiyori-studio',
              displayName: 'Hiyori Studio',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/hiyori-studio',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 3,
                requiresCubismCore: true,
                coreAvailable: true,
                cubismVersion: 4,
                expressionCount: 3,
                expressions: ['normal', 'happy', 'surprised'],
                motionGroups: ['Idle', 'Wave'],
                parameterCount: 18,
                hitAreaCount: 2,
                hasPhysics: true,
                hasPose: true,
                hasDisplayInfo: true,
                qaSummary: {
                  ok: true,
                  passedCount: 12,
                  totalCount: 12,
                  gates: qaGates
                }
              }
            },
            {
              id: 'mochi-live2d',
              displayName: 'Mochi Live2D',
              version: '2.0.0',
              source: 'local',
              rootPath: '/demo/packs/mochi-live2d',
              active: false,
              renderMode: 'live2d-open',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 16,
                boneCount: 14,
                ikCount: 1,
                animationCount: 2,
                requiresCubismCore: false
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL, qaGates: qaGates12 })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    // Initial state assertions
    await expect(page.getByTestId('rig-posture-standing')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-posture-sitting')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('rig-posture-peeking')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('rig-posture-sleeping')).toHaveAttribute('aria-pressed', 'false')

    const physicsStudio = page.getByTestId('rig-physics-studio')
    await expect(physicsStudio).toBeVisible()
    await expect(page.getByTestId('rig-physics-slider-stiffnessScale')).toHaveValue('1')
    await expect(page.getByTestId('rig-physics-slider-dampingScale')).toHaveValue('1')
    await expect(page.getByTestId('rig-physics-slider-windStrength')).toHaveValue('0')
    await expect(page.getByTestId('rig-physics-value-stiffnessScale')).toHaveText('1.0')
    await expect(page.getByTestId('rig-physics-value-dampingScale')).toHaveText('1.0')
    await expect(page.getByTestId('rig-physics-value-windStrength')).toHaveText('0.0')

    // Rig QA diagnostics strip renders QA 12/12 and toggles gate list
    const qaDiag = page.getByTestId('rig-qa-diagnostics')
    await expect(qaDiag).toBeVisible()
    await expect(qaDiag).toContainText('QA 12/12')
    await expect(page.getByTestId('rig-qa-gate-list')).toHaveCount(0)
    const qaToggle = page.getByTestId('rig-qa-toggle')
    await expect(qaToggle).toHaveAttribute('aria-expanded', 'false')
    await qaToggle.click()
    await expect(qaToggle).toHaveAttribute('aria-expanded', 'true')
    const qaGateList = page.getByTestId('rig-qa-gate-list')
    await expect(qaGateList).toBeVisible()
    await expect(qaGateList).toContainText('schema-valid')
    await expect(qaGateList).toContainText('layered-blend-stability')
    await qaToggle.click()
    await expect(page.getByTestId('rig-qa-gate-list')).toHaveCount(0)

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // 1. Posture preset segmented buttons
    for (const postureId of ['sitting', 'peeking', 'sleeping', 'standing']) {
      const btn = page.getByTestId(`rig-posture-${postureId}`)
      await btn.click()
      await expect(btn).toHaveAttribute('aria-pressed', 'true')
      const playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
      expect(playbacks.at(-1)?.actionId).toBe('')
      expect(playbacks.at(-1)?.options).toEqual({
        motionState: { posture: postureId }
      })
    }

    // 2. Overlay action controls
    await page.getByTestId('rig-overlay-wave').click()
    await expect(page.getByTestId('rig-overlay-wave')).toHaveAttribute('aria-pressed', 'true')
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      overlayAction: { actionId: 'waving', weight: 0.9, blendMode: 'override' }
    })

    await page.getByTestId('rig-overlay-nod').click()
    await expect(page.getByTestId('rig-overlay-nod')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-overlay-wave')).toHaveAttribute('aria-pressed', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      overlayAction: { actionId: 'nod', weight: 0.85, blendMode: 'additive' }
    })

    await page.getByTestId('rig-overlay-clear').click()
    await expect(page.getByTestId('rig-overlay-wave')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('rig-overlay-nod')).toHaveAttribute('aria-pressed', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      clearOverlayAction: true
    })

    // 3. Throttled Physics Tuning sliders + reset
    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })
    const stiffnessSlider = page.getByTestId('rig-physics-slider-stiffnessScale')
    await stiffnessSlider.scrollIntoViewIfNeeded()
    for (const val of ['1.2', '1.4', '1.6', '1.8']) {
      await stiffnessSlider.fill(val)
    }
    await page.waitForTimeout(140)
    const rapidPhysicsDispatches = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(rapidPhysicsDispatches.length).toBeGreaterThanOrEqual(1)
    expect(rapidPhysicsDispatches.length).toBeLessThan(4)
    expect(rapidPhysicsDispatches.at(-1)?.actionId).toBe('')
    expect(rapidPhysicsDispatches.at(-1)?.options).toEqual({
      physicsTuning: { stiffnessScale: 1.8 }
    })
    await expect(page.getByTestId('rig-physics-value-stiffnessScale')).toHaveText('1.8')

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })
    await page.getByTestId('rig-physics-slider-dampingScale').fill('0.7')
    await page.waitForTimeout(120)
    await expect(page.getByTestId('rig-physics-value-dampingScale')).toHaveText('0.7')
    await page.getByTestId('rig-physics-slider-windStrength').fill('-0.8')
    await page.waitForTimeout(120)
    await expect(page.getByTestId('rig-physics-value-windStrength')).toHaveText('-0.8')

    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    const mergedPhysics = playbacks.reduce(
      (acc, entry) => Object.assign(acc, entry?.options?.physicsTuning || {}),
      {}
    )
    expect(mergedPhysics).toMatchObject({ dampingScale: 0.7, windStrength: -0.8 })

    await page.getByTestId('rig-physics-reset').click()
    await expect(page.getByTestId('rig-physics-slider-stiffnessScale')).toHaveValue('1')
    await expect(page.getByTestId('rig-physics-slider-dampingScale')).toHaveValue('1')
    await expect(page.getByTestId('rig-physics-slider-windStrength')).toHaveValue('0')
    await expect(page.getByTestId('rig-physics-value-stiffnessScale')).toHaveText('1.0')
    await expect(page.getByTestId('rig-physics-value-dampingScale')).toHaveText('1.0')
    await expect(page.getByTestId('rig-physics-value-windStrength')).toHaveText('0.0')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      physicsTuning: { reset: true }
    })

    // 4. Switching active pack resets posture, overlay, physics sliders, and hides absent qaSummary
    await page.getByTestId('rig-posture-sitting').click()
    await page.getByTestId('rig-overlay-wave').click()
    await stiffnessSlider.fill('1.5')
    await page.waitForTimeout(120)
    await qaToggle.click()
    await expect(page.getByTestId('rig-qa-gate-list')).toBeVisible()

    const mochiRow = page.locator('.pet-pack-row', { hasText: 'Mochi Live2D' })
    await mochiRow.getByRole('button', { name: '启用' }).click()
    await expect(page.getByTestId('rig-action-preview-mode')).toHaveText('Live2D')
    await expect(page.getByTestId('rig-posture-standing')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-overlay-wave')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('rig-physics-slider-stiffnessScale')).toHaveValue('1')
    await expect(page.getByTestId('rig-qa-diagnostics')).toHaveCount(0)

    expect(pageErrors).toEqual([])
  })

  test('Wave 22: lookAtEnabled switch, 4 corner gaze buttons, and lip-sync viseme studio dispatch accurately without affecting 4-key runtimeOptions', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 0, expression: 'happy', durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'hiyori-wave22',
          packs: [
            {
              id: 'hiyori-wave22',
              displayName: 'Hiyori Wave 22',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/hiyori-wave22',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                expressions: ['normal', 'happy'],
                motionGroups: ['Idle', 'Wave']
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-action-preview')).toBeVisible()

    // Clear recorded playbacks
    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // 1. Independent lookAtEnabled toggle
    const lookAtToggle = page.getByTestId('rig-toggle-look-at')
    await expect(lookAtToggle).toHaveAttribute('aria-checked', 'true')
    await lookAtToggle.click()
    await expect(lookAtToggle).toHaveAttribute('aria-checked', 'false')
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.actionId).toBe('')
    expect(playbacks.at(-1)?.options).toEqual({
      runtimeOptions: { lookAtEnabled: false }
    })

    // 2. 4 diagonal gaze corner buttons
    const corners = [
      ['tl', { x: -1, y: 1 }],
      ['tr', { x: 1, y: 1 }],
      ['bl', { x: -1, y: -1 }],
      ['br', { x: 1, y: -1 }]
    ]
    for (const [id, vec] of corners) {
      await page.getByTestId(`rig-gaze-corner-${id}`).click()
      playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
      expect(playbacks.at(-1)?.actionId).toBe('')
      expect(playbacks.at(-1)?.options).toEqual({ lookAt: vec })
    }

    // 3. Lip-sync & viseme studio
    const lipStudio = page.getByTestId('rig-lipsync-studio')
    await expect(lipStudio).toBeVisible()
    await page.getByTestId('rig-viseme-i').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({
      speechTest: { vowel: 'i', level: 0.9, durationMs: 900 }
    })

    await page.getByTestId('rig-speech-sample-btn').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options?.speechTest?.text).toBe('你好呀！今天也要元气满满哦～')

    // 4. Existing 4-key runtimeOptions switch remains strictly 4 keys
    await page.getByTestId('rig-toggle-debug-overlay').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(Object.keys(playbacks.at(-1)?.options?.runtimeOptions || {}).sort()).toEqual([
      'autoBlink',
      'autonomousMicroLife',
      'debugOverlay',
      'physicsEnabled'
    ])

    // 5. Clicking "在桌宠播放" preserves lookAtEnabled: false when toggled off
    await page.getByTestId('rig-play-live-btn').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options?.runtimeOptions?.lookAtEnabled).toBe(false)

    expect(pageErrors).toEqual([])
  })

  test('Wave 23: camera framing studio, expression intensity, pose groups, hit-area test, custom params, and pack-switch reset', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 0, expression: 'smile', durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'wave23-hero-pack',
          packs: [
            {
              id: 'wave23-hero-pack',
              displayName: 'Wave23 Hero',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave23-hero-pack',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 2,
                requiresCubismCore: true,
                coreAvailable: true,
                expressionCount: 2,
                expressions: ['normal', 'smile'],
                motionGroups: ['Idle', 'TapHead'],
                parameterCount: 6,
                hitAreaCount: 2,
                hasPhysics: true,
                hasPose: true,
                hasDisplayInfo: true,
                cubismVersion: 4,
                poseGroups: [
                  {
                    id: 'pose-group-0',
                    label: 'Arms',
                    partIds: ['PartArmA', 'PartArmB'],
                    partLabels: { PartArmA: 'Arm A', PartArmB: 'Arm B' }
                  }
                ],
                hitAreas: [
                  { id: 'Head', label: 'Head' },
                  { id: 'Body', label: 'Body' }
                ],
                parameters: [
                  { id: 'ParamAngleX', label: 'Head Yaw', min: -30, default: 0, max: 30 },
                  { id: 'ParamHairWave', label: 'Hair Wave', min: -1, default: 0, max: 1 }
                ]
              }
            },
            {
              id: 'mochi-clean-pack',
              displayName: 'Mochi Clean',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/mochi-clean-pack',
              active: false,
              renderMode: 'live2d-open',
              actionCount: 1,
              defaultAction: 'idle',
              clickAction: 'idle',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 4,
                ikCount: 0,
                expressions: ['normal'],
                animationCount: 1
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-camera-studio')).toBeVisible()
    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // 1. Camera zoom / offset / reset
    await page.getByTestId('rig-camera-slider-zoom').fill('1.45')
    await page.waitForTimeout(120)
    await expect(page.getByTestId('rig-camera-value-zoom')).toHaveText('1.45x')
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ camera: { zoom: 1.45 } })

    await page.getByTestId('rig-camera-slider-offsetX').fill('0.25')
    await page.waitForTimeout(120)
    await expect(page.getByTestId('rig-camera-value-offsetX')).toHaveText('0.25')
    await page.getByTestId('rig-camera-reset').click()
    await expect(page.getByTestId('rig-camera-value-zoom')).toHaveText('1.00x')
    await expect(page.getByTestId('rig-camera-value-offsetX')).toHaveText('0.00')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ camera: { reset: true } })

    // 2. Expression intensity slider
    await page.getByTestId('rig-expression-intensity-slider').fill('0.55')
    await page.waitForTimeout(120)
    await expect(page.getByTestId('rig-expression-intensity-value')).toHaveText('55%')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ expressionIntensity: 0.55 })

    // 3. Pose group switching
    await expect(page.getByTestId('rig-pose-groups')).toBeVisible()
    await page.getByTestId('rig-pose-part-PartArmB').click()
    await expect(page.getByTestId('rig-pose-part-PartArmB')).toHaveAttribute('aria-pressed', 'true')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({
      posePart: { groupId: 'pose-group-0', partId: 'PartArmB' }
    })

    // 4. Hit area trigger button
    await expect(page.getByTestId('rig-hitarea-studio')).toBeVisible()
    await page.getByTestId('rig-hitarea-btn-Head').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ hitAreaTest: 'Head' })

    // 5. Custom pack parameter override & reset
    await expect(page.getByTestId('rig-custom-params')).toBeVisible()
    await page.getByTestId('rig-custom-param-slider-ParamHairWave').fill('0.75')
    await page.waitForTimeout(120)
    await expect(page.getByTestId('rig-custom-param-value-ParamHairWave')).toHaveText('0.75')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ parameterOverrides: { ParamHairWave: 0.75 } })

    await page.getByTestId('rig-param-reset').click()
    await expect(page.getByTestId('rig-custom-param-value-ParamHairWave')).toHaveText('0.00')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ resetOverrides: true })

    // 6. Pack-switch resets camera, expression intensity, pose groups, hit areas, and custom params
    await page.getByTestId('rig-camera-slider-zoom').fill('1.6')
    await page.getByTestId('rig-expression-intensity-slider').fill('0.4')
    const cleanRow = page.locator('.pet-pack-row', { hasText: 'Mochi Clean' })
    await cleanRow.getByRole('button', { name: '启用' }).click()
    await expect(page.getByTestId('rig-camera-value-zoom')).toHaveText('1.00x')
    await expect(page.getByTestId('rig-expression-intensity-value')).toHaveText('100%')
    await expect(page.getByTestId('rig-pose-groups')).toHaveCount(0)
    await expect(page.getByTestId('rig-hitarea-studio')).toHaveCount(0)
    await expect(page.getByTestId('rig-custom-params')).toHaveCount(0)

    expect(pageErrors).toEqual([])
  })

  test('Wave 24: autoFrame buttons, per-pack default preset save/reload hydration/clear', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 0, expression: 'smile', durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'wave24-hero-pack',
          packs: [
            {
              id: 'wave24-hero-pack',
              displayName: 'Wave24 Hero',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave24-hero-pack',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 2,
                requiresCubismCore: true,
                coreAvailable: true,
                expressionCount: 2,
                expressions: ['normal', 'smile'],
                motionGroups: ['Idle', 'Wave']
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-camera-studio')).toBeVisible()
    await expect(page.getByTestId('rig-preset-bar')).toBeVisible()

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // 1. Auto-frame full & portrait buttons dispatch camera.autoFrame
    await page.getByTestId('rig-camera-auto-full').click()
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ camera: { autoFrame: 'full' } })

    await page.getByTestId('rig-camera-auto-portrait').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ camera: { autoFrame: 'portrait' } })

    // 2. Customize camera & facing, save preset, verify saved badge
    await page.getByTestId('rig-camera-slider-zoom').fill('1.35')
    await page.getByTestId('rig-facing-left').click()
    await page.getByTestId('rig-save-preset-btn').click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toBeVisible()

    // 3. Reload persists preset from sessionStorage and hydrates UI cleanly
    await page.reload()
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toBeVisible()
    await expect(page.getByTestId('rig-camera-value-zoom')).toHaveText('1.35x')
    await expect(page.getByTestId('rig-facing-left')).toHaveAttribute('aria-pressed', 'true')

    // 4. Clear preset removes saved badge
    await page.getByTestId('rig-clear-preset-btn').click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toHaveCount(0)

    expect(pageErrors).toEqual([])
  })

  test('Wave 25: UserData capability chip, soundEnabled switch (preserving Wave 20 4-key payload), and motionPriority force/queued dispatch', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 0, durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'wave25-hero-pack',
          packs: [
            {
              id: 'wave25-hero-pack',
              displayName: 'Wave25 Hero',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave25-hero-pack',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 2,
                requiresCubismCore: true,
                coreAvailable: true,
                hasUserData: true,
                userDataCount: 3
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    // 1. UserData capability chip rendered
    await expect(page.getByTestId('rig-action-preview-capabilities')).toContainText('UserData 3')

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // 2. Default 'force' omits priority/queueIfBusy and keeps 4-key runtimeOptions payload
    await expect(page.getByTestId('rig-motion-priority-force')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('rig-play-live-btn').click()
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options?.priority).toBeUndefined()
    expect(playbacks.at(-1)?.options?.queueIfBusy).toBeUndefined()
    expect(Object.keys(playbacks.at(-1)?.options?.runtimeOptions || {}).sort()).toEqual([
      'autoBlink',
      'autonomousMicroLife',
      'debugOverlay',
      'physicsEnabled'
    ])

    // 3. Switching to 'queued' sends priority=2, queueIfBusy=true
    await page.getByTestId('rig-motion-priority-queued').click()
    await expect(page.getByTestId('rig-motion-priority-queued')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('rig-play-live-btn').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options?.priority).toBe(2)
    expect(playbacks.at(-1)?.options?.queueIfBusy).toBe(true)

    // 4. Toggling soundEnabled dispatches runtimeOptions.soundEnabled=false and preserves it on play
    await page.getByTestId('rig-toggle-sound-enabled').click()
    await expect(page.getByTestId('rig-toggle-sound-enabled')).toHaveAttribute('aria-checked', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ runtimeOptions: { soundEnabled: false } })
    await page.getByTestId('rig-play-live-btn').click()
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options?.runtimeOptions?.soundEnabled).toBe(false)

    expect(pageErrors).toEqual([])
  })

  test('Wave 26: Skins N chip, clickable motionGroup pills, skin selector, soundVolume slider, collapsible part opacity studio & preset round-trip', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 0, durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'wave26-studio-pack',
          packs: [
            {
              id: 'wave26-studio-pack',
              displayName: 'Wave26 Studio',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave26-studio-pack',
              active: true,
              renderMode: 'skeleton-spine',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 4,
                ikCount: 1,
                animationCount: 2,
                requiresCubismCore: false,
                motionGroups: ['Idle', 'Wave', 'TapBody'],
                skins: ['default', 'royal'],
                parts: [
                  { id: 'PartHead', label: '头部' },
                  { id: 'PartCoat', label: '外套' }
                ]
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    await expect(page.getByTestId('rig-action-preview-capabilities')).toContainText('Skins 2')

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // Clickable motion group pill dispatches { motionGroup }
    await page.getByTestId('rig-motion-group-TapBody').click()
    await expect(page.getByTestId('rig-motion-group-TapBody')).toHaveAttribute('aria-pressed', 'true')
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ motionGroup: 'TapBody' })

    // Skin selector dispatches { skin }
    await expect(page.getByTestId('rig-skin-selector')).toBeVisible()
    await page.getByTestId('rig-skin-btn-royal').click()
    await expect(page.getByTestId('rig-skin-btn-royal')).toHaveAttribute('aria-pressed', 'true')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ skin: 'royal' })

    // Sound volume slider updates label and dispatches { soundVolume }
    await page.getByTestId('rig-sound-volume-slider').fill('0.5')
    await page.getByTestId('rig-sound-volume-slider').dispatchEvent('input')
    await expect(page.getByTestId('rig-sound-volume-value')).toHaveText('50%')
    await page.waitForTimeout(120)
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.some((p) => p?.options?.soundVolume === 0.5)).toBe(true)

    // Part opacity studio starts collapsed, expands, adjusts, saves preset, reloads, and resets
    await expect(page.getByTestId('rig-part-opacity-toggle')).toHaveAttribute('aria-expanded', 'false')
    await page.getByTestId('rig-part-opacity-toggle').click()
    await expect(page.getByTestId('rig-part-opacity-toggle')).toHaveAttribute('aria-expanded', 'true')
    await page.getByTestId('rig-part-opacity-slider-PartCoat').fill('0.35')
    await page.getByTestId('rig-part-opacity-slider-PartCoat').dispatchEvent('input')
    await expect(page.getByTestId('rig-part-opacity-value-PartCoat')).toHaveText('35%')
    await page.waitForTimeout(120)
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.some((p) => p?.options?.partOpacityOverrides?.PartCoat === 0.35)).toBe(true)

    await page.getByTestId('rig-save-preset-btn').click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toBeVisible()

    // Reset opacities dispatches { resetPartOpacities: true }
    await page.getByTestId('rig-part-opacity-reset').click()
    await expect(page.getByTestId('rig-part-opacity-value-PartCoat')).toHaveText('100%')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ resetPartOpacities: true })

    // Reload hydrates saved skin, soundVolume & partOpacityOverrides
    await page.reload()
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-skin-btn-royal')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-sound-volume-value')).toHaveText('50%')
    await page.getByTestId('rig-part-opacity-toggle').click()
    await expect(page.getByTestId('rig-part-opacity-value-PartCoat')).toHaveText('35%')

    expect(pageErrors).toEqual([])
  })

  test('Wave 27: playback transport pause/resume, replay, speed presets, timeScale slider & preset reload hydration', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 0, durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'wave27-transport-pack',
          packs: [
            {
              id: 'wave27-transport-pack',
              displayName: 'Wave27 Transport',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave27-transport-pack',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 1,
                boneCount: 0,
                ikCount: 0,
                animationCount: 2,
                requiresCubismCore: true,
                coreAvailable: true
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-playback-transport')).toBeVisible()

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // Pause / Resume
    await page.getByTestId('rig-playback-pause-btn').click()
    await expect(page.getByTestId('rig-playback-pause-btn')).toHaveAttribute('aria-pressed', 'true')
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ paused: true })

    // Replay resets paused=false and sends seekMotionMs=0
    await page.getByTestId('rig-playback-replay-btn').click()
    await expect(page.getByTestId('rig-playback-pause-btn')).toHaveAttribute('aria-pressed', 'false')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ seekMotionMs: 0, paused: false })

    // Speed preset 1.5x
    await page.getByTestId('rig-speed-preset-1.5').click()
    await expect(page.getByTestId('rig-speed-preset-1.5')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-time-scale-value')).toHaveText('1.50x')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ timeScale: 1.5 })

    // Fine-grain slider -> 0.75x + preset save & reload hydration
    await page.getByTestId('rig-time-scale-slider').fill('0.75')
    await page.getByTestId('rig-time-scale-slider').dispatchEvent('input')
    await expect(page.getByTestId('rig-time-scale-value')).toHaveText('0.75x')
    await page.waitForTimeout(120)
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.some((p) => p?.options?.timeScale === 0.75)).toBe(true)

    await page.getByTestId('rig-save-preset-btn').click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toBeVisible()
    await page.reload()
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-time-scale-value')).toHaveText('0.75x')

    expect(pageErrors).toEqual([])
  })

  test('Wave 28: timeline scrubber, stage tint lighting presets/sliders/reset & preset reload hydration', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, motionGroup: 'Wave', motionIndex: 0, durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'wave28-tint-pack',
          packs: [
            {
              id: 'wave28-tint-pack',
              displayName: 'Wave28 Tint',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave28-tint-pack',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 1,
                boneCount: 0,
                ikCount: 0,
                animationCount: 2,
                requiresCubismCore: true,
                coreAvailable: true
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-timeline-scrubber')).toBeVisible()
    await expect(page.getByTestId('rig-tint-studio')).toBeVisible()
    await expect(page.getByTestId('rig-timeline-value')).toHaveText('0ms / 1000ms')

    await page.evaluate(() => {
      window.__openpetDemoActionPlaybacks = []
    })

    // Timeline scrub -> 600ms, replay resets to 0ms
    await page.getByTestId('rig-timeline-slider').fill('600')
    await page.getByTestId('rig-timeline-slider').dispatchEvent('input')
    await expect(page.getByTestId('rig-timeline-value')).toHaveText('600ms / 1000ms')
    await page.waitForTimeout(120)
    let playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.some((p) => p?.options?.seekMotionMs === 600)).toBe(true)

    await page.getByTestId('rig-playback-replay-btn').click()
    await expect(page.getByTestId('rig-timeline-value')).toHaveText('0ms / 1000ms')

    // Lighting preset warm
    await page.getByTestId('rig-tint-preset-warm').click()
    await expect(page.getByTestId('rig-tint-preset-warm')).toHaveAttribute('aria-pressed', 'true')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({
      stageTint: { opacity: 1, multiplyColor: [1, 0.92, 0.82], screenColor: [0.04, 0.02, 0] }
    })

    // Global opacity & screen lift sliders
    await page.getByTestId('rig-tint-opacity-slider').fill('0.65')
    await page.getByTestId('rig-tint-opacity-slider').dispatchEvent('input')
    await expect(page.getByTestId('rig-tint-opacity-value')).toHaveText('65%')
    await page.waitForTimeout(120)
    await page.getByTestId('rig-tint-screen-slider').fill('0.2')
    await page.getByTestId('rig-tint-screen-slider').dispatchEvent('input')
    await expect(page.getByTestId('rig-tint-screen-value')).toHaveText('20%')
    await page.waitForTimeout(120)
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.some((p) => p?.options?.stageTint?.opacity === 0.65)).toBe(true)
    expect(playbacks.some((p) => Array.isArray(p?.options?.stageTint?.screenColor) && p.options.stageTint.screenColor[0] === 0.2)).toBe(true)

    // Save preset, reset tint, reload & confirm hydrated
    await page.getByTestId('rig-save-preset-btn').click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toBeVisible()

    await page.getByTestId('rig-tint-reset').click()
    await expect(page.getByTestId('rig-tint-opacity-value')).toHaveText('100%')
    await expect(page.getByTestId('rig-tint-screen-value')).toHaveText('0%')
    playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ stageTint: { reset: true } })

    await page.reload()
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-tint-opacity-value')).toHaveText('65%')
    await expect(page.getByTestId('rig-tint-screen-value')).toHaveText('20%')

    expect(pageErrors).toEqual([])
  })

  test('Wave 30: mix-and-match multi-skin toggle combines skins, dispatches { skins }, and persists via preset save/reload', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))
    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true },
            { id: 'wave', label: 'Wave', kind: 'greeting', loop: false, durationMs: 1000 }
          ]
        },
        petPacks: {
          activePackId: 'wave30-multiskin',
          packs: [
            {
              id: 'wave30-multiskin',
              displayName: 'Wave30 MixSkin',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave30-multiskin',
              active: true,
              renderMode: 'skeleton-spine',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 6,
                boneCount: 4,
                ikCount: 1,
                animationCount: 2,
                requiresCubismCore: false,
                skins: ['default', 'starlight', 'acc/star-brooch']
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-skin-selector')).toBeVisible()
    const mixToggle = page.getByTestId('rig-skin-mix-toggle')
    await expect(mixToggle).toHaveText('单选')
    await mixToggle.click()
    await expect(mixToggle).toHaveText('混搭')

    await page.evaluate(() => { window.__openpetDemoActionPlaybacks = [] })
    await page.getByTestId('rig-skin-btn-starlight').click()
    await page.getByTestId('rig-skin-btn-acc/star-brooch').click()

    const playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ skins: ['default', 'starlight', 'acc/star-brooch'] })

    await page.getByTestId('rig-save-preset-btn').click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toBeVisible()

    await page.reload()
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-skin-mix-toggle')).toHaveText('混搭')
    await expect(page.getByTestId('rig-skin-btn-starlight')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('rig-skin-btn-acc/star-brooch')).toHaveAttribute('aria-pressed', 'true')
    expect(pageErrors).toEqual([])
  })

  test('Wave 31: stacked overlayExpressions toggle persists across reload and preset JSON export/import handles valid & invalid JSON', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))
    await page.addInitScript(({ previewUrl }) => {
      const storageKey = 'openpet.controlCenter.demoState'
      const existing = window.sessionStorage.getItem(storageKey)
      if (existing) return
      window.sessionStorage.setItem(storageKey, JSON.stringify({
        settings: {
          scale: 1,
          walkSpeed: 100,
          walkDuration: 5000,
          bubbleDuration: 3000,
          menuPosition: 'auto',
          autoStart: false,
          selectedCursorId: 'system-default',
          customCursor: { enabled: false, assetPath: '', assetUrl: '', fileName: '', width: 32, height: 32, hotspotX: 0, hotspotY: 0 },
          customCursors: [],
          hiddenCursorIds: [],
          customCursorScope: 'openpet',
          systemCursorStatus: { supported: false, platform: 'win32', active: false, helperPid: 0 },
          grounded: true,
          home: { enabled: false, radius: 'medium', hasAnchor: false },
          petBubbleChat: { enabled: true, autoPopup: true, autoHide: true, pinOnInteraction: true },
          companion: {
            enabled: false,
            focusedSessionKey: '',
            noticeCooldownMs: { completed: 0, waiting: 0, failed: 0 },
            quietHours: { enabled: false, start: '23:00', end: '08:00' },
            voice: { enabled: false, language: 'zh-CN', volume: 0.8 },
            idleMotion: { enabled: false, intensity: 0.5 }
          },
          live2d: { enabled: true, packPresets: {} }
        },
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'wave',
          actions: [
            { id: 'idle', label: 'Idle', kind: 'idle', loop: true, durationMs: 1000, frameCount: 1, expression: 'happy' },
            { id: 'wave', label: 'Wave', kind: 'custom', loop: false, durationMs: 900, frameCount: 1 }
          ]
        },
        petPacks: {
          activePackId: 'wave31-exprstack',
          packs: [
            {
              id: 'wave31-exprstack',
              displayName: 'Wave31 ExprStack',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave31-exprstack',
              active: true,
              renderMode: 'live2d-open',
              actionCount: 2,
              defaultAction: 'idle',
              clickAction: 'wave',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 8,
                boneCount: 6,
                ikCount: 0,
                animationCount: 2,
                requiresCubismCore: false,
                expressions: ['happy', 'blush', 'wink']
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    const mixToggle = page.getByTestId('rig-expression-mix-toggle')
    await expect(mixToggle).toHaveText('单选')
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('happy')

    // Switch to stacking mode and add 'blush'
    await mixToggle.click()
    await expect(mixToggle).toHaveText('叠加')
    await page.evaluate(() => { window.__openpetDemoActionPlaybacks = [] })
    await page.getByTestId('rig-expression-btn-blush').click()
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('happy +1')
    const playbacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(playbacks.at(-1)?.options).toEqual({ overlayExpressions: ['blush'] })

    // Save preset, reload, verify hydration
    await page.getByTestId('rig-save-preset-btn').click()
    await expect(page.getByTestId('rig-preset-saved-badge')).toBeVisible()
    await page.reload()
    await page.getByRole('button', { name: 'Actions', exact: true }).click()
    await expect(page.getByTestId('rig-expression-mix-toggle')).toHaveText('叠加')
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('happy +1')

    // Export preset JSON
    await page.getByTestId('rig-preset-export-btn').click()
    await expect(page.getByTestId('rig-preset-json-panel')).toBeVisible()
    const exportedRaw = await page.getByTestId('rig-preset-json-input').inputValue()
    const exportedObj = JSON.parse(exportedRaw)
    expect(exportedObj.overlayExpressions).toEqual(['blush'])

    // Invalid JSON displays inline error without crashing
    await page.getByTestId('rig-preset-json-input').fill('{broken')
    await page.getByTestId('rig-preset-import-apply-btn').click()
    await expect(page.getByTestId('rig-preset-json-error')).toBeVisible()

    // Valid modified JSON applies cleanly and dispatches live playback options
    await page.evaluate(() => { window.__openpetDemoActionPlaybacks = [] })
    await page.getByTestId('rig-preset-json-input').fill(JSON.stringify({
      expression: 'happy',
      overlayExpressions: ['blush', 'wink'],
      timeScale: 1.5
    }))
    await page.getByTestId('rig-preset-import-apply-btn').click()
    await expect(page.getByTestId('rig-preset-json-error')).toHaveCount(0)
    await expect(page.getByTestId('rig-selected-expression')).toHaveText('happy +2')
    const importPlaybacks = await page.evaluate(() => window.__openpetDemoActionPlaybacks.slice())
    expect(importPlaybacks.at(-1)?.options?.overlayExpressions).toEqual(['blush', 'wink'])
    expect(importPlaybacks.at(-1)?.options?.timeScale).toBe(1.5)
    expect(pageErrors).toEqual([])
  })

  test('Wave 32: skin category tabs/search, extended parameter filter, part opacity filter, and pack-switch reset', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'idle',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [{ id: 'idle', label: 'Idle', kind: 'idle', loop: true }]
        },
        petPacks: {
          activePackId: 'wave32-pack',
          packs: [
            {
              id: 'wave32-pack',
              displayName: 'Wave32 Filter Hero',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave32-pack',
              active: true,
              renderMode: 'skeleton-spine',
              actionCount: 1,
              defaultAction: 'idle',
              clickAction: 'idle',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 7,
                boneCount: 8,
                ikCount: 2,
                animationCount: 1,
                requiresCubismCore: false,
                expressions: ['normal'],
                skins: [
                  'full-skins/boy',
                  'full-skins/girl',
                  'hair/pink',
                  'hair/blue',
                  'clothes/dress-green',
                  'accessories/hat',
                  'accessories/bag'
                ],
                parameters: [
                  { id: 'ParamExtraA', label: 'Aura Glow', min: 0, default: 0, max: 1 },
                  { id: 'ParamExtraB', label: 'Cape Sway', min: -1, default: 0, max: 1 },
                  { id: 'ParamExtraC', label: 'Ear Tilt', min: -1, default: 0, max: 1 },
                  { id: 'ParamExtraD', label: 'Tail Curl', min: 0, default: 0, max: 1 },
                  { id: 'ParamExtraE', label: 'Wing Fold', min: 0, default: 0, max: 1 }
                ],
                parts: [
                  { id: 'part_head', label: 'Head' },
                  { id: 'part_torso', label: 'Torso' },
                  { id: 'part_cape', label: 'Cape' },
                  { id: 'part_scarf', label: 'Scarf' },
                  { id: 'part_arm_l', label: 'Arm L' },
                  { id: 'part_arm_r', label: 'Arm R' },
                  { id: 'part_hat', label: 'Hat' }
                ]
              }
            },
            {
              id: 'wave32-other',
              displayName: 'Wave32 Other',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave32-other',
              active: false,
              renderMode: 'live2d-open',
              actionCount: 1,
              defaultAction: 'idle',
              clickAction: 'idle',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 2,
                ikCount: 0,
                animationCount: 1,
                requiresCubismCore: false,
                expressions: ['normal']
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    // Skin category tabs + search
    await expect(page.getByTestId('rig-skin-filter-bar')).toBeVisible()
    await page.getByTestId('rig-skin-cat-hair').click()
    await expect(page.getByTestId('rig-skin-btn-hair/pink')).toBeVisible()
    await expect(page.getByTestId('rig-skin-btn-hair/blue')).toBeVisible()
    await expect(page.getByTestId('rig-skin-btn-full-skins/boy')).toHaveCount(0)

    await page.getByTestId('rig-skin-search-input').fill('pink')
    await expect(page.getByTestId('rig-skin-btn-hair/pink')).toBeVisible()
    await expect(page.getByTestId('rig-skin-btn-hair/blue')).toHaveCount(0)

    await page.getByTestId('rig-skin-search-input').fill('zzzz')
    await expect(page.getByTestId('rig-skin-filter-empty')).toBeVisible()

    // Extended parameter filter
    await expect(page.getByTestId('rig-custom-param-search')).toBeVisible()
    await page.getByTestId('rig-custom-param-search').fill('wing')
    await expect(page.getByTestId('rig-custom-param-slider-ParamExtraE')).toBeVisible()
    await expect(page.getByTestId('rig-custom-param-slider-ParamExtraA')).toHaveCount(0)

    // Part opacity filter
    await page.getByTestId('rig-part-opacity-toggle').click()
    await expect(page.getByTestId('rig-part-opacity-search')).toBeVisible()
    await page.getByTestId('rig-part-opacity-search').fill('scarf')
    await expect(page.getByTestId('rig-part-opacity-slider-part_scarf')).toBeVisible()
    await expect(page.getByTestId('rig-part-opacity-slider-part_head')).toHaveCount(0)

    // Switch pack resets filters cleanly
    const otherRow = page.locator('.pet-pack-row', { hasText: 'Wave32 Other' })
    await otherRow.getByRole('button', { name: '启用' }).click()
    await expect(page.getByTestId('rig-skin-filter-bar')).toHaveCount(0)
    await expect(page.getByTestId('rig-custom-param-search')).toHaveCount(0)
    expect(pageErrors).toEqual([])
  })

  test('Wave 33: CDI3 parameter group tabs combine with search filter and reset on pack switch', async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.addInitScript(({ previewUrl }) => {
      const existing = window.sessionStorage.getItem('openpet.controlCenter.demoState')
      if (existing) return
      window.sessionStorage.setItem('openpet.controlCenter.demoState', JSON.stringify({
        actionsConfig: {
          defaultAction: 'idle',
          clickAction: 'idle',
          triggerProposalInbox: [],
          triggerRules: [],
          actions: [{ id: 'idle', label: 'Idle', kind: 'idle', loop: true }]
        },
        petPacks: {
          activePackId: 'wave33-pack',
          packs: [
            {
              id: 'wave33-pack',
              displayName: 'Wave33 CDI3 Hero',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave33-pack',
              active: true,
              renderMode: 'live2d-cubism',
              actionCount: 1,
              defaultAction: 'idle',
              clickAction: 'idle',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 0,
                ikCount: 0,
                animationCount: 1,
                requiresCubismCore: true,
                coreAvailable: true,
                hasDisplayInfo: true,
                expressions: ['normal'],
                parameters: [
                  { id: 'ParamFaceGlow', label: 'Face Glow', groupId: 'grp_face', groupLabel: 'Face', min: 0, default: 0, max: 1 },
                  { id: 'ParamFaceBlush', label: 'Face Blush', groupId: 'grp_face', groupLabel: 'Face', min: 0, default: 0, max: 1 },
                  { id: 'ParamHairWave', label: 'Hair Wave', groupId: 'grp_hair', groupLabel: 'Hair', min: -1, default: 0, max: 1 },
                  { id: 'ParamHairLift', label: 'Hair Lift', groupId: 'grp_hair', groupLabel: 'Hair', min: -1, default: 0, max: 1 },
                  { id: 'ParamFxAura', label: 'FX Aura', groupId: 'grp_fx', groupLabel: 'FX', min: 0, default: 0, max: 1 }
                ]
              }
            },
            {
              id: 'wave33-other',
              displayName: 'Wave33 Other',
              version: '1.0.0',
              source: 'local',
              rootPath: '/demo/packs/wave33-other',
              active: false,
              renderMode: 'live2d-open',
              actionCount: 1,
              defaultAction: 'idle',
              clickAction: 'idle',
              previewSprite: previewUrl,
              previewAction: null,
              rigSummary: {
                partCount: 2,
                boneCount: 2,
                ikCount: 0,
                animationCount: 1,
                requiresCubismCore: false,
                expressions: ['normal']
              }
            }
          ]
        }
      }))
    }, { previewUrl: DEMO_PNG_DATA_URL })

    await page.goto('/')
    await page.getByRole('button', { name: 'Actions', exact: true }).click()

    await expect(page.getByTestId('rig-custom-param-group-bar')).toBeVisible()
    await page.getByTestId('rig-custom-param-group-grp_hair').click()
    await expect(page.getByTestId('rig-custom-param-slider-ParamHairWave')).toBeVisible()
    await expect(page.getByTestId('rig-custom-param-slider-ParamHairLift')).toBeVisible()
    await expect(page.getByTestId('rig-custom-param-slider-ParamFaceGlow')).toHaveCount(0)

    await page.getByTestId('rig-custom-param-search').fill('lift')
    await expect(page.getByTestId('rig-custom-param-slider-ParamHairLift')).toBeVisible()
    await expect(page.getByTestId('rig-custom-param-slider-ParamHairWave')).toHaveCount(0)

    await page.getByTestId('rig-custom-param-search').fill('aura')
    await expect(page.getByTestId('rig-custom-param-filter-empty')).toBeVisible()

    await page.getByTestId('rig-custom-param-group-all').click()
    await expect(page.getByTestId('rig-custom-param-slider-ParamFxAura')).toBeVisible()

    const otherRow = page.locator('.pet-pack-row', { hasText: 'Wave33 Other' })
    await otherRow.getByRole('button', { name: '启用' }).click()
    await expect(page.getByTestId('rig-custom-param-group-bar')).toHaveCount(0)
    expect(pageErrors).toEqual([])
  })
})
