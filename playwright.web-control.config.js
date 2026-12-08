const { defineConfig, devices } = require('@playwright/test')

const webControlPort = Number(process.env.OPENPET_WEB_CONTROL_PORT || 4174)
const webControlBaseURL = `http://127.0.0.1:${webControlPort}`
const reuseExistingWebControlServer = process.env.OPENPET_WEB_CONTROL_REUSE_SERVER === '1'

module.exports = defineConfig({
  testDir: './tests/web-control',
  testMatch: /.*\.spec\.[jt]s/,
  workers: process.platform === 'win32' ? 2 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 5_000
  },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: webControlBaseURL,
    trace: 'on-first-retry'
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ],
  webServer: {
    command: `npm run dev:web-control -- --port ${webControlPort} --strictPort`,
    url: webControlBaseURL,
    reuseExistingServer: !process.env.CI && reuseExistingWebControlServer,
    timeout: 30_000
  }
})
