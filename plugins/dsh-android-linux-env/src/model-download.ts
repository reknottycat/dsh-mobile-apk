import { createReadStream } from 'node:fs'
import { open, rm, rename, statfs } from 'node:fs/promises'
import { createHash } from 'node:crypto'

export const models = [
  { id: 'MiniCPM5-2B', size: 1561318368, sha: 'ec2d5801640099e97d8d7e8003ad4d81f336e757811f03a26173dddf386602fd' },
  { id: 'LFM3-1.7B', size: 1099627808, sha: '3793e1e6e2266919d6e015287221b41100175a98eddaba92e111aed3b05c93c4' },
  { id: '2B', size: 1280835840, sha: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223' },
  { id: '0.8B', size: 532517120, sha: 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517' },
]
type Model = typeof models[number]

export function mirrors(id: string) {
  const owner = id === 'MiniCPM5-2B' ? 'openbmb' : id === 'LFM3-1.7B' ? 'LiquidAI' : 'unsloth'
  const name = owner === 'unsloth' ? 'Qwen3.5-' + id : id
  const repo = '/' + owner + '/' + name + '-GGUF/resolve/'
  const file = '/' + name + '-Q4_K_M.gguf'
  return ['https://modelscope.cn/models' + repo + 'master' + file,
    'https://hf-mirror.com' + repo + 'main' + file,
    'https://huggingface.co' + repo + 'main' + file]
}

export async function verify(path: string, model: Model, signal: AbortSignal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  if (hash.digest('hex') !== model.sha) throw Error('SHA-256')
}

async function request(url: string, signal: AbortSignal, first: number, last: number, ms: number) {
  const response = await fetch(url, {
    headers: { Range: 'bytes=' + first + '-' + last, 'Accept-Encoding': 'identity' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]),
  })
  if (!response.url.startsWith('https:') || !response.body) {
    await response.body?.cancel()
    throw Error('HTTPS')
  }
  return response
}

function rangeOK(r: Response, first: number, last: number, size: number) {
  return r.status === 206 && r.headers.get('content-range') === 'bytes ' + first + '-' + last + '/' + size
}

export async function download(model: Model, destination: string, signal: AbortSignal,
  progress: (host: string, bytes: number) => void, sources = mirrors(model.id)) {
  const tmp = destination + '.part'
  const fs = await statfs(new URL('.', 'file://' + destination))
  if (fs.bavail * fs.bsize < model.size + 67108864) throw Error('空间不足')
  const sample = Math.min(131072, model.size)
  const results = await Promise.allSettled(sources.map(async url => {
    const start = performance.now()
    const r = await request(url, signal, 0, sample - 1, 8500)
    const parallel = rangeOK(r, 0, sample - 1, model.size)
    const reader = r.body!.getReader()
    let n = 0
    try {
      if (!parallel && (r.status !== 200 || Number(r.headers.get('content-length')) !== model.size)) throw Error('size')
      while (n < sample) {
        const { value, done } = await reader.read()
        if (done) throw Error('short')
        n += value.length
      }
    } finally { await reader.cancel() }
    return { url, parallel, ms: performance.now() - start }
  }))
  const ranked = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []).sort((a,b) => a.ms - b.ms)
  for (const { url, parallel } of ranked) {
    signal.throwIfAborted()
    const host = new URL(url).hostname
    const abort = new AbortController()
    const stop = AbortSignal.any([signal, abort.signal])
    const file = await open(tmp, 'w', 0o600)
    let received = 0
    let next = 0
    const chunk = parallel ? 8 * 1024 * 1024 : model.size
    progress(host, 0)
    async function worker() {
      while (next < model.size) {
        stop.throwIfAborted()
        let pos = next
        next += chunk
        const last = Math.min(next, model.size) - 1
        const r = await request(url, stop, pos, last, parallel ? 120000 : 3600000)
        if (!rangeOK(r, pos, last, model.size) && !(r.status === 200 && !parallel)) {
          await r.body!.cancel()
          throw Error('range')
        }
        const reader = r.body!.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (pos + value.length > last + 1) throw Error('overflow')
            const { bytesWritten } = await file.write(value, 0, value.length, pos)
            if (bytesWritten !== value.length) throw Error('disk')
            pos += bytesWritten
            received += bytesWritten
            progress(host, received)
          }
          if (pos !== last + 1) throw Error('truncated')
        } finally { await reader.cancel() }
      }
    }
    try {
      const tasks = Array.from({ length: parallel ? 12 : 1 }, () => worker())
      try { await Promise.all(tasks) }
      finally { abort.abort(); await Promise.allSettled(tasks); await file.close() }
      await verify(tmp, model, signal)
      signal.throwIfAborted()
      await rename(tmp, destination)
      return
    } catch { await rm(tmp, { force: true }) }
  }
  signal.throwIfAborted()
  throw Error('下载或校验失败，请检查网络与存储后重试')
}
