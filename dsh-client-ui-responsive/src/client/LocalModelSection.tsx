import { useEffect, useState } from 'react'
import { tr } from './i18n.ts'

interface Status {
  phase: string
  available: boolean
  id: string
  error: string
  source: string
  bytes: number
  models: { id: string, size: number, installed: boolean }[]
}

async function request(op: string): Promise<Status> {
  const r = await fetch('/api/android/model/' + op, {
    method: op === 'status' ? 'GET' : 'POST', headers: { 'x-dsh-local': '1' },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000),
  })
  if (!r.ok) throw Error(String(r.status))
  return r.json()
}

export function LocalModelSection() {
  const [s, update] = useState<Status>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (busy) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const result = await request('status')
        if (!disposed) { update(result); setError(false) }
      } catch { if (!disposed) setError(true) }
      if (!disposed) timer = setTimeout(refresh, 1500)
    }
    void refresh()
    return () => { disposed = true; clearTimeout(timer) }
  }, [busy])
  async function act(op: string) {
    if (busy) return
    setBusy(true)
    try { update(await request(op)); setError(false) }
    catch { setError(true) }
    finally { setBusy(false) }
  }
  const labels: Record<string,string> = {
    checking: tr('正在校验文件', 'Verifying'), measuring: tr('正在测速', 'Testing mirrors'),
    starting: tr('正在加载', 'Loading'), stopping: tr('正在停止', 'Stopping'),
    downloading: tr('正在下载', 'Downloading'), running: tr('运行中', 'Running'),
  }
  const button = (text: string, op: string) =>
    <button type="button" disabled={busy || !s?.available} style={{ padding: '10px 14px', border: '1px solid currentColor',
      color: 'inherit', borderRadius: 10, background: 'transparent', minHeight: 44 }}
      onClick={() => {
        if (!op.startsWith('remove/') || window.confirm(tr('删除已下载的模型权重？','Remove downloaded weights?'))) void act(op)
      }}>{text}</button>
  return <section style={{ maxWidth: 620, margin: 'auto', padding: 16, fontSize: 14, lineHeight: 1.6 }}>
    <h2>{tr('本地模型', 'On-device models')}</h2>
    <p>{tr('启动一个模型，再在新对话的模型列表中选择 Android Local。建议先用只读权限测试。', 'Start a model, then choose Android Local in a new chat. Try read-only mode first.')}</p>
    <p style={{ opacity: 0.75 }}>{tr('权重保存在本机。下载时自动比较 ModelScope、HF Mirror 和 Hugging Face，建议使用 Wi-Fi。切换前请先停止当前模型。','Weights stay on this device. Downloads compare ModelScope, HF Mirror and Hugging Face. Use Wi-Fi. Stop before switching.')}</p>
    <div role="status">{error || s && !s.available ? tr('本机推理服务暂不可用', 'Local runtime unavailable') : s ? s.error : tr('正在连接…', 'Connecting…')}</div>
    {s?.models.map(m => {
      const active = s.id === m.id && s.phase !== 'idle'
      return <article key={m.id} style={{ borderTop: '1px solid #8885', padding: '16px 0' }}>
        <strong>{m.id.endsWith('B') && !m.id.includes('-') ? 'Qwen3.5-' + m.id : m.id}</strong>
        <div style={{ opacity: .75 }}>Q4_K_M · {(m.size / 1e9).toFixed(2)} GB · {m.installed ? tr('已下载','Downloaded') : tr('未下载','Not installed')}</div>
        {active && <div role="status">{labels[s.phase]} {s.source}
          {s.phase === 'downloading' && <div><progress value={s.bytes} max={m.size}/> {Math.floor(100*s.bytes/m.size)}%</div>}
        </div>}
        <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
          {s.phase === 'idle' && (m.installed ? <>
            {button(tr('启动','Start'), 'start/' + m.id)}
            {button(tr('删除权重','Remove'), 'remove/' + m.id)}
          </> : button(tr('下载','Download'), 'download/' + m.id))}
          {active && s.phase !== 'stopping' && button(s.phase === 'running' ? tr('停止','Stop') : tr('取消','Cancel'), 'stop')}
        </div>
      </article>
    })}
  </section>
}
