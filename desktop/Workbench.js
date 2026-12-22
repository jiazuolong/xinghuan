// Runs only in the verified, top-level HAPI document. HAPI owns authentication,
// session creation, attachments and sending. The start page only prepares drafts.
function startWorkbench(css, planet) {
    if (!localStorage.getItem('hapi:newSession:agent')) localStorage.setItem('hapi:newSession:agent', 'codex')
    if (!localStorage.getItem('hapi-sidebar-width')) localStorage.setItem('hapi-sidebar-width', '304')
    // InPrivate would keep reopening these hints over the editor and menus.
    for (const hint of ['rich-composer-mentions', 'session-list-view-menu', 'session-list-search-scope']) {
        localStorage.setItem('hapi.fue.v1.' + hint, '1')
    }
    let transferId

    // Use HAPI's share-target store. Only the random transfer ID goes in the URL.
    function saveDraft(text, files) {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open('hapi-share-transfers', 1)
            request.onupgradeneeded = () => request.result.createObjectStore('transfers', { keyPath: 'id' })
            request.onerror = () => reject(request.error)
            request.onsuccess = () => {
                const db = request.result
                const id = crypto.randomUUID()
                try {
                    const tx = db.transaction('transfers', 'readwrite')
                    tx.oncomplete = () => resolve(id)
                    tx.onabort = () => reject(tx.error)
                    tx.objectStore('transfers').add({
                        id, createdAt: Date.now(), text, title: '', url: '',
                        files: files.map(blob => ({ name: blob.name, type: blob.type, blob }))
                    })
                } catch (error) {
                    reject(error)
                } finally {
                    db.close()
                }
            }
        })
    }

    function makeHome() {
        const home = document.createElement('main')
        home.className = 'xh-home'
        const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
        // Static markup only. File names and user text never enter innerHTML.
        home.innerHTML = `
            <div class="xh-start">
                ${planet}
                <h1>今天想做什么？</h1>
                <form aria-label="开始任务">
                    <textarea rows="2" aria-label="任务描述" placeholder="描述你想完成的任务…" spellcheck="false"></textarea>
                    <div class="xh-files"></div>
                    <p class="xh-upload-note">选定会话后，附件会上传到该工作台。</p>
                    <div class="xh-tools">
                        <input type="file" hidden multiple>
                        <button class="xh-attach" type="button" aria-label="添加附件" title="添加附件">
                            ${icon('M12 5v14M5 12h14')}
                        </button>
                        <label>
                            ${icon('M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z')}
                            <select aria-label="会话方式">
                                <option value="new">新建会话</option>
                                <option value="pick">选择会话</option>
                            </select>
                            ${icon('m6 9 6 6 6-6')}
                        </label>
                        <button class="xh-next" type="submit" title="下一步（Enter）">
                            下一步 ${icon('M5 12h14m-6-6 6 6-6 6')}
                        </button>
                    </div>
                    <div role="alert"></div>
                </form>
                <div class="xh-suggestions">
                    <button>${icon('M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z')}了解项目</button>
                    <button>${icon('M8 7l-5 5 5 5m8-10 5 5-5 5M14 4l-4 16')}审查代码</button>
                    <button>${icon('M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v6h6M8 13h7m-7 4h5')}整理文档</button>
                    <button>${icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5M10.5 7v4m0 3h.01')}排查问题</button>
                </div>
            </div>`
        const form = home.querySelector('form')
        const input = form.querySelector('textarea')
        const upload = form.querySelector('input')
        const mode = form.querySelector('select')
        const submit = form.querySelector('.xh-next')
        const alert = form.querySelector('[role=alert]')
        const files = []
        const prompts = [
            '请带我快速了解这个项目，介绍主要目录、核心功能和本地运行方式。',
            '请审查当前的代码改动，按影响程度列出潜在问题和建议补充的测试。',
            '请梳理这些资料，整理出摘要、核心结论和待办事项。',
            '请帮我定位下面的问题，先分析可能的原因和验证方法。\n'
        ]
        function update() {
            submit.disabled = mode.value === 'pick' && !files.length && !input.value.trim()
            alert.textContent = ''
        }
        home.querySelectorAll('.xh-suggestions button').forEach((button, i) => {
            button.onclick = () => {
                input.focus()
                const text = input.value.trim() ? '\n' + prompts[i] : prompts[i]
                input.setRangeText(text, input.value.length, input.value.length, 'end')
                update()
            }
        })
        form.querySelector('.xh-attach').onclick = () => upload.click()
        upload.onchange = () => {
            for (const file of upload.files) {
                files.push(file)
                const chip = document.createElement('button')
                chip.type = 'button'
                chip.textContent = file.name + '  ×'
                chip.title = '移除 ' + file.name
                chip.onclick = () => {
                    files.splice(files.indexOf(file), 1)
                    chip.remove()
                    update()
                }
                form.querySelector('.xh-files').append(chip)
            }
            upload.value = ''
            update()
        }
        input.oninput = mode.onchange = update
        input.onkeydown = event => {
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
            event.preventDefault()
            if (!submit.disabled) form.requestSubmit()
        }
        form.onsubmit = async event => {
            event.preventDefault()
            if (submit.disabled || home.inert) return
            const pick = mode.value === 'pick'
            if (!input.value.trim() && !files.length) {
                history.pushState(null, '', '/sessions/new')
                return
            }
            home.inert = true
            try {
                const id = await saveDraft(input.value, [...files])
                if (home.isConnected && isHome()) {
                    transferId = id
                    history.pushState(null, '', (pick ? '/share?id=' : '/sessions/new?shareTransferId=') + id)
                }
            } catch {
                alert.textContent = '无法暂存草稿，请检查附件大小和可用空间。'
            } finally {
                home.inert = false
            }
        }
        return home
    }

    const isHome = () => /^\/sessions\/?$/.test(location.pathname)

    function setupSidebar() {
        const compact = matchMedia('(width < 920px)')
        const backdrop = document.createElement('button')
        backdrop.className = 'xh-sidebar-backdrop'
        backdrop.setAttribute('aria-label', '收起侧栏')
        const closeDrawer = () => backdrop.remove()
        backdrop.onclick = closeDrawer
        compact.addEventListener('change', closeDrawer)
        navigation.addEventListener('currententrychange', closeDrawer)
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !event.defaultPrevented) closeDrawer()
        })
        document.addEventListener('xh-toggle-sidebar', () => {
            if (backdrop.isConnected) return closeDrawer()
            const rail = document.querySelector('div[style*="--sidebar-w"]')
            if (!rail) return
            const visible = rail.getClientRects().length > 0
            document.documentElement.toggleAttribute('data-xh-sidebar-collapsed', visible)
            if (visible) return
            document.querySelector('.sidebar-show-button')?.click()
            // Compact conversations normally occupy the entire window. Open the
            // list over them so the editor keeps its width and its draft.
            if (compact.matches && !isHome()) document.body.append(backdrop)
        })
    }

    document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style')
        style.textContent = css
        document.head.append(style)
        setupSidebar()
        let home = makeHome()
        // Wait only for the index outlet, never observe streaming messages.
        const pending = new MutationObserver(mount)
        function mount() {
            const pane = document.querySelector('div[style*="--sidebar-w"] ~ .relative.hidden')
            if (!pane) return
            pending.disconnect()
            pane.append(home)
        }
        function route() {
            document.documentElement.dataset.xh = location.pathname === '/sessions/new' ? 'new'
                : location.pathname === '/share' ? 'share' : ''
            pending.disconnect()
            home.remove()
            // Keep the draft on Back or Cancel. Only retire it once HAPI has
            // assigned this particular share transfer to a chat.
            if (transferId && sessionStorage.getItem('hapi.share.pendingTransferId')?.includes(transferId)) {
                transferId = null
                home = makeHome()
            }
            if (!isHome()) return
            pending.observe(document.getElementById('root'), { childList: true, subtree: true })
            mount()
        }
        navigation.addEventListener('currententrychange', route)
        route()
    }, { once: true })
}
