function renderTurns(element, turns) {
    element.replaceChildren()
    for (const [role, text] of turns) {
        const line = document.createElement('p')
        line.dataset.speaker = role
        line.textContent = role === 'memory' ? '项目记忆 · ' + text : text
        element.append(line)
    }
}

// HAPI stores the first message with its text reference. Present the excerpt
// above the new question, leaving the original transcript and actions intact.
function setupConversationHistory() {
    const selector = '.happy-user-bubble .aui-md > p:first-child'
    function render(first) {
        const message = first.closest('[data-hapi-message-role="user"]')
        if (!message || !first.textContent.startsWith(historyIntro)) return
        const code = first.querySelector('code')?.textContent
        if (!code || first.textContent !== historyIntro + ' ' + code) return
        const turns = readTurns(code)
        if (!turns?.length) return
        first.hidden = true
        if (message.querySelector('.xh-history')) return
        const history = document.createElement('section')
        history.className = 'xh-history'
        if (turns.length > 2) {
            const more = document.createElement('details')
            const summary = document.createElement('summary')
            summary.textContent = '查看更早的 ' + (turns.length - 2) + ' 条对话'
            renderTurns(more, turns.slice(0, -2))
            more.prepend(summary)
            history.append(more)
        }
        const latest = document.createElement('div')
        renderTurns(latest, turns.slice(-2))
        history.append(latest, '已附上背景资料 · 仅供参考')
        message.prepend(history)
    }
    const observer = new MutationObserver(records => {
        for (const { addedNodes } of records) for (const node of addedNodes) {
            if (node.nodeType !== 1) continue
            const first = node.closest(selector)
            if (first) render(first)
            else node.querySelectorAll(selector).forEach(render)
        }
    })
    observer.observe(document.getElementById('root'), { childList: true, subtree: true })
}

