const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')

const source = readFileSync(require.resolve('../desktop/SidebarProjects.js'), 'utf8')
const key = runInNewContext(source + '\nsidebarKey')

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
    receive({ data: { type: 'sidebar-projects', hidden } })
    sidebar.restore({ machineId: 'local', directory: 'D:/archive/docs' })
    sidebar.restore({ machineId: 'local', directory: 'd:/DOCS/' })
    assert.deepEqual(requests, [['sidebar-projects'], ['sidebar-projects', 'show', hidden[0]]])
})
