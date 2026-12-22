const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')

const source = readFileSync(require.resolve('../desktop/ChatImages.js'), 'utf8')
const { chatFilePath, chatImagePath, workspaceImagePath, attachmentPreview } = runInNewContext(
    source + '\n;({ chatFilePath, chatImagePath, workspaceImagePath, attachmentPreview })',
    {
        URLSearchParams, TextDecoder, atob,
        FileReader: class {
            readAsDataURL(file) {
                this.result = file.data
                this.onloadend()
            }
        }
    }
)

test('only current-session file links from the chat are decoded', () => {
    const raw = '图像/测试 1.png'
    const params = new URLSearchParams({ path: Buffer.from(raw).toString('base64'), origin: 'chat' })
    const href = '/sessions/demo/file?' + params
    assert.equal(chatFilePath(href, 'demo'), raw)
    assert.equal(chatFilePath(href, 'other'), undefined)
    assert.equal(chatFilePath('https://example.invalid' + href, 'demo'), undefined)
    assert.equal(chatFilePath(href.replace('origin=chat', 'origin=files'), 'demo'), undefined)
    assert.equal(chatFilePath('/sessions/demo/file?origin=chat&path=bad!', 'demo'), undefined)
})

test('image references support Unicode, escaped spaces and Windows drive paths', () => {
    assert.equal(chatImagePath('./输出/第一%20版.PNG'), '输出/第一 版.PNG')
    assert.equal(chatImagePath('/C:/Demo/assets/a.webp'), 'C:/Demo/assets/a.webp')
    assert.equal(chatImagePath('C:\\Demo\\图.jpg'), 'C:/Demo/图.jpg')
    assert.equal(chatImagePath('/srv/demo/photo.avif'), '/srv/demo/photo.avif')
})

test('ordinary files, URI schemes, network paths and traversal never become previews', () => {
    for (const path of ['a.png.txt', 'https://example.invalid/a.jpg', 'data:image/png,x.png', 'file:///a.png',
        'C:relative.png', '//host/a.png', '\\\\host\\share\\a.png', '../a.png', 'dir\\..\\a.png',
        '%2E%2E%2Fa.png', 'a%00.png', 'a%xx.png', '~/a.png', 'image.svg?name=a.png']) {
        assert.equal(chatImagePath(path), undefined, path)
    }
})

test('absolute paths stay within the workspace, using the session platform casing rules', () => {
    assert.equal(workspaceImagePath('c:/demo/a.jpg', 'C:\\Demo\\'), 'a.jpg')
    assert.equal(workspaceImagePath('/srv/demo/img/a.jpg', '/srv/demo'), 'img/a.jpg')
    assert.equal(workspaceImagePath('/srv/Demo/img/a.jpg', '/srv/demo'), undefined)
    assert.equal(workspaceImagePath('C:/Demo-copy/a.jpg', 'C:\\Demo'), undefined)
    assert.equal(workspaceImagePath('/img/a.jpg', ''), undefined)
})

test('home attachments use HAPI preview metadata only for images up to 5 MiB', async () => {
    const image = { type: 'image/png', size: 5 * 1024 * 1024, data: 'data:image/png;base64,AA==' }
    assert.equal(await attachmentPreview(image), image.data)
    assert.equal(await attachmentPreview({ ...image, size: image.size + 1 }), undefined)
    assert.equal(await attachmentPreview({ ...image, type: 'text/plain' }), undefined)
    assert.equal(await attachmentPreview({ ...image, data: null }), undefined)
})
