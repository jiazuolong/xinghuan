// HAPI builds each folder from the sessions in that directory. Keep visibility
// independent of both the session lifecycle and the runner's workspace roots.
function sidebarKey(machine, directory) {
    const windows = /^[a-z]:[\\/]|^\\\\/i.test(directory)
    const path = windows ? directory.replaceAll('/', '\\').toLowerCase().replace(/\\+$/, '')
        : directory.replace(/\/+$/, '') || '/'
    return JSON.stringify([machine, path])
}

// Only change the visible slots. Projects hidden by a filter keep their place.
function reorderProjects(saved, visible, from, to) {
    const known = new Set(saved)
    const all = [...visible.filter(key => !known.has(key)), ...saved]
    const slots = new Set(visible)
    const sorted = visible.slice()
    sorted.splice(to, 0, ...sorted.splice(from, 1))
    let i = 0
    return all.map(key => slots.has(key) ? sorted[i++] : key)
}

function selectProjects(visible, selected, key, anchor, range, additive) {
    const start = visible.indexOf(anchor), end = visible.indexOf(key)
    if (range && start >= 0 && end >= 0) {
        const span = visible.slice(Math.min(start, end), Math.max(start, end) + 1)
        return new Set(additive ? [...selected, ...span] : span)
    }
    const next = new Set(selected)
    if (!next.delete(key)) next.add(key)
    return next
}

