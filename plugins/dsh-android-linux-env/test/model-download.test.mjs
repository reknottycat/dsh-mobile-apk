import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { download, mirrors, models } from '../lib/model-download.js'
import { localModel } from '../lib/local-model.js'
import { score } from '../../../experiments/local-model/probe.mjs'

const bytes = Buffer.alloc(8 * 1024 * 1024 + 11, 23)
bytes[bytes.length - 1] = 5
const model = { id: 'fixture', size: bytes.length, sha: createHash('sha256').update(bytes).digest('hex') }
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'android-local-'))
  t.after(() => rmSync(dir, { force:true, recursive:true }))
  return join(dir, 'm.gguf')
}
function reply(url, data, first, last, range=true) {
  const r = range ? new Response(data.subarray(first,last+1), {status:206,
    headers:{'content-range':'bytes '+first+'-'+last+'/'+data.length}})
    : new Response(data,{headers:{'content-length':String(data.length)}})
  Object.defineProperty(r,'url',{value:url})
  return r
}

test('ranged download handles the last partial chunk and commits verified bytes', async t => {
  const dest = setup(t)
  const ranges = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const [first,last] = options.headers.Range.slice(6).split('-').map(Number)
    ranges.push([first,last])
    return reply(url,bytes,first,last)
  })
  await download(model,dest,new AbortController().signal,()=>{},['https://fixture.example'])
  assert.equal(ranges.length,3)
  assert.deepEqual(readFileSync(dest),bytes)
})
test('a bad mirror cannot overwrite good data, HTTP 200 fallback works',async t => {
  const dest = setup(t)
  writeFileSync(dest,'old')
  let bad = true
  t.mock.method(globalThis,'fetch',async url=>reply(url,bad ? Buffer.alloc(bytes.length) : bytes,0,0,false))
  const attempt = () => download(model,dest,new AbortController().signal,()=>{},['https://fixture.example'])
  await assert.rejects(attempt())
  assert.equal(readFileSync(dest,'utf8'),'old')
  assert.equal(existsSync(dest+'.part'),false)
  bad = false
  await attempt()
  assert.deepEqual(readFileSync(dest),bytes)
})
test('cancel before publish, refuse unlisted model and protect UI identifiers',async t=>{
  const dest = setup(t)
  const cancel = new AbortController()
  t.mock.method(globalThis,'fetch',async url=>reply(url,bytes,0,0,false))
  await assert.rejects(download(model,dest,cancel.signal,()=>cancel.abort(),['https://fixture.example']))
  assert.equal(existsSync(dest),false)
  assert.throws(()=>localModel(dest,'key').act('remove','../other'))
  for(const m of models) {
    assert.equal(mirrors(m.id).length,3)
    assert.match(m.sha,/^[0-9a-f]{64}$/)
  }
})
test('only the ticket in this workspace counts, a line number is not a correct answer',()=>{
  const evaluate = (file_path,text) => score([
    {type:'tool_call',callId:'a',tool:'read',input:{file_path}},
    {type:'tool_result',callId:'a',status:'completed',result:'1: 0216dead'},
    {type:'final',reason:{kind:'completed'},text},
  ],'0216dead','/work')
  assert.equal(evaluate('/work/ticket.txt','0216dead').exact,true)
  assert.equal(evaluate('/other/ticket.txt','0216dead').read,false)
  assert.equal(evaluate('ticket.txt','1').correct,false)
})
