function memoryKey(session) {
    const { machineId, path } = session.metadata ?? {}
    if (!machineId || !path) throw new Error('无法确认项目，请重新选择工作目录。')
    return sidebarKey(machineId, path)
}

function checkNotes(notes) {
    if (!Array.isArray(notes) || notes.some(n => typeof n?.text !== 'string' || !n.text.trim() ||
        typeof n.source !== 'string' || n.source.length > 100))
        throw new Error('项目记忆格式有误。')
    const size = notes.reduce((n, note) => n + note.text.length, 0)
    if (notes.length > 40 || size > 8000) throw new Error('每个项目最多固定 40 条，共 8,000 字。请精简后重试。')
    if (new Set(notes.map(note => note.text)).size !== notes.length) throw new Error('这段文字已固定。')
    return size
}

async function projectMemory(key, notes) {
    if (notes) checkNotes(notes)
    const bridge = window.chrome.webview
    const id = crypto.randomUUID()
    const failure = new Error(notes ? '未能保存记忆，请重试。' : '无法读取项目记忆，请检查本机数据。')
    return new Promise((resolve, reject) => {
        function finish(value) {
            clearTimeout(timer)
            bridge.removeEventListener('message', receive)
            try {
                const result = JSON.parse(value)
                checkNotes(result)
                resolve(result)
            } catch { reject(failure) }
        }
        function receive({ data }) {
            if (data?.type === 'project-memory' && data.id === id) finish(data.value)
        }
        const timer = setTimeout(() => finish(null), 5000)
        bridge.addEventListener('message', receive)
        bridge.postMessage({ type: 'project-memory', id, key, value: notes ? JSON.stringify(notes) : null })
    })
}

function openProjectMatch(id, match, term) {
    const path = '/sessions/' + encodeURIComponent(id)
    const params = new URLSearchParams({ messageId: match.messageId, messageQuery: term })
    history.pushState(null, '', path + '?' + params)
    if (!match.fromOriginal) return

    // HAPI highlights the exact text, but its navigation counter only knows
    // indexed messages. Confirm the actual highlight before reporting a hit.
    const observer = new MutationObserver(() => {
        if (location.pathname !== path) return stop()
        const label = document.querySelector('[data-testid="search-match-navigation"] span[title]')
        const count = label?.nextElementSibling
        if (label?.title !== term || !count?.textContent.startsWith('—/')) return
        const mark = document.querySelector('mark[data-hapi-source-search-match]')
        if (mark?.dataset.hapiSourceMessageId !== match.messageId) return
        stop()
        count.textContent = '已定位原文'
    })
    const timer = setTimeout(stop, 30000)
    function stop() {
        observer.disconnect()
        clearTimeout(timer)
    }
    observer.observe(document.getElementById('root'), { childList: true, characterData: true, subtree: true })
}

