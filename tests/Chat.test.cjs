const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')

const source = readFileSync(require.resolve('../desktop/Chat.js'), 'utf8')
const status = runInNewContext(source + '\nchatTaskStatus')

test('online is idle only when the session list confirms it', () => {
    assert.equal(status('online', 'waiting').text, '在线 · 空闲')
    assert.equal(status('online').text, '在线')
    assert.equal(status('online', 'foreground').text, '任务运行中')
    assert.equal(status('online', 'background').text, '后台运行中')
})

test('turns and background work remain visible with the sidebar closed', () => {
    assert.equal(status('processing…').running, true)
    assert.equal(status('thinking…').text, '任务运行中')
    assert.equal(status('1 background task running').text, '后台运行中 · 1 项')
    assert.equal(status('12 background tasks running').text, '后台运行中 · 12 项')
})

test('offline, requests and voice connection take precedence over stale activity', () => {
    assert.equal(status('offline', 'foreground').text, '离线')
    assert.ok(!status('offline', 'background').running)
    for (const label of ['需要审批', '等待回答', '2 项待处理', 'Connecting...']) {
        assert.equal(status(label, 'foreground'), undefined)
    }
})
