// Writes a fresh CKB secret key for one node if it has none yet (used by the Docker entrypoint,
// infra/docker/fnn-run.sh). Never overwrites an existing key. Usage: node scripts/node-setup/ensure-key.ts kiosk
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { keyPath, NODES, type NodeName } from './lib.ts';
import { generateSecretKeyHex } from './secrets.ts';

const name = process.argv[2];
if (!NODES.some((n) => n.name === name)) {
  console.error(`usage: ensure-key.ts ${NODES.map((n) => n.name).join('|')}`);
  process.exit(2);
}
const path = keyPath(name as NodeName);
if (existsSync(path)) {
  console.log(`${name}: key present (kept)`);
} else {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${generateSecretKeyHex()}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`${name}: wrote a new CKB key (fnn encrypts it on first start)`);
}
