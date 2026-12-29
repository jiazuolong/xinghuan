// Keep intact messages when possible. On overflow, reserve room for the
// opening request and short, attributable passages outside the recent tail.
const handoffRoles = { user: '用户', agent: '助手', memory: '项目记忆' }

function taskTitle(instruction) {
    const text = instruction.trim().replace(/\s+/g, ' ')
    return text.slice(0, 64).replace(/[\uD800-\uDBFF]$/, '') || '带背景资料的任务'
}

function handoffExcerpt(text, limit) {
    if (text.length <= limit) return text
    const mark = '\n[…节选…]\n'
    const size = limit - mark.length
    const head = Math.ceil(size / 2)
    return text.slice(0, head).replace(/[\uD800-\uDBFF]$/, '') + mark +
        text.slice(text.length - (size - head)).replace(/^[\uDC00-\uDFFF]/, '')
}

function handoffHighlights(rows, hasRecentRequest) {
    const first = rows.find(row => row.role === 'user')
    const result = first ? [{ ...first, kind: '最初请求', text: handoffExcerpt(first.text, 600) }] : []
    const last = rows.findLast(row => row.role === 'user')
    if (!hasRecentRequest && last && last !== first)
        result.push({ ...last, kind: '最近请求', text: handoffExcerpt(last.text, 600) })
    const rules = [
        ['约束', /禁止|不要|不能|仅限|必须|务必|避免|保留|打码|脱敏|只读|\b(must|never|do not)\b/i],
        ['决定', /决定|确定|采用|改用|取消|作废|不再|最终|\b(decided|instead)\b/i],
        ['待办', /下一步|接下来|待办|尚未|还需|\b(todo|next steps?)\b/i],
        ['问题', /失败|报错|异常|阻塞|未通过|风险|\b(failed|blocked|error)\b/i],
        ['进展', /已(经)?(完成|修复|验证|通过|实现|测试)|\b(completed|fixed|verified)\b/i]
    ]
    const counts = new Map()
    for (const row of rows.slice().reverse()) {
        if (row === first || (!hasRecentRequest && row === last)) continue
        const prose = row.text.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, '\n')
        const lines = prose.split(/\n|(?<=[。！？；])/)
        for (let i = lines.length - 1; i >= 0; i--) {
            const text = lines[i].trim()
            if (!text || text.length > 300 || /[?？]$/.test(text)) continue
            const kind = rules.find(([, pattern]) => pattern.test(text))?.[0]
            if (!kind || (counts.get(kind) || 0) >= 2 || result.some(item => item.text === text)) continue
            counts.set(kind, (counts.get(kind) || 0) + 1)
            result.push({ ...row, text, kind, line: i })
        }
    }
    return result
}

function planHandoff(turns, notes) {
    const pinned = notes.map(note => ({ role: 'memory', text: note.text, kind: note.source }))
    const seen = new Set(pinned.map(row => row.text))
    const rows = turns.map(([role, text], index) => ({ role, text, index })).filter(row => !seen.has(row.text))
    let space = 12000 - pinned.reduce((n, item) => n + item.text.length, 0)
    let slots = 60 - pinned.length
    if (rows.length <= slots && rows.reduce((n, row) => n + row.text.length, 0) <= space)
        return [...pinned, ...rows]

    const recent = []
    const reserve = Math.min(2800, Math.floor(space / 3))
    let end = rows.length
    while (end && slots > 10) {
        const row = rows[end - 1]
        if (recent.length && row.text.length > space - reserve) break
        const text = handoffExcerpt(row.text, space - reserve)
        recent.unshift({ ...row, text, kind: text === row.text ? '' : '节选' })
        seen.add(text)
        space -= text.length
        slots--
        end--
    }
    const highlights = []
    for (const row of handoffHighlights(rows.slice(0, end), recent.some(r => r.role === 'user'))) {
        if (!slots || row.text.length > space || seen.has(row.text)) continue
        highlights.push(row)
        seen.add(row.text)
        space -= row.text.length
        slots--
    }
    // Spend unused space on whole earlier messages, without duplicating excerpts.
    while (end && slots) {
        const row = rows[--end]
        if (highlights.some(item => item.index === row.index)) continue
        if (row.text.length > space) break
        recent.unshift(row)
        space -= row.text.length
        slots--
    }
    return [...pinned, ...[...highlights, ...recent].sort((a, b) => a.index - b.index || a.line - b.line)]
}

// The preview and the payload always use the same selection. Unchecking a
// row never silently adds another message to fill the vacated space.
function handoffPreview(container, history, notes, excluded, changed) {
    const items = planHandoff(history.turns, notes)
    container.replaceChildren()
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    const list = document.createElement('div')
    list.className = 'xh-pick-list'
    const info = document.createElement('p')
    const decisions = items.filter(item => item.kind === '决定').length
    info.textContent = (history.partial ? '超长会话仅检查了开头和最近的记录。' : '') +
        (decisions > 1 ? '摘录里有多条决定，请核对先后顺序。' : '') +
        '取消勾选可排除过时的决定或敏感内容。'
    details.append(summary, info, list)
    if (items.length) container.append(details)
    const boxes = items.map(({ role, text, kind }) => {
        const label = document.createElement('label')
        const box = document.createElement('input')
        box.type = 'checkbox'
        const key = JSON.stringify([role, text])
        box.checked = !excluded.has(key)
        box.onchange = () => box.checked ? excluded.delete(key) : excluded.add(key)
        const name = document.createElement('strong')
        name.textContent = handoffRoles[role] + (kind ? ' · ' + kind : '')
        const body = document.createElement('span')
        body.append(name, text)
        label.append(box, body)
        list.append(label)
        return box
    })
    function update() {
        const selected = items.filter((item, index) => boxes[index].checked)
        const count = selected.filter(item => item.role === 'memory').length
        const size = selected.reduce((n, item) => n + item.text.length, 0)
        summary.textContent = '交接预览 · 记忆 ' + count + ' 条 · 对话 ' + (selected.length - count) +
            ' 条 · ' + size.toLocaleString() + ' 字' + (history.partial ? '（部分历史）' : '')
        changed(selected.map(item => [item.role, item.text]))
    }
    list.onchange = update
    details.open = excluded.size > 0 || decisions > 1
    update()
}