function setupSidebarProjects(local, icon) {
    const bridge = window.chrome.webview
    const header = '.session-list-scrollbar-left [data-session-scroll-anchor] > [role="button"][aria-haspopup="menu"][title]'
    const folder = 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z'
    const folderMinus = folder + ' M9 13.5h6'
    const projects = new Map()
    let hidden = new Set(), order = [], ranks = new Map(), rail, notice, undoKeys = []
    let selected = new Set(), selecting = false, anchor

    function visibleRows() {
        return [...projects.keys()].filter(row => row.getClientRects().length)
            .sort((a, b) => a.parentElement.style.order - b.parentElement.style.order)
    }

    function cancelSelection() {
        selected.clear()
        selecting = false
        anchor = null
        paintSelection()
    }

    function paintSelection() {
        const actions = rail?.querySelector('[data-testid="session-list-header-actions"]')
        if (!actions) return
        let toggle = actions.querySelector('.xh-select-projects')
        if (!toggle) {
            toggle = document.createElement('button')
            toggle.type = 'button'
            toggle.className = 'xh-select-projects'
            toggle.onclick = () => {
                if (selecting) return cancelSelection()
                selecting = true
                paintSelection()
            }
            actions.prepend(toggle)
        }
        const text = selecting ? '取消多选' : '多选项目'
        if (toggle.textContent !== text) {
            toggle.textContent = text
            toggle.title = selecting ? '取消多选（Esc）' : '多选项目后右键移除，也可用 Ctrl 或 Shift 点击项目'
        }
        toggle.hidden = ![...projects.values()].some(key => !hidden.has(key))
        if (selecting) actions.dataset.xhCount = '已选 ' + selected.size
        else delete actions.dataset.xhCount
        for (const [row, key] of projects) {
            if (selecting && !hidden.has(key)) {
                const value = String(selected.has(key))
                if (row.getAttribute('aria-pressed') !== value) row.setAttribute('aria-pressed', value)
            } else row.removeAttribute('aria-pressed')
        }
    }

    // In a remote workspace HAPI shows the machine either above the list
    // or alongside each folder when several machines share the view.
    function machineLookup() {
        if (local) return () => ''
        if (rail.querySelector('.session-list-scrollbar-offset > [role=group] button[title][aria-pressed=true]')) {
            const selected = localStorage.getItem('hapi-session-list-machine-filter')
            return () => selected
        }
        const single = rail.querySelector('.session-list-scrollbar-offset > .text-xs .truncate')?.textContent
        const names = JSON.parse(localStorage.getItem('hapi-machine-labels') || '{}')
        const ids = new Map(Object.entries(names).map(([id, name]) => [name, id]))
        return row => {
            const label = single ?? row.querySelector('.font-semibold ~ span:last-child')?.textContent
            return ids.get(label) ?? label
        }
    }

    function showNotice(text, undo) {
        notice?.remove()
        undoKeys = undo ?? []
        const toast = document.createElement('div')
        toast.className = 'xh-project-notice'
        toast.setAttribute('role', 'status')
        toast.textContent = text
        if (undo) {
            const button = document.createElement('button')
            button.type = 'button'
            button.textContent = '撤销'
            button.onclick = () => bridge.postMessage(['sidebar-projects', 'show', ...undo])
            toast.append(button)
        }
        document.body.append(toast)
        notice = toast
        setTimeout(() => toast.remove(), 6500)
    }

    function update() {
        if (!rail) return
        const machineFor = machineLookup()
        projects.clear()
        const available = new Set()
        for (const row of rail.querySelectorAll(header)) {
            if (row.title === 'Other') continue
            const group = row.parentElement
            const key = sidebarKey(machineFor(row), row.title)
            projects.set(row, key)
            // Keep React's DOM intact. New folders precede the saved order.
            const rank = String(ranks.get(key) ?? '')
            if (group.style.order !== rank) group.style.order = rank
            const removed = hidden.has(key)
            if (!removed) available.add(key)
            group.toggleAttribute('data-xh-removed', removed)
        }
        for (const key of selected) if (!available.has(key)) selected.delete(key)
        paintSelection()
        for (const [row, key] of projects) {
            // Extend the actual folder menu so HAPI retains positioning, copy,
            // new session, archive, keyboard navigation and dismissal.
            const menu = row.nextElementSibling
            if (!menu?.matches('[role=menu]')) continue
            const removed = hidden.has(key)
            const batch = selected.has(key) && selected.size > 1
            const label = removed ? '添加到侧栏' : batch ? '移除所选的 ' + selected.size + ' 个项目' : '移除项目'
            const previous = menu.querySelector('.xh-remove-project')
            if (previous?.textContent === label) continue
            previous?.remove()
            const button = document.createElement('button')
            button.type = 'button'
            button.setAttribute('role', 'menuitem')
            button.className = menu.firstElementChild.className + ' xh-remove-project'
            button.toggleAttribute('data-batch', batch)
            button.innerHTML = icon(removed ? folderMinus + ' M12 10.5v6' : folderMinus) + label
            button.title = removed ? '重新显示此项目' : '仅从侧栏移除，保留文件夹和会话'
            button.onclick = () => {
                const keys = batch ? [...selected] : [key]
                row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
                bridge.postMessage(['sidebar-projects', removed ? 'show' : 'hide', ...keys])
            }
            menu.append(button)
        }
    }

    function choose(event) {
        if (event.target.closest('button')) return
        const row = event.target.closest(header)
        const key = projects.get(row)
        if (!key || hidden.has(key) || !(selecting || event.ctrlKey || event.shiftKey)) return
        event.preventDefault()
        event.stopPropagation()
        selecting = true
        const keys = visibleRows().map(item => projects.get(item)).filter(item => !hidden.has(item))
        selected = selectProjects(keys, selected, key, anchor, event.shiftKey, event.ctrlKey)
        if (!event.shiftKey || !keys.includes(anchor)) anchor = key
        paintSelection()
    }
    document.addEventListener('click', choose, true)
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && selecting) cancelSelection()
        if (event.key === 'Enter' || event.key === ' ') choose(event)
    }, true)
    document.addEventListener('pointerdown', event => {
        const row = event.target.closest(header)
        if (selecting && !event.target.closest('.xh-select-projects, [role=menu]') &&
            (!row || (event.button === 2 && !selected.has(projects.get(row))))) cancelSelection()
        if (selecting || event.ctrlKey || event.shiftKey || !event.isPrimary || event.button !== 0 ||
            event.pointerType === 'touch' || event.target.closest('button')) return
        if (!projects.has(row)) return
        const rows = visibleRows()
        if (rows.length < 2) return
        const keys = rows.map(item => projects.get(item))
        trackProjectDrag(event, rows, rows.indexOf(row), icon(folder), (from, to) => {
            bridge.postMessage(['sidebar-projects', 'order', ...reorderProjects(order, keys, from, to)])
        })
    })

    // A search field blur collapses the toolbar and moves the row before
    // Windows dispatches contextmenu. Keep it still for the right click.
    document.addEventListener('mousedown', event => {
        if (event.button === 2 && event.target.closest(header) &&
            document.activeElement.matches('[data-testid="session-list-search"] input')) event.preventDefault()
    }, true)
    const observer = new MutationObserver(update)
    function mount(element) {
        if (rail === element) return
        observer.disconnect()
        rail = element
        observer.observe(rail, { childList: true, subtree: true, characterData: !local, attributeFilter: ['title', 'aria-pressed'] })
        update()
    }
    bridge.addEventListener('message', ({ data }) => {
        if (data === 'sidebar-failed') return showNotice('未能保存侧栏设置，请重试。')
        if (data?.type !== 'sidebar-projects') return
        hidden = new Set(data.hidden)
        order = data.order
        ranks = new Map(order.map((key, i) => [key, i + 1]))
        update()
        if (data.removed) {
            cancelSelection()
            showNotice('已从侧栏移除 ' + data.removed.length + ' 个项目，文件夹和会话已保留', data.removed)
        } else if (!undoKeys.some(key => hidden.has(key))) notice?.remove()
    })
    bridge.postMessage(['sidebar-projects'])

    function restore({ machineId, directory }) {
        const key = sidebarKey(local ? '' : machineId, directory)
        if (hidden.has(key)) bridge.postMessage(['sidebar-projects', 'show', key])
    }
    return { mount, restore }
}

