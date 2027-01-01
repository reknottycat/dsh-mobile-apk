// Independent Linux CPU check using the compiled Android plugin's manager,
// its pinned GGUF checks and inference arguments. Only the ELF launcher differs.
import { localModel } from '../../plugins/dsh-android-linux-env/lib/local-model.js'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
const key = randomBytes(32).toString('hex')
const server = localModel(resolve(process.argv[2]), key, false)
try {
  let s = server.act('start', process.argv[3])
  while (s.phase !== 'idle' && s.phase !== 'running') {
    await delay(500)
    s = server.act('status')
  }
  if (s.phase !== 'running') throw Error(s.error)
  if ((await fetch('http://127.0.0.1:18088/v1/models')).status !== 401) throw Error('Expected a 401 without the key')
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'probe.mjs'), process.argv[4] || '3'], {
    env: { ...process.env, DSH_ANDROID_INFERENCE_KEY: key }, stdio: 'inherit',
  })
  process.exitCode = result.status ?? 1
} finally { server.stop() }
