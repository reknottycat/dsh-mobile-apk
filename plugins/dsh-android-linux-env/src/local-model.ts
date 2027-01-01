import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { download, models, verify } from './model-download.js'

const endpoint = 'http://127.0.0.1:18088/v1/models'

/** One owned child. Never accept URLs, paths, arguments or environment from a request. */
export function localModel(files: string, key: string, android = true) {
  const dir = join(files, 'ondevice')
  const bin = join(files, 'usr/lib/dsh-llama')
  const exe = join(bin, 'llama-server')
  const secret = join(dir, 'inference-' + process.pid)
  const path = (id: string) => join(dir, id + '.gguf')
  let child: ChildProcess | undefined
  let job: AbortController | undefined
  let state = { phase: 'idle', id: '', source: '', bytes: 0, error: '' }
  function status() {
    return { ...state, available: !!key && existsSync(exe),
      models: models.map(({ id, size }) => ({ id, size, installed: existsSync(path(id)) })) }
  }
  function stop() {
    job?.abort()
    if (child) child.kill('SIGKILL')
    state.phase = child || job ? 'stopping' : 'idle'
    state.error = ''
  }
  async function start(id: string, signal: AbortSignal) {
    const model = models.find(m => id === m.id)!
    await verify(path(id), model, signal)
    signal.throwIfAborted()
    state.phase = 'starting'
    writeFileSync(secret, key + '\n', { mode: 0o600 })
    try {
      const args = ['-m', path(id), '--alias', 'android-local', '--host', '127.0.0.1', '--port', '18088',
        '--api-key-file', secret, '--no-webui', '-c', '16384', '-np', '1', '-t', '4', '--reasoning', 'off', '--temp', '0']
      const proc = android
        ? spawn('/system/bin/linker64', [exe, ...args], { cwd: bin, stdio: 'ignore',
          env: { LD_LIBRARY_PATH: bin, GGML_BACKEND_PATH: join(bin, 'libggml-cpu-android_armv8.0_1.so'),
            HOME: dir, TMPDIR: dir, PATH: '/system/bin', ANDROID_ROOT: '/system', ANDROID_DATA: '/data' } })
        : spawn(exe, args, { cwd: bin, stdio: 'ignore' })
      child = proc
      proc.once('error', () => { state.error = '本机推理进程无法启动' })
      proc.once('close', () => {
        if (child !== proc) return
        child = undefined
        if (state.phase === 'running') state.error = '模型进程已退出，请检查可用内存'
        if (!job) state.phase = 'idle'
      })
      for (let i = 0; i < 90; i++) {
        await delay(500, undefined, { signal })
        if (child !== proc) throw Error('进程启动失败，请检查内存、系统兼容性和端口')
        const ok = await fetch(endpoint, { redirect: 'error', headers: { Authorization: 'Bearer ' + key },
          signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) })
          .then(async r => r.ok && (await r.json() as { data: { id: string }[] }).data.some(m => m.id === 'android-local'))
          .catch(() => false)
        if (ok && child === proc && !signal.aborted) {
          state.phase = 'running'
          return
        }
      }
      throw Error('模型加载超时')
    } finally { rmSync(secret, { force: true }) }
  }
  function act(action: string, id: string) {
    if (action === 'stop') { stop(); return status() }
    if (action === 'status') return status()
    const model = models.find(m => m.id === id)
    if (job || child || !model || !status().available) throw Error('unavailable')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    if (action === 'remove') {
      rmSync(path(id), { force: true })
      state.error = ''
      return status()
    }
    if (action !== 'download' && action !== 'start') throw Error('action')
    const controller = new AbortController()
    job = controller
    state = { id, phase: action === 'download' ? 'measuring' : 'checking', source: '', bytes: 0, error: '' }
    const task = action === 'download'
      ? download(model, path(id), controller.signal, (source, bytes) => {
        if (!controller.signal.aborted) Object.assign(state, { source, bytes, phase: bytes === model.size ? 'checking' : 'downloading' })
      }) : start(id, controller.signal)
    void task.catch(e => {
      child?.kill('SIGKILL')
      if (!controller.signal.aborted) state.error = e.message === 'SHA-256' ? '校验失败，请重新下载'
        : /^[\u4e00-\u9fff]/.test(e.message) ? e.message : '操作失败，请检查文件与可用空间'
    }).finally(() => {
      job = undefined
      if (state.phase !== 'running') state.phase = child ? 'stopping' : 'idle'
    })
    return status()
  }
  return { act, stop }
}
