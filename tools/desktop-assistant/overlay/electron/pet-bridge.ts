import { app, dialog } from 'electron'
import { execFile } from 'node:child_process'
import { readFile, writeFile, unlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tools } from './companion.mjs'

export function bridgeEnvironment() {
  const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' }
  for (const [key, value] of Object.entries(process.env)) {
    if (
      /^(?:path|systemroot|appdata|localappdata|userprofile|programfiles(?:\(x86\))?|temp|tmp|comspec|windir|pathext|homedrive|homepath|programdata|systemdrive|os|processor_architecture)$/i.test(
        key
      )
    )
      env[key] = value
  }
  return env
}
const bridgePath = () => join(app.getPath('userData'), 'pet-bridge.json')
export async function chooseBridge(enable: boolean) {
  if (!enable) {
    await unlink(bridgePath()).catch(() => {})
    return true
  }
  const pick = await dialog.showOpenDialog({
    title: '选择可信的 Little-Tools 根目录（内有 tools.json）',
    properties: ['openDirectory'],
  })
  if (pick.canceled) return false
  const root = await realpath(pick.filePaths[0])
  const registry = JSON.parse(await readFile(join(root, 'tools.json'), 'utf8'))
  if (!Array.isArray(registry) || !registry.some(i => i.id === 'toolbox'))
    throw Error('请选 Little-Tools 仓库的根目录。')
  const script = join(root, 'tools', 'toolbox', 'scripts', 'pet.mjs')
  if ((await realpath(script)).toLowerCase() !== script.toLowerCase())
    throw Error('请使用完整工具箱目录，避免路径跳转。')
  const result = await dialog.showMessageBox({
    type: 'question',
    title: '连接工具箱',
    buttons: ['连接', '取消'],
    cancelId: 1,
    defaultId: 1,
    message: '仅连接自己信任的本地仓库',
    detail:
      '将运行该项目内的工具箱脚本，用于启动工具、查看本机周报和系统用量。不会传入截图和聊天内容。\n' + root,
  })
  if (result.response !== 0) return false
  await writeFile(bridgePath(), JSON.stringify({ root }), 'utf8')
  return true
}
export async function bridge(id: string): Promise<{ text: string; week?: string }> {
  if (!Object.prototype.hasOwnProperty.call(tools, id) && !['weekly', 'metrics'].includes(id))
    throw Error('不支持的工具。')
  try {
    const { root } = JSON.parse(await readFile(bridgePath(), 'utf8'))
    const script = join(root, 'tools', 'toolbox', 'scripts', 'pet.mjs')
    if ((await realpath(script)).toLowerCase() !== script.toLowerCase()) throw Error()
    const env = bridgeEnvironment()
    const result = await new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        [script, id],
        { env, timeout: 30000, windowsHide: true, cwd: root, maxBuffer: 65536, encoding: 'utf8' },
        (error, out) => (error ? reject(error) : resolve(out))
      )
    })
    const parsed = JSON.parse(result.trim())
    return {
      text: String(parsed.text || '').slice(0, 1500),
      week: typeof parsed.week === 'string' ? parsed.week.slice(0, 40) : undefined,
    }
  } catch {
    throw Error('未能访问本地工具箱。请检查工具是否安装，或在设置中重新连接项目根目录。')
  }
}
