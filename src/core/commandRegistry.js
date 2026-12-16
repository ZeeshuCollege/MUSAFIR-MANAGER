const COMMAND_NAME_RE = /^[a-z0-9_-]{1,32}$/;

function assertValidToken(token, kind) {
  const normalized = String(token ?? '').trim().toLowerCase();
  if (!COMMAND_NAME_RE.test(normalized)) {
    throw new Error(`Invalid command ${kind}: must match /^[a-z0-9_-]{1,32}$/`);
  }
  return normalized;
}

/**
 * Stores commands and aliases in a prototype-safe Map registry (CWE-1321 resistant).
 * @param {Array<{name: string, aliases?: string[], description: string, guildOnly?: boolean, godOnly?: boolean, cooldownMs?: number, requiredPermissions?: bigint[], execute: Function}>} commandDefs
 */
export function createCommandRegistry(commandDefs = []) {
  const commands = new Map();
  const aliases = new Map();

  for (const def of commandDefs) {
    if (!def || typeof def.execute !== 'function') {
      throw new Error('Command definition must provide an execute function');
    }

    const name = assertValidToken(def.name, 'name');
    if (commands.has(name) || aliases.has(name)) {
      throw new Error(`Duplicate command identifier: ${name}`);
    }

    const normalizedAliases = [];
    for (const alias of def.aliases ?? []) {
      const normalizedAlias = assertValidToken(alias, 'alias');
      if (commands.has(normalizedAlias) || aliases.has(normalizedAlias)) {
        throw new Error(`Duplicate command alias: ${normalizedAlias}`);
      }
      aliases.set(normalizedAlias, name);
      normalizedAliases.push(normalizedAlias);
    }

    commands.set(
      name,
      Object.freeze({
        name,
        aliases: Object.freeze(normalizedAliases),
        description: String(def.description ?? ''),
        guildOnly: Boolean(def.guildOnly),
        godOnly: Boolean(def.godOnly),
        cooldownMs: Math.max(0, Number(def.cooldownMs ?? 2000)),
        requiredPermissions: Object.freeze([...(def.requiredPermissions ?? [])]),
        anyPermissions: Object.freeze([...(def.anyPermissions ?? [])]),
        execute: def.execute,
      })
    );
  }

  return Object.freeze({
    get(token) {
      const key = String(token ?? '').trim().toLowerCase();
      if (!COMMAND_NAME_RE.test(key)) return undefined;
      return commands.get(key) ?? commands.get(aliases.get(key));
    },
    has(token) {
      return Boolean(this.get(token));
    },
    list() {
      return [...commands.values()];
    },
  });
}
