import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch

import psutil

from realtime_agents import TIMEOUT, AgentCollector, RealtimeAgents

NOW = datetime.fromisoformat('2026-11-21T23:59:59+08:00').timestamp()


def stamp(offset):
    return datetime.fromtimestamp(NOW + offset, timezone.utc).isoformat()


def event(name, offset, **payload):
    return {'type': 'event_msg', 'timestamp': stamp(offset), 'payload': {'type': name, **payload}}


def meta(thread):
    return {'type': 'session_meta', 'payload': {'id': thread, 'session_id': 'parent'}}


def usage(offset, total, last):
    return event('token_count', offset, info={'total_token_usage': {'total_tokens': total},
                                              'last_token_usage': {'total_tokens': last}})


class RealtimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = AgentCollector(self.root, self.root/'codex', self.root/'backup')
        self.path = self.root/'runtime/agent-peaks.json'
        self.now = NOW
        self.collector = Mock()

    def monitor(self):
        return RealtimeAgents(self.path, self.collector, lambda: self.now)

    def append(self, name, *rows):
        path = self.root/name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('ab') as stream:
            for row in rows:
                stream.write(json.dumps(row).encode() + b'\n')
        os.utime(path, (NOW, NOW))
        return path

    def session(self, name, session, status='busy', age=1, pid=None):
        self.append('sessions/'+name+'.json', {'sessionId': session, 'status': status,
                    'pid': os.getpid() if pid is None else pid, 'updatedAt': (NOW-age)*1000})

    def test_claude_sessions_children_and_expiry(self):
        self.session('1', 'main')
        self.session('2', 'main', 'working')
        self.session('3', 'idle', 'idle')
        self.session('4', 'dead', pid=0)
        self.session('5', 'hung', age=TIMEOUT+1)
        self.session('6', 'still-busy', age=TIMEOUT+1)
        tool = {'type': 'assistant', 'timestamp': stamp(-2), 'message': {'stop_reason': 'tool_use'}}
        done = {'type': 'assistant', 'timestamp': stamp(-1), 'message': {'stop_reason': 'end_turn'}}
        self.append('projects/p/still-busy.jsonl', tool)
        child = 'projects/p/main/subagents/agent-a.jsonl'
        self.append(child, tool)
        self.append('projects/q/main/subagents/agent-a.jsonl', tool)
        self.append('projects/p/main/subagents/agent-b.jsonl', tool, done, {'type': 'attachment', 'timestamp': stamp(0)})
        self.append('projects/p/main/subagents/agent-c.jsonl', dict(tool, timestamp=stamp(-TIMEOUT-1)))
        self.append('projects/p/dead/subagents/agent-a.jsonl', tool)
        self.assertEqual(self.source.collect(NOW)[0], 3)
        self.append(child, done)
        self.assertEqual(self.source.collect(NOW)[0], 2)
        self.assertEqual(self.source.collect(NOW+TIMEOUT)[0], 0)
        with patch('realtime_agents.psutil.Process', side_effect=psutil.NoSuchProcess(123)):
            self.assertEqual(self.source.collect(NOW)[0], 0)

    def test_codex_fork_duplicate_completion_and_abort(self):
        started = event('task_started', -TIMEOUT-1)
        self.append('codex/2026/a.jsonl', meta('parent'), started, event('item_completed', -2))
        fork = [meta('child'), meta('parent'), started, event('turn_aborted', -5), event('task_started', -2)]
        self.append('codex/child.jsonl', *fork)
        self.append('codex/copy.jsonl', *fork)
        self.append('codex/finished.jsonl', meta('finished'), started, event('task_complete', -1))
        self.append('codex/stuck.jsonl', meta('stuck'), started)
        self.assertEqual(self.source.collect(NOW)[1], 2)
        self.append('codex/child.jsonl', event('turn_aborted', -1))
        self.assertEqual(self.source.collect(NOW)[1], 1)
        self.append('codex/2026/a.jsonl', event('task_complete', 0))
        self.assertEqual(self.source.collect(NOW)[1], 0)

    def test_sliding_rate_includes_cache_and_deduplicates_across_logs(self):
        def message(offset, output):
            return {'type': 'assistant', 'timestamp': stamp(offset), 'requestId': 'request',
                    'message': {'id': 'msg', 'model': 'claude-test', 'usage': {
                        'input_tokens': 5, 'output_tokens': output, 'cache_read_input_tokens': 35,
                        'cache_creation_input_tokens': 10}}}
        self.append('projects/p/main.jsonl', message(-59, 4), message(-58, 10))
        self.append('backup/main.jsonl', message(-58, 10))
        rows = [usage(-61, 1000, 40), usage(-60, 1100, 100), usage(-10, 1220, 120)]
        self.append('codex/thread.jsonl', *rows)
        self.append('codex/fork.jsonl', *rows)
        self.assertEqual(self.source.collect(NOW)[2:], (1, 2))
        self.assertEqual(self.source.collect(NOW+1)[2:], (0, 2))
        self.append('codex/thread.jsonl', usage(-5, 1220, 120), usage(3, 1280, 60))
        self.assertEqual(self.source.collect(NOW+2)[2:], (0, 2))
        self.assertEqual(self.source.collect(NOW+3)[2:], (0, 3))
        self.assertEqual(self.source.collect(NOW+50)[2:], (0, 1))
        self.assertEqual(self.source.collect(NOW+63)[2:], (0, 0))

    def test_snapshot_sums_unrounded_rates_without_sqlite(self):
        self.append('projects/p/main.jsonl', {'type': 'assistant', 'timestamp': stamp(0),
                    'message': {'id': 'a', 'model': 'claude-test', 'usage': {'input_tokens': 7}}})
        self.append('codex/a.jsonl', usage(0, 100, 13))
        monitor = RealtimeAgents(self.path, self.source, lambda: NOW)
        with patch('sqlite3.connect') as connect:
            monitor.sample()
            connect.assert_not_called()
        stats = monitor.snapshot()
        self.assertEqual(stats['claude_tokens_per_second'], 7/60)
        self.assertEqual(stats['codex_tokens_per_second'], 13/60)
        self.assertEqual(stats['tokens_per_second'], 7/60 + 13/60)

    def test_partial_line_and_file_replacement(self):
        path = self.append('codex/a.jsonl', meta('a'))
        with path.open('ab') as stream:
            stream.write(json.dumps(usage(0, 9999, 60)).encode())
        self.assertEqual(self.source.collect(NOW)[3], 0)
        with path.open('ab') as stream:
            stream.write(b'\n')
        self.assertEqual(self.source.collect(NOW)[3], 1)
        self.append('replacement', usage(0, 120, 120)).replace(path)
        self.assertEqual(self.source.collect(NOW)[3], 2)

    def test_simultaneous_peak_restart_and_shanghai_boundaries(self):
        monitor = self.monitor()
        self.assertEqual(monitor.snapshot()['peaks'], {})
        for sample in [(9, 1, 0, 0), (2, 4, 0, 0), (8, 3, 0, 0)]:
            self.collector.collect.return_value = sample
            monitor.sample()
        expected = {'start': '2026-11-21', 'claude': 9, 'codex': 4, 'total': 11}
        self.assertEqual(json.loads(self.path.read_bytes())['today'], expected)
        monitor = self.monitor()
        self.collector.collect.return_value = (1, 0, 0, 0)
        monitor.sample()
        self.assertEqual(monitor.snapshot()['peaks']['today'], expected)
        self.now += 1
        self.assertNotIn('today', monitor.snapshot()['peaks'])
        monitor.sample()
        peaks = monitor.snapshot()['peaks']
        self.assertEqual(peaks['today']['total'], 1)
        self.assertEqual(peaks['week'], dict(expected, start='2026-11-16'))
        self.now += 86400
        self.assertEqual(monitor.snapshot()['peaks'], {})
        monitor.sample()
        for row in monitor.snapshot()['peaks'].values():
            self.assertEqual(row, {'start': '2026-11-23', 'claude': 1, 'codex': 0, 'total': 1})

    def test_failure_staleness_and_atomic_write_recovery(self):
        monitor = self.monitor()
        self.collector.collect.side_effect = [(3, 1, 0, 0), RuntimeError(), (4, 4, 0, 0), (4, 2, 0, 0)]
        monitor.sample()
        saved = self.path.read_bytes()
        self.now += 13
        self.assertEqual(monitor.snapshot()['status'], 'stale')
        monitor.sample()
        self.assertEqual(monitor.snapshot()['status'], 'error')
        with patch.object(Path, 'replace', side_effect=OSError()):
            monitor.sample()
        self.assertEqual(monitor.snapshot()['status'], 'error')
        self.assertEqual(self.path.read_bytes(), saved)
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])
        monitor.sample()
        self.assertEqual(monitor.snapshot()['status'], 'ok')
        self.assertEqual(monitor.snapshot()['peaks']['week']['total'], 6)

    def test_missing_sources_are_not_idle(self):
        monitor = RealtimeAgents(self.path, self.source, lambda: NOW)
        monitor.sample()
        self.assertEqual(monitor.snapshot()['status'], 'error')
        (self.root/'codex').mkdir()
        monitor.sample()
        self.assertEqual(monitor.snapshot()['status'], 'ok')
        self.assertEqual(monitor.snapshot()['peaks']['today']['total'], 0)
