from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path

import psutil

from claude_token_usage import TIMEZONE, codex_record, usage_record

INTERVAL = 3
TIMEOUT = 300
WINDOW = 60
STALE = 12
LOG = logging.getLogger('turzx.realtime')


def timestamp(value):
    if type(value) in (int, float):
        return value / 1000 if value > 10**11 else value
    if isinstance(value, str):
        dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if dt.tzinfo:
            return dt.timestamp()
    return 0


def alive(pid):
    if type(pid) is not int or pid <= 0:
        return False
    try:
        return psutil.Process(pid).status() != psutil.STATUS_ZOMBIE
    except psutil.NoSuchProcess:
        return False
    except psutil.AccessDenied:
        return psutil.pid_exists(pid)


def latest(states, key, change):
    previous = states.get(key)
    if not previous or change[0] > previous[0] or change[0] == previous[0] and not change[1]:
        states[key] = change


def merge_token(tokens, key, stamp, count):
    first, largest = tokens.get(key, (stamp, 0))
    tokens[key] = min(first, stamp), max(largest, count)


def scan_error(error):
    if not isinstance(error, FileNotFoundError):
        raise error


@dataclass
class Log:
    inode: int
    size: int = 0
    modified: int = 0
    offset: int = 0
    session: str = ''
    total: int = 0
    last: float = 0
    change: tuple = (0, False)
    tokens: dict = field(default_factory=dict)

    def consume(self, row, codex, child, now):
        if not isinstance(row, dict):
            return
        kind = row.get('type')
        payload = row.get('payload')
        if codex and kind == 'session_meta' and isinstance(payload, dict):
            identity = payload.get('id') or payload.get('session_id')
            if not self.session and isinstance(identity, str) and identity:
                self.session = identity
            return
        at = timestamp(row.get('timestamp'))
        if not at:
            return
        if codex:
            if kind != 'event_msg' or not isinstance(payload, dict):
                return
            event = payload.get('type')
            if event in ('task_started', 'task_complete', 'turn_aborted'):
                self.change = (at, event == 'task_started')
            self.last = max(self.last, at)
            record, self.total = codex_record(row, self.total, None, {})
        else:
            if kind in ('assistant', 'user', 'progress', 'api-request'):
                self.last = max(self.last, at)
                if child:
                    message = row.get('message')
                    reason = message.get('stop_reason') if isinstance(message, dict) else None
                    self.change = (at, reason in (None, 'tool_use', 'pause_turn'))
            record = usage_record(row, {})
        if record:
            key, stamp, count, _ = record
            if stamp >= now - TIMEOUT:
                merge_token(self.tokens, key, stamp, count)

    def read(self, path, stat, codex, child, now):
        if (stat.st_size, stat.st_mtime_ns) == (self.size, self.modified):
            return
        with path.open('rb') as stream:
            stream.seek(self.offset)
            while stream.tell() < stat.st_size:
                line = stream.readline()
                if not line.endswith(b'\n'):
                    break
                self.offset = stream.tell()
                if codex and b'"event_msg"' not in line and b'"session_meta"' not in line:
                    continue
                try:
                    self.consume(json.loads(line), codex, child, now)
                except (ValueError, TypeError, RecursionError, OverflowError):
                    continue
        self.size, self.modified = stat.st_size, stat.st_mtime_ns


class AgentCollector:
    def __init__(self, config=None, codex=None, backup=None):
        self.config = config or Path(os.environ.get('CLAUDE_CONFIG_DIR', '~/.claude')).expanduser()
        self.codex = codex or Path.home()/'.codex/sessions'
        self.backup = backup or Path.home()/'.claude-swap-backup/sessions'
        self.logs = {}

    def sessions(self):
        states = {}
        try:
            paths = list((self.config/'sessions').iterdir())
        except FileNotFoundError:
            return states
        for path in paths:
            if path.suffix != '.json' or path.is_symlink():
                continue
            try:
                row = json.loads(path.read_bytes())
            except FileNotFoundError:
                continue
            if not isinstance(row, dict) or not alive(row.get('pid')):
                continue
            session = row.get('sessionId')
            if isinstance(session, str) and session:
                at = max(timestamp(row.get(k)) for k in ('updatedAt', 'statusUpdatedAt'))
                latest(states, session, (at, row.get('status') in ('busy', 'working', 'running', 'active', 'processing')))
        return states

    def read_logs(self, now):
        roots = (self.config/'projects', self.backup, self.codex)
        if not any(root.is_dir() for root in (*roots, self.config/'sessions')):
            raise FileNotFoundError('No local agent sources')
        recent = {}
        for root in roots:
            codex = root == self.codex
            paths = (Path(folder)/name for folder, _, names in os.walk(root, onerror=scan_error)
                     for name in names if name.endswith('.jsonl'))
            for path in paths:
                if path.is_symlink():
                    continue
                child = path.parent.name == 'subagents' and path.name.startswith('agent-')
                try:
                    stat = path.stat()
                    if stat.st_mtime < now - TIMEOUT:
                        continue
                    log = self.logs.get(path)
                    if (not log or stat.st_ino != log.inode or stat.st_size < log.size
                            or stat.st_size == log.size and stat.st_mtime_ns != log.modified):
                        log = Log(stat.st_ino)
                    log.read(path, stat, codex, child, now)
                except FileNotFoundError:
                    continue
                recent[path] = log
                yield root, path, log, child
        self.logs = recent

    def collect(self, now):
        sessions = self.sessions()
        claude_tokens, codex_tokens = {}, {}
        children, tasks, activity, heartbeat = {}, {}, {}, {}
        for root, path, log, child in self.read_logs(now):
            tokens = codex_tokens if root == self.codex else claude_tokens
            for key, (at, count) in list(log.tokens.items()):
                if at < now - TIMEOUT:
                    del log.tokens[key]
                else:
                    merge_token(tokens, key, at, count)
            if root == self.codex:
                thread = log.session or path.stem
                latest(tasks, thread, log.change)
                activity[thread] = max(activity.get(thread, 0), log.last)
            elif root == self.config/'projects':
                if child:
                    parent = path.parent.parent.name
                    if parent in sessions:
                        latest(children, (parent, path.stem), log.change)
                elif log.last:
                    heartbeat[path.stem] = max(heartbeat.get(path.stem, 0), log.last)
        claude = sum(working and 0 <= now - max(at, heartbeat.get(sid, 0)) < TIMEOUT
                     for sid, (at, working) in sessions.items())
        claude += sum(working and 0 <= now - at < TIMEOUT for at, working in children.values())
        codex_count = sum(working and 0 <= now - activity[sid] < TIMEOUT
                          for sid, (_, working) in tasks.items())

        def rate(records):
            return sum(n for at, n in records.values() if now - WINDOW < at <= now) / WINDOW

        return claude, codex_count, rate(claude_tokens), rate(codex_tokens)


