import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from desktop import anygent as imp


class ImportTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.db = sqlite3.connect(self.root / 'hapi.db')
        self.addCleanup(self.db.close)
        self.db.executescript('''
            create table sessions(id primary key, tag, created_at, updated_at, last_user_message_at,
                content_revision, read_revision, metadata, active, active_at, seq);
            create table messages(id primary key, session_id, content, created_at, seq,
                invoked_at, content_revision);
            create table message_content_search_lookup(search_rowid integer primary key, message_id unique,
                target_message_id, is_truncated, short_index_truncated);
            create table message_content_search(searchable_text,message_id,session_id,seq,created_at,role);
            create table message_content_search_short(gram, search_rowid);
        ''')
        self.profile = self.root / 'source'
        self.home = self.profile / 'agents' / 'test' / 'codex'
        self.sid = imp.stable_id('sample')
        self.rollout = self.home / 'sessions' / ('rollout-' + self.sid + '.jsonl')
        self.rollout.parent.mkdir(parents=True)
        self.original = json.dumps({'type': 'session_meta', 'payload': {'id': self.sid}}).encode()
        self.rollout.write_bytes(self.original)
        self.source = dict(workspace='project', provider='codex', session_id=self.sid,
                           composer_id='one', codex_home=str(self.home))
        self.cache = dict(composer_id='one', messages=[
            dict(type='human', timestamp=10001, text='Question'),
            dict(type='tool_call', timestamp=10002, text='private tool output'),
            dict(type='ai', timestamp=10003, text='Answer')])
        for folder, obj in [('messages', self.cache), ('sessions', self.source)]:
            (self.profile / folder).mkdir()
            (self.profile / folder / 'one.json').write_text(json.dumps(obj))
        self.zip = ZipFile(self.root / 'stage.zip', 'w')
        self.addCleanup(self.zip.close)

    @unittest.skipUnless(imp.os.name == 'nt', 'Windows desktop connector')
    def test_import_uses_dedicated_root_when_personal_folders_are_open(self):
        self.db.executescript('''
            pragma user_version=39;
            create table machines(id, namespace, active, metadata);
        ''')
        (self.root / 'runner.state.json').write_text('{"startedWithMachineId":"local"}')
        default = self.root / 'HAPI-Try'
        default.mkdir()
        metadata = dict(happyCliVersion='0.37.3', happyHomeDir=str(self.root),
                        workspaceRoots=[str(default), str(self.profile)])
        self.db.execute("insert into machines values('local','default',1,?)", (json.dumps(metadata),))
        self.assertEqual(imp.machine(self.db, self.root)[2], default)

    def run_import(self):
        with patch.object(imp, 'profiles', return_value=[self.profile]):
            rows = imp.stage(self.zip, imp.stable_id('project'), 'codex')
        imp.apply(self.db, self.root, self.root / 'cx', self.root / 'cc', rows, self.zip,
                  'machine', dict(platform='linux', host='test'), self.root / 'work')
        return rows

    def test_copy_preserves_source_and_never_replays_or_schedules_old_messages(self):
        rows = self.run_import()
        self.assertEqual(self.original, self.rollout.read_bytes())
        self.assertEqual(self.original, (self.root / 'cx/sessions' / self.rollout.name).read_bytes())
        self.assertEqual([], imp.unimported(self.db, rows))
        self.assertEqual([(10001, 10001), (10003, 10003)], self.db.execute(
            'select created_at,invoked_at from messages order by seq').fetchall())
        metadata = json.loads(self.db.execute('select metadata from sessions').fetchone()[0])
        self.assertEqual({}, metadata['codexLegacyTurns'])
        self.assertEqual(self.sid, metadata['codexSessionId'])
        self.assertEqual(1, len(list(self.root.glob('anygent-imports/*/before.db'))))

    def test_transaction_failure_removes_only_new_transcript(self):
        with patch.object(imp, 'index_text', side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                self.run_import()
        self.assertEqual([], self.db.execute('select * from sessions').fetchall())
        self.assertEqual([], list((self.root / 'cx').rglob('*.jsonl')))
        self.assertTrue(self.rollout.exists())

    def test_existing_transcript_never_overwritten(self):
        dest = self.root / 'cx/sessions' / self.rollout.name
        dest.parent.mkdir(parents=True)
        dest.write_bytes(b'existing')
        with self.assertRaises(ValueError):
            self.run_import()
        self.assertEqual(b'existing', dest.read_bytes())

    def test_import_sandbox_images_in_place_and_by_link(self):
        data = self.root / 'data'
        (data / 'plots').mkdir(parents=True)
        (data / 'plots' / '图 1.png').write_bytes(b'preview')
        (data / 'full.svg').write_bytes(b'<svg/>')
        text = ('![局部](sandbox:/mnt/data/plots/图%201.png)\n'
                '[大图](sandbox:/mnt/data/full.svg) [再看](sandbox:/mnt/data/full.svg)')
        self.cache['messages'][-1]['text'] = text
        (self.profile / 'messages/one.json').write_text(json.dumps(self.cache))
        with patch.object(imp, 'SANDBOX', data):
            row, = self.run_import()
        folder = imp.directory(self.root / 'work', 'project') / '.anygent-images' / row['id']
        msg, body = self.db.execute('select id, content from messages where seq=2').fetchone()
        self.assertEqual(text, json.loads(body)['content']['data']['message'])
        self.assertEqual({msg: [[None, 'plots/图 1.png'], ['大图', 'full.svg'], ['再看', 'full.svg']]},
                         imp.load(folder / 'index.json'))
        self.assertEqual(b'preview', (folder / 'plots/图 1.png').read_bytes())
        self.assertEqual(b'<svg/>', (folder / 'full.svg').read_bytes())
        self.assertEqual(4, len(imp.load(next(self.root.glob('anygent-imports/*/created.json')))))

    def test_only_bounded_sandbox_images_referenced_by_assistant_are_copied(self):
        data = self.root / 'data'
        data.mkdir()
        (self.root / 'outside.png').write_bytes(b'no')
        for name in ['large.png', 'user.png', 'document.pdf', 'other.png']:
            (data / name).write_bytes(b'large' if name == 'large.png' else b'no')
        bad = ['../outside.png', '%2E%2E%2Foutside.png', '..%5Coutside.png', 'document.pdf',
               'missing.png', 'large.png', 'other.png%00.jpg', '/other.png']
        row = dict(id='demo', lines=[
            (0, 'human', '![test](sandbox:/mnt/data/user.png)'),
            (1, 'ai', '![test](file:///mnt/data/other.png) ' +
             ' '.join('[a](sandbox:/mnt/data/' + name + ')' for name in bad))])
        created = []
        with patch.object(imp, 'SANDBOX', data), patch.object(imp, 'IMAGE_LIMIT', 4):
            imp.save_images(row, self.root / 'dest', created)
        self.assertEqual([], created)

    def test_failed_import_rolls_back_copied_images_and_index(self):
        (self.root / 'plot.png').write_bytes(b'image')
        self.cache['messages'][-1]['text'] = '![plot](sandbox:/mnt/data/plot.png)'
        (self.profile / 'messages/one.json').write_text(json.dumps(self.cache))
        with patch.object(imp, 'SANDBOX', self.root), patch.object(imp, 'insert', side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                self.run_import()
        self.assertFalse(any(p.is_file() for p in (self.root / 'work').rglob('*')))
        self.assertEqual(b'image', (self.root / 'plot.png').read_bytes())

    def test_filter_and_isolate_unlinked_accounts(self):
        with patch.object(imp, 'profiles', return_value=[self.profile]):
            self.assertEqual([], imp.stage(self.zip, provider='claude'))
            self.assertEqual([], imp.stage(self.zip, project='other'))
        self.source['codex_home'] = str(self.root)
        self.assertEqual([], imp.capture(self.source, self.profile, self.zip, {}))
