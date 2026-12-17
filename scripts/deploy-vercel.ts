// Deploys the web app (PWA) to Vercel as a static site whose /api calls are proxied to a KioskPulse
// API running elsewhere (Vercel cannot run the fnn nodes, SQLite, the SSE streams or the IoT daemon).
//
//   npm run deploy:vercel -- --api https://<tunnel-or-vps-host> [--preview]
//
// Builds apps/web, copies dist/ into .vercel-deploy/kioskpulse/ with a generated vercel.json
// (rewrites /api/* to --api, falls back to index.html for app routes, same security headers as
// infra/Caddyfile), then runs `vercel deploy` (production unless --preview). /api/daemon/* is answered
// with 404 here and refused by the server for any proxied request. Needs the Vercel CLI, logged in.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const root = join(import.meta.dirname, '..');

/** The API origin must be https, with no path, query or credentials. */
export function parseApiOrigin(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== 'https:') throw new Error('--api must be an https URL');
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('--api must be an origin only, like https://example.trycloudflare.com');
  }
  return url.origin;
}

/** vercel.json for the static PWA in front of a remote KioskPulse API. */
export function vercelConfig(apiOrigin: string) {
  return {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    cleanUrls: false,
    trailingSlash: false,
    rewrites: [
      // Never forward the daemon link: send it to a path the API answers with 404. The server also
      // refuses any proxied request to /api/daemon/*.
      { source: '/api/daemon/:path*', destination: `${apiOrigin}/api/not-public` },
      { source: '/api/:path*', destination: `${apiOrigin}/api/:path*` },
      // App routes (/kiosk/…, /k/…, /s/…, /r/…, /console) are client-side.
      { source: '/((?!assets/|api/).*)', destination: '/index.html' },
    ],
    headers: [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    ],
  };
}

function run(cmd: string, args: string[]): void {
  // shell: true so Windows finds npm.cmd / vercel.cmd; every argument here is built by this script.
  const res = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: true });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${res.status})`);
}

function main(): void {
  const { values } = parseArgs({ options: { api: { type: 'string' }, preview: { type: 'boolean', default: false } } });
  if (!values.api) throw new Error('usage: npm run deploy:vercel -- --api https://<api-host> [--preview]');
  const api = parseApiOrigin(values.api);

  run('npm', ['run', 'build']);

  const out = join(root, '.vercel-deploy', 'kioskpulse');
  rmSync(join(out, 'public'), { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(root, 'apps', 'web', 'dist'), join(out, 'public'), { recursive: true });
  writeFileSync(join(out, 'vercel.json'), `${JSON.stringify({ ...vercelConfig(api), outputDirectory: 'public' }, null, 2)}\n`);

  console.log(`Deploying the PWA to Vercel; /api → ${api}`);
  run('vercel', ['deploy', '.vercel-deploy/kioskpulse', '--yes', ...(values.preview ? [] : ['--prod'])]);
}

if (import.meta.main) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
