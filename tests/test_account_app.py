"""Account switching tests use fake cswap; never change the user's login."""
import copy
import json
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from account_app import AccountApp, AppError, Handler, ThreadingHTTPServer
from realtime_agents import periods


class AccountAppTests(unittest.TestCase):
    def setUp(self):
        self.monitor = Mock()
        self.data = {'accounts': [{'id': str(i), 'label': f'账号 {i}'} for i in range(1, 4)],
                     'active_account_id': '1', 'stale': False, 'updated_at': time.time()-10}
        self.monitor.snapshot.side_effect = lambda: copy.deepcopy(self.data)
        self.app = AccountApp(self.monitor, '/fake/cswap')
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.server.daemon_threads = True
        self.server.app = self.app
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.app.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, route, body=None, **headers):
        defaults = {'Origin': self.base, 'X-App-Token': self.app.token, 'Content-Type': 'application/json'}
        defaults.update(headers)
        request = Request(self.base+route, data=json.dumps(body).encode() if body is not None else None, headers=defaults)
        with urlopen(request, timeout=3) as result:
            return json.load(result)

    def result(self, number=2, **extra):
        data = {'schemaVersion': 1, 'switched': True, 'to': {'number': number, 'email': 'private@example.com'}}
        data.update(extra)
        return subprocess.CompletedProcess([], 0, json.dumps(data), '')

    @patch('account_app.subprocess.run')
    def test_switch_confirms_target_and_sanitizes_response(self, run):
        run.return_value = self.result()
        result = self.request('/api/switch', {'account_id': '2'})
        self.assertEqual(result['state']['claude']['active_account_id'], '2')
        self.assertFalse(result['state']['busy'])
        self.assertNotIn('private@example.com', json.dumps(result))
        self.assertEqual(run.call_args.args[0], ['/fake/cswap', 'switch', '2', '--json'])
        self.assertEqual(run.call_args.kwargs['timeout'], 45)
        self.monitor.refresh.assert_called_once()
        self.data['updated_at'] = time.time()+1
        self.data['active_account_id'] = '3'
        self.assertEqual(self.app.snapshot()['claude']['active_account_id'], '3')

    @patch('account_app.subprocess.run')
    def test_already_active_is_confirmed(self, run):
        run.return_value = self.result(1, switched=False, reason='already-active')
        self.assertTrue(self.app.switch({'account_id': '1'})['ok'])

    @patch('account_app.subprocess.run')
    def test_reject_wrong_target_or_blocked_result(self, run):
        for result in (self.result(3), self.result(2, switched=False, reason='blocked'),
                       self.result(error={'message': 'secret'}),
                       subprocess.CompletedProcess([], 1, self.result().stdout, ''),
                       subprocess.CompletedProcess([], 1, 'secret', 'secret'),
                       subprocess.CompletedProcess([], 0, '[]', '')):
            run.return_value = result
            with self.assertRaises(AppError) as raised:
                self.app.switch({'account_id': '2'})
            self.assertNotIn('secret', str(raised.exception))
            self.assertIsNone(self.app.confirmed)
            self.assertFalse(self.app.switch_lock.locked())

    @patch('account_app.subprocess.run')
    def test_monitor_failure_returns_sanitized_service_error(self, run):
        self.monitor.snapshot.side_effect = OSError('private data')
        with self.assertRaises(HTTPError) as raised:
            self.request('/api/switch', {'account_id': '2'})
        with raised.exception as response:
            self.assertEqual(response.code, 503)
            self.assertEqual(json.load(response), {'error': '账号服务暂不可用。'})
        self.assertFalse(self.app.switch_lock.locked())
        run.assert_not_called()

    @patch('account_app.subprocess.run')
    def test_invalid_and_unknown_ids_never_launch(self, run):
        for body in ({'account_id': '--force'}, {'account_id': 2}, {'account_id': '99'},
                     {'account_id': '2;touch /tmp/x'}, {'account_id': '2', 'force': True}, []):
            with self.assertRaises(AppError):
                self.app.switch(body)
        run.assert_not_called()

    @patch('account_app.subprocess.run')
    def test_stale_snapshot_and_concurrent_switch_block(self, run):
        self.data['stale'] = True
        with self.assertRaises(AppError):
            self.app.switch({'account_id': '2'})
        self.data['stale'] = False
        self.app.switch_lock.acquire()
        try:
            with self.assertRaises(AppError):
                self.app.switch({'account_id': '2'})
        finally:
            self.app.switch_lock.release()
        run.assert_not_called()

    @patch('account_app.subprocess.run')
    def test_timeout_does_not_claim_success(self, run):
        run.side_effect = subprocess.TimeoutExpired('cswap', 45)
        with self.assertRaises(AppError) as raised:
            self.app.switch({'account_id': '2'})
        self.assertEqual(raised.exception.status, 504)
        self.assertIsNone(self.app.confirmed)
        self.assertFalse(self.app.switch_lock.locked())

    @patch('account_app.subprocess.run')
    def test_cross_origin_and_missing_token_are_rejected(self, run):
        for headers in ({'Origin': 'https://example.com'}, {'X-App-Token': ''}, {'Host': 'example.com'}):
            with self.assertRaises(HTTPError) as raised:
                self.request('/api/switch', {'account_id': '2'}, **headers)
            self.assertEqual(raised.exception.code, 403)
            raised.exception.close()
        run.assert_not_called()

    def test_private_files_are_not_served(self):
        for route in ('/account_app.py', '/realtime_agents.py', '/claude_subscription.py', '/runtime/x', '/%2e%2e/account_app.py'):
            with self.assertRaises(HTTPError) as raised:
                self.request(route)
            self.assertEqual(raised.exception.code, 404)
            raised.exception.close()

    @patch('account_app.build_opener')
    def test_new_screen_background_is_shared_with_app(self, opener):
        response = opener.return_value.open.return_value.__enter__.return_value
        response.read.return_value = json.dumps({
            'claude_background': 'floral', 'image_brightness': 125,
            'image_saturation': 90, 'image_fade': 10, 'realtime_agents': {'status': 'loading'}}).encode()
        with patch.object(self.app.stopping, 'wait', side_effect=lambda _: self.app.stopping.set()):
            self.app.sync_style()
        self.assertEqual(self.app.snapshot()['style'], {
            'claude_background': 'floral', 'image_brightness': 125,
            'image_saturation': 90, 'image_fade': 10})

    @patch('account_app.build_opener')
    @patch('realtime_agents.AgentCollector.collect')
    def test_studio_first_local_fallback_and_recovery(self, collect, opener):
        now = time.time()
        remote = {'status': 'ok', 'updated_at': now, 'claude': 3, 'codex': 2,
                  'tokens_per_second': 3, 'claude_tokens_per_second': 1, 'codex_tokens_per_second': 2,
                  'peaks': {'today': {'start': periods(now)['today'], 'claude': 4, 'codex': 2, 'total': 5}}}
        response = opener.return_value.open.return_value.__enter__.return_value
        shared = json.dumps({'realtime_agents': remote}).encode()
        response.read.side_effect = [shared, OSError(), b'{"image_fade": 20}', shared,
                                     b'{"realtime_agents": {"status":"error","peaks":{}}}']
        collect.side_effect = [(5, 1, 3.5, 4), (0, 0, 0, 0)]
        with tempfile.TemporaryDirectory() as tmp, patch.object(Path, 'home', return_value=Path(tmp)):
            path = Path(tmp)/'Library/Application Support/Claude 账号面板/agent-peaks.json'
            self.app.sync_once()
            self.assertEqual(self.request('/api/app-state')['realtime_agents'], remote)
            collect.assert_not_called()
            self.assertFalse(path.exists())
            with patch('account_app.time.time', return_value=now+13):
                self.assertEqual(self.app.snapshot()['realtime_agents']['status'], 'stale')
            self.app.sync_once()
            local = self.request('/api/app-state')['realtime_agents']
            self.assertEqual(set(local), set(remote))
            self.assertEqual(local['tokens_per_second'], 7.5)
            self.assertEqual(local['peaks']['today']['total'], 6)
            self.assertEqual(json.loads(path.read_bytes()), local['peaks'])
            self.assertFalse(self.app.local_agents.thread.is_alive())
            self.app.sync_once()
            self.assertEqual(self.app.snapshot()['style']['image_fade'], 20)
            self.assertEqual(self.app.snapshot()['realtime_agents']['tokens_per_second'], 0)
            self.app.sync_once()
            self.assertIsNone(self.app.local_agents)
            self.assertEqual(self.request('/api/app-state')['realtime_agents'], remote)
            self.app.sync_once()
            self.assertEqual(self.app.snapshot()['realtime_agents']['status'], 'error')
            self.assertEqual(collect.call_count, 2)
            self.assertEqual(opener.return_value.open.call_count, 5)
            self.assertEqual(json.loads(path.read_bytes()), local['peaks'])

    def test_expired_confirmation_returns_to_snapshot(self):
        self.app.confirmed = ('2', time.time()-31)
        self.assertEqual(self.app.snapshot()['claude']['active_account_id'], '1')


if __name__ == '__main__':
    unittest.main()
