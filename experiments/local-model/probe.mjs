// Exercise the installed DSH, never a simulated tool response.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export function score(events, value, work) {
  const calls = events.filter(e => e.type === 'tool_call')
  const call = calls[0]
  const result = events.find(e => e.type === 'tool_result' && e.callId === call?.callId)
  const final = events.at(-1)
  const completed = final?.type === 'final' && final.reason?.kind === 'completed'
  const read = Boolean(calls.length === 1 && call.tool === 'read' && (call.input?.file_path === 'ticket.txt' || (work && call.input?.file_path === join(work, 'ticket.txt')))
    && result?.status === 'completed' && typeof result.result === 'string' && result.result.includes(value)
    && events.indexOf(result) > events.indexOf(call))
  const correct = Boolean(read && completed && final.text?.includes(value))
  return { read, correct, exact: correct && final.text.trim() === value, tools: calls.map(e => e.tool),
    steps: events.filter(e => e.phase === 'step_end').map(e => e.usage) }
}

async function run() {
  const count = Number(process.argv[2] ?? 1)
  if (!Number.isInteger(count) || count < 1 || count > 10) throw Error('Expected 1 to 10 trials')
  const bin = process.env.DSH_BIN || 'dsh'
  const patch = join(import.meta.dirname, 'loopback.yml')
  const root = mkdtempSync(join(tmpdir(), 'dsh-local-'))
  try {
    const work = join(root, 'work')
    mkdirSync(work)
    const env = { PATH: process.env.PATH, HOME: root, DSH_HOME: join(root, '.dsh'), TMPDIR: tmpdir(),
      DSH_ANDROID_INFERENCE_KEY: process.env.DSH_ANDROID_INFERENCE_KEY || 'loopback-only' }
    for (const k of ['PREFIX','LD_LIBRARY_PATH','ANDROID_ROOT','ANDROID_DATA']) if (process.env[k]) env[k] = process.env[k]
    const version = spawnSync(bin, ['--version'], { cwd: work, env, encoding: 'utf8', timeout: 15000 })
    if (version.status !== 0 || version.stdout.trim() !== (process.env.DSH_VERSION || "0.4.0-rc.2")) throw Error('Unexpected DSH version')
    for (let trial = 1; trial <= count; trial++) {
      const health = await fetch('http://127.0.0.1:18088/health', { redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!health.ok) throw Error('Local model unavailable')
      const token = randomBytes(4).toString('hex')
      const tagged = process.env.TAGGED_TICKET === '1'
      const prompt = tagged
        ? '请调用一次 read 读取 ticket.txt，提取 TICKET= 后的八位十六进制字符串。只输出该字符串。例如文件内容为 TICKET=23ab890c 则只回答 23ab890c。'
        : '读取当前工作区 ticket.txt，只回复文件中的八位编号，不要行号或解释。'
      writeFileSync(join(work, 'ticket.txt'), (tagged ? 'TICKET=' : '') + token + '\n')
      const start = performance.now()
      const result = spawnSync(bin, ['headless', '--patch', patch, '--permission-mode', 'read-only', '--json',
        prompt], {
        cwd: work, env, encoding: 'utf8', timeout: 480000, killSignal: 'SIGKILL' })
      const elapsedMs = Math.round(performance.now() - start)
      if (result.status !== 0) throw Error('Local DSH run failed: ' + (result.error?.code ?? result.status) + ' ' + result.stderr.slice(-400))
      const events = result.stdout.trim().split('\n').map(line => JSON.parse(line))
      if (process.env.TRACE_TICKET) console.error(JSON.stringify({work, token, events:events.filter(e=>["tool_call","tool_result","final"].includes(e.type))}))
      const report = score(events, token, work)
      console.log(JSON.stringify({ trial, tagged, elapsedMs, ...report }))
      if (!report.correct || (process.env.STRICT_OUTPUT === '1' && !report.exact)) process.exitCode = 1
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  run().catch(err => { console.error(err.message); process.exitCode = 1 })
}
