"""One-way Anygent history import for Xinghuan's HAPI 0.37.3 store."""
import argparse
import collections
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import uuid
import zipfile


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))


def load(path):
    return json.loads(path.read_bytes())


def stable_id(key):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, 'xinghuan/anygent/' + key))


def profiles():
    base = Path.home() / '.whalent-agent' / 'profiles'
    return [p for p in base.iterdir() if p.is_dir() and not p.is_symlink()
            and (p / 'messages').is_dir() and (p / 'sessions').is_dir()]


def inventory():
    for profile in profiles():
        index = {}
        for f in (profile / 'sessions').glob('*.json'):
            if f.resolve().is_relative_to(profile):
                s = load(f)
                index[s['composer_id']] = s
        for f in sorted((profile / 'messages').glob('*.json')):
            check(f.resolve().is_relative_to(profile), 'Invalid history path')
            raw = f.read_bytes()
            cache = json.loads(raw)
            if not cache['messages']:
                continue
            composer = cache['composer_id']
            info = index.get(composer, {})
            key = stable_id(profile.name + '/' + composer)
            yield key, profile, info, cache, raw


def capture(source, profile, archive, seen):
    """Read only registered transcripts. Never follow a provider home out of the profile."""
    provider = source.get('provider')
    sid = source.get('session_id', '')
    if provider not in ('codex', 'claude') or not re.fullmatch('[0-9a-f-]{36}', sid):
        return []
    folder = source.get('codex_home' if provider == 'codex' else 'claude_config_dir')
    if not folder:
        return []
    home = Path(folder).resolve()
    if not home.is_relative_to(profile / 'agents'):
        return []
    files = []
    current = sid
    ancestors = set()
    while current:
        check(current not in ancestors and re.fullmatch('[0-9a-f-]{36}', current), 'Invalid branch')
        ancestors.add(current)
        pattern = 'sessions/**/*.jsonl' if provider == 'codex' else 'projects/*/' + current + '.jsonl'
        found = [p for p in home.glob(pattern) if p.stem.endswith(current)]
        if len(found) != 1:
            return []
        path = found[0]
        check(path.resolve().is_relative_to(home), 'Unsafe native path')
        raw = path.read_bytes()
        if not raw.strip():
            return []
        first = json.loads(raw.split(b'\n', 1)[0])
        if provider == 'codex':
            header = first.get('payload', {})
            # A branch base is addressed by its rollout filename, not the original thread ID.
            if not files and header.get('id') != current:
                return []
            name = 'codex/' + path.relative_to(home).as_posix()
            current = (header.get('history_base') or {}).get('thread_id')
        else:
            if first.get('sessionId') not in (None, sid):
                return []
            name = 'claude/' + sid + '.jsonl'
            current = None
        digest = hashlib.sha256(raw).digest()
        check(name not in seen or seen[name] == digest, 'Conflicting native transcripts')
        if name not in seen:
            archive.writestr(name, raw)
            seen[name] = digest
        files.append(name)
    return files


def earlier_turns(archive, files, lines):
    """Add a missing prefix only where the visible text gives a unique boundary."""
    if not files or not files[0].startswith('codex/'):
        return []
    turns = []
    with archive.open(files[0]) as stream:
        for raw in stream:
            item = json.loads(raw)
            if item.get('type') != 'event_msg':
                continue
            payload = item.get('payload', {})
            role = {'user_message':'human', 'agent_message':'ai'}.get(payload.get('type'))
            text = payload.get('message')
            if role and isinstance(text, str) and text.strip() and item.get('timestamp'):
                ts = dt.datetime.fromisoformat(item['timestamp'].replace('Z', '+00:00'))
                turns.append((int(ts.timestamp()*1000), role, text))
    if lines[0][1] == 'note':
        return turns
    anchors = [i for i, (_, role, text) in enumerate(turns)
               if role == lines[0][1] and text.strip() == lines[0][2].strip()]
    if len(anchors) != 1 or not anchors[0]:
        return []
    prefix = turns[:anchors[0]]
    if prefix[-1][0] > lines[0][0] or not any(x[1] == 'human' for x in prefix):
        return []
    return prefix


def transcript(cache):
    # Tool logs, pending delivery flags and private reasoning stay in the snapshot.
    records = cache['messages']
    lines = [(x['timestamp'], x['type'], x['text']) for x in records
             if x['type'] in ('human', 'ai') and x['text'].strip()]
    if not lines:
        lines = [(records[0]['timestamp'], 'note',
                  'Anygent 存档仅含工具或状态事件，无可显示的对话正文。')]
    return lines


