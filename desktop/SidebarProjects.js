// HAPI builds each folder from the sessions in that directory. Keep visibility
// independent of both the session lifecycle and the runner's workspace roots.
function sidebarKey(machine, directory) {
    const windows = /^[a-z]:[\\/]|^\\\\/i.test(directory)
    const path = windows ? directory.replaceAll('/', '\\').toLowerCase().replace(/\\+$/, '')
        : directory.replace(/\/+$/, '') || '/'
    return JSON.stringify([machine, path])
}

function setupSidebarProjects(local, icon) {
    const bridge = window.chrome.webview
    const header = '.session-list-scrollbar-left [data-session-scroll-anchor] > [role="button"][aria-haspopup="menu"][title]'
    const folderMinus = 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M9 13.5h6'
    let hidden = new Set(), rail, notice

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
        const toast = document.createElement('div')
        toast.className = 'xh-project-notice'
        toast.setAttribute('role', 'status')
        toast.textContent = text
        if (undo) {
            const button = document.createElement('button')
            button.type = 'button'
            button.textContent = '撤销'
            button.onclick = () => bridge.postMessage(['sidebar-projects', 'show', undo])
            toast.append(button)
        }
        document.body.append(toast)
        notice = toast
        setTimeout(() => toast.remove(), 6500)
    }

    function update() {
        if (!rail) return
        let machineFor
        for (const row of rail.querySelectorAll(header)) {
            if (row.title === 'Other') continue
            const group = row.parentElement
            const menu = row.nextElementSibling
            const open = menu?.matches('[role=menu]')
            if (!open && !hidden.size && !group.hasAttribute('data-xh-removed')) continue
            machineFor ??= machineLookup()
            const key = sidebarKey(machineFor(row), row.title)
            const removed = hidden.has(key)
            group.toggleAttribute('data-xh-removed', removed)

            // Extend the actual folder menu so HAPI retains positioning, copy,
            // new session, archive, keyboard navigation and dismissal.
            if (!open || menu.querySelector('.xh-remove-project')) continue
            const button = document.createElement('button')
            button.type = 'button'
            button.setAttribute('role', 'menuitem')
            button.className = menu.firstElementChild.className + ' xh-remove-project'
            button.innerHTML = removed ? icon(folderMinus + ' M12 10.5v6') + '添加到侧栏' : icon(folderMinus) + '移除项目'
            button.title = removed ? '重新显示此项目' : '仅从侧栏移除，保留文件夹和会话'
            button.onclick = () => {
                row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
                bridge.postMessage(['sidebar-projects', removed ? 'show' : 'hide', key])
            }
            menu.append(button)
        }
    }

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
        update()
        notice?.remove()
        if (data.removed) showNotice('已从侧栏移除，文件夹和会话已保留', data.removed)
    })
    bridge.postMessage(['sidebar-projects'])

    function restore({ machineId, directory }) {
        const key = sidebarKey(local ? '' : machineId, directory)
        if (hidden.has(key)) bridge.postMessage(['sidebar-projects', 'show', key])
    }
    return { mount, restore }
}
