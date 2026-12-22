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

    def test_filter_and_isolate_unlinked_accounts(self):
        with patch.object(imp, 'profiles', return_value=[self.profile]):
            self.assertEqual([], imp.stage(self.zip, provider='claude'))
            self.assertEqual([], imp.stage(self.zip, project='other'))
        self.source['codex_home'] = str(self.root)
        self.assertEqual([], imp.capture(self.source, self.profile, self.zip, {}))
