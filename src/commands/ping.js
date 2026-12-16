import { BOT_BRAND, formatMetricRow, formatUptime } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';

export default {
  name: 'ping',
  aliases: ['p'],
  description: 'Check live gateway and command response latency',
  guildOnly: false,
  godOnly: false,
  cooldownMs: 2000,

  /**
   * Replies with a Rose Purple latency embed matching the sleek UI style.
   * @param {{message: import('discord.js').Message, prefix: string}} ctx
   */
  async execute({ message, prefix }) {
    const pendingEmbed = createUiEmbed({
      title: 'Musafir Latency',
      subtitle: 'Measuring gateway and response latency...',
      footerLeft: `Prefix: ${prefix}`,
      footerRight: BOT_BRAND,
    });

    const sent = await message.reply(buildSafeReplyPayload({ embeds: [pendingEmbed] }));

    const rawWsPing = message.client?.ws?.ping;
    const hasWsPing = typeof rawWsPing === 'number' && Number.isFinite(rawWsPing) && rawWsPing >= 0;
    const roundtripMs = Math.max(0, (sent?.createdTimestamp ?? Date.now()) - message.createdTimestamp);
    const uptimeText = formatUptime(message.client?.uptime ?? 0);

    const apiRow = hasWsPing
      ? formatMetricRow('API', 'WebSocket', Math.round(rawWsPing), 'ms')
      : '`API` **WebSocket** - **Syncing**';

    const readyEmbed = createUiEmbed({
      title: 'Musafir Latency',
      subtitle: 'Live gateway and command response metrics.',
      lines: [
        apiRow,
        formatMetricRow('BOT', 'Roundtrip', roundtripMs, 'ms'),
        formatMetricRow('UPT', 'Uptime', uptimeText),
      ],
      footerLeft: `Prefix: ${prefix}`,
      footerRight: BOT_BRAND,
    });

    await sent.edit(buildSafeReplyPayload({ embeds: [readyEmbed] }));
  },
};
