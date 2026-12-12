const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')
const host = [
  fs.readFileSync(path.join(root, 'services/backend/host.js'), 'utf8'),
  fs.readFileSync(path.join(root, 'services/backend/host/http-utils.js'), 'utf8')
].join('\n')
const nginx = fs.readFileSync(path.join(root, 'deploy/openpet-web-control.nginx.conf'), 'utf8')

test('web-control Nginx owns security headers and hides upstream copies', () => {
  const upstreamHeaders = [
    'x-content-type-options',
    'x-frame-options',
    'referrer-policy',
    'content-security-policy'
  ]

  for (const header of upstreamHeaders) {
    assert.ok(host.includes(`"${header}":`), `Host must keep ${header}`)
    assert.match(nginx, new RegExp(`proxy_hide_header\\s+${header}\\s*;`, 'i'), `Nginx must hide the upstream ${header}`)
    assert.match(nginx, new RegExp(`add_header\\s+${header}\\s+`, 'i'), `Nginx must set the edge ${header}`)
  }
})

test('web-control Nginx rate-limits the login endpoint with HTTP 429', () => {
  assert.match(nginx, /^limit_req_zone\s+\$binary_remote_addr\s+zone=openpet_web_login:10m\s+rate=10r\/m;/m)
  const loginBlock = nginx.match(/location\s+=\s+\/__openpet\/web\/login\s*\{([\s\S]*?)\}/)?.[1]
  assert.ok(loginBlock, 'Nginx config must define location = /__openpet/web/login')
  assert.match(loginBlock, /limit_req\s+zone=openpet_web_login\s+burst=5\s+nodelay;/)
  assert.match(loginBlock, /limit_req_status\s+429;/)
})
