const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')

const source = readFileSync(require.resolve('../desktop/TaskClient.js'), 'utf8')

test('history transfer uses only prior visible turns in chronological order', async () => {
    const messages = [
        { content: { role: 'user', content: { type: 'text', text: 'before' } } },
        { content: { role: 'agent', content: { data: { type: 'tool-call', message: 'hidden' } } } },
        { content: { role: 'agent', content: { data: { type: 'message', message: 'after' } } } }
    ]
    const { client, requests } = fixture({ '/sessions/old/messages?limit=60': { messages } })
    const history = await client.historyPrompt('old')
    assert.match(history, /before.+after/)
    assert.doesNotMatch(history, /hidden/)
    assert.equal(requests.length, 1)
    assert.equal(requests[0][1], undefined)
})

test('history excerpt is bounded and empty records cannot send messages', async () => {
    const messages = [{ content: { role: 'user', content: { type: 'text', text: 'x'.repeat(14000) + 'end' } } }]
    const { client } = fixture({ '/sessions/old/messages?limit=60': { messages } })
    const text = await client.historyPrompt('old')
    assert.ok(text.length < 12200)
    assert.match(text, /end/)
    await assert.rejects(fixture({ '/sessions/a/messages?limit=60': { messages: [] } }).client.historyPrompt('a'))
})

function fixture(routes = {}) {
    const requests = []
    const client = runInNewContext(source + '\ncreateTaskClient()', {
        Blob,
        location: { origin: 'https://example.invalid' },
        localStorage: { getItem: () => 'fixture' },
        async fetch(url, options) {
            const parsed = new URL(url)
            const path = parsed.pathname.slice('/api'.length) + parsed.search
            if (path === '/auth') return Response.json({ token: 'fixture' })
            requests.push([path, options.body && JSON.parse(options.body)])
            if (typeof routes[path] === 'function') return routes[path]()
            return Response.json(routes[path] ?? { ok: true })
        }
    })
    return { client, requests }
}

const localFolder = { machineId: 'desktop', directory: 'D:\\设计 项目\\春日 [A] & #1' }
const localCheck = '/machines/desktop/paths/exists'
const recent = '/sessions?order=updatedAt'

test('the chosen Windows folder itself becomes the project, without a child directory or message', async () => {
    const { directory } = localFolder
    const { client, requests } = fixture({
        [recent]: { sessions: [] },
        [localCheck]: { exists: { [directory]: true } },
        '/machines/desktop/spawn': { type: 'success', sessionId: 'blank' }
    })
    const preparing = []
    const result = await client.openLocalProject(localFolder, 'codex', 'default', () => preparing.push(requests.length))
    assert.deepEqual(preparing, [1], 'allow drafting after the lookup, before waiting for the runner')
    assert.deepEqual({ ...result }, { ...localFolder, id: 'blank' })
    assert.deepEqual(requests, [
        [recent, undefined],
        [localCheck, { paths: [directory] }],
        ['/machines/desktop/spawn', { directory, agent: 'codex', sessionType: 'simple', permissionMode: 'default' }]
    ])
})

test('choosing a project again opens the latest matching local conversation', async () => {
    const { directory: path, machineId } = localFolder
    const { client, requests } = fixture({ [recent]: { sessions: [
        { id: 'remote', metadata: { machineId: 'other', path } },
        { id: 'child', metadata: { machineId, path: path + '\\sub' } },
        { id: 'other', metadata: { machineId, path: 'C:\\春日 [A] & #1' } },
        { id: 'latest', metadata: { machineId, path } },
        { id: 'previous', metadata: { machineId, path } }
    ] } })
    const result = await client.openLocalProject({ machineId, directory: path.toLowerCase() }, 'codex', 'default',
        () => assert.fail('an existing project should not start a new draft'))
    assert.deepEqual({ ...result }, { ...localFolder, id: 'latest' })
    assert.deepEqual(requests, [[recent, undefined]])
})

