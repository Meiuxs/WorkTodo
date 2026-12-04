import { UsageError } from '../args.js';

export async function searchCommand(parsed, context) {
  const text = parsed.positionals.join(' ').trim();
  if (text === '') throw new UsageError('search 需要关键词');
  return context.query.search({ text });
}
