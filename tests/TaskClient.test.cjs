const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')

const source = ['TaskClient', 'Handoff', 'SidebarProjects'].map(name =>
    readFileSync(require.resolve('../desktop/' + name + '.js'), 'utf8')).join('\n')
const { visibleTurns, continuationText, isAnygentRecord, planHandoff, sidebarKey } = runInNewContext(
    source + '\n;({ visibleTurns, continuationText, isAnygentRecord, planHandoff, sidebarKey })')

test('agent handoff includes visible text but excludes queued tasks, tools, reasoning and transcript echoes', () => {
    const output = data => ({ role: 'agent', content: { type: 'output', data } })
    const rows = [
        { content: { t: 'plain', c: { role: 'user', content: 'question' } } },
        { content: { message: output({ type: 'message', message: 'Codex' }) } },
        { content: output({ type: 'assistant', message: { content: [
            { type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'Claude' },
            { type: 'tool_use', input: 'hidden' }
        ] } }) },
        { content: output({ type: 'agy_message', content: 'Antigravity\n[Message] timestamp=123' }) },
        { content: output({ type: 'message', message: 'hidden', isSidechain: true }) },
        { content: output({ type: 'tool-call', message: 'hidden' }) },
        { content: { role: 'user', content: 'queued', meta: {} }, invokedAt: null },
        { content: { role: 'user', content: 'echo', meta: { isTranscriptEcho: true } } }
    ]
    assert.deepEqual(JSON.parse(JSON.stringify(visibleTurns(rows))), [
        ['user', 'question'], ['agent', 'Codex'], ['agent', 'Claude'], ['agent', 'Antigravity']
    ])
})

test('repeated switches flatten excerpts and keep the opening request within the 60 message limit', () => {
    const original = Array.from({ length: 60 }, (_, i) => ['user', 'message ' + i])
    original[59] = ['agent', 'Use `code`\nnext line']
    const text = continuationText(original, 'follow-up')
    const rows = [{ localId: 'xh-switch-demo', content: { role: 'user', content: { type: 'text', text } } }]
    const next = planHandoff(visibleTurns(rows), []).map(item => [item.role, item.text])
    assert.equal(next.length, 60)
    assert.equal(next[0][1], 'message 0')
    assert.equal(next[58][1], original[59][1])
    assert.equal(next[59][1], 'follow-up')
    assert.equal(continuationText(next, 'again').match(/星环对话摘录/g).length, 1)
    assert.equal(continuationText([], 'fresh'), 'fresh')
})

test('history reaches the previous question across pages of tool output', async () => {
    const path = '/sessions/old/messages?limit=60'
    const { client, requests } = fixture({
        [path]: {
            messages: [{ content: { role: 'agent', content: { data: { type: 'message', message: 'answer' } } } }],
            page: { hasMore: true, nextBeforeAt: 10, nextBeforeSeq: 5 }
        },
        [path + '&beforeAt=10&beforeSeq=5']: { messages: [{ content: { role: 'user', content: 'question' } }] }
    })
    const { turns } = await client.history('old')
    assert.deepEqual(Array.from(turns, pair => pair[1]), ['question', 'answer'])
    assert.equal(requests.length, 2)
})

test('renaming an imported text record keeps its history action', () => {
    const metadata = { name: 'Renamed', path: '/workspace/Anygent/demo', lifecycleState: 'imported' }
    assert.ok(isAnygentRecord({ active: false, metadata }))
    assert.ok(!isAnygentRecord({ metadata: { ...metadata, codexSessionId: 'native' } }))
    assert.ok(!isAnygentRecord({ metadata: { ...metadata, lifecycleState: 'closed' } }))
})

test('history transfer uses only prior visible turns in chronological order', async () => {
    const messages = [
        { content: { role: 'user', content: { type: 'text', text: 'before' } } },
        { content: { role: 'agent', content: { data: { type: 'tool-call', message: 'hidden' } } } },
        { content: { role: 'agent', content: { data: { type: 'message', message: 'after' } } } }
    ]
    const { client, requests } = fixture({ '/sessions/old/messages?limit=60': { messages } })
    const history = continuationText((await client.history('old')).turns, 'continue')
    assert.match(history, /before.+after/)
    assert.doesNotMatch(history, /hidden/)
    assert.equal(requests.length, 1)
    assert.equal(requests[0][1], undefined)
})

