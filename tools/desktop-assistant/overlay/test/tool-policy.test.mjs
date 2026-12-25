import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog, approved, commandTool, endpoint, checkIdentity, externalLink, viewBounds } from '../electron/tool-policy.mjs'

const tool = { id: 'pdf-kit', version: '1.2.3', port: 1234, installation: 'a'.repeat(64) }

test('system tools only embed registered utility clients and the radar', () => {
  const ids = catalog.map(t => t.id)
  assert.deepEqual(ids, ['file-organizer', 'image-studio', 'pdf-kit', 'lan-drop', 'inspiration',
    'quick-launch', 'system-widget', 'github-radar'])
  for (const id of ids) assert.equal(approved(id), true)
  for (const id of [true, null, undefined, {}, 'toolbox', 'desktop-assistant', '../pdf-kit', '__proto__', '']) {
    assert.equal(approved(id), false)
  }
})

test('pet tool commands accept exact names, aliases and IDs without interpreting other text', () => {
  for (const item of catalog) {
    assert.equal(commandTool(item.id), item.id)
    assert.equal(commandTool('打开 ' + item.title), item.id)
  }
  assert.equal(commandTool('图片处理'), 'image-studio')
  assert.equal(commandTool('打开 pdf工具'), 'pdf-kit')
  assert.equal(commandTool('系统组件'), 'system-widget')
  for (const value of [null, {}, '打开工具箱', '图片工坊&&退出', '你知道怎么打开文件整理吗', 'https://example.org'])
    assert.equal(commandTool(value), undefined)
})

test('verified addresses are constructed from a numeric port on IPv4 loopback', () => {
  assert.equal(endpoint(tool.id, { ...tool, url: 'https://example.org' }), 'http://127.0.0.1:1234/')
  for (const bad of [{id:'quick-launch'}, {installation:'bad'}, {version:''},
    ...[1, 1023, NaN, '1234', 99999, 3001.4].map(port => ({ port }))]) {
    assert.throws(() => endpoint(tool.id, { ...tool, ...bad }))
  }
  assert.throws(() => endpoint(tool.id, null))
  assert.throws(() => endpoint('toolbox', { ...tool, id: 'toolbox' }))
  assert.equal(checkIdentity(tool, { ...tool }), true)
  for (const bad of [null, {}, { id: tool.id }, { ...tool, version: '2' }, { ...tool, installation: 'b'.repeat(64) }]) {
    assert.equal(checkIdentity(tool, bad), false)
  }
  assert.equal(checkIdentity({id:tool.id}, {id:tool.id}), false)
  const radar = { ...tool, id: 'github-radar' }
  assert.equal(checkIdentity(radar, radar), false)
  assert.equal(checkIdentity(radar, { ...tool, app: radar.id }), true)
})

test('external links never allow local file handlers, credentials or ambiguous separators', () => {
  assert.equal(externalLink('https://example.org/abc?q=a%20b'), 'https://example.org/abc?q=a%20b')
  const userInfo = new URL('https://example.org/')
  userInfo.username = 'fixture'
  userInfo.password = 'example'
  for (const bad of ['javascript:void(0)', 'data:text/html,x', 'file:///a', 'ms-settings:', '//example.org',
    'https://user@example.org/', userInfo.href, 'https://a\n.b', 'https://a\\b',
    'http://', 'https://example.org/' + 'a'.repeat(4100), null, {}]) {
    assert.equal(externalLink(bad), null)
  }
})

test('embedded view stays within its slot and leaves native controls reachable', () => {
  const box = { x: 192, y: 102, width: 540, height: 480 }
  assert.deepEqual(viewBounds(box, 1000, 640), box)
  assert.deepEqual(viewBounds(box, 1000, 640, 1.25), {x:240, y:128, width:675, height:511})
  assert.deepEqual(viewBounds({x:-10, y:-10, width:1100, height:900}, 800, 500),
    {x:48, y:72, width:751, height:427})
  for (const bad of [null, {}, { ...box, x: NaN }, { ...box, width: -5 }, { ...box, height: Infinity }]) {
    assert.equal(viewBounds(bad, 800, 600), null)
  }
  assert.equal(viewBounds(box, 20, 30), null)
  assert.equal(viewBounds(box, 1000, 640, 0), null)
})
