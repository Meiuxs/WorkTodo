import { addCommand } from './add.js';
import { listCommand } from './list.js';
import { showCommand } from './show.js';
import { editCommand } from './edit.js';
import { searchCommand } from './search.js';
import { doneCommand } from './done.js';
import { startCommand } from './start.js';
import { postponeCommand } from './postpone.js';
import { cancelCommand } from './cancel.js';
import { restoreCommand } from './restore.js';
import { untrashCommand } from './untrash.js';
import { trashCommand } from './trash.js';
import { importCommand } from './import.js';
import { exportCommand } from './export.js';
import { doctorCommand } from './doctor.js';
import { serveCommand } from './serve.js';
import { mcpCommand } from './mcp.js';
import { UsageError } from '../args.js';

const COMMANDS = {
  add: addCommand, list: listCommand, show: showCommand, edit: editCommand, search: searchCommand,
  done: doneCommand, start: startCommand, postpone: postponeCommand, cancel: cancelCommand,
  restore: restoreCommand, untrash: untrashCommand, trash: trashCommand,
  import: importCommand, export: exportCommand, doctor: doctorCommand, serve: serveCommand,
  mcp: mcpCommand,
};

export async function runCommand(parsed, context, io) {
  const command = COMMANDS[parsed.command];
  if (command === undefined) throw new UsageError(`未知命令：${parsed.command}`);
  return command(parsed, context, io);
}