def periods(now):
    day = datetime.fromtimestamp(now, TIMEZONE).date()
    return {'today': day.isoformat(), 'week': (day - timedelta(days=day.weekday())).isoformat()}


def valid_peak(row):
    return (isinstance(row, dict) and all(type(row.get(k)) is int and row[k] >= 0
            for k in ('claude', 'codex', 'total'))
            and max(row['claude'], row['codex']) <= row['total'] <= row['claude'] + row['codex'])


def current_snapshot(snapshot, now):
    data = snapshot.copy()
    updated = data.get('updated_at')
    if data.get('status') == 'ok' and (type(updated) not in (float, int) or not 0 <= now - updated <= STALE):
        data['status'] = 'stale'
    peaks = data.get('peaks')
    data['peaks'] = {key: peaks[key].copy() for key, start in periods(now).items()
                     if isinstance(peaks, dict) and isinstance(peaks.get(key), dict)
                     and peaks[key].get('start', start) == start}
    return data


class RealtimeAgents:
    def __init__(self, path, collector=None, clock=time.time):
        self.path = path
        self.collector = collector or AgentCollector()
        self.clock = clock
        self.lock = threading.Lock()
        self.stopping = threading.Event()
        self.thread = threading.Thread(target=self.run, name='realtime-agents', daemon=True)
        self.data = {'status': 'loading', 'updated_at': None}
        self.peaks = None

    def start(self):
        self.thread.start()

    def close(self):
        self.stopping.set()
        if self.thread.is_alive():
            self.thread.join(timeout=3)

    def restore(self):
        try:
            saved = json.loads(self.path.read_bytes())
        except (FileNotFoundError, ValueError):
            return {}
        if not isinstance(saved, dict):
            return {}
        return {k: row for k, row in saved.items() if valid_peak(row)}

    def save(self, peaks):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as stream:
                temp = Path(stream.name)
                stream.write(json.dumps(peaks).encode())
                stream.flush()
                os.fsync(stream.fileno())
            temp.replace(self.path)
        finally:
            if temp is not None:
                temp.unlink(missing_ok=True)

    def sample(self):
        try:
            now = self.clock()
            if self.peaks is None:
                self.peaks = self.restore()
            claude, codex, claude_rate, codex_rate = self.collector.collect(now)
            counts = {'claude': claude, 'codex': codex, 'total': claude + codex}
            peaks = {}
            for key, start in periods(now).items():
                prev = self.peaks.get(key, {})
                if prev.get('start') != start:
                    prev = {}
                peaks[key] = {'start': start, **{k: max(v, prev.get(k, 0)) for k, v in counts.items()}}
            if peaks != self.peaks:
                self.save(peaks)
            with self.lock:
                self.peaks = peaks
                self.data = {'status': 'ok', 'updated_at': now, 'claude': claude,
                             'codex': codex, 'claude_tokens_per_second': claude_rate,
                             'codex_tokens_per_second': codex_rate,
                             'tokens_per_second': claude_rate + codex_rate}
        except Exception:
            LOG.debug('Realtime agent sampling failed', exc_info=True)
            with self.lock:
                self.data = {'status': 'error', 'updated_at': self.data['updated_at']}

    def run(self):
        while not self.stopping.is_set():
            start = time.monotonic()
            self.sample()
            self.stopping.wait(max(0, INTERVAL - (time.monotonic() - start)))

    def snapshot(self):
        now = self.clock()
        with self.lock:
            return current_snapshot({**self.data, 'peaks': self.peaks or {}}, now)
