export async function mcpCommand(parsed) {
  const { startMcpServer } = await import('../../mcp/main.js');
  return startMcpServer({ dataDir: parsed.options['data-dir'] });
}
