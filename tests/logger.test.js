import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../src/utils/logger.js';

const FAKE_TOKEN = 'MTAwMDAwMDAwMDAwMDAwMDAwMA.aaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('logger emits structured JSON, redacts tokens, and strips CRLF control chars', () => {
  const lines = [];
  const logger = createLogger({
    level: 'info',
    secrets: [FAKE_TOKEN],
    write: (line) => lines.push(line),
  });

  logger.error({
    event: 'cmd_fail',
    correlationId: 'req-123',
    detail: `bad\r\nforged_line\n token=${FAKE_TOKEN}`,
    err: new Error(`Failed auth with ${FAKE_TOKEN}`),
  });

  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], new RegExp(FAKE_TOKEN));
  assert.doesNotMatch(lines[0], /\r/);
  assert.equal(lines[0].trim().includes('\n'), false);

  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.event, 'cmd_fail');
  assert.equal(parsed.correlationId, 'req-123');
  assert.ok(parsed.detail.includes('[REDACTED]'));
  assert.equal(parsed.detail.includes('forged_line'), true);
  assert.ok(!parsed.error.message.includes(FAKE_TOKEN));
});