test('an oversized turn keeps both ends, empty records yield no context', async () => {
    const messages = [{ content: { role: 'user', content: { type: 'text', text: 'x'.repeat(14000) + 'end' } } }]
    const { client } = fixture({ '/sessions/old/messages?limit=60': { messages } })
    const text = planHandoff((await client.history('old')).turns, [])[0].text
    assert.ok(text.length < 12200)
    assert.match(text, /end/)
    assert.match(text, /^x+\n\[…节选…\]/)
    assert.equal((await fixture({ '/sessions/a/messages?limit=60': { messages: [] } }).client.history('a')).turns.length, 0)
})

test('long sessions sample opening and tail pages without repeating the overlap', async () => {
    const path = '/sessions/old/messages?limit=60'
    const page = i => ({
        messages: [{ id: 'm' + i, content: { role: 'user', content: 'question ' + i } }],
        page: { hasMore: true, nextBeforeAt: i, nextBeforeSeq: i }
    })
    const routes = { [path]: page(5), [path + '&afterAt=0&afterSeq=1']: page(1) }
    for (let i = 5; i > 2; i--) routes[path + '&beforeAt=' + i + '&beforeSeq=' + i] = page(i - 1)
    const { client } = fixture(routes)
    assert.equal((await client.history('old')).partial, true)
    routes[path + '&afterAt=0&afterSeq=1'].messages.push(...page(2).messages)
    const result = await client.history('old')
    assert.equal(result.partial, false)
    assert.deepEqual(Array.from(result.turns, pair => pair[1]), [1, 2, 3, 4, 5].map(i => 'question ' + i))
})

test('search sends only this project’s session IDs and rechecks the result scope', async () => {
    const session = (id, machineId, path) => ({ id, metadata: { machineId, path } })
    const sessions = [session('a', 'm', 'D:/Report'), session('b', 'm', 'd:/report/'),
        session('other', 'm', 'D:/Report/raw'), session('remote', 'n', 'D:/Report')]
    const { client, requests } = fixture({
        '/sessions': { sessions },
        '/sessions/content-search': { results: sessions.map(session => ({ session })) }
    })
    const { results } = await client.searchProject(sidebarKey('m', 'd:/report'), '格式')
    assert.deepEqual(requests[1], ['/sessions/content-search', { query: '格式', sessionIds: ['a', 'b'], limit: 50 }])
    assert.deepEqual(Array.from(results, r => r.session.id), ['a', 'b'])
    assert.equal((await client.searchProject(sidebarKey('m', '/empty'), '格式')).results.length, 0)
    assert.equal(requests.length, 3)
})

const searchKey = sidebarKey('m', '/work')
const searchSession = (id, updatedAt = 1) => ({ id, updatedAt, metadata: { machineId: 'm', path: '/work' } })
const incomplete = { results: [], hasPotentiallyIncompleteResults: true }
const originals = '/sessions/long/messages?limit=100'

test('two-character search checks only affected sessions and prefers a newer unindexed match', async () => {
    const long = searchSession('long', 2)
    const short = searchSession('short')
    const foreign = { id: 'foreign', metadata: { machineId: 'outside', path: '/work' } }
    const { client, requests } = fixture({
        '/sessions': { sessions: [short, foreign, long] },
        '/sessions/content-search': ({ body }) => {
            const { sessionIds } = JSON.parse(body)
            assert.ok(!sessionIds.includes('foreign'))
            return Response.json({
                hasPotentiallyIncompleteResults: sessionIds.includes('long'),
                results: [long, short, foreign].map(session => ({ session, match: { messageId: 'old' } }))
            })
        },
        [originals]: {
            messages: [
                { id: 'old', content: { role: 'user', content: '图纸' } },
                { id: 'new', content: { role: 'user', content: { type: 'text',
                    text: 'a'.repeat(20000) + '🟢'.repeat(46) + '图纸编号' + '🟢'.repeat(46) + 'b'.repeat(20000) } } }
            ],
            page: { hasMore: true }
        }
    })
    const { results } = await client.searchProject(searchKey, ' 图纸 ')
    assert.deepEqual(Array.from(results, r => [r.session.id, r.match.messageId]), [['long', 'new'], ['short', 'old']])
    assert.equal(results[0].match.fromOriginal, true)
    assert.equal(results[1].match.fromOriginal, undefined)
    assert.equal(results[0].match.role, 'user')
    assert.match(results[0].match.snippet, /^….*图纸编号.*…$/)
    assert.ok(results[0].match.snippet.length < 190)
    assert.doesNotMatch(results[0].match.snippet, /[\uD800-\uDFFF]/u)
    assert.deepEqual(requests.filter(([path]) => path.includes('/messages')).map(([path]) => path), [originals])
})