def stage(archive, project=None, provider=None):
    rows = []
    seen = {}
    for key, profile, info, cache, raw in inventory():
        workspace = info.get('workspace') or ''
        kind = info.get('provider') or 'unknown'
        if project and stable_id(workspace) != project:
            continue
        if provider and kind != provider:
            continue
        archive.writestr('messages/' + key + '.json', raw)
        files = capture(info, profile, archive, seen)
        lines = transcript(cache)
        prefix = earlier_turns(archive, files, lines)
        if prefix:
            lines = prefix if lines[0][1] == 'note' else prefix + lines
        rows.append(dict(id=key, workspace=workspace, provider=kind, files=files,
                         native=info.get('session_id') if files else None,
                         start=min(t['timestamp'] for t in cache['messages']),
                         end=max(t['timestamp'] for t in cache['messages']),
                         lines=lines, source=info.get('session_id'),
                         pending=bool(cache.get('pending_ids'))))
    check(len({r['id'] for r in rows}) == len(rows), 'Duplicate source identity')
    return rows


def move_to_account(account):
    if account:
        import pwd
        owner = pwd.getpwnam(account)
        check(os.getuid() == 0 and owner.pw_uid != 0, 'Expected a separate runner account')
        os.chdir('/')
        os.initgroups(account, owner.pw_gid)
        os.setgid(owner.pw_gid)
        os.setuid(owner.pw_uid)
        os.environ['HOME'] = owner.pw_dir
        os.environ.pop('DB_PATH', None)


def target():
    if os.name == 'nt':
        local = Path(os.environ['LOCALAPPDATA']) / 'HapiWorkbench' / 'Local'
        return local / 'Hub', local / 'Codex', local / 'Claude'
    home = Path.home()
    return home / '.hapi', home / '.codex', home / '.claude'


def machine(db, hub):
    check(db.execute('pragma user_version').fetchone()[0] == 39, 'Expected HAPI schema 39')
    state = load(hub / 'runner.state.json')
    mid = state['startedWithMachineId']
    row = db.execute('select metadata from machines where id=? and namespace=? and active=1',
                     (mid, 'default')).fetchone()
    check(row, 'No active runner')
    meta = json.loads(row[0])
    check(meta['happyCliVersion'] == '0.37.3' and Path(meta['happyHomeDir']) == hub,
          'Unexpected HAPI installation')
    roots = meta['workspaceRoots']
    # The Windows connector always puts the dedicated import location first.
    check(roots and (os.name == 'nt' or len(roots) == 1) and Path(roots[0]).is_dir(),
          'Expected a dedicated workspace root')
    return mid, meta, Path(roots[0]).resolve()


def directory(root, workspace):
    label = re.sub(r'[^-\w. ]', '_', Path(workspace).name)[:40].strip(' .') or '未归类'
    return root / 'Anygent' / (label + '-' + stable_id(workspace)[:8])


def native_target(name, codex, claude, dest):
    if name.startswith('codex/'):
        base = codex
        file = base / name[6:]
    else:
        base = claude
        file = base / 'projects' / re.sub('[^a-zA-Z0-9]', '-', str(dest)) / Path(name).name
    check(file.resolve().is_relative_to(base.resolve()), 'Unsafe target')
    return file


SANDBOX = Path('/mnt/data')
IMAGE_LIMIT = 10 * 1024 * 1024
IMAGE_LINK = re.compile(r'(!?)\[([^\]\n]*)\]\(sandbox:/mnt/data/([^)\n]+)\)')


def save_images(row, dest, created):
    """Copy only referenced images readable by the runner. Keep the original messages intact."""
    if not SANDBOX.is_absolute() or not SANDBOX.is_dir():
        return
    folder = dest / '.anygent-images' / row['id']
    index = {}
    copied = set()
    for seq, (_, role, text) in enumerate(row['lines'], 1):
        if role != 'ai':
            continue
        refs = []
        for inline, label, raw in IMAGE_LINK.findall(text):
            name = urllib.parse.unquote(raw)
            if (not re.search(r'\.(?:apng|avif|bmp|gif|ico|jpe?g|png|svg|webp)$', name, re.I)
                    or re.search(r'[:\\?#\x00-\x1f]', name)
                    or any(part in ('', '.', '..') for part in name.split('/'))):
                continue
            if name not in copied:
                source = SANDBOX / name
                try:
                    if source.resolve() != source or not source.is_file():
                        continue
                    with source.open('rb') as stream:
                        data = stream.read(IMAGE_LIMIT + 1)
                except (OSError, RuntimeError):
                    continue
                if not data or len(data) > IMAGE_LIMIT:
                    continue
                target = folder / name
                check(target.resolve() == target, 'Unsafe image target')
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open('xb') as out:
                    created.append(target)
                    out.write(data)
                copied.add(name)
            # HAPI retains the URL on inline images, but only the label on sandbox links.
            refs.append([None if inline else label.strip(), name])
        if refs:
            index[stable_id(row['id'] + '/' + str(seq))] = refs
    if index:
        path = folder / 'index.json'
        with path.open('x', encoding='utf-8') as out:
            created.append(path)
            out.write(encode(index))


