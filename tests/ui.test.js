import test from 'node:test';
import assert from 'node:assert/strict';
import { COLORS, formatBadge, formatHms, formatMetricRow, formatUptime } from '../src/ui/theme.js';
import { createUiEmbed, buildSafeReplyPayload, createPaginationRow } from '../src/ui/embedBuilder.js';
import { ButtonStyle } from 'discord.js';

test('theme provides Rose Purple color and inline-code badge formatting', () => {
  assert.equal(COLORS.ROSE_PURPLE, 0xb56597);
  assert.equal(formatBadge('API'), '`API`');
  assert.equal(formatMetricRow('API', 'WebSocket', 42, 'ms'), '`API` **WebSocket** - **42** ms');
  assert.equal(formatUptime(3661_000), '1h 1m 1s');
  assert.equal(formatHms(4000), '0h 0m 4s');
  assert.equal(formatHms((291 * 3600 + 16 * 60 + 21) * 1000, { comma: true }), '291h, 16m, 21s');
});

test('createUiEmbed applies Rose Purple color, clean title/description, and pipe footer', () => {
  const embed = createUiEmbed({
    title: 'Musafir Latency',
    subtitle: 'Live gateway and response metrics.',
    lines: [formatMetricRow('API', 'WebSocket', 25, 'ms')],
    footerLeft: 'Prefix: ,',
    footerRight: 'Musafir Manager',
  }).toJSON();

  assert.equal(embed.color, COLORS.ROSE_PURPLE);
  assert.equal(embed.title, 'Musafir Latency');
  assert.match(embed.description, /^Live gateway and response metrics\.\n\n`API` \*\*WebSocket\*\* - \*\*25\*\* ms$/);
  assert.equal(embed.footer.text, 'Prefix: , | Musafir Manager');
});

test('buildSafeReplyPayload disables mentions and createPaginationRow uses Secondary buttons', () => {
  const embed = createUiEmbed({ title: 'Test', subtitle: 'Sub' });
  const payload = buildSafeReplyPayload({ embeds: [embed] });
  assert.deepEqual(payload.allowedMentions, { parse: [], repliedUser: false });

  const row = createPaginationRow({ namespace: 'lb', ownerId: '807611873313685504', page: 1, totalPages: 5 }).toJSON();
  assert.equal(row.components.length, 5);
  for (const btn of row.components) {
    assert.equal(btn.style, ButtonStyle.Secondary);
  }
});
