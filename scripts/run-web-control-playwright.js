#!/usr/bin/env node

const net = require('node:net')
const os = require('node:os')
const { spawn } = require('node:child_process')
const {
  chromiumRevision,
  resolveBrowserRoot,
  resolveDefaultCacheDirectories
} = require('./run-full-node-tests')

const DEFAULT_HOST = '127.0.0.1'
const findAvailablePort = async (host = DEFAULT_HOST) => new Promise((resolve, reject) => {
  const server = net.createServer()

  server.once('error', reject)
  server.once('listening', () => {
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    server.close((error) => {
      if (error) {
        reject(error)
        return
      }
      resolve(port)
    })
  })

  server.listen(0, host)
})

const main = async () => {
  const port = process.env.OPENPET_WEB_CONTROL_PORT
    ? Number(process.env.OPENPET_WEB_CONTROL_PORT)
    : await findAvailablePort()

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid OPENPET_WEB_CONTROL_PORT: ${process.env.OPENPET_WEB_CONTROL_PORT || ''}`)
  }

  const { defaultCacheDirectory, fallbackCacheDirectory } = resolveDefaultCacheDirectories()
  const browserRoot = resolveBrowserRoot({
    revision: chromiumRevision,
    explicit: process.env.PLAYWRIGHT_BROWSERS_PATH,
    tempDirectory: os.tmpdir(),
    defaultCacheDirectory,
    fallbackCacheDirectory
  })

  const playwrightCli = require.resolve('@playwright/test/cli')
  const child = spawn(
    process.execPath,
    [playwrightCli, 'test', '--config', 'playwright.web-control.config.js', ...process.argv.slice(2)],
    {
      stdio: 'inherit',
      windowsHide: true,
      env: {
        ...process.env,
        ...(browserRoot ? { PLAYWRIGHT_BROWSERS_PATH: browserRoot } : {}),
        OPENPET_WEB_CONTROL_PORT: String(port)
      }
    }
  )

  child.once('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal)
      return
    }
    process.exit(code ?? 1)
  })
}

main().catch((error) => {
  console.error(error?.message || error)
  process.exit(1)
})
