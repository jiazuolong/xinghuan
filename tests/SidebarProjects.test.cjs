const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')

const source = readFileSync(require.resolve('../desktop/SidebarProjects.js'), 'utf8')
const key = runInNewContext(source + '\nsidebarKey')
const reorder = runInNewContext(source + '\nreorderProjects')
const select = runInNewContext(source + '\nselectProjects')

test('multi-select toggles individual projects without changing the previous set', () => {
    const visible = ['A', 'B', 'C']
    const selected = new Set(['A'])
    const next = select(visible, selected, 'C', 'A', false, true)
    assert.deepEqual([...selected], ['A'])
    assert.deepEqual([...next], ['A', 'C'])
    assert.deepEqual([...select(visible, next, 'A', 'C', false, false)], ['C'])
})

test('Shift follows visible sort order in both directions, Ctrl+Shift extends the selection', () => {
    const visible = ['C', 'A', 'D', 'B']
    const selected = new Set(['B'])
    assert.deepEqual([...select(visible, selected, 'C', 'D', true, false)], ['C', 'A', 'D'])
    assert.deepEqual([...select(visible, selected, 'D', 'C', true, true)], ['B', 'C', 'A', 'D'])
    assert.deepEqual([...select(visible, selected, 'A', 'hidden', true, false)], ['B', 'A'])
})

test('a first drag can move a whole project to either end without modifying the source', () => {
    const visible = ['A', 'B', 'C']
    assert.deepEqual([...reorder([], visible, 0, 2)], ['B', 'C', 'A'])
    assert.deepEqual([...reorder([], visible, 2, 0)], ['C', 'A', 'B'])
    assert.deepEqual(visible, ['A', 'B', 'C'])
})

test('dragging a filtered list keeps hidden projects in their saved slots', () => {
    const saved = ['A', 'B', 'C', 'D', 'E']
    assert.deepEqual([...reorder(saved, ['B', 'D'], 1, 0)], ['A', 'D', 'C', 'B', 'E'])
    assert.deepEqual(saved, ['A', 'B', 'C', 'D', 'E'])
})

test('a new project can be moved from the top without losing a removed project', () => {
    const moved = reorder(['A', 'B', 'C'], ['new', 'A', 'C'], 0, 1)
    assert.deepEqual([...moved], ['A', 'new', 'B', 'C'])
    assert.deepEqual([...reorder(moved, ['A', 'new', 'B', 'C'], 2, 3)], ['A', 'new', 'C', 'B'])
})

test('Windows projects use the whole directory regardless of case or trailing separator', () => {
    const project = key('', 'D:\\工作\\Demo')
    assert.equal(project, key('', 'd:/工作/demo/'))
    assert.notEqual(project, key('', 'D:/archive/Demo'))
    assert.notEqual(project, key('', 'E:/工作/Demo'))
    assert.notEqual(project, key('', 'D:/工作/Demo/docs'))
    assert.equal(key('', '\\\\share\\team\\Demo'), key('', '\\\\SHARE\\team\\demo\\'))
})

test('remote projects distinguish machines and preserve Linux path case', () => {
    const project = key('first', '/srv/demo/')
    assert.equal(project, key('first', '/srv/demo'))
    assert.notEqual(project, key('first', '/srv/Demo'))
    assert.notEqual(project, key('second', '/srv/demo'))
})

test('reopening a removed folder restores only its sidebar entry', () => {
    const requests = []
    let receive
    const webview = {
        addEventListener(event, handler) { if (event === 'message') receive = handler },
        postMessage(message) { requests.push([...message]) }
    }
    const sidebar = runInNewContext(source + '\nsetupSidebarProjects(true, () => "")', {
        window: { chrome: { webview } },
        document: { addEventListener() {} },
        MutationObserver: class {}
    })
    const hidden = [key('', 'D:/docs'), key('', 'D:/other')]
    receive({ data: { type: 'sidebar-projects', hidden, order: [] } })
    sidebar.restore({ machineId: 'local', directory: 'D:/archive/docs' })
    sidebar.restore({ machineId: 'local', directory: 'd:/DOCS/' })
    assert.deepEqual(requests, [['sidebar-projects'], ['sidebar-projects', 'show', hidden[0]]])
})
