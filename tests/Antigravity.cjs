// Windows requires desktop/build.ps1. Both clients run against the same offline ACP server.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createInterface } = require('node:readline')
const { once } = require('node:events')

const linux = process.platform === 'linux'
const executable = path.resolve(__dirname, linux ? '../server/agy' : '../work/buildtools/app/Antigravity/agy.exe')
function fakeEnvironment(t, cwd) {
    if (!linux) return { ...process.env, XINGHUAN_AGY: process.execPath }
    const link = path.join(cwd, 'agy')
    fs.symlinkSync(process.execPath, link)
    t.after(() => fs.unlinkSync(link))
    return { ...process.env, PATH: [path.dirname(executable), cwd].join(path.delimiter) }
}
const modelId = 'gemini-4-neon-medium'
const sessionId = 'test'
const unknown = 'Unknown model ID: ' + modelId

function server() {
    const scenario = process.env.SCENARIO
    let switches = 0, prompts = 0, original
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { id, method, params } = JSON.parse(line)
        const reply = body => console.log(JSON.stringify({ jsonrpc: '2.0', id, ...body }))
        if (method === 'session/new' || method === 'session/load') {
            const result = method === 'session/new' ? { sessionId: 'test' } : {}
            if (scenario === 'catalog') result.models = { availableModels: [{ modelId: 'other' }] }
            return reply({ result })
        }
        if (method === 'session/set_model') {
            switches++
            original ??= line
            if (line !== original) process.exit(2)
            if (switches === 2 && scenario === 'recover') return reply({ result: {} })
            const target = scenario === 'mismatch' ? 'different' : params.modelId
            const message = scenario === 'auth' ? 'Sign in required' : 'Unknown model ID: ' + target
            return reply({ error: { code: -32602, message } })
        }
        if (method === 'session/prompt') {
            prompts++
            return reply({ result: params.text })
        }
        reply({ result: { switches, prompts } })
    })
}

async function run(t, scenario) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-test-'))
    const file = path.join(cwd, 'acp')
    fs.writeFileSync(file, '(' + server.toString() + ')()')
    const env = fakeEnvironment(t, cwd)
    const child = spawn(executable, ['acp'], { cwd, windowsHide: true, env: { ...env, SCENARIO: scenario } })
    const closed = once(child, 'close')
    t.after(async () => {
        child.stdin.end()
        const [code] = await closed
        fs.unlinkSync(file)
        fs.rmdirSync(cwd)
        assert.equal(code, 0)
    })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    let id = 0
    async function rpc(method, params) {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id: ++id }) + '\n')
        const reply = JSON.parse((await lines.next()).value)
        assert.equal(reply.id, id)
        return reply
    }
    await rpc(scenario === 'persistent' ? 'session/load' : 'session/new', { sessionId })
    const target = scenario === 'unrelated' ? 'other' : sessionId
    const response = await rpc('session/set_model', { sessionId: target, modelId })
    const recovered = scenario === 'recover'
    if (recovered) {
        assert.deepEqual(response.result, {})
        const text = '只发送一次\n"session/set_model"'
        assert.equal((await rpc('session/prompt', { sessionId, text })).result, text)
    } else if (scenario === 'mismatch') assert.equal(response.error.message, 'Unknown model ID: different')
    else assert.equal(response.error.message, scenario === 'auth' ? 'Sign in required' : unknown)
    assert.deepEqual((await rpc('counts')).result, {
        switches: recovered || scenario === 'persistent' ? 2 : 1, prompts: recovered ? 1 : 0
    })
}

test('ACP model selection', { concurrency: true }, async t => {
    await Promise.all(['recover', 'persistent', 'catalog', 'auth', 'unrelated', 'mismatch'].map(scenario =>
        t.test(scenario, { timeout: ['recover', 'persistent'].includes(scenario) ? 22000 : 6000 },
            async t => run(t, scenario))))
})

test('other commands keep stdin, stdout, stderr and exit code', t => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-'))
    const env = fakeEnvironment(t, cwd)
    t.after(() => fs.rmdirSync(cwd))
    const bytes = Buffer.from([0, 255, 10, 13])
    const args = ['-e', "process.stdin.pipe(process.stdout); console.error('sample'); process.exitCode = 7"]
    const result = spawnSync(executable, args, { env, windowsHide: true, input: bytes, timeout: 5000 })
    assert.equal(result.status, 7)
    assert.deepEqual(result.stdout, bytes)
    assert.equal(result.stderr.toString().trim(), 'sample')
})