function openSessionSwitch(client, agents) {
    const route = location.pathname
    const id = route.match(/^\/sessions\/([\w-]+)\/?$/)?.[1]
    if (!id || document.querySelector('.xh-switch-dialog')) return
    const dialog = document.createElement('dialog')
    dialog.className = 'xh-switch-dialog'
    dialog.setAttribute('aria-labelledby', 'xh-switch-title')
    dialog.innerHTML = `<form>
        <div class="xh-switch-body">
            <h2 id="xh-switch-title">切换模型 / 代理</h2>
            <div class="xh-agents" role="group" aria-label="选择代理"></div>
            <div class="xh-model-settings">
                <label>模型<select name="model" disabled></select></label>
                <label hidden>推理强度<select name="effort" disabled></select></label>
            </div>
            <section hidden>
                <div class="xh-handoff"></div>
                <button type="button" class="xh-manage">管理项目记忆</button>
                <label>下一条消息<textarea rows="2" placeholder="接着上文，输入要交给新代理的任务…"></textarea></label>
                <details class="xh-payload"><summary>查看实际发送文本</summary><pre></pre></details>
            </section>
            <p role="status">正在读取会话…</p>
        </div>
        <p role="alert"></p>
        <footer><button type="button">取消</button><button type="submit" disabled>切换模型</button></footer>
    </form>`
    const form = dialog.querySelector('form')
    const tabs = form.querySelector('.xh-agents')
    const { model, effort } = form.elements
    const next = form.querySelector('section')
    const message = form.querySelector('textarea')
    const status = form.querySelector('[role=status]')
    const alert = form.querySelector('[role=alert]')
    const submit = form.querySelector('[type=submit]')
    const cancel = form.querySelector('footer button')
    const preview = next.querySelector('.xh-handoff')
    const manage = next.querySelector('.xh-manage')
    const excluded = new Set()
    let source, agent, catalog, turns, child, delivery, previous, loading = 0, saving = false
    const current = () => dialog.open && location.pathname === route
    const switching = () => agent !== source.metadata.flavor
    const changeRoute = () => { if (location.pathname !== route) dialog.close() }
    navigation.addEventListener('currententrychange', changeRoute)
    dialog.onclose = () => {
        navigation.removeEventListener('currententrychange', changeRoute)
        dialog.remove()
    }
    dialog.oncancel = event => { if (saving) event.preventDefault() }
    cancel.onclick = () => dialog.close()
    document.body.append(dialog)
    dialog.showModal()

    function update() {
        if (turns) next.querySelector('pre').textContent = continuationText(turns, message.value.trim())
        submit.disabled = saving || !catalog || (switching()
            ? !message.value.trim() : model.value === (source.model || ''))
    }
    function updateEffort() {
        if (switching()) fillReasoningEfforts(effort, agent, catalog.find(item => item.id === model.value))
        effort.parentElement.hidden = !switching() || effort.disabled
    }
    message.oninput = update
    model.onchange = () => {
        updateEffort()
        update()
    }

    function showHistory(history, notes) {
        previous = history
        handoffPreview(preview, history, notes, excluded, selected => {
            turns = selected
            status.textContent = '在原目录按默认审批设置新建同组会话。' + (turns.length
                ? '仅发送勾选的文字和新消息。' : '仅发送新消息。')
            update()
        })
    }
    manage.onclick = () => openProjectMemory(client, source, notes => {
        showHistory(previous, notes)
        if (preview.firstChild) preview.firstChild.open = true
    })

    async function choose(key) {
        const sequence = ++loading
        agent = key
        catalog = null
        submit.disabled = model.disabled = true
        effort.parentElement.hidden = true
        for (const tab of tabs.children) tab.setAttribute('aria-pressed', tab.dataset.agent === key)
        const cross = switching()
        next.hidden = true
        alert.textContent = ''
        submit.textContent = cross ? '发送并切换' : '切换模型'
        if (!cross && !source.active) {
            model.replaceChildren(new Option('会话离线', ''))
            status.textContent = '请先在输入框下方重新连接会话，或选择其他代理接着聊。'
            return
        }
        status.textContent = '正在读取 ' + agents[key].label + ' 模型…'
        model.replaceChildren(new Option('读取中…', ''))
        try {
            const [choices, history, notes] = await Promise.all([
                client.models(source.metadata.machineId, key, agents[key].label, source),
                cross ? client.history(id) : null,
                cross ? projectMemory(memoryKey(source)) : null
            ])
            if (sequence !== loading || !current()) return
            catalog = choices
            model.replaceChildren(...choices.map(item => new Option(item.displayName, item.id)))
            if (!cross && !choices.some(item => item.id === (source.model || ''))) {
                model.prepend(new Option(source.model || '默认模型', source.model || ''))
            }
            model.value = cross ? (choices.find(item => item.isDefault) ?? choices[0]).id : source.model || ''
            model.disabled = false
            updateEffort()
            next.hidden = !cross
            if (cross) showHistory(history, notes)
            else status.textContent = '在当前会话切换模型，保留消息、草稿和权限设置。'
            update()
        } catch (error) {
            if (sequence !== loading) return
            model.replaceChildren(new Option('无法读取', ''))
            status.textContent = '点击代理名称可重试。'
            alert.textContent = error.message
        }
    }

    form.onsubmit = async event => {
        event.preventDefault()
        if (submit.disabled || !current()) return
        saving = true
        form.inert = true
        alert.textContent = ''
        try {
            const choice = catalog.find(item => item.id === model.value)
            const fresh = await client.details(id)
            if (!current()) return
            const { machineId, path, flavor } = fresh.metadata
            if (machineId !== source.metadata.machineId || path !== source.metadata.path || flavor !== source.metadata.flavor)
                throw new Error('会话位置或代理已变更，请重新打开切换窗口。')
            if (!switching()) {
                status.textContent = '正在切换模型…'
                await client.changeModel(fresh, choice)
                dialog.close()
                return
            }
            if (!child) {
                if (fresh.active && (fresh.thinking || fresh.derivedToolWork || fresh.backgroundTaskCount ||
                    Object.keys(fresh.agentState?.requests ?? {}).length))
                    throw new Error('请等当前任务结束，或在原会话中停止任务后再切换代理。')
                if (fresh.contentRevision !== source.contentRevision) {
                    showHistory(await client.history(id), await projectMemory(memoryKey(source)))
                    source = fresh
                    if (preview.firstChild) preview.firstChild.open = true
                    alert.textContent = '对话已更新，请检查最新摘录后再发送。'
                    return
                }
                status.textContent = '正在启动 ' + agents[agent].label + '…'
                child = await client.spawn({ machineId, directory: path }, agent, {
                    parentSessionId: id, ...modelSettings(agent, choice.id, effort.value), permissionMode: agents[agent].modes[0]
                })
                // A retry must target this same session, prompt and delivery ID.
                delivery = { text: continuationText(turns, message.value.trim()), id: 'xh-switch-' + crypto.randomUUID() }
                model.disabled = effort.disabled = message.readOnly = tabs.inert = true
                preview.inert = manage.disabled = true
            }
            if (!current()) return
            const title = fresh.metadata.name || fresh.metadata.summary?.text || fresh.metadata.promptTitle || message.value.trim().slice(0, 64)
            if (!delivery.named) {
                await client.nameSession(child, title)
                delivery.named = true
            }
            if (!current()) return
            status.textContent = '正在发送…'
            await client.send(child, delivery.text, [], delivery.id)
            if (current()) {
                dialog.close()
                history.pushState(null, '', '/sessions/' + encodeURIComponent(child))
            }
        } catch (error) {
            status.textContent = child ? '已创建续聊会话。重试将复用该会话和消息。' : ''
            alert.textContent = error.message
            if (child) submit.textContent = '重试发送'
        } finally {
            saving = false
            form.inert = false
            update()
        }
    }

    client.details(id).then(session => {
        if (!current()) return
        source = session
        if (!source.metadata?.machineId || !source.metadata.path) throw new Error('找不到会话的运行机器或工作目录。')
        for (const [key, item] of Object.entries(agents)) {
            const tab = document.createElement('button')
            tab.type = 'button'
            tab.dataset.agent = key
            tab.textContent = item.label
            tab.onclick = () => choose(key)
            tabs.append(tab)
        }
        choose(agents[source.metadata.flavor] ? source.metadata.flavor : 'codex')
    }).catch(error => {
        status.textContent = ''
        alert.textContent = error.message
    })
}
