import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, formatActivationBanner, sanitizeSecretText } from '../src/utils/logger.js';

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

test('createLogger file sink writes JSON audit entries silently and formatActivationBanner stays concise', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-log-'));
  const logFile = path.join(tmpDir, 'bot.log');
  const logger = createLogger({ level: 'info', secrets: [FAKE_TOKEN], logFilePath: logFile });

  logger.info({ event: 'command_executed', command: 'ping' });
  await logger.close();

  const content = fs.readFileSync(logFile, 'utf8');
  assert.match(content, /"event":"command_executed"/);

  const banner = formatActivationBanner({
    botTag: 'MUSAFIR MANAGER#7921',
    guildCount: 2,
    prefix: ',',
    commandNames: ['ping', 'm', 'lb'],
    godCount: 2,
  });
  assert.equal(banner, 'Bot Activated: MUSAFIR MANAGER#7921\nServers: 2 | Prefix: , | Commands: ping, m, lb | God IDs: 2\n');
  assert.equal(sanitizeSecretText(`bad ${FAKE_TOKEN}`, [FAKE_TOKEN]), 'bad [REDACTED]');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
