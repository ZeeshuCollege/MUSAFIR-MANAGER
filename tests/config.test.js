import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config/env.js';

const FAKE_TOKEN = 'MTAwMDAwMDAwMDAwMDAwMDAwMA.aaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('loadConfig parses valid token, default comma prefix, and GOD_IDS', () => {
  const cfg = loadConfig({
    DISCORD_TOKEN: `"${FAKE_TOKEN}"`,
    GOD_IDS: '807611873313685504, 1353329176920330310',
    LOG_LEVEL: 'info',
  });

  assert.equal(cfg.discordToken, FAKE_TOKEN);
  assert.equal(cfg.prefix, ',');
  assert.deepEqual([...cfg.godIds], ['807611873313685504', '1353329176920330310']);
  assert.equal(cfg.logLevel, 'info');
  assert.equal(Object.isFrozen(cfg), true);
});

test('loadConfig rejects missing or invalid DISCORD_TOKEN without leaking input', () => {
  const secretLike = 'super.secret.leak_test_value_1234567890';
  assert.throws(
    () => loadConfig({ DISCORD_TOKEN: '' }),
    /DISCORD_TOKEN must be set/
  );
  assert.throws(
    () => loadConfig({ DISCORD_TOKEN: secretLike }),
    (err) => {
      assert.doesNotMatch(err.message, /leak_test_value/);
      return /invalid DISCORD_TOKEN format/i.test(err.message);
    }
  );
});

test('loadConfig rejects malformed GOD_IDS entries', () => {
  assert.throws(
    () => loadConfig({ DISCORD_TOKEN: FAKE_TOKEN, GOD_IDS: '807611873313685504,not-a-snowflake' }),
    /Invalid Snowflake ID in GOD_IDS/
  );
  assert.throws(
    () => loadConfig({ DISCORD_TOKEN: FAKE_TOKEN, GOD_IDS: '123' }),
    /Invalid Snowflake ID in GOD_IDS/
  );
});

test('loadConfig handles absent GOD_IDS safely as empty Set', () => {
  const cfg = loadConfig({ DISCORD_TOKEN: FAKE_TOKEN });
  assert.equal(cfg.godIds.size, 0);
});

test('loadConfig rejects DB_PATH and LOG_FILE path traversal outside project root', () => {
  assert.throws(
    () => loadConfig({ DISCORD_TOKEN: FAKE_TOKEN, DB_PATH: '../../etc/passwd.sqlite' }),
    /Invalid DB_PATH/
  );
  assert.throws(
    () => loadConfig({ DISCORD_TOKEN: FAKE_TOKEN, LOG_FILE: '../../evil.log' }),
    /Invalid LOG_FILE/
  );
  const inWorkspace = loadConfig({
    DISCORD_TOKEN: FAKE_TOKEN,
    DB_PATH: 'data/custom.sqlite',
    LOG_FILE: 'logs/custom.log',
  });
  assert.match(inWorkspace.dbPath, /data[/\\]custom\.sqlite$/);
  assert.match(inWorkspace.logFilePath, /logs[/\\]custom\.log$/);
});
