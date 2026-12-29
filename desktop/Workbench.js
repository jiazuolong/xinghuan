const reasoningLevels = { none: '关闭', minimal: '最低', low: '低', medium: '中', high: '高',
    xhigh: '超高', max: '最大', ultra: '极高', persistent: '持续' }

// The home composer and handoff dialog must send the same selection.
function fillReasoningEfforts(select, agent, choice, preferred) {
    const options = choice?.supportedReasoningEfforts ?? []
    const label = agent === 'agy' && !choice?.id ? '先选模型' : '默认强度'
    select.replaceChildren(new Option(label, ''), ...options.map(value => new Option(reasoningLevels[value] || value, value)))
    const value = preferred === '' || options.includes(preferred) ? preferred : choice?.defaultReasoningEffort
    if (options.includes(value)) select.value = value
    select.disabled = !options.length
}

// Runs only in the verified, top-level HAPI document.
function startWorkbench(css, logo, local) {
    if (!localStorage.getItem('hapi:newSession:agent')) localStorage.setItem('hapi:newSession:agent', 'codex')
    if (!localStorage.getItem('hapi-sidebar-width')) localStorage.setItem('hapi-sidebar-width', '304')
    if (!localStorage.getItem('hapi-session-header-metadata')) {
        localStorage.setItem('hapi-session-header-metadata', JSON.stringify({
            showLabels: false, machine: false, lastActive: false, model: false, reasoning: false
        }))
    }
    // InPrivate would keep reopening these hints over the editor and menus.
    for (const hint of ['rich-composer-mentions', 'session-list-view-menu', 'session-list-search-scope']) {
        localStorage.setItem('hapi.fue.v1.' + hint, '1')
    }
    const client = createTaskClient()
    // HAPI 0.37.3 defines permission modes per agent, independently of its models.
    const agents = {
        codex: { label: 'Codex', modes: ['default', 'read-only', 'autoReview', 'yolo'] },
        agy: { label: 'Antigravity', modes: ['request-review', 'acceptEdits', 'plan', 'always-proceed'] },
        claude: { label: 'Claude Code', modes: ['default', 'acceptEdits', 'auto', 'plan', 'bypassPermissions'] }
    }
    const modeNames = {
        default: '默认权限', 'read-only': '只读', autoReview: '自动审查', yolo: '完全访问',
        'request-review': '请求审批', acceptEdits: '接受编辑', plan: '计划模式',
        'always-proceed': '始终允许', auto: '自动模式', bypassPermissions: '跳过审批'
    }
    const warnings = {
        yolo: '完全访问会跳过审批和沙箱限制。',
        'always-proceed': 'Antigravity 的操作请求会被自动批准。',
        bypassPermissions: 'Claude Code 将跳过权限审批。'
    }

    const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
    const chevron = icon('m6 9 6 6 6-6')
    const plus = icon('M12 5v14M5 12h14')
    const folder = icon('M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z')
    const shield = icon('M12 3 4 6v5c0 5 4 8 8 10 4-2 8-5 8-10V6l-8-3Zm-3 9 2 2 4-4')
    const bars = icon('M5 18v-3m5 3v-7m5 7V7m5 11V4')
    const errorText = error => error instanceof TypeError ? '连接中断，请检查工作台后重试。' : error.message

    const sidebarProjects = setupSidebarProjects(local, icon)

    function makeHome() {
        const switchHint = '在首页切换代理会新建空白会话。要接着聊，请在原会话中点「切换模型 / 代理」。'
        const home = document.createElement('main')
        home.className = 'xh-home'
        // Static markup only. Project, model and session names are set with Option.
        home.innerHTML = `
            <div class="xh-start">
                ${logo}
                <h1>今天想做什么？</h1>
                <div class="xh-agents" role="group" aria-label="选择代理"></div>
                <form aria-label="开始任务">
                    <textarea rows="2" aria-label="任务描述" placeholder="描述你想完成的任务…" spellcheck="false"></textarea>
                    <div class="xh-files"></div>
                    <div class="xh-tools">
                        <input type="file" hidden multiple>
                        <button class="xh-attach" type="button" aria-label="添加附件" title="添加附件">
                            ${plus}
                        </button>
                        <label title="权限">
                            ${shield}
                            <select name="permission" aria-label="权限"></select>${chevron}
                        </label>
                        <label class="xh-model" title="模型">
                            <select name="model" aria-label="模型"></select>${chevron}
                        </label>
                        <label title="推理强度">
                            ${bars}
                            <select name="effort" aria-label="推理强度"></select>${chevron}
                        </label>
                        <button class="xh-send" type="submit" aria-label="发送" title="发送（Enter）" disabled>
                            ${icon('M12 20V4m-7 7 7-7 7 7')}
                        </button>
                    </div>
                    <p class="xh-warning" aria-live="polite"></p>
                </form>
                <div class="xh-targets">
                    <label>
                        ${folder}
                        <select aria-label="工作目录"></select>${chevron}
                    </label>
                    <label>
                        ${icon('M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z')}
                        <select aria-label="会话"><option value="">新建会话</option></select>${chevron}
                    </label>
                    <button type="button" class="xh-reload" hidden>重试</button>
                    <button type="button" class="xh-memory" hidden>
                        ${icon('M6 3h12v18l-6-4-6 4z')}项目记忆
                    </button>
                </div>
                <div class="xh-handoff"></div>
                <p role="status"></p>
                <div role="alert"></div>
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
        const { model, effort, permission } = form.elements
        const switches = home.querySelector('.xh-agents')
        const warning = home.querySelector('.xh-warning')
        const [project, session] = home.querySelectorAll('.xh-targets select')
        const submit = form.querySelector('.xh-send')
        const alert = home.querySelector('[role=alert]')
        const status = home.querySelector('[role=status]')
        const retry = home.querySelector('.xh-reload')
        const memory = home.querySelector('.xh-memory')
        const preview = home.querySelector('.xh-handoff')
        const excluded = new Set()
        const files = []
        let projects = [], catalog = [], current, ready = false, loading = 0
        let requested, record, recordHistory, turns = [], attached = []
        let agent = 'codex', lastProject
        const preferences = new Map()
        let localId = crypto.randomUUID()
        const prompts = [
            '请带我快速了解这个项目，介绍主要目录、核心功能和本地运行方式。',
            '请审查当前的代码改动，按影响程度列出潜在问题和建议补充的测试。',
            '请梳理这些资料，整理出摘要、核心结论和待办事项。',
            '请帮我定位下面的问题，先分析可能的原因和验证方法。\n'
        ]
        function update() {
            submit.disabled = !ready || home.inert || (!files.length && !input.value.trim())
        }
        function edit() {
            localId = crypto.randomUUID()
            if (ready) alert.textContent = ''
            update()
        }
        function showContext(notes) {
            attached = notes
            handoffPreview(preview, recordHistory ?? { turns: [] }, attached, excluded, selected => {
                turns = selected
                edit()
            })
        }
        memory.onclick = () => {
            const target = projects[project.value]
            const source = record ?? current ?? { metadata: { machineId: target.machineId, path: target.directory } }
            openProjectMemory(client, source, notes => {
                if (attached.length) showContext(notes)
            }, notes => {
                showContext(notes)
                if (preview.firstChild) preview.firstChild.open = true
            })
        }
        function updateEfforts(preferred) {
            const selected = catalog.find(item => model.value ? item.id === model.value : item.isDefault)
            fillReasoningEfforts(effort, agent, selected, preferred)
        }
        function updateWarning() {
            warning.textContent = warnings[permission.value] || ''
        }
        function selectAgent(value) {
            agent = value
            for (const button of switches.children)
                button.setAttribute('aria-pressed', String(button.dataset.agent === agent))
            const modes = agents[agent]?.modes ?? []
            permission.replaceChildren(...modes.map(mode => new Option(modeNames[mode], mode)))
            updateWarning()
        }
        function showError(error) {
            status.textContent = ''
            alert.textContent = errorText(error)
        }
        function fillProjects() {
            const roots = projects.filter(item => item.root)
            const last = projects.find(item => item.machineId === lastProject?.machineId && item.directory === lastProject?.directory)
            const initial = lastProject ? last : (roots.length === 1 ? roots[0] : projects.length === 1 ? projects[0] : null)
            const multiple = new Set(projects.map(item => item.machineId)).size > 1
            const names = projects.map(item => item.directory.split(/[\\/]/).filter(Boolean).pop() || item.directory)
            project.replaceChildren(new Option('选择工作目录', ''), ...projects.map((item, i) => {
                const leaf = names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : item.directory
                const name = (multiple ? (item.host || item.machineId) + ' · ' : '') + leaf
                return new Option(name, i)
            }))
            project.disabled = false
            if (initial) project.value = String(projects.indexOf(initial))
        }
        function fillModels(target) {
            model.replaceChildren(new Option('默认模型', ''), ...catalog.filter(item => item.id)
                .map(item => new Option(item.displayName, item.id)))
            const saved = preferences.get(agent)
            const previous = saved?.machineId === target.machineId && catalog.some(item => item.id === saved.model) ? saved : null
            const selected = current ? current.model : (previous?.model ?? catalog.find(item => item.isDefault)?.id)
            if (selected && !catalog.some(item => item.id === selected)) model.add(new Option(selected, selected))
            model.value = selected || ''
            model.disabled = false
            const key = agent === 'codex' ? 'modelReasoningEffort' : 'effort'
            updateEfforts(current ? current[key] || '' : previous?.[key])
            if (current?.permissionMode && agents[agent].modes.includes(current.permissionMode))
                permission.value = current.permissionMode
            permission.disabled = false
            updateWarning()
        }
        async function load(change) {
            const sequence = ++loading
            ready = false
            update()
            memory.hidden = true
            retry.hidden = true
            alert.textContent = ''
            model.replaceChildren(new Option('选择模型', ''))
            effort.replaceChildren(new Option('推理强度', ''))
            model.disabled = effort.disabled = permission.disabled = true
            current = null
            if (change !== 'agent') {
                excluded.clear()
                record = recordHistory = null
                showContext([])
            } else if (!record) {
                recordHistory = null
                showContext(attached)
            }
            catalog = []
            selectAgent(agent)
            status.textContent = ''
            try {
                if (change === 'projects') {
                    project.disabled = session.disabled = true
                    project.replaceChildren(new Option('读取工作目录…', ''))
                    const result = await client.projects()
                    if (sequence !== loading) return
                    projects = result
                    if (!projects.length) throw new Error('没有可用项目。请先连接工作台或从左侧新建会话。')
                    fillProjects()
                    if (requested) {
                        const index = projects.findIndex(p => p.sessions.some(s => s.id === requested))
                        if (index < 0) throw new Error('找不到要接续的记录。请重新选择会话。')
                        project.value = String(index)
                    }
                }
                const target = projects[project.value]
                if (change === 'projects' || change === 'project') {
                    session.replaceChildren(new Option('新建会话', ''))
                    session.disabled = !target
                    project.parentElement.title = target?.directory || '工作目录'
                    for (const item of target?.sessions ?? []) {
                        const meta = item.metadata
                        session.add(new Option(meta.name || meta.summary?.text || item.id, item.id))
                    }
                    if (requested) {
                        session.value = requested
                        requested = null
                    }
                }
                if (!target) {
                    status.textContent = '请先选择工作目录。'
                    return
                }
                const details = session.value ? await client.details(session.value) : null
                if (sequence !== loading) return
                if (details && memoryKey(details) !== sidebarKey(target.machineId, target.directory))
                    throw new Error('会话位置已变更，请重新选择项目。')
                if (isAnygentRecord(details)) {
                    const snapshot = await client.history(details.id)
                    if (sequence !== loading) return
                    if (!snapshot.turns.length) throw new Error('这条记录没有可接续的对话正文。')
                    recordHistory = snapshot
                    record = details
                    showContext(attached)
                    if (change !== 'agent') selectAgent(agents[details.metadata.flavor] ? details.metadata.flavor : 'codex')
                } else current = details
                memory.hidden = false
                if (current) selectAgent(current.metadata?.flavor)
                else if (!agents[agent]) selectAgent('codex')
                if (!agents[agent]) {
                    model.replaceChildren(new Option('沿用会话设置', ''))
                    permission.replaceChildren(new Option('原权限', ''))
                    status.textContent = switchHint
                } else {
                    status.textContent = '正在读取 ' + agents[agent].label + ' 模型…'
                    const models = await client.models(target.machineId, agent, agents[agent].label)
                    if (sequence !== loading) return
                    catalog = models
                    fillModels(target)
                    status.textContent = record ? '新会话会附上已勾选的 Anygent 摘录。选择新建会话可取消。' :
                        current ? switchHint :
                        agent === 'claude' ? 'Claude Code 使用独立登录。首次使用请在运行机器上执行 claude auth login。' : ''
                }
                ready = true
                update()
            } catch (error) {
                if (sequence !== loading) return
                showError(error)
                retry.hidden = false
                retry.onclick = () => load(change)
            }
        }
        project.onchange = () => load('project')
        session.onchange = () => load('session')
        for (const [id, item] of Object.entries(agents)) {
            const button = document.createElement('button')
            button.type = 'button'
            button.dataset.agent = id
            button.textContent = item.label
            button.onclick = () => {
                if (agent === id && ready) return
                if (!record) session.value = ''
                if (project.disabled) selectAgent(id)
                else {
                    agent = id
                    load('agent')
                }
            }
            switches.append(button)
        }
        permission.onchange = updateWarning
        model.onchange = () => updateEfforts(effort.value || undefined)
        home.querySelectorAll('.xh-suggestions button').forEach((button, i) => {
            button.onclick = () => {
                input.focus()
                const text = input.value.trim() ? '\n' + prompts[i] : prompts[i]
                input.setRangeText(text, input.value.length, input.value.length, 'end')
                edit()
            }
        })
        form.querySelector('.xh-attach').onclick = () => upload.click()
        upload.onchange = () => {
            for (const file of upload.files) {
                const item = { file, preview: attachmentPreview(file) }
                files.push(item)
                const chip = document.createElement('button')
                chip.type = 'button'
                chip.textContent = file.name + '  ×'
                chip.title = '移除 ' + file.name
                item.preview.then(src => {
                    if (!src) return
                    const image = new Image()
                    image.alt = ''
                    image.onload = () => chip.prepend(image)
                    image.src = src
                })
                chip.onclick = () => {
                    files.splice(files.indexOf(item), 1)
                    chip.remove()
                    edit()
                }
                form.querySelector('.xh-files').append(chip)
            }
            upload.value = ''
            edit()
        }
        input.oninput = edit
        input.onkeydown = event => {
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
            event.preventDefault()
            if (!event.repeat && !submit.disabled) form.requestSubmit()
        }
        form.onsubmit = async event => {
            event.preventDefault()
            if (submit.disabled || home.inert) return
            home.inert = true
            update()
            alert.textContent = ''
            const settings = { ...modelSettings(agent, model.value, effort.value), permissionMode: permission.value }
            try {
                const target = projects[project.value]
                const key = sidebarKey(target.machineId, target.directory)
                // A home draft may have stayed open while the user edited or
                // removed a pin in another session. Require a fresh preview.
                if (attached.length) {
                    const notes = await projectMemory(key)
                    if (JSON.stringify(notes) !== JSON.stringify(attached)) {
                        showContext(notes)
                        if (preview.firstChild) preview.firstChild.open = true
                        throw new Error('项目记忆已更新，请核对后再发送。')
                    }
                }
                if (!current) {
                    status.textContent = '正在创建会话…'
                    const id = await client.spawn(target, agent, settings)
                    // Retain the created session on upload or delivery failure.
                    current = { id, active: true, needsTitle: turns.length > 0, metadata: { flavor: agent, machineId: target.machineId,
                        path: target.directory }, ...settings }
                    record = null
                    session.add(new Option('刚创建的会话', id))
                    session.value = id
                } else {
                    status.textContent = '正在连接会话…'
                    if (!current.active) {
                        const id = await client.resume(current.id)
                        session.selectedOptions[0].value = id
                        const resumed = await client.details(id)
                        if (resumed.metadata?.flavor !== agent) throw new Error('会话代理已变更，请重新选择。')
                        current = resumed
                    }
                    if (turns.length && memoryKey(await client.details(current.id)) !== key)
                        throw new Error('会话位置已变更，请重新选择项目。')
                    if (agents[agent]) {
                        await client.configure(current.id, current, settings)
                        Object.assign(current, settings)
                    }
                }
                // HAPI derives an unnamed session's title from its first message.
                // Name a new handoff before sending so notes stay out of the sidebar.
                if (current.needsTitle && turns.length) {
                    await client.nameSession(current.id, taskTitle(input.value))
                    current.needsTitle = false
                }
                const attachments = []
                for (const item of files) {
                    status.textContent = '正在上传附件 ' + (attachments.length + 1) + ' / ' + files.length
                    if (item.sessionId !== current.id) {
                        item.attachment = await client.upload(current.id, item.file)
                        item.attachment.previewUrl = await item.preview
                        item.sessionId = current.id
                    }
                    attachments.push(item.attachment)
                }
                status.textContent = '正在发送…'
                await client.send(current.id, continuationText(turns, input.value), attachments,
                    turns.length ? 'xh-switch-' + localId : localId)
                recordHistory = null
                attached = turns = []
                preview.replaceChildren()
                const destination = '/sessions/' + encodeURIComponent(current.id)
                lastProject = projects[project.value]
                sidebarProjects.restore(lastProject)
                if (agents[agent]) preferences.set(agent, { machineId: lastProject.machineId, ...settings })
                input.value = ''
                files.length = 0
                form.querySelector('.xh-files').replaceChildren()
                status.textContent = ''
                localId = crypto.randomUUID()
                ready = false
                initialized = false
                if (home.isConnected && isHome()) history.pushState(null, '', destination)
            } catch (error) {
                showError(error)
            } finally {
                home.inert = false
                update()
            }
        }
        let initialized = false
        function init() {
            if (switches.inert) input.focus()
            if (initialized) return
            initialized = true
            load('projects')
        }
        function continueRecord(id) {
            requested = id
            initialized = false
            history.pushState(null, '', '/sessions')
        }
        // A first agent launch can take several seconds. Let the user compose
        // against the chosen folder without touching an earlier draft.
        function prepareProject(target, selectedAgent) {
            if (input.value || files.length || home.inert || requested || record) return
            const sequence = ++loading
            initialized = true
            ready = false
            current = null
            memory.hidden = true
            recordHistory = null
            excluded.clear()
            showContext([])
            update()
            selectAgent(selectedAgent)
            switches.inert = true
            project.replaceChildren(new Option(folderName(target), ''))
            project.parentElement.title = target.directory
            session.replaceChildren(new Option('新建会话', ''))
            model.replaceChildren(new Option('默认模型', ''))
            effort.replaceChildren(new Option('默认强度', ''))
            project.disabled = session.disabled = model.disabled = effort.disabled = permission.disabled = true
            alert.textContent = ''
            retry.hidden = true
            status.textContent = '正在准备项目，可以先写任务或添加附件。'
            if (isHome()) input.focus()
            else history.pushState(null, '', '/sessions')
            return result => {
                switches.inert = false
                if (sequence !== loading) return
                if (result && !input.value && !files.length && isHome()) return openProject(result, agent)
                if (result) sidebarProjects.restore(result)
                // Bind the draft to the created session. If the directory failed
                // to open, never silently select a different folder for it.
                lastProject = result ?? target
                requested = result?.id
                load('projects')
            }
        }
        function openProject(project, selectedAgent) {
            sidebarProjects.restore(project)
            // Keep an unsent draft attached to its original project.
            if (!input.value && !files.length && !home.inert) {
                lastProject = project
                agent = selectedAgent
                requested = null
                initialized = false
            }
            history.pushState(null, '', '/sessions/' + encodeURIComponent(project.id))
        }
        return { home, init, continueRecord, prepareProject, openProject }
    }

    const isHome = () => /^\/sessions\/?$/.test(location.pathname)
    const folderName = ({ directory }) => directory.split('\\').pop() || directory

    function projectButton(prepareProject, openProject) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'xh-new-project'
        button.innerHTML = plus + '<span>新建项目</span>'
        if (!local) {
            button.onclick = () => history.pushState(null, '', '/browse')
            return button
        }

        const label = button.querySelector('span')
        const bridge = window.chrome.webview
        button.setAttribute('aria-haspopup', 'dialog')
        label.setAttribute('aria-live', 'polite')
        let route, agent, finish
        button.onclick = () => {
            route = location.pathname
            agent = document.querySelector('.xh-agents [aria-pressed=true]')?.dataset.agent || 'codex'
            button.disabled = true
            bridge.postMessage('choose-project')
        }
        bridge.addEventListener('message', async ({ data }) => {
            if (!button.disabled) return
            if (data === 'sidebar-failed' || data?.type === 'sidebar-projects') return
            if (data?.type === 'project-opening') {
                label.textContent = '正在打开 ' + folderName(data) + '…'
                button.setAttribute('aria-busy', 'true')
                if (data.adding && location.pathname === route) finish = prepareProject(data, agent)
                return
            }
            try {
                if (data === 'project-cancelled') return
                if (data === 'project-failed') throw new Error('无法打开项目。请检查文件夹权限和本机工作台连接。')
                if (data?.type !== 'project-folder') return
                const project = await client.openLocalProject(data, agent, agents[agent].modes[0], () => {
                    label.textContent = '正在启动 ' + agents[agent].label + '…'
                    if (!finish && location.pathname === route) finish = prepareProject(data, agent)
                })
                if (finish) finish(project)
                else if (location.pathname === route) openProject(project, agent)
            } catch (error) {
                finish?.()
                const notice = document.createElement('div')
                notice.className = 'xh-project-error'
                notice.setAttribute('role', 'alert')
                notice.textContent = errorText(error)
                document.body.append(notice)
                setTimeout(() => notice.remove(), 6000)
            } finally {
                finish = null
                label.textContent = '新建项目'
                button.removeAttribute('aria-busy')
                button.disabled = false
            }
        })
        return button
    }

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
        const { home, init, continueRecord, prepareProject, openProject } = makeHome()
        const create = projectButton(prepareProject, openProject)
        setupChat({ agents, icon, modeNames, levels: reasoningLevels, plus, shield, bars, chevron, client, continueRecord })
        setupConversationHistory()
        setupChatImages(client)
        // The sidebar persists across the session list, chat and new-session routes.
        const pending = new MutationObserver(mount)
        function mount() {
            const rail = document.querySelector('div[style*="--sidebar-w"]')
            if (!rail) return
            if (create.parentElement !== rail) rail.prepend(create)
            sidebarProjects.mount(rail)
            if (!isHome()) return pending.disconnect()
            const pane = rail.parentElement.querySelector(':scope > .relative.hidden')
            if (!pane) return
            pending.disconnect()
            pane.append(home)
            init()
        }
        function route() {
            document.documentElement.dataset.xh = location.pathname === '/sessions/new' ? 'new'
                : location.pathname === '/share' ? 'share' : ''
            pending.disconnect()
            home.remove()
            if (!/^\/sessions(?:\/|$)/.test(location.pathname)) return
            pending.observe(document.getElementById('root'), { childList: true, subtree: true })
            mount()
        }
        navigation.addEventListener('currententrychange', route)
        route()
    }, { once: true })
}
