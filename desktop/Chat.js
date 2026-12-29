// HAPI's composer reports "online" between turns, even when the session
// list still reports an open tool call. Keep its approval buttons untouched.
function chatTaskStatus(label, activity) {
    if (label === 'offline') return { text: '离线' }
    const background = /^(\d+) background tasks? running$/.exec(label)
    if (background) return { text: '后台运行中 · ' + background[1] + ' 项', running: true }
    if (/^[a-z]+…$/.test(label) || (label === 'online' && activity === 'foreground')) {
        return { text: '任务运行中', running: true }
    }
    if (label !== 'online') return
    if (activity === 'background') return { text: '后台运行中', running: true }
    // A search or collapsed project may have removed the row from the list.
    return { text: activity === 'waiting' ? '在线 · 空闲' : '在线' }
}

// Adapt HAPI 0.37.3's own composer. Its editor, buttons, menus and handlers
// stay mounted, including while switching models or waiting for approval.
function setupChat({ agents, icon, modeNames, levels, plus, shield, bars, chevron, client, continueRecord }) {
    const toolbar = '[data-testid="composer-toolbar-items"]'
    const effortNames = { ...levels, default: '默认', '默认强度': '默认', 'default effort': '默认' }
    const permissionNames = {
        Default: modeNames.default, 'Read Only': modeNames['read-only'], 'Accept Edits': modeNames.acceptEdits,
        'Plan Mode': modeNames.plan, 'Request Review': modeNames['request-review'],
        'Always Proceed': modeNames['always-proceed'], 'Safe Yolo': 'Safe Yolo', 'Ask Mode': '询问模式',
        'Debug Mode': '调试模式'
    }
    function permissionName(label) {
        if (label !== 'Yolo' && label !== 'Auto') return permissionNames[label]
        const agent = document.querySelector('[data-testid="session-header-project"]')?.previousElementSibling?.lastChild?.textContent
        if (label === 'Yolo') return agent === 'claude' ? modeNames.bypassPermissions : modeNames.yolo
        return agent === 'codex' ? modeNames.autoReview : modeNames.auto
    }

    function addMore(bar) {
        const more = document.createElement('button')
        more.type = 'button'
        more.className = 'xh-more'
        more.title = '更多工具'
        more.setAttribute('aria-label', more.title)
        more.setAttribute('aria-expanded', 'false')
        more.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
            '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>'
        more.onclick = () => more.setAttribute('aria-expanded', more.getAttribute('aria-expanded') !== 'true')
        const permission = bar.querySelector('.settings-button')?.parentElement
        bar.insertBefore(more, permission?.nextSibling ?? bar.firstChild)
    }

    // Keep the native rename dialog, title lock and draft transfer on reopen.
    const header = '.max-w-content:has(> .min-w-0 > .truncate.font-semibold)'
    function headerAction(labels) {
        const trigger = document.querySelector(header + ' > button[aria-haspopup="menu"]')
        if (!trigger) return
        const route = location.pathname
        if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click()
        requestAnimationFrame(() => {
            if (!trigger.isConnected || location.pathname !== route) return
            const menu = document.getElementById(trigger.getAttribute('aria-controls'))
            const action = [...menu?.querySelectorAll('button[role="menuitem"]') ?? []]
                .find(item => labels.includes(item.textContent.trim()))
            if (action && action.getAttribute('aria-disabled') !== 'true') action.click()
        })
    }
    function decorateHeader() {
        const title = document.querySelector(header + ' > .min-w-0 > .truncate.font-semibold')
        if (!title || title.parentElement.querySelector('.xh-rename')) return
        const rename = document.createElement('button')
        rename.type = 'button'
        rename.className = 'xh-rename'
        rename.title = '重命名会话'
        rename.setAttribute('aria-label', rename.title)
        rename.innerHTML = icon('M14 5l5 5M3 21l5-1L21 7l-5-5L3 15z')
        rename.onclick = () => headerAction(['重命名', 'Rename'])
        title.ondblclick = rename.onclick
        title.after(rename)
        const switcher = document.createElement('button')
        switcher.type = 'button'
        switcher.className = 'xh-switch'
        switcher.title = '切换模型 / 代理'
        switcher.setAttribute('aria-haspopup', 'dialog')
        switcher.innerHTML = icon('M3 7h17l-4-4M21 17H4l4 4') + '切换模型 / 代理'
        switcher.onclick = () => openSessionSwitch(client, agents)
        const memory = document.createElement('button')
        memory.type = 'button'
        memory.className = 'xh-memory'
        memory.title = '项目记忆'
        memory.setAttribute('aria-haspopup', 'dialog')
        memory.innerHTML = icon('M6 3h12v18l-6-4-6 4z') + '项目记忆'
        memory.onclick = () => {
            const id = location.pathname.match(/^\/sessions\/([\w-]+)\/?$/)?.[1]
            if (id) openProjectMemory(client, id)
        }
        title.parentElement.after(memory, switcher)
    }

    // Offline sessions have no model controls until reopened. Use the header
    // action so HAPI can transfer the draft if the session ID changes.
    function addReopen(bar) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'xh-reopen'
        button.dataset.route = location.pathname
        button.textContent = '连接以选择模型'
        const id = location.pathname.match(/^\/sessions\/([a-zA-Z0-9_-]+)\/?$/)?.[1]
        if (id && client) client.details(id).then(session => {
            if (!button.isConnected || !isAnygentRecord(session)) return
            button.textContent = '带历史新开会话'
            button.onclick = () => {
                if (location.pathname.split('/')[2] === id) continueRecord(id)
            }
        }).catch(() => {})
        button.onclick = () => headerAction(['重新打开', 'Reopen'])
        bar.append(button)
    }

    function decorate(bar, status) {
        if (!bar.querySelector('.xh-more')) addMore(bar)
        const badge = [...status.querySelectorAll(':scope > span')].find(s => permissionName(s.textContent))
        const gear = bar.querySelector('.settings-button')
        if (gear) {
            const name = badge ? permissionName(badge.textContent) : modeNames.default
            gear.dataset.xhLabel = name
            gear.title = '权限与会话设置 · ' + name
            gear.setAttribute('aria-label', gear.title)
            gear.toggleAttribute('data-xh-warning', !!badge?.classList.contains('text-red-500'))
            if (badge) badge.dataset.xhPermission = ''
        }
        for (const slot of bar.querySelectorAll(':scope > div')) {
            const button = slot.querySelector('button')
            if (!button) continue
            const name = button.getAttribute('aria-label')
            let kind = 'extra', art = ''
            if (button === gear) {
                kind = 'permission'
                art = shield + chevron
            } else if (['添加文件', 'Attach file', '添加附件', 'Add attachment'].includes(name)) {
                kind = 'attach'
                art = plus
            } else if (['中止', 'Abort'].includes(name)) {
                kind = 'abort'
            } else if (button.matches(':has(> svg[width="10"])')) {
                // These two HAPI value buttons share a chevron. Either may be
                // absent, depending on the agent and its current capabilities.
                const value = button.textContent.trim()
                const effort = effortNames[value.toLowerCase()]
                kind = effort && value !== 'Default' ? 'effort' : 'model'
                button.dataset.xhLabel = kind === 'effort' ? effort : value === 'Default' ? '默认模型' : value
                button.title = (kind === 'effort' ? '推理强度' : '模型') + ' · ' + button.dataset.xhLabel
                button.setAttribute('aria-label', button.title)
                if (kind === 'effort') art = bars
            } else if (button.getAttribute('aria-pressed') === 'true' || button.hasAttribute('data-testid')) {
                kind = 'active'
            }
            slot.dataset.xhItem = kind
            if (art && !button.querySelector('.xh-art')) {
                // Only static SVG from the home composer is inserted as HTML.
                button.insertAdjacentHTML('afterbegin', '<span class="xh-art" aria-hidden="true">' + art + '</span>')
            }
        }
    }

    // The gear opens a combined sheet. Keep permissions first and omit only
    // sections that have their own direct trigger in this particular session.
    function styleMenu(form, bar) {
        const menu = form.querySelector(':scope > .absolute > div > .overflow-y-auto')
        if (!menu) return
        const sections = { '权限模式': 'permission', 'Permission Mode': 'permission',
            '推理强度': 'effort', Effort: 'effort', '模型': 'model', Model: 'model' }
        const headings = [...menu.querySelectorAll(':scope > .py-2 > .font-semibold')]
        const types = headings.map(h => sections[h.textContent]).filter(Boolean)
        if (!types.length) return
        menu.dataset.xhMenu = types.includes('permission') ? 'permission' : types[0]
        for (const heading of headings) {
            const type = sections[heading.textContent]
            const section = heading.parentElement
            section.dataset.xhSection = type || 'other'
            section.hidden = menu.dataset.xhMenu === 'permission' && ['model', 'effort'].includes(type)
                && !!bar.querySelector('[data-xh-item="' + type + '"]')
            if (type === 'model' || section.hidden) continue
            const collaboration = ['协作模式', 'Collaboration Mode'].includes(heading.textContent)
            for (const label of section.querySelectorAll(':scope > button > span')) {
                const name = type === 'permission' ? permissionName(label.textContent)
                    : type === 'effort' ? effortNames[label.textContent.toLowerCase()]
                    : collaboration ? { Default: '默认', Plan: '计划模式' }[label.textContent] : null
                if (name) {
                    label.dataset.xhLabel = name
                    label.parentElement.setAttribute('aria-label', name)
                }
            }
        }
    }

    // Watch only the editor and its mounting points once the route has loaded.
    // Streaming transcript updates and sidebar changes never rebuild the toolbar.
    const mounted = new MutationObserver(findEditor)
    const editor = new MutationObserver(records => {
        if (records.some(record => !record.target.parentElement?.closest('[data-testid="rich-composer-input"]'))) update()
    })
    const activity = new MutationObserver(updateStatus)
    let form
    function updateStatus() {
        const connection = form.querySelector(':scope > .items-baseline > div:first-child > div:first-child')
        if (!connection) return
        const label = connection.lastElementChild?.textContent
        const row = label === 'online' ? document.querySelector('.session-list-item[aria-current="page"]') : null
        const state = chatTaskStatus(label, row?.querySelector('[data-activity]')?.dataset.activity
            ?? row?.querySelector('[data-presence]')?.dataset.presence)
        if (connection.dataset.xhStatus === state?.text) return label
        if (state) {
            connection.dataset.xhStatus = state.text
            connection.setAttribute('role', 'status')
        } else {
            delete connection.dataset.xhStatus
            connection.removeAttribute('role')
        }
        connection.toggleAttribute('data-xh-running', !!state?.running)
        return label
    }
    function update() {
        const bar = form?.querySelector(toolbar)
        const status = form?.querySelector(':scope > .items-baseline > div:last-child')
        if (!bar || !status) return
        decorateHeader()
        const reopen = bar.querySelector('.xh-reopen')
        if (updateStatus() === 'offline') {
            if (reopen?.dataset.route !== location.pathname) {
                reopen?.remove()
                addReopen(bar)
            }
        } else reopen?.remove()
        const placeholder = form.querySelector('[data-testid="rich-composer-placeholder"]')
        if (placeholder?.textContent.startsWith('输入想让智能体')) placeholder.dataset.xhHint = '继续对话，输入 @ 提及会话…'
        decorate(bar, status)
        styleMenu(form, bar)
    }
    function findEditor() {
        if (form?.isConnected) return
        mounted.disconnect()
        editor.disconnect()
        activity.disconnect()
        form = document.querySelector(toolbar)?.closest('form')
        if (!form) {
            if (/^\/sessions\/(?!new\/?$)[^/]+\/?$/.test(location.pathname))
                mounted.observe(document.getElementById('root'), { childList: true, subtree: true })
            return
        }
        for (let node = form.parentElement; node; node = node.parentElement)
            mounted.observe(node, { childList: true })
        editor.observe(form, { childList: true, subtree: true, characterData: true, attributeFilter: ['aria-pressed'] })
        const rail = document.querySelector('div[style*="--sidebar-w"]')
        if (rail) activity.observe(rail, { childList: true, subtree: true, attributeFilter: ['aria-current', 'data-activity', 'data-presence'] })
        update()
    }
    navigation.addEventListener('currententrychange', findEditor)
    findEditor()
}
