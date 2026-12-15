#!/usr/bin/env node
// Stream the file: memory use depends on unique IPs, not the number of events.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { formatVisit } from './visitLog.js';

export async function visitSummary(path) {
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  const ips = new Set();
  const last = [];
  let visits = 0, parties = 0, rounds = 0, wins = 0, skipped = 0;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let record;
      try { record = JSON.parse(line); } catch { skipped++; continue; }
      if (!record || typeof record.event !== 'string' || typeof record.timestamp !== 'string') { skipped++; continue; }
      if (record.event === 'ws_connect') {
        visits++;
        if (typeof record.ip === 'string' && record.ip && record.ip !== 'unknown') ips.add(record.ip);
      }
      if (record.event === 'party_create') parties++;
      if (record.event === 'round_start') rounds++;
      if (record.event === 'round_end' && record.outcome === 'win') wins++;
      last.push(record);
      if (last.length > 10) last.shift();
    }
  } finally {
    lines.close();
    input.destroy();
  }
  return [
    `Total visits (WebSocket connections): ${visits}`,
    `Unique IPs: ${ips.size}`,
    `Parties created: ${parties}`,
    `Rounds started: ${rounds}`,
    `Rounds won: ${wins}`,
    ...(skipped ? [`Skipped malformed lines: ${skipped}`] : []),
    'Last 10 events:',
    ...(last.length ? last.map(formatVisit) : ['(none)']),
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2] || process.env.VISIT_LOG_PATH;
  if (!path) {
    console.error('Usage: node server/visit-summary.mjs <visits.jsonl> (or set VISIT_LOG_PATH)');
    process.exitCode = 1;
  } else {
    try { console.log(await visitSummary(path)); }
    catch (err) {
      console.error(`Cannot read visit log: ${err.code ?? 'read failed'}`);
      process.exitCode = 1;
    }
  }
}
