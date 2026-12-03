export function printResult(result, json, io = process) {
  if (json) {
    io.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (typeof result === 'string') {
    io.stdout.write(`${result}\n`);
    return;
  }
  io.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

export function printError(error, json, io = process) {
  const message = error?.message ?? '命令没有完成';
  if (json) io.stderr.write(`${JSON.stringify({ ok: false, error: { name: error?.name, message } })}\n`);
  else io.stderr.write(`${message}\n`);
}
