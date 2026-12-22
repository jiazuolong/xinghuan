// HAPI 0.37.3, scoped to the verified workspace. The page owns the login.
function createTaskClient() {
    const origin = location.origin
    let login

    async function authenticate() {
        const accessToken = localStorage.getItem('hapi_access_token::' + origin)
        if (!accessToken) throw new Error('请重新连接工作台。')
        const response = await fetch(origin + '/api/auth', {
            method: 'POST', mode: 'same-origin', redirect: 'error',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accessToken })
        })
        const auth = await response.json()
        if (!response.ok || !auth.token) throw new Error('登录已失效，请重新连接工作台。')
        return auth.token
    }

    async function request(path, data, message) {
        const binary = data instanceof Blob
        const token = await (login ??= authenticate().catch(error => {
            login = null
            throw error
        }))
        const response = await fetch(origin + '/api' + path, {
            mode: 'same-origin', redirect: 'error',
            method: data === undefined ? 'GET' : 'POST',
            headers: {
                Authorization: 'Bearer ' + token,
                'Content-Type': binary ? 'application/octet-stream' : 'application/json'
            },
            body: binary ? data : JSON.stringify(data)
        })
        if (response.status === 401) {
            login = null
            throw new Error('登录已过期，请重试。')
        }
        if (response.status === 413) throw new Error('附件过大，请移除后重试。')
        if (!response.ok) throw new Error(message)
        const result = await response.json()
        if (result.success === false || result.type === 'error' || result.ok === false) throw new Error(message)
        return result
    }

    const machine = id => '/machines/' + encodeURIComponent(id)
    const session = id => '/sessions/' + encodeURIComponent(id)

    async function projects() {
        const [{ machines }, { sessions }] = await Promise.all([
            request('/machines', undefined, '无法读取机器列表。'),
            request('/sessions', undefined, '无法读取会话列表。')
        ])
        const projects = []
        for (const item of machines.filter(item => item.active)) {
            const related = sessions.filter(s => s.metadata?.machineId === item.id)
            const roots = item.metadata?.workspaceRoots ?? []
            const paths = new Set([...roots, ...related.map(s => s.metadata.path)].filter(Boolean))
            for (const directory of paths) {
                projects.push({
                    machineId: item.id, host: item.metadata.host, directory, root: roots.includes(directory),
                    sessions: related.filter(s => s.metadata.path === directory)
                })
            }
        }
        return projects
    }

    async function models(machineId) {
        const result = await request(machine(machineId) + '/codex-models', undefined, '无法读取 Codex 模型。')
        return result.models
    }

    async function details(id) {
        const result = await request(session(id), undefined, '无法读取会话设置。')
        if (result.session?.id !== id) throw new Error('会话已变更，请重新选择。')
        return result.session
    }

    async function spawn(project, settings) {
        const base = machine(project.machineId)
        const directory = project.directory
        const check = await request(base + '/paths/exists', { paths: [directory] }, '无法检查工作目录。')
        if (!check.exists[directory]) throw new Error('工作目录不存在，请重新选择。')
        const result = await request(base + '/spawn', {
            directory, agent: 'codex', sessionType: 'simple', ...settings
        }, '无法创建会话，请检查工作目录和 Codex 状态。')
        if (result.type !== 'success' || !result.sessionId) throw new Error('未能创建会话，请检查工作台连接。')
        return result.sessionId
    }

    async function resume(id) {
        const result = await request(session(id) + '/resume', {}, '无法恢复会话，请检查运行机器。')
        if (!result.sessionId) throw new Error('无法恢复会话。')
        return result.sessionId
    }

    async function configure(id, current, settings) {
        const base = session(id)
        if (settings.model !== (current.model || undefined))
            await request(base + '/model', { model: settings.model ?? null }, '模型切换失败。')
        if (settings.modelReasoningEffort !== (current.modelReasoningEffort || undefined))
            await request(base + '/model-reasoning-effort',
                { modelReasoningEffort: settings.modelReasoningEffort ?? null }, '推理强度切换失败。')
        if (settings.permissionMode !== (current.permissionMode || 'default'))
            await request(base + '/permission-mode', { mode: settings.permissionMode }, '权限切换失败。')
    }

    async function upload(id, file) {
        const info = { filename: file.name, size: file.size, mimeType: file.type || 'application/octet-stream' }
        const base = session(id) + '/uploads'
        const error = '附件上传失败，请重试。'
        const { uploadId, chunkSize } = await request(base, info, error)
        if (!uploadId || !Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new Error(error)
        const url = base + '/' + encodeURIComponent(uploadId)
        try {
            for (let start = 0, i = 0; start < file.size; start += chunkSize, i++) {
                await request(url + '/chunk?index=' + i, file.slice(start, start + chunkSize), error)
            }
            const { path } = await request(url + '/finalize', {}, error)
            if (!path) throw new Error(error)
            return { ...info, id: crypto.randomUUID(), path }
        } catch (failure) {
            await request(url + '/abort', {}, error).catch(() => {})
            throw failure
        }
    }

    async function send(id, text, attachments, localId) {
        const error = '未确认发送结果，请检查会话后再重试。'
        const result = await request(session(id) + '/messages', { text, attachments, localId }, error)
        if (!result.ok) throw new Error(error)
    }

    return { projects, models, details, spawn, resume, configure, upload, send }
}