def save_transcripts(rows, archive, root, codex, claude, created):
    for r in rows:
        dest = directory(root, r['workspace'])
        check(dest.resolve().is_relative_to(root), 'Unsafe workspace')
        dest.mkdir(parents=True, exist_ok=True)
        save_images(r, dest, created)
        for name in r['files']:
            path = native_target(name, codex, claude, dest)
            path.parent.mkdir(parents=True, exist_ok=True)
            if path.exists():
                with archive.open(name) as src:
                    check(hashlib.sha256(src.read()).digest() ==
                          hashlib.sha256(path.read_bytes()).digest(), 'Native transcript already exists')
                continue
            with archive.open(name) as src, path.open('xb') as out:
                created.append(path)
                shutil.copyfileobj(src, out)


def envelope(kind, text, msgid):
    if kind == 'human':
        return {'role': 'user', 'content': {'type': 'text', 'text': text}, 'meta': {'sentFrom': 'cli'}}
    return {'role': 'agent', 'content': {'type': 'codex',
            'data': {'type': 'message', 'message': text, 'id': msgid}}, 'meta': {'sentFrom': 'cli'}}


def index_text(db, msgid, sid, seq, ts, role, text):
    short = text[:2048].lower()
    cursor = db.execute('''insert into message_content_search_lookup
        (message_id,target_message_id,is_truncated,short_index_truncated) values(?,?,?,?)''',
        (msgid, msgid, len(text) > 32768, len(text) > 2048))
    rowid = cursor.lastrowid
    db.execute('''insert into message_content_search(rowid,searchable_text,message_id,
        session_id,seq,created_at,role) values(?,?,?,?,?,?,?)''',
        (rowid, text[:32768], msgid, sid, seq, ts, role))
    grams = {short[i:i+2] for i in range(len(short)-1)}
    db.executemany('insert into message_content_search_short(gram,search_rowid) values(?,?)',
                   [(g, rowid) for g in grams])


def insert(db, row, mid, machine_info, root):
    key = row['id']
    agent = row['provider']
    native = row['native']
    flavor = dict(codex='codex', claude='claude', antigravity='agy', deepseek='dsh').get(agent, 'codex')
    lines = row['lines']
    times = [ts for ts, _, _ in lines]
    last = max(row["end"], max(times))
    title = next((text for _, role, text in lines if role == 'human'), lines[0][2])
    label = 'Anygent' if native else 'Anygent · 记录'
    title = ' '.join(title.split())[:64]
    path = directory(root, row['workspace'])
    meta = dict(machineId=mid, host=machine_info['host'], os=machine_info['platform'],
                path=str(path), flavor=flavor, name=f'[{label}] {title}',
                summary={'text': title, 'updatedAt': last}, lifecycleState='imported',
                lifecycleStateSince=last)
    if native:
        meta[agent+'SessionId'] = native
        if agent == 'codex':
            # HAPI captures prior turn IDs at first bind and skips their replay.
            meta.update(codexSourceSessionId=native, codexImportedAt=int(time.time()*1000),
                        codexLegacyTurns={})
    last_user = max((ts for ts, role, _ in lines if role == 'human'), default=None)
    total = len(lines)
    db.execute('''insert into sessions(id,tag,created_at,updated_at,last_user_message_at,
        content_revision,read_revision,metadata,active,active_at,seq)
        values(?,?,?,?,?,?,?,?,0,?,?)''',
        (key, 'anygent:'+key, min(row['start'], min(times)), last, last_user, total, total, encode(meta), last, total))
    for seq, (ts, role, text) in enumerate(lines, 1):
        msgid = stable_id(key + '/' + str(seq))
        body = envelope(role, text, msgid)
        # An imported user message has already been delivered. Never enqueue it for execution.
        db.execute('''insert into messages(id,session_id,content,created_at,seq,invoked_at,content_revision)
                   values(?,?,?,?,?,?,?)''', (msgid, key, encode(body), ts, seq, ts, seq))
        index_text(db, msgid, key, seq, ts, body['role'], text)

