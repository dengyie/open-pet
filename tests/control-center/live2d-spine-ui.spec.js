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
})