async function openProjectMemory(client, source, onSave, onAttach) {
    if (document.querySelector('.xh-memory-dialog')) return
    const dialog = document.createElement('dialog')
    dialog.className = 'xh-switch-dialog xh-memory-dialog'
    dialog.setAttribute('aria-labelledby', 'xh-memory-title')
    dialog.innerHTML = '<h2 id="xh-memory-title">项目记忆</h2><p class="xh-directory"></p>' +
        '<div class="xh-memory-body" hidden>' +
        '<div class="xh-agents" role="group" aria-label="记忆来源">' +
        '<button>已固定</button><button>当前对话</button><button>搜索项目</button></div>' +
        '<form class="xh-search" hidden><input type="search" maxlength="200" aria-label="搜索项目对话" placeholder="搜索同一项目中的对话正文" required><button>搜索</button></form>' +
        '<p role="status"></p><div class="xh-notes"></div>' +
        '<form class="xh-note-editor" hidden><label>记忆内容<textarea rows="4" required></textarea></label>' +
        '<footer><button type="button">取消</button><button type="submit">保存记忆</button></footer></form>' +
        '</div><p role="alert"></p><footer><button class="xh-add-note" hidden>＋ 添加记忆</button>' +
        '<button class="xh-close">完成</button><button class="xh-attach-notes" hidden>附到本次任务</button></footer>'
    const find = selector => dialog.querySelector(selector)
    const tabs = find('.xh-agents')
    const [saved, current, search] = tabs.children
    const form = find('.xh-search')
    const query = find('input')
    const list = find('.xh-notes')
    const status = find('[role=status]')
    const error = find('[role=alert]')
    const editor = find('.xh-note-editor')
    const input = find('textarea')
    const add = find('.xh-add-note')
    const close = find('.xh-close')
    const attach = find('.xh-attach-notes')
    attach.onclick = () => { onAttach(notes); dialog.close('attached') }
    let key, notes, session, active, searchRequest, revision = 0, changed = false, writing = false
    const canJump = !document.querySelector('.xh-switch-dialog:not(.xh-memory-dialog)')
    const route = location.pathname
    const leave = () => { if (route !== location.pathname) dialog.close() }
    navigation.addEventListener('currententrychange', leave)
    close.onclick = () => dialog.close()
    dialog.oncancel = event => {
        if (writing || !editor.hidden) event.preventDefault()
        if (!writing && !editor.hidden) endEdit()
    }
    dialog.onclose = () => {
        searchRequest?.abort()
        navigation.removeEventListener('currententrychange', leave)
        dialog.remove()
        if (changed && dialog.returnValue !== 'attached' && route === location.pathname) onSave?.(notes)
    }
    document.body.append(dialog)
    dialog.showModal()

    function select(tab, hint) {
        searchRequest?.abort()
        active = tab
        for (const item of tabs.children) item.setAttribute('aria-pressed', item === tab)
        form.hidden = tab !== search
        add.hidden = tab !== saved
        list.replaceChildren()
        status.textContent = hint
        error.textContent = ''
        return ++revision
    }
    async function save(next) {
        writing = dialog.inert = true
        try {
            notes = await projectMemory(key, next)
            changed = true
            if (!editor.hidden) endEdit()
            showSaved()
        } catch (e) {
            error.textContent = e.message
        } finally {
            writing = dialog.inert = false
        }
    }
    function endEdit() {
        editor.hidden = true
        attach.disabled = close.disabled = list.hidden = tabs.inert = false
        form.hidden = active !== search
        add.hidden = active !== saved
        error.textContent = ''
        status.textContent = editor.dataset.previous
    }
    function edit(note, index) {
        editor.dataset.previous = status.textContent
        status.textContent = note.source + ' · 保存后可在本项目的其他会话中使用。'
        error.textContent = ''
        list.hidden = form.hidden = tabs.inert = add.hidden = close.disabled = attach.disabled = true
        editor.hidden = false
        input.value = note.text
        input.focus()
        editor.onsubmit = event => {
            event.preventDefault()
            const text = input.value.trim()
            if (!text) return
            const next = notes.slice()
            next[index ?? next.length] = { source: note.source, text }
            save(next)
        }
    }
    editor.querySelector('button').onclick = endEdit
    add.onclick = () => edit({ source: '手动记录', text: '' })

    function item(note, index, jump) {
        const card = document.createElement('article')
        const heading = document.createElement('div')
        const title = document.createElement('span')
        title.textContent = title.title = note.source
        const text = document.createElement('p')
        text.textContent = note.text
        heading.append(title)
        function action(label, fn) {
            const button = document.createElement('button')
            button.textContent = label
            button.onclick = fn
            heading.append(button)
            return button
        }
        if (jump && canJump)
            action('查看原文', () => { dialog.close(); jump() })
        if (index !== undefined) {
            action('编辑', () => edit(note, index))
            const remove = action('移除', () => {
                if (remove.textContent === '确认移除') save(notes.filter((_, i) => i !== index))
                else remove.textContent = '确认移除'
            })
            remove.onblur = () => { remove.textContent = '移除' }
        } else {
            const pinned = notes.some(n => n.text === note.text)
            action(pinned ? '已固定' : '固定', () => edit(note)).disabled = pinned
        }
        card.append(heading, text)
        list.append(card)
    }
    function showSaved() {
        const size = checkNotes(notes)
        saved.textContent = '已固定 ' + notes.length
        attach.hidden = !onAttach || !notes.length
        select(saved, size.toLocaleString() + ' / 8,000 字 · 仅保存在本机，切换代理前可逐条取消。')
        if (!notes.length) list.textContent = '把重要的要求或决定记在这里，也可以从对话中固定原文。'
        notes.forEach((note, i) => item(note, i))
    }
    saved.onclick = showSaved
    function title(s) {
        return (s.metadata.name || s.metadata.summary?.text || s.id).slice(0, 80).replace(/[\uD800-\uDBFF]$/, '')
    }
    current.onclick = async () => {
        const ticket = select(current, '正在读取对话…')
        try {
            const history = await client.history(session.id)
            if (ticket !== revision) return
            status.textContent = history.partial ? '仅显示开头和最近的消息。更多内容可用「搜索项目」查找。'
                : '共 ' + history.turns.length + ' 条消息，固定前可以编辑。'
            for (const [role, text] of history.turns.reverse())
                item({ text, source: handoffRoles[role] + ' · ' + title(session) })
        } catch (e) {
            if (ticket === revision) status.textContent = e.message
        }
    }
    search.onclick = () => {
        select(search, '输入至少两个字符，每个会话显示最近一条匹配摘录。')
        query.focus()
    }
    form.onsubmit = async event => {
        event.preventDefault()
        const term = query.value.trim()
        if (!term) return
        const ticket = select(search, '正在搜索项目并核对长消息…')
        searchRequest = new AbortController()
        try {
            const { results } = await client.searchProject(key, term, searchRequest.signal)
            if (ticket !== revision) return
            status.textContent = '找到 ' + results.length + ' 个会话。固定前请核对摘录。'
            for (const { session: hit, match } of results) {
                const speaker = match.role === 'user' ? '用户' : '助手'
                item({ source: speaker + '摘录 · ' + title(hit), text: match.snippet }, undefined,
                    () => openProjectMatch(hit.id, match, term))
            }
        } catch (e) {
            if (ticket === revision && !searchRequest.signal.aborted) status.textContent = e.message
        }
    }
    try {
        session = typeof source === 'string' ? await client.details(source) : source
        key = memoryKey(session)
        find('.xh-directory').textContent = session.metadata.path
        current.hidden = !session.id
        notes = await projectMemory(key)
        find('.xh-memory-body').hidden = false
        showSaved()
    } catch (e) {
        error.textContent = e.message
    }
}
