// Best-effort activity records. Never pass messages, sessions, URLs or chain errors here.
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const EVENTS = new Set(['ws_connect', 'ws_disconnect', 'party_create', 'party_join', 'party_leave', 'room_join', 'room_leave', 'round_start', 'round_end']);
const TEXT_FIELDS = ['connId', 'ip', 'origin', 'room', 'partyCode', 'playerName', 'mode', 'outcome'];
const NUMBER_FIELDS = ['durationMs', 'code', 'stoneCount'];
const clean = (value) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').slice(0, 256) : null;

/** Observational only: unlike the chain budget, prefer the first forwarded hop. */
export function visitIp(req) {
  const first = (value) => clean((Array.isArray(value) ? value[0] : value)?.split(',')[0]?.trim());
  return first(req.headers?.['x-forwarded-for']) || first(req.headers?.['x-real-ip']) || clean(req.socket?.remoteAddress) || 'unknown';
}

/** Shared by stdout and the recap; JSON-quoted values cannot inject extra log lines. */
export function formatVisit(record) {
  const details = [...TEXT_FIELDS, 'playersOnline', ...NUMBER_FIELDS]
    .filter((key) => record[key] != null)
    .map((key) => `${key}=${JSON.stringify(record[key])}`);
  return `[visit] ${record.timestamp} ${record.event} ${details.join(' ')}`;
}

/** No synchronous disk IO; ordered appends, bounded backlog, and every failure swallowed. */
export function createVisitLog({ path = process.env.VISIT_LOG_PATH, stdout = (line) => console.log(line), now = Date.now, maxPending = 1024, playersOnline } = {}) {
  const active = new Set();
  let pending = 0;
  let writes = Promise.resolve();

  function log(event, fields = {}) {
    try {
      if (!EVENTS.has(event)) return;
      const record = { timestamp: new Date(now()).toISOString(), event };
      // An allowlist deliberately excludes wallets, signatures, seat tokens, and raw payloads.
      for (const key of TEXT_FIELDS) record[key] = clean(fields[key]);
      record.playersOnline = playersOnline ? playersOnline() : active.size;
      for (const key of NUMBER_FIELDS) if (Number.isFinite(fields[key])) record[key] = fields[key];
      try { stdout(formatVisit(record)); } catch { /* Logging must never interrupt play. */ }
      if (!path || pending >= maxPending) return; // A slow disk cannot grow the queue forever.
      const line = `${JSON.stringify(record)}\n`;
      pending++;
      writes = writes.then(async () => {
        try {
          await mkdir(dirname(path), { recursive: true });
          await appendFile(path, line, { encoding: 'utf8', mode: 0o600 });
        } catch { /* Unwritable paths and full disks are harmless; the next event retries. */ }
        finally { pending--; }
      });
    } catch { /* Even malformed metadata must not escape into the relay. */ }
  }

  function connect(req, fields = {}) {
    const started = now();
    const identity = { connId: randomBytes(5).toString('hex'), ip: visitIp(req), origin: clean(req.headers?.origin) };
    let context = { ...fields };
    let closed = false;
    const visit = {
      update(fields) { context = { ...context, ...fields }; },
      log(event, fields = {}) { log(event, { ...context, ...fields, ...identity }); },
      disconnect(code) {
        if (closed) return;
        closed = true;
        active.delete(visit);
        visit.log('ws_disconnect', { code, durationMs: Math.max(0, now() - started) });
      },
    };
    active.add(visit);
    visit.log('ws_connect');
    return visit;
  }

  return { connect, log, flush: () => writes };
}