for (const [reason, check] of [
    ['outside roots', { exists: {}, outsideWorkspaceRoots: [localFolder.directory] }],
    ['removed folder', { exists: { [localFolder.directory]: false } }],
    ['incomplete reply', { exists: {} }]
]) {
    test('a folder cannot start a session after a failed check – ' + reason, async () => {
        const { client, requests } = fixture({ [recent]: { sessions: [] }, [localCheck]: check })
        await assert.rejects(client.openLocalProject(localFolder, 'codex', 'default'), /目录/)
        assert.deepEqual(requests.map(([url]) => url), [recent, localCheck])
    })
}

test('additional roots stay together with the default root and their conversations', async () => {
    const { directory: path, machineId } = localFolder
    const { client } = fixture({
        '/machines': { machines: [
            { id: 'offline', active: false, metadata: { workspaceRoots: ['C:\\other'] } },
            { id: machineId, active: true, metadata: { workspaceRoots: ['C:\\Default', path] } }
        ] },
        '/sessions': { sessions: [{ id: 'existing', metadata: { machineId, path } }] }
    })
    const result = await client.projects()
    assert.deepEqual(Array.from(result, item => item.directory), ['C:\\Default', path])
    assert.equal(result[1].sessions[0].id, 'existing')
})

test('sending from the home page still requires an existing project', async () => {
    const { client, requests } = fixture({ '/machines/m/paths/exists': { exists: { '/missing': false } } })
    await assert.rejects(client.spawn({ machineId: 'm', directory: '/missing' }, 'codex', {}), /不存在/)
    assert.equal(requests.length, 1)
})

test('preview file reads are scoped to the session and bounded on the runner', async () => {
    const url = '/sessions/demo/file?path=img%2Fa%20%26%20b.png&maxBytes=10485760'
    const { client, requests } = fixture({ [url]: { success: true, size: 1, content: 'AA==' } })
    assert.equal(await client.readPreviewFile('demo', 'img/a & b.png'), 'AA==')
    assert.deepEqual(requests, [[url, undefined]])
    for (const result of [{ success: true, size: 10485761, content: 'AA==' }, { success: false }, { success: true }]) {
        await assert.rejects(fixture({ [url]: result }).client.readPreviewFile('demo', 'img/a & b.png'))
    }
})

test('Antigravity groups variants in effort order and preserves fixed IDs', async () => {
    const { client } = fixture({
        '/machines/m/agent-availability': { agents: [{ agent: 'agy', available: true }] },
        '/machines/m/agy-models': { availableModels: [
            { modelId: 'gemini-test-high', name: 'Gemini Test (High)' },
            { modelId: 'gemini-test-low', name: 'Gemini Test (Low)' },
            { modelId: 'claude-test-medium' },
            { modelId: 'custom-high' }
        ] }
    })
    const models = await client.models('m', 'agy', 'Antigravity')
    assert.deepEqual(Array.from(models, item => item.id), ['gemini-test', 'claude-test-medium', 'custom-high'])
    assert.equal(models[0].displayName, 'Gemini Test')
    assert.deepEqual([...models[0].supportedReasoningEfforts], ['low', 'high'])
})

test('an Antigravity sign-in error overrides a cached catalog', async () => {
    const { client } = fixture({
        '/machines/m/agent-availability': { agents: [{ agent: 'agy', available: true }] },
        '/machines/m/agy-models': { success: true, error: 'signed out', availableModels: [{ modelId: 'old' }] }
    })
    await assert.rejects(client.models('m', 'agy', 'Antigravity'), /Antigravity.*登录/)
})

test('Claude uses the default model row and per-model effort levels', async () => {
    const { client } = fixture({
        '/machines/m/agent-availability': { agents: [{ agent: 'claude', available: true }] },
        '/machines/m/claude-models': { availableModels: [
            { value: 'default', effortLevels: ['medium', 'high'] },
            { value: 'sonnet', displayName: 'Sonnet', effortLevels: [] }
        ] }
    })
    const [first, second] = await client.models('m', 'claude', 'Claude Code')
    assert.equal(first.isDefault, true)
    assert.equal(first.id, '')
    assert.deepEqual([...first.supportedReasoningEfforts], ['medium', 'high'])
    assert.equal(second.id, 'sonnet')
    assert.deepEqual([...second.supportedReasoningEfforts], [])
})