test('search reads past the handoff page budget and links to assistant prose, excluding hidden output', async () => {
    const routes = { '/sessions': { sessions: [searchSession('long')] }, '/sessions/content-search': incomplete }
    let path = originals
    for (let seq = 6; seq > 1; seq--) {
        routes[path] = { messages: [], page: { hasMore: true, nextBeforeAt: 100, nextBeforeSeq: seq } }
        path = originals + '&beforeAt=100&beforeSeq=' + seq
    }
    const agent = data => ({ content: { role: 'agent', content: { type: 'output', data } } })
    routes[path] = { messages: [
        { id: 'correct', ...agent({ type: 'agy_message', content: '正文'.repeat(2000) + '施工日志' + '正文'.repeat(2000) }) },
        agent({ type: 'reasoning', message: '施工' }),
        agent({ type: 'tool-call', message: '施工' }),
        agent({ type: 'message', live: true, message: '施工' }),
        agent({ type: 'message', isMeta: true, message: '施工' }),
        { invokedAt: null, content: { role: 'user', content: '施工' } }
    ], page: { hasMore: false } }
    const { client } = fixture(routes)
    const { results } = await client.searchProject(searchKey, '施工')
    assert.equal(results.length, 1)
    assert.equal(results[0].match.messageId, 'correct')
    assert.equal(results[0].match.role, 'assistant')
    assert.match(results[0].match.snippet, /施工日志/)
    assert.equal((await client.searchProject(searchKey, '空白')).results.length, 0)
})

test('complete indexed results are batched by session without dropping matches after the first 50', async () => {
    const sessions = Array.from({ length: 103 }, (_, i) => searchSession(String(i), i + 1))
    const { client, requests } = fixture({
        '/sessions': { sessions },
        '/sessions/content-search': ({ body }) => {
            const { sessionIds, limit } = JSON.parse(body)
            assert.ok(sessionIds.length <= limit)
            return Response.json({ results: sessionIds.map(id => ({ session: sessions[Number(id)] })) })
        }
    })
    const { results } = await client.searchProject(searchKey, '图纸')
    assert.equal(results.length, 103)
    assert.equal(results[0].session.id, '102')
    assert.equal(requests.length, 4)
})

test('a broken search cursor, read failure or cancellation cannot be reported as zero matches', async () => {
    const controller = new AbortController()
    const page = { messages: [], page: { hasMore: true, nextBeforeAt: 1, nextBeforeSeq: 1 } }
    const next = originals + '&beforeAt=1&beforeSeq=1'
    const routes = {
        '/sessions': { sessions: [searchSession('long')] }, '/sessions/content-search': incomplete,
        [originals]: page, [next]: page
    }
    const { client } = fixture(routes)
    await assert.rejects(client.searchProject(searchKey, '图纸'), /完整读取/)
    routes[next] = () => Response.json({}, { status: 503 })
    await assert.rejects(client.searchProject(searchKey, '图纸'), /完整读取/)
    routes[next] = ({ signal }) => {
        assert.equal(signal, controller.signal)
        controller.abort()
        signal.throwIfAborted()
    }
    await assert.rejects(client.searchProject(searchKey, '图纸', controller.signal), { name: 'AbortError' })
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
            if (typeof routes[path] === 'function') return routes[path](options)
            return Response.json(routes[path] ?? { ok: true })
        }
    })
    return { client, requests }
}

const localFolder = { machineId: 'desktop', directory: 'D:\\设计 项目\\春日 [A] & #1' }
const localCheck = '/machines/desktop/paths/exists'
const recent = '/sessions?order=updatedAt'

test('a shared Codex session reads its own catalog, switching agents reads the target machine catalog', async () => {
    const current = { id: 'shared', active: true, metadata: { flavor: 'codex', capabilities: { concurrentClients: true } } }
    const { client, requests } = fixture({
        '/sessions/shared/codex-models': { models: [{ id: 'one' }] },
        '/machines/m/agent-availability': { agents: [{ agent: 'agy', available: true }] },
        '/machines/m/agy-models': { availableModels: [{ modelId: 'two' }] }
    })
    assert.equal((await client.models('m', 'codex', 'Codex', current))[0].id, 'one')
    assert.equal((await client.models('m', 'agy', 'Antigravity', current))[0].id, 'two')
    assert.deepEqual(requests.map(([path]) => path), [
        '/sessions/shared/codex-models', '/machines/m/agent-availability', '/machines/m/agy-models'
    ])
})