// Pointer capture keeps the gesture inside WebView2. Do not start an OS file
// drag or move React-owned rows while the user is still choosing a position.
function trackProjectDrag(start, rows, from, icon, commit) {
    const row = rows[from]
    const list = row.closest('.session-list-scrollbar-left')
    const events = new AbortController()
    const options = { signal: events.signal, capture: true }
    let chip, line, frame, point = start

    function position(box) {
        const { clientX: x, clientY: y } = point
        chip.style.transform = 'translate(' + (x + 12) + 'px,' + (y + 10) + 'px)'
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) {
            line.hidden = true
            return from
        }
        // Use the folder header for the hit test, but draw the line between
        // whole groups so it never splits an expanded project's conversations.
        let gap = rows.findIndex((item, index) => {
            const rect = item.getBoundingClientRect()
            return y < rect.top + rect.height / 2 + (index < from ? 3 : -3)
        })
        if (gap < 0) gap = rows.length
        const to = gap > from ? gap - 1 : gap
        line.hidden = to === from
        if (line.hidden) return from
        const next = rows[gap]
        const edge = (next ?? rows.at(-1)).parentElement.getBoundingClientRect()
        line.style.left = edge.left + 6 + 'px'
        line.style.width = edge.width - 12 + 'px'
        line.style.top = Math.max(box.top + 2, Math.min(box.bottom - 3, next ? edge.top : edge.bottom)) + 'px'
        return to
    }

    function draw() {
        frame = null
        if (!list.isConnected || rows.some(item => !item.isConnected)) return cancel()
        const box = list.getBoundingClientRect()
        const { clientX: x, clientY: y } = point
        if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
            const offset = Math.max(0, y - box.bottom + 36) - Math.max(0, box.top + 36 - y)
            if (offset) {
                const top = list.scrollTop
                list.scrollTop += offset / 3
                if (list.scrollTop !== top) frame = requestAnimationFrame(draw)
            }
        }
        position(box)
    }

    function cancel() {
        events.abort()
        cancelAnimationFrame(frame)
        row.parentElement?.classList.remove('xh-dragging-project')
        list.classList.remove('xh-sorting-projects')
        chip?.remove()
        line?.remove()
    }

    window.addEventListener('pointermove', event => {
        if (event.pointerId !== start.pointerId) return
        point = event
        if (chip) {
            if (!frame) frame = requestAnimationFrame(draw)
            return
        }
        if (Math.abs(event.clientY - start.clientY) < 5) return
        list.setPointerCapture(start.pointerId)
        list.addEventListener('lostpointercapture', cancel, { signal: events.signal })
        list.addEventListener('scroll', () => {
            if (!frame) frame = requestAnimationFrame(draw)
        }, { signal: events.signal })
        list.classList.add('xh-sorting-projects')
        row.parentElement.classList.add('xh-dragging-project')
        chip = document.createElement('div')
        chip.className = 'xh-project-chip'
        chip.innerHTML = icon
        chip.append(row.querySelector('.font-semibold').textContent)
        line = document.createElement('div')
        line.className = 'xh-project-line'
        document.body.append(chip, line)
        draw()
    }, options)
    window.addEventListener('pointerup', event => {
        if (event.pointerId !== start.pointerId) return
        point = event
        const to = chip && row.isConnected ? position(list.getBoundingClientRect()) : from
        cancel()
        if (from !== to) commit(from, to)
    }, options)
    window.addEventListener('pointercancel', cancel, options)
    window.addEventListener('blur', cancel, { signal: events.signal })
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape') cancel()
    }, options)
}