const availability = '/machines/m/agent-availability'
const claudeModels = '/machines/m/claude-models'
const claudeAvailable = { agents: [{ agent: 'claude', available: true }] }
const enumerationTimeout = () => Response.json({ success: false, error: 'Enumeration RPC timed out' }, { status: 500 })

test('a slow Claude catalog is read again without restarting discovery or sending a message', async () => {
    let calls = 0
    const { client, requests } = fixture({
        [availability]: claudeAvailable,
        [claudeModels]: () => ++calls <= 2 ? enumerationTimeout() :
            Response.json({ success: true, availableModels: [{ value: 'opus' }] })
    })
    const [model] = await client.models('m', 'claude', 'Claude Code')
    assert.equal(model.id, 'opus')
    assert.deepEqual(requests, [[availability, undefined], ...Array(3).fill([claudeModels, undefined])])
})

test('Claude stops after four waits and reports a timeout instead of a login problem', async () => {
    const { client, requests } = fixture({ [availability]: claudeAvailable, [claudeModels]: enumerationTimeout })
    await assert.rejects(client.models('m', 'claude', 'Claude Code'), /Claude Code.*超时/)
    assert.equal(requests.length, 5)
})

test('a Claude probe timeout, login error or unrelated server error does not repeat the request', async () => {
    for (const [status, error, expected] of [
        [200, 'Claude model discovery timed out', /Claude Code.*超时/],
        [401, 'unauthorized', /登录已过期/],
        [500, 'internal error', /无法读取 Claude Code/]
    ]) {
        const { client, requests } = fixture({
            [availability]: claudeAvailable,
            [claudeModels]: () => Response.json({ success: false, error }, { status })
        })
        await assert.rejects(client.models('m', 'claude', 'Claude Code'), expected)
        assert.equal(requests.length, 2)
    }
})

test('a timeout never replays a message', async () => {
    const { client, requests } = fixture({ '/sessions/s/messages': enumerationTimeout })
    await assert.rejects(client.send('s', 'hello', [], 'id'), /未确认发送结果/)
    assert.equal(requests.length, 1)
})

test('an unavailable agent stops before model discovery', async () => {
    const { client, requests } = fixture({
        '/machines/m/agent-availability': { agents: [{ agent: 'claude', available: false }] }
    })
    await assert.rejects(client.models('m', 'claude', 'Claude Code'), /找不到 Claude Code/)
    assert.equal(requests.length, 1)
})

for (const flavor of ['agy', 'claude']) {
    test(flavor + ' sends effort with the model or separately when only effort changes', async () => {
        const { client, requests } = fixture()
        const current = { metadata: { flavor }, model: 'old', effort: 'low', permissionMode: 'plan' }
        await client.configure('s', current, { ...current, effort: 'high' })
        await client.configure('s', current, { model: 'new', permissionMode: 'acceptEdits' })
        assert.deepEqual(requests, [
            ['/sessions/s/effort', { effort: 'high' }],
            ['/sessions/s/model', { model: 'new', effort: null }],
            ['/sessions/s/permission-mode', { mode: 'acceptEdits' }]
        ])
    })
}

test('Codex uses its own reasoning endpoint and does not send effort with model', async () => {
    const { client, requests } = fixture()
    const current = { metadata: { flavor: 'codex' }, model: 'old', permissionMode: 'default' }
    await client.configure('s', current, { model: 'new', modelReasoningEffort: 'low', permissionMode: 'default' })
    assert.deepEqual(requests, [
        ['/sessions/s/model', { model: 'new' }],
        ['/sessions/s/model-reasoning-effort', { modelReasoningEffort: 'low' }]
    ])
})
