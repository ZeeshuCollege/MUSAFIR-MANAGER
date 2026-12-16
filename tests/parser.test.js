import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommandRegistry } from '../src/core/commandRegistry.js';
import { parseMessageCommand } from '../src/core/parser.js';

const GOD_IDS = new Set(['807611873313685504', '1353329176920330310']);

function makeRegistry() {
  return createCommandRegistry([
    {
      name: 'ping',
      aliases: ['p'],
      description: 'Check bot latency',
      guildOnly: false,
      godOnly: false,
      cooldownMs: 2000,
      execute: async () => {},
    },
  ]);
}

function makeMessage(overrides = {}) {
  return {
    id: '100',
    content: ',ping',
    author: { id: '999999999999999999', bot: false, tag: 'user#0001' },
    webhookId: null,
    system: false,
    guildId: '555555555555555555',
    ...overrides,
  };
}

test('regular user triggers with comma prefix and not without prefix', () => {
  const registry = makeRegistry();
  const ok = parseMessageCommand(makeMessage({ content: ',ping' }), {
    prefix: ',',
    godIds: GOD_IDS,
    registry,
  });
  assert.equal(ok.commandName, 'ping');
  assert.equal(ok.invokedBy, 'prefix');
  assert.deepEqual(ok.args, []);

  const okUpperArgs = parseMessageCommand(makeMessage({ content: ',PING   fast  check' }), {
    prefix: ',',
    godIds: GOD_IDS,
    registry,
  });
  assert.equal(okUpperArgs.commandName, 'ping');
  assert.deepEqual(okUpperArgs.args, ['fast', 'check']);

  const denied = parseMessageCommand(makeMessage({ content: 'ping' }), {
    prefix: ',',
    godIds: GOD_IDS,
    registry,
  });
  assert.equal(denied, null);
});

test('GOD_IDS can trigger commands both with and without prefix', () => {
  const registry = makeRegistry();

  for (const godId of GOD_IDS) {
    const withPrefix = parseMessageCommand(
      makeMessage({ content: ',ping', author: { id: godId, bot: false } }),
      { prefix: ',', godIds: GOD_IDS, registry }
    );
    assert.equal(withPrefix.commandName, 'ping');
    assert.equal(withPrefix.invokedBy, 'prefix');

    const bypass = parseMessageCommand(
      makeMessage({ content: 'ping', author: { id: godId, bot: false } }),
      { prefix: ',', godIds: GOD_IDS, registry }
    );
    assert.equal(bypass.commandName, 'ping');
    assert.equal(bypass.invokedBy, 'god-bypass');

    const aliasBypass = parseMessageCommand(
      makeMessage({ content: 'p fast', author: { id: godId, bot: false } }),
      { prefix: ',', godIds: GOD_IDS, registry }
    );
    assert.equal(aliasBypass.commandName, 'ping');
    assert.deepEqual(aliasBypass.args, ['fast']);
  }
});

test('normal chat by God ID does not trigger unknown command', () => {
  const registry = makeRegistry();
  const res = parseMessageCommand(
    makeMessage({ content: 'hey let us start the event soon', author: { id: '807611873313685504', bot: false } }),
    { prefix: ',', godIds: GOD_IDS, registry }
  );
  assert.equal(res, null);
});

test('rejects bots, webhooks, system messages, oversized text, and prototype keys', () => {
  const registry = makeRegistry();

  assert.equal(
    parseMessageCommand(
      makeMessage({ content: 'ping', author: { id: '807611873313685504', bot: true } }),
      { prefix: ',', godIds: GOD_IDS, registry }
    ),
    null
  );
  assert.equal(
    parseMessageCommand(
      makeMessage({ content: 'ping', webhookId: '123456', author: { id: '807611873313685504', bot: false } }),
      { prefix: ',', godIds: GOD_IDS, registry }
    ),
    null
  );
  assert.equal(
    parseMessageCommand(
      makeMessage({ content: ',ping', system: true }),
      { prefix: ',', godIds: GOD_IDS, registry }
    ),
    null
  );
  assert.equal(
    parseMessageCommand(
      makeMessage({ content: ',ping ' + 'a'.repeat(2100) }),
      { prefix: ',', godIds: GOD_IDS, registry }
    ),
    null
  );
  for (const protoKey of [',__proto__', ',constructor', ',toString']) {
    assert.equal(
      parseMessageCommand(makeMessage({ content: protoKey }), { prefix: ',', godIds: GOD_IDS, registry }),
      null
    );
  }
});