test('a continuation groups the new session with its source and renames only the child', async () => {
    const { directory } = localFolder
    const { client, requests } = fixture({
        [localCheck]: { exists: { [directory]: true } },
        '/machines/desktop/spawn': { type: 'success', sessionId: 'child' },
        '/sessions/child': options => {
            assert.equal(options.method, 'PATCH')
            return Response.json({ ok: true })
        }
    })
    const settings = { parentSessionId: 'source', model: 'next', permissionMode: 'request-review' }
    const id = await client.spawn(localFolder, 'agy', settings)
    await client.nameSession(id, 'Project')
    assert.deepEqual(requests, [
        [localCheck, { paths: [directory] }],
        ['/machines/desktop/spawn', { directory, agent: 'agy', sessionType: 'simple', ...settings }],
        ['/sessions/child', { name: 'Project', titleLocked: true }]
    ])
})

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

test('Neon handoffs use the same explicit effort as the home form and clear stale choices', async () => {
    const ui = readFileSync(require.resolve('../desktop/Workbench.js'), 'utf8')
    const { fillReasoningEfforts, modelSettings, antigravityModels } = runInNewContext(
        source + '\n' + ui + '\n;({fillReasoningEfforts, modelSettings, antigravityModels})',
        { Option: class { constructor(label, value) { Object.assign(this, { label, value }) } } })
    const [neon] = antigravityModels(['high', 'medium', 'low'].map(level => ({ modelId: 'gemini-4-neon-' + level })))
    const select = { replaceChildren(...items) { this.value = items[0].value } }
    fillReasoningEfforts(select, 'agy', neon)
    assert.equal(select.value, 'medium')
    assert.equal(select.disabled, false)
    const { client, requests } = fixture({
        [localCheck]: { exists: { [localFolder.directory]: true } },
        '/machines/desktop/spawn': { type: 'success', sessionId: 'child' }
    })
    await client.spawn(localFolder, 'agy', { parentSessionId: 'source', ...modelSettings('agy', neon.id, select.value) })
    assert.deepEqual(requests.at(-1)[1], {
        directory: localFolder.directory, agent: 'agy', sessionType: 'simple', parentSessionId: 'source',
        model: 'gemini-4-neon', effort: 'medium'
    })
    fillReasoningEfforts(select, 'agy', neon, 'low')
    assert.equal(select.value, 'low')
    fillReasoningEfforts(select, 'agy', { id: 'fixed' })
    assert.equal(select.disabled, true)
    assert.equal(modelSettings('agy', 'fixed', select.value).effort, undefined)
    assert.equal(modelSettings('codex', 'test', 'high').modelReasoningEffort, 'high')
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

test('switching a model reuses the session and preserves compatible effort and permissions', async () => {
    const { client, requests } = fixture()
    const session = { id: 's', active: true, metadata: { flavor: 'claude' }, effort: 'high', permissionMode: 'plan' }
    await client.changeModel(session, { id: 'next', supportedReasoningEfforts: ['low', 'high'] })
    await assert.rejects(client.changeModel({ ...session, active: false }, { id: 'x' }), /重新连接/)
    assert.deepEqual(requests, [['/sessions/s/model', { model: 'next', effort: 'high' }]])
})

test('Codex restores incompatible reasoning effort when the model change is rejected', async () => {
    const { client, requests } = fixture({ '/sessions/c/model': () => Response.json({}, { status: 409 }) })
    const session = { id: 'c', active: true, metadata: { flavor: 'codex' }, modelReasoningEffort: 'high' }
    await assert.rejects(client.changeModel(session, { id: 'next', supportedReasoningEfforts: ['low'] }), /模型切换失败/)
    assert.deepEqual(requests, [
        ['/sessions/c/model-reasoning-effort', { modelReasoningEffort: null }],
        ['/sessions/c/model', { model: 'next' }],
        ['/sessions/c/model-reasoning-effort', { modelReasoningEffort: 'high' }]
    ])
})
