const MAX_MESSAGE_LENGTH = 2000;
const MAX_ARGS = 50;
const COMMAND_TOKEN_RE = /^[a-z0-9_-]{1,32}$/i;

function splitCommandLine(rawText) {
  const tokens = rawText.trim().split(/\s+/);
  const head = tokens[0] ?? '';
  if (!COMMAND_TOKEN_RE.test(head)) return null;
  return {
    token: head.toLowerCase(),
    args: tokens.slice(1, 1 + MAX_ARGS),
  };
}

/**
 * Parses incoming Discord messages for prefix commands (`,`) or GOD_IDS prefixless bypass.
 * ASVS V2.2 / V12.1: drops bots, webhooks, system messages, oversized text, and unsafe tokens.
 * @param {import('discord.js').Message} message
 * @param {{prefix: string, godIds: Set<string>, registry: ReturnType<import('./commandRegistry.js').createCommandRegistry>}} options
 */
export function parseMessageCommand(message, { prefix = ',', godIds, registry }) {
  if (!message || !message.author) return null;
  if (message.author.bot || message.webhookId || message.system) return null;
  if (typeof message.content !== 'string') return null;

  const content = message.content;
  if (content.length === 0 || content.length > MAX_MESSAGE_LENGTH) return null;

  const trimmed = content.trim();
  if (!trimmed) return null;

  const isGod = Boolean(godIds && typeof godIds.has === 'function' && godIds.has(message.author.id));

  if (trimmed.startsWith(prefix)) {
    const afterPrefix = trimmed.slice(prefix.length);
    if (!afterPrefix || /^\s/.test(afterPrefix)) return null;
    const parsed = splitCommandLine(afterPrefix);
    if (!parsed) return null;
    const command = registry.get(parsed.token);
    if (!command) return null;
    return {
      commandName: command.name,
      command,
      args: parsed.args,
      invokedBy: 'prefix',
      isGod,
    };
  }

  // Only verified GOD_IDS may invoke registered commands without the prefix
  if (!isGod) return null;

  const parsed = splitCommandLine(trimmed);
  if (!parsed) return null;
  const command = registry.get(parsed.token);
  if (!command) return null;

  return {
    commandName: command.name,
    command,
    args: parsed.args,
    invokedBy: 'god-bypass',
    isGod: true,
  };
}
