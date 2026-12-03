const VALUE_OPTIONS = new Set(['date', 'time', 'due-time', 'data-dir', 'expect-revision', 'port', 'host']);
const BOOLEAN_OPTIONS = new Set(['json', 'force', 'merge', 'replace', 'help', 'version', 'open']);
const ALIASES = new Map([['h', 'help'], ['v', 'version']]);

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export function parseArgv(argv) {
  const [command = 'help', ...rest] = argv;
  const positionals = [];
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) {
      if (token.startsWith('-') && token.length === 2) {
        const name = ALIASES.get(token.slice(1));
        if (name === undefined) throw new UsageError(`未知选项：${token}`);
        options[name] = true;
        continue;
      }
      positionals.push(token);
      continue;
    }
    const [rawName, inlineValue] = token.slice(2).split('=', 2);
    const name = ALIASES.get(rawName) ?? rawName;
    if (BOOLEAN_OPTIONS.has(name)) {
      options[name] = inlineValue === undefined ? true : inlineValue !== 'false';
      continue;
    }
    if (!VALUE_OPTIONS.has(name)) throw new UsageError(`未知选项：--${name}`);
    const value = inlineValue ?? rest[++index];
    if (value === undefined) throw new UsageError(`选项 --${name} 需要值`);
    options[name] = value;
  }
  return { command, positionals, options };
}
