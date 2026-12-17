// Prepares both fnn data dirs (node-data/kiosk, node-data/customer) and .env.
// - creates .env from .env.example and fills empty secrets with random values
// - writes a fresh CKB secret key to node-data/<node>/ckb/key (fnn encrypts it with
//   FIBER_SECRET_KEY_PASSWORD on first start)
// Existing keys and .env values are never overwritten. Everything written here is git-ignored.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { ENV_PATH, NODES, REPO_ROOT, configPath, fnnBinary, keyPath, nodeDir } from './lib.ts';
import { fillEmptyEnvValues, generateSecret, generateSecretKeyHex } from './secrets.ts';

function ensureEnvFile(): void {
  if (!existsSync(ENV_PATH)) {
    copyFileSync(join(REPO_ROOT, '.env.example'), ENV_PATH);
    console.log('created .env from .env.example');
  }
  const { body, filled } = fillEmptyEnvValues(readFileSync(ENV_PATH, 'utf8'), {
    FIBER_SECRET_KEY_PASSWORD: generateSecret(24),
    DAEMON_HMAC_SECRET: generateSecret(32),
  });
  if (filled.length) {
    writeFileSync(ENV_PATH, body, { mode: 0o600 });
    console.log(`filled random values in .env for: ${filled.join(', ')} (values not printed)`);
  }
}

function ensureNodeKey(name: (typeof NODES)[number]['name']): void {
  const path = keyPath(name);
  if (existsSync(path)) {
    console.log(`${name}: key already exists at ${relative(REPO_ROOT, path)} (kept)`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${generateSecretKeyHex()}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`${name}: wrote new CKB key to ${relative(REPO_ROOT, path)} (fnn encrypts it on first start)`);
}

ensureEnvFile();
for (const node of NODES) {
  if (!existsSync(configPath(node.name))) throw new Error(`missing ${configPath(node.name)}`);
  mkdirSync(nodeDir(node.name), { recursive: true });
  ensureNodeKey(node.name);
}
if (!existsSync(fnnBinary())) {
  console.log(`\nfnn binary not found at ${relative(REPO_ROOT, fnnBinary())}: run \`npm run nodes:download\` (Windows)`);
  console.log('or see scripts/node-setup/README.md for Linux/Docker.');
}
console.log('\nnext: npm run nodes:start');