def unimported(db, rows):
    existing = set()
    natives = set()
    for sid, tag, meta in db.execute('select id,tag,metadata from sessions'):
        existing.add(sid)
        existing.add(tag)
        values = json.loads(meta or '{}')
        for field in ['codexSessionId', 'codexSourceSessionId', 'claudeSessionId']:
            if values.get(field):
                natives.add(values[field])
        natives.update(values.get('claudeSessionIdHistory') or [])
    pending = []
    for row in rows:
        key = row['id']
        if key in existing or 'anygent:'+key in existing:
            continue
        if row['native'] and row['native'] in natives:
            continue
        if row['native']:
            natives.add(row['native'])
        pending.append(row)
    return pending


def refresh(hub, mid, rows):
    # Session access hydrates HAPI's cache by ID. No service restart or chat requests.
    state = load(hub / 'runner.state.json')
    origin = state['startedWithApiUrl']
    check(re.fullmatch(r'http://127\.0\.0\.1:\d+', origin), 'Expected local Hub')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def call(endpoint, data=None, auth=''):
        req = urllib.request.Request(origin+endpoint, data, headers={
            'Content-Type': 'application/json', 'Authorization': 'Bearer '+auth})
        with opener.open(req, timeout=10) as reply:
            return json.load(reply)
    check(call('/health')['hubId'] == load(hub/'hub-id.json')['hubId'], 'Wrong Hub')
    body = encode({'accessToken': load(hub/'settings.json')['cliApiToken']}).encode()
    auth = call('/api/auth', body)['token']
    for r in rows:
        session = call('/api/sessions/'+r['id'], auth=auth)['session']
        check(session['metadata']['machineId'] == mid and not session['active'], 'Wrong session')


def apply(db, hub, codex, claude, rows, archive, mid, meta, root):
    stamp = time.strftime('%Y%m%d-%H%M%S') + '-' + secrets.token_hex(3)
    backup = hub / 'anygent-imports' / stamp
    backup.mkdir(mode=0o700, parents=True)
    copy = sqlite3.connect(backup/'before.db')
    try:
        db.backup(copy)
        check(copy.execute('pragma quick_check').fetchone()[0] == 'ok', 'Invalid backup')
    finally:
        copy.close()
    with zipfile.ZipFile(backup/'history.zip', 'x', zipfile.ZIP_DEFLATED) as saved:
        for r in rows:
            name = 'messages/' + r['id'] + '.json'
            saved.writestr(name, archive.read(name))
        saved.writestr('manifest.json', encode([{k:v for k,v in row.items() if k != 'lines'}
                                                for row in rows]))
    created = []
    try:
        save_transcripts(rows, archive, root, codex, claude, created)
        (backup/'created.json').write_text(encode([str(p) for p in created]), encoding='utf-8')
        db.execute('begin immediate')
        check(unimported(db, rows) == rows, 'Concurrent import')
        for row in rows:
            insert(db, row, mid, meta, root)
        db.commit()
    except BaseException:
        db.rollback()
        for path in created:
            path.unlink(missing_ok=True)
        raise
    return stamp


def run(args):
    os.umask(0o077)
    with tempfile.TemporaryFile() as tmp:
        with zipfile.ZipFile(tmp, 'w') as out:
            rows = stage(out, args.project, args.provider)
        move_to_account(args.account)
        hub, codex, claude = target()
        db = sqlite3.connect((hub/'hapi.db').as_uri()+'?mode=rw', uri=True, timeout=25)
        try:
            db.execute('pragma foreign_keys=on')
            mid, meta, root = machine(db, hub)
            pending = unimported(db, rows)
            counts = collections.Counter(r['provider'] for r in pending)
            projects = {stable_id(r['workspace']):r['workspace'] for r in rows}
            result = dict(found=len(rows), skipped=len(rows)-len(pending), new=len(pending),
                          native=sum(bool(r['native']) for r in pending),
                          messages=sum(len(r['lines']) for r in pending), providers=counts)
            if args.list:
                result['projects'] = projects
            if args.apply and pending:
                with zipfile.ZipFile(tmp) as src:
                    result['backup'] = apply(db, hub, codex, claude, pending, src, mid, meta, root)
                try:
                    refresh(hub, mid, pending)
                    result['visible'] = True
                except Exception:
                    result['visible'] = False
            return result
        finally:
            db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--account', help='Linux runner account when the source owner is root')
    parser.add_argument('--provider', choices=['codex','claude','antigravity','deepseek','unknown'])
    parser.add_argument('--project', help='Project ID from --list')
    parser.add_argument('--list', action='store_true', help='Include project paths and IDs')
    parser.add_argument('--apply', action='store_true', help='Write changes after backup')
    try:
        print(json.dumps(run(parser.parse_args())))
    except Exception as exc:
        print(json.dumps({'error': type(exc).__name__, 'reason': str(exc) if type(exc) is ValueError
                          else 'Check source, target, space and file permissions.'}))
        sys.exit(1)
