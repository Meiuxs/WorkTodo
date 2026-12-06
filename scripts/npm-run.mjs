import { execFileSync } from 'node:child_process';

export function npmInvocation(args) {
  const npmCli = process.env.npm_execpath;
  return npmCli === undefined
    ? { command: process.platform === 'win32' ? 'npm.cmd' : 'npm', args, shell: process.platform === 'win32' }
    : { command: process.execPath, args: [npmCli, ...args], shell: false };
}

export function npmEnv(base = process.env) {
  const env = { ...base };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase().startsWith('npm_config_')) delete env[key];
  }
  return env;
}

export function runNpm(args, options = {}) {
  const invocation = npmInvocation(args);
  return execFileSync(invocation.command, invocation.args, {
    encoding: 'utf8',
    shell: invocation.shell,
    ...options,
    env: { ...npmEnv(), ...options.env },
  });
}
