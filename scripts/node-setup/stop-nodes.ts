// Stops the fnn nodes started by start-nodes.ts (by PID file).
// Note: on Windows this is an abrupt TerminateProcess; fnn's store is crash-safe, and channels
// survive a restart, but prefer leaving nodes running while a channel is mid-update.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { NODES, isProcessAlive, pidPath, sleep } from './lib.ts';

const only = process.argv[2];
for (const node of NODES.filter((n) => !only || n.name === only)) {
  const file = pidPath(node.name);
  if (!existsSync(file)) {
    console.log(`${node.name}: not running (no pid file)`);
    continue;
  }
  const pid = Number(readFileSync(file, 'utf8').trim());
  if (Number.isInteger(pid) && isProcessAlive(pid)) {
    process.kill(pid, 'SIGTERM');
    for (let i = 0; i < 20 && isProcessAlive(pid); i++) await sleep(250);
    console.log(`${node.name}: stopped pid ${pid}`);
  } else {
    console.log(`${node.name}: pid ${pid} was not running`);
  }
  rmSync(file, { force: true });
}
