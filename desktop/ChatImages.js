// Use the same attachment metadata and size limit as HAPI's chat composer.
async function attachmentPreview(file) {
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) return
    return new Promise(resolve => {
        const reader = new FileReader()
        reader.onloadend = () => resolve(reader.result || undefined)
        reader.readAsDataURL(file)
    })
}

// HAPI file links carry a UTF-8 path in base64. Never fetch the link itself.
function chatFilePath(href, id) {
    const prefix = '/sessions/' + id + '/file?'
    if (!href.startsWith(prefix)) return
    const params = new URLSearchParams(href.slice(prefix.length))
    if (params.get('origin') !== 'chat') return
    try {
        const bytes = Uint8Array.from(atob(params.get('path')), c => c.charCodeAt(0))
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch { return }
}

function chatImagePath(raw) {
    if (!raw) return
    let path
    try {
        path = decodeURIComponent(raw).replaceAll('\\', '/').replace(/^\/(?=[a-z]:\/)/i, '').replace(/^\.\//, '')
    } catch { return }
    if (!/\.(?:apng|avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(path)) return
    if (path.includes('//') || /^~\/|(?:^|\/)\.\.(?:\/|$)|[\x00-\x1f?#]/.test(path)) return
    if (path.replace(/^[a-z]:\//i, '').includes(':')) return
    return path
}

function workspaceImagePath(path, directory) {
    if (!directory) return
    const root = directory.replaceAll('\\', '/').replace(/\/+$/, '') + '/'
    const windows = /^[a-z]:\//i.test(root)
    if (windows ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root))
        return path.slice(root.length)
}

function importedImagePath(id, name) {
    // The index lives in a writable project. Only accept relative image names under this session.
    if (typeof name !== 'string' || /^(?:\/|[a-z]:)|(?:^|\/)\.\//i.test(name) ||
        chatImagePath(encodeURIComponent(name)) !== name) return
    return '.anygent-images/' + id + '/' + name
}

function showChatImage(image, images = [image]) {
    let index = images.indexOf(image)
    const dialog = document.createElement('dialog')
    dialog.className = 'xh-viewer'
    dialog.setAttribute('aria-label', '图片预览')
    dialog.innerHTML = '<header><span aria-live="polite"></span>' +
        '<button type="button" aria-label="上一张">‹</button><button type="button" aria-label="下一张">›</button>' +
        '<button type="button" aria-label="关闭预览" title="关闭预览 (Esc)" autofocus>×</button></header>' +
        '<div><button type="button" title="切换原始大小"></button></div>'
    const [prev, next, close] = dialog.querySelectorAll('header button')
    const stage = dialog.querySelector('div')
    const zoom = stage.querySelector('button')
    function show(i) {
        if (!images[i]) return
        index = i
        const current = images[i]
        const position = images.length > 1 ? (i + 1) + ' / ' + images.length + '　' : ''
        dialog.querySelector('span').textContent = position + current.alt + ' · ' +
            current.naturalWidth + ' × ' + current.naturalHeight
        prev.disabled = i === 0
        next.disabled = i === images.length - 1
        zoom.classList.remove('xh-actual')
        zoom.style.setProperty('--xh-ratio', current.naturalWidth / current.naturalHeight)
        zoom.replaceChildren(current.cloneNode())
    }
    prev.hidden = next.hidden = images.length === 1
    prev.onclick = () => show(index - 1)
    next.onclick = () => show(index + 1)
    dialog.onkeydown = event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            show(index + (event.key === 'ArrowLeft' ? -1 : 1))
        }
        event.stopPropagation()
    }
    zoom.onclick = () => zoom.classList.toggle('xh-actual')
    close.onclick = () => dialog.close()
    stage.onclick = event => { if (event.target === stage) dialog.close() }
    dialog.onclose = () => dialog.remove()
    show(index)
    document.body.append(dialog)
    dialog.showModal()
}

function setupChatImages(client) {
    const markdown = '.happy-thread-messages .happy-message .aui-md[data-status="complete"]'
    const candidates = 'a.aui-md-a, .aui-md-code:not(pre code, a code), .aui-md-p:not(:has(*)), ' +
        '.aui-md-a-inert[title^="/"], [data-hapi-markdown-image-fallback][title^="/"]'
    const signatures = new WeakMap()
    const imported = new WeakSet()
    let id, directory, imageIndex

    async function readImage(session, path, label) {
        const content = await client.readPreviewFile(session, path)
        const ext = path.split('.').pop().toLowerCase()
        const type = { jpg: 'jpeg', svg: 'svg+xml', ico: 'x-icon' }[ext] || ext
        const image = new Image()
        image.alt = label || path.split('/').pop()
        image.src = 'data:image/' + type + ';base64,' + content
        await image.decode()
        return image
    }

    async function load(button, path, label) {
        try {
            const session = id
            if (/^(?:\/|[a-z]:\/)/i.test(path)) {
                directory ??= client.details(id).then(s => s.metadata.path)
                path = workspaceImagePath(path, await directory)
            }
            if (!path || !button.isConnected || session !== id) return button.remove()
            const image = await readImage(session, path, label)
            if (!button.isConnected || session !== id) return button.remove()
            button.append(image)
            button.title = '放大查看 · ' + path.split('/').pop()
            button.onclick = () => showChatImage(image, [...button.closest('.aui-md').querySelectorAll('.xh-images img')])
            button.disabled = false
        } catch {
            // The original file link remains usable if the runner cannot preview it.
            button.remove()
        }
    }

    async function readIndex(session) {
        directory ??= client.details(session).then(s => s.metadata.path)
        if (!/[\\/]Anygent[\\/]/.test(await directory) || session !== id) return
        const data = await client.readPreviewFile(session, '.anygent-images/' + session + '/index.json')
        return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data), c => c.charCodeAt(0))))
    }

    async function renderImported(block) {
        const nodes = block.querySelectorAll(
            '[data-hapi-markdown-image-fallback][title^="sandbox:/mnt/data/"], a.aui-md-a[href="#"]')
        if (!nodes.length) return
        const session = id
        // A project need not contain any imported images.
        const index = await (imageIndex ??= readIndex(session).catch(() => null))
        if (!index || !block.isConnected || session !== id) return
        const ids = block.closest('.happy-message')?.dataset.hapiSourceMessageIds
        if (!ids) return
        const refs = ids.split(/[,\s]+/).flatMap(key => index[key] || []).filter(Array.isArray)
        for (const node of nodes) {
            const link = node.matches('a')
            const label = node.textContent.trim()
            const name = link ? null : chatImagePath(node.title.slice('sandbox:/mnt/data/'.length))
            const match = refs.findIndex(([text, file]) => link ? text === label : text === null && file === name)
            if (match < 0) continue
            const path = importedImagePath(session, refs.splice(match, 1)[0][1])
            if (!path || imported.has(node)) continue
            imported.add(node)
            if (link) {
                node.addEventListener('click', async event => {
                    event.preventDefault()
                    event.stopPropagation()
                    try {
                        const image = await readImage(session, path, label)
                        if (session === id && node.isConnected) showChatImage(image)
                    } catch { node.title = '无法读取图片' }
                })
            } else {
                const gallery = document.createElement('span')
                gallery.className = 'xh-images xh-inline'
                const button = document.createElement('button')
                button.type = 'button'
                gallery.append(button)
                node.after(gallery)
                load(button, path, label)
            }
        }
    }

    function render(block) {
        // Native Markdown thumbnails expose their filenames once the reads finish.
        if (block.querySelector('[data-hapi-markdown-image-loading]')) return
        renderImported(block)
        const paths = new Map()
        const native = new Set([...block.querySelectorAll('[data-image-preview-file-name]')]
            .map(item => item.dataset.imagePreviewFileName))
        for (const node of block.querySelectorAll(candidates)) {
            const label = node.textContent.trim()
            if (node.matches('p') && !/^(?:\/|[a-z]:[\\/]|\.\/|\S+$)/i.test(label)) continue
            const raw = node.matches('a') ? chatFilePath(node.getAttribute('href') || '', id)
                : node.matches('code, p') ? label : node.title
            const path = chatImagePath(raw)
            if (!path || native.has(path.split('/').pop()) || paths.has(path)) continue
            paths.set(path, label)
        }
        const previous = block.querySelector(':scope > .xh-images:not(.xh-inline)')
        if (!previous && !paths.size) return
        const key = JSON.stringify([id, ...paths])
        if (signatures.get(previous) === key) return
        previous?.remove()
        if (!paths.size) return
        const gallery = document.createElement('div')
        gallery.className = 'xh-images'
        signatures.set(gallery, key)
        block.append(gallery)
        for (const [path, label] of paths) {
            const button = document.createElement('button')
            button.type = 'button'
            button.disabled = true
            gallery.append(button)
            load(button, path, label)
        }
    }

    // Read only completed messages near the viewport, including older pages of history.
    const visible = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (!isIntersecting) continue
            visible.unobserve(target)
            if (id && target.isConnected && target.matches(markdown)) render(target)
        }
    }, { rootMargin: '240px' })
    const changes = new MutationObserver(records => {
        for (const { target, addedNodes, removedNodes, type } of records) {
            if (target.closest('.xh-images')) continue
            const block = target.closest(markdown)
            if (block) {
                if (type === 'attributes' || [...addedNodes, ...removedNodes].some(n => n.nodeType === 1 && !n.matches('.xh-images')))
                    visible.observe(block)
                continue
            }
            for (const node of addedNodes) {
                if (node.nodeType !== 1) continue
                if (node.matches(markdown)) visible.observe(node)
                for (const child of node.querySelectorAll(markdown)) visible.observe(child)
            }
        }
    })
    function route() {
        const next = location.pathname.match(/^\/sessions\/(?!new\/?$)([\w-]+)\/?$/)?.[1]
        if (next === id) return
        changes.disconnect()
        visible.disconnect()
        visible.takeRecords()
        document.querySelector('.xh-viewer')?.close()
        id = next
        directory = null
        imageIndex = null
        if (!id) return
        changes.observe(document.getElementById('root'), {
            childList: true, subtree: true, attributeFilter: ['data-status', 'href']
        })
    }
    navigation.addEventListener('currententrychange', route)
    route()
    if (id) for (const block of document.querySelectorAll(markdown)) visible.observe(block)
}
