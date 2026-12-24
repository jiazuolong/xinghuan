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
            return Response.json(routes[path] ?? { ok: true })
        }
    })
    return { client, requests }
}

test('project locations include only configured roots on online machines', async () => {
    const { client, requests } = fixture({ '/machines': { machines: [
        { id: 'offline', active: false, metadata: { workspaceRoots: ['/old'] } },
        { id: 'other', active: true, metadata: {} },
        { id: 'a', active: true, metadata: { platform: 'linux', workspaceRoots: ['/srv/a', '/srv/b'] } },
        { id: 'b', active: true, metadata: { platform: 'win32', workspaceRoots: ['D:\\Projects'] } }
    ] } })
    const roots = await client.projectRoots()
    assert.deepEqual(Array.from(roots, r => [r.machineId, r.directory, r.platform]), [
        ['a', '/srv/a', 'linux'], ['a', '/srv/b', 'linux'], ['b', 'D:\\Projects', 'win32']
    ])
    assert.deepEqual(requests, [['/machines', undefined]])
})

for (const [platform, root, path, agent, permissionMode] of [
    ['win32', 'D:\\Projects\\', 'D:\\Projects\\观星 夜', 'codex', 'default'],
    ['linux', '/srv/projects', '/srv/projects/观星 夜', 'agy', 'request-review'],
    ['linux', '/', '/观星 夜', 'claude', 'default']
]) {
    test('new project opens one blank session under ' + root, async () => {
        const { client, requests } = fixture({
            '/machines/m/paths/exists': { exists: { [path]: false } },
            '/machines/m/spawn': { type: 'success', sessionId: 'new-id' }
        })
        const result = await client.createProject({ machineId: 'm', platform, directory: root },
            '  观星 夜  ', agent, permissionMode)
        assert.equal(result.id, 'new-id')
        assert.equal(result.directory, path)
        assert.deepEqual(requests, [
            ['/machines/m/paths/exists', { paths: [path] }],
            ['/machines/m/spawn', { directory: path, agent, permissionMode, sessionType: 'simple' }]
        ])
    })
}

test('invalid project names never reach the runner', async () => {
    const { client, requests } = fixture()
    const root = { machineId: 'm', directory: 'C:\\Projects', platform: 'win32' }
    for (const name of [' ', '.', '..', 'a/b', '..\\folder', 'a\0b', 'D:demo', 'bad*', 'dot.', 'NUL', 'com2.txt', 'LPT¹'])
        await assert.rejects(client.createProject(root, name, 'codex', 'default'), /名称/)
    assert.deepEqual(requests, [])
})

test('project creation rejects duplicates, paths outside the root, and missing checks', async () => {
    const root = { machineId: 'm', directory: '/projects', platform: 'linux' }
    const directory = '/projects/demo'
    for (const check of [
        { exists: { [directory]: true } },
        { exists: { [directory]: false }, outsideWorkspaceRoots: [directory] },
        { exists: {} }
    ]) {
        const { client, requests } = fixture({ '/machines/m/paths/exists': check })
        await assert.rejects(client.createProject(root, 'demo', 'codex', 'default'), /同名|超出|确认/)
        assert.equal(requests.length, 1)
    }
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
