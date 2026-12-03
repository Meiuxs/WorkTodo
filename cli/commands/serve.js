import { serve } from '../../server/main.js';

export async function serveCommand(parsed) {
  return serve({
    port: parsed.options.port ?? '4317',
    host: parsed.options.host ?? '127.0.0.1',
    dataDir: parsed.options['data-dir'],
    open: parsed.options.open === true,
  });
}
