const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')
const { webcrypto } = require('node:crypto')

const source = ['TaskClient', 'Handoff', 'SidebarProjects', 'ProjectMemory'].map(name =>
    readFileSync(require.resolve('../desktop/' + name + '.js'), 'utf8')).join('\n')
const bridge = new EventTarget()
const { visibleTurns, continuationText, planHandoff, checkNotes, memoryKey, projectMemory, taskTitle } =
    runInNewContext(source + '\n;({ visibleTurns, continuationText, planHandoff, checkNotes, memoryKey, projectMemory, taskTitle })',
        { window: { chrome: { webview: bridge } }, crypto: webcrypto, setTimeout, clearTimeout })
const note = text => ({ source: '手动记录', text })

test('original search jumps confirm the requested highlight and preserve valid HAPI counts', () => {
    const count = { textContent: '—/0' }
    const label = { title: '图纸', nextElementSibling: count }
    const mark = { dataset: { hapiSourceMessageId: 'other' } }
    let observe, url
    const jump = runInNewContext(source + '\nopenProjectMatch', {
        URLSearchParams, setTimeout, clearTimeout, location: { pathname: '/sessions/project' },
        history: { pushState: (_, __, path) => { url = path } },
        document: { getElementById() {}, querySelector: selector => selector.startsWith('mark') ? mark : label },
        MutationObserver: class {
            constructor(callback) { observe = callback }
            observe() {}
            disconnect() { observe = null }
        }
    })
    jump('project', { messageId: 'id+1' }, '图纸')
    assert.equal(observe, undefined)
    jump('project', { messageId: 'id+1', fromOriginal: true }, '图纸')
    assert.equal(url, '/sessions/project?messageId=id%2B1&messageQuery=%E5%9B%BE%E7%BA%B8')
    observe()
    assert.equal(count.textContent, '—/0')
    mark.dataset.hapiSourceMessageId = 'id+1'
    count.textContent = '1/2'
    observe()
    assert.equal(count.textContent, '1/2')
    count.textContent = '—/0'
    observe()
    assert.equal(count.textContent, '已定位原文')
    assert.equal(observe, null)
})

test('a new home handoff title uses the request alone, even with attachments or long Unicode input', () => {
    assert.equal(taskTitle('  请核对\n  数量。 '), '请核对 数量。')
    assert.equal(taskTitle('  '), '带背景资料的任务')
    assert.equal(taskTitle('a'.repeat(63) + '🪐'), 'a'.repeat(63))
})

test('the report example retains early instructions and both versions of a decision', () => {
    const turns = [['user', '必须保留原始表格，禁止覆盖。'], ['agent', '决定采用 CSV 格式。'],
        ['user', '改用 XLSX 格式。'], ['user', '客户姓名打码。']]
    for (let i = 1; i <= 40; i++) turns.push([i % 2 ? 'user' : 'agent', '第' + i + '条：' +
        (i % 2 ? '请检查表中各区域的当季销售数字与上年同期数据是否吻合，按门店和月份列出偏差。'
            : '数据校对记录，门店按区域排列，列名依次为编号、门店、月份、地区、销售额及同比数据。').repeat(20)])
    const result = planHandoff(turns, [])
    assert.equal(turns.reduce((sum, [, s]) => sum + s.length, 0), 31835)
    assert.ok(result.reduce((sum, row) => sum + row.text.length, 0) <= 12000)
    assert.equal(result.at(-1).text, turns.at(-1)[1])
    for (let i = 0; i < 4; i++) {
        assert.equal(result[i].text, turns[i][1])
        assert.equal(result[i].role, turns[i][0])
    }
})

test('pinned text wins, while obsolete references are not copied to the next handoff', () => {
    const original = [['user', '开头'], ['memory', '已移除'], ['agent', '答复']]
    const text = continuationText(original, '新问题')
    const turns = visibleTurns([{ localId: 'xh-switch-test', content: { role: 'user', content: text } }])
    const result = planHandoff(turns, [note('开头'), note('新要求')])
    assert.equal(result.length, 4)
    assert.equal(result[0].role, 'memory')
    assert.equal(result[1].text, '新要求')
    assert.equal(result[3].text, '新问题')
    assert.ok(result.every(row => !row.text.includes('已移除')))
    assert.equal(planHandoff([], [note('固定')])[0].text, '固定')
})

test('decisions in one message stay chronological and a long reply cannot displace the latest request', () => {
    const turns = [['user', '导出表格。'], ['agent', '决定采用 CSV。改用 XLSX。'],
        ['user', '再算一下当天人数。'], ['agent', '数据'.repeat(10000)]]
    const result = planHandoff(turns, [])
    assert.deepEqual(Array.from(result.slice(0, -1), item => item.text),
        ['导出表格。', '决定采用 CSV。', '改用 XLSX。', '再算一下当天人数。'])
})

test('even a full memory leaves room for the latest message and safe Unicode boundaries', () => {
    const notes = Array.from({ length: 40 }, (_, i) => note(String(i).padEnd(200, 'a')))
    const turns = Array.from({ length: 100 }, (_, i) => ['user', i + '😀'.repeat(18000) + '结尾'])
    const items = planHandoff(turns, notes)
    assert.equal(checkNotes(notes), 8000)
    assert.equal(items.filter(r => r.role === 'memory').length, 40)
    assert.ok(items.length <= 60)
    assert.ok(items.reduce((n, item) => n + item.text.length, 0) <= 12000)
    assert.ok(items.at(-1).text.startsWith('99'))
    assert.ok(items.at(-1).text.endsWith('结尾'))
    assert.ok(items.every(item => item.text.isWellFormed()))
    assert.throws(() => checkNotes([...notes, note('x')]))
    assert.throws(() => checkNotes([note('a'.repeat(8001))]))
    assert.throws(() => checkNotes([note('a'), note('a')]))
    assert.throws(() => checkNotes([note(' ')]))
})

test('project identity requires machine and directory, respecting Linux case', () => {
    const key = (machineId, path) => memoryKey({ metadata: { machineId, path } })
    assert.throws(() => key(null, '/project'))
    assert.notEqual(key('a', '/p'), key('a', '/P'))
    assert.notEqual(key('a', '/p'), key('b', '/p'))
    assert.equal(key('a', 'C:/Project'), key('a', 'c:\\project\\'))
})

test('independent memory replies cannot be swapped, and storage failures are surfaced', async () => {
    const pending = []
    bridge.postMessage = data => pending.push(data)
    const send = (data, value) => bridge.dispatchEvent(new MessageEvent('message', { data: { ...data, value } }))
    const first = projectMemory('one', [note('one')])
    const second = projectMemory('two')
    send(pending[1], '[]')
    send(pending[0], pending[0].value)
    assert.equal((await first)[0].text, 'one')
    assert.equal((await second).length, 0)
    const failed = projectMemory('three')
    send(pending[2], null)
    await assert.rejects(failed, /无法读取/)
})
