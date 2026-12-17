import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createFiberRpc } from './fiber/rpc.ts';

const nodeInfoFixture = JSON.parse(readFileSync(join(import.meta.dirname, 'fiber', '__fixtures__', 'node_info.json'), 'utf8'));

const liveLikeRpc = () =>
  createFiberRpc({ url: 'http://127.0.0.1:8227', fetch: async () => new Response(JSON.stringify(nodeInfoFixture.response)) });
const downRpc = () =>
  createFiberRpc({
    url: 'http://127.0.0.1:8237',
    fetch: async () => {
      throw new Error('connect ECONNREFUSED');
    },
  });

describe('GET /api/health', () => {
  it('reports ok', async () => {
    const app = buildApp({ kioskRpc: liveLikeRpc(), customerRpc: liveLikeRpc() });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', service: 'kioskpulse-server' });
  });
});

describe('GET /api/nodes', () => {
  it('reports each node, including one that is down', async () => {
    const app = buildApp({ kioskRpc: liveLikeRpc(), customerRpc: downRpc() });
    const res = await app.inject({ method: 'GET', url: '/api/nodes' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.nodes[0]).toMatchObject({ role: 'kiosk', reachable: true, version: '0.10.1' });
    expect(body.nodes[1]).toMatchObject({ role: 'customer', reachable: false });
    expect(body.nodes[1].error).toContain('ECONNREFUSED');
  });
});

describe('loadConfig', () => {
  const secret = { DAEMON_HMAC_SECRET: 's'.repeat(32) };

  it('applies defaults', () => {
    const config = loadConfig(secret);
    expect(config.SERVER_PORT).toBe(3000);
    expect(config.SESSION_MAX_SHANNONS).toBe(50_000_000_000n);
    expect(config.FIBER_CURRENCY).toBe('Fibt');
    expect(config.DATABASE_PATH).toMatch(/data[\\/]kioskpulse\.sqlite$/);
  });

  it('requires a long enough daemon HMAC secret', () => {
    expect(() => loadConfig({})).toThrow(/DAEMON_HMAC_SECRET/);
    expect(() => loadConfig({ DAEMON_HMAC_SECRET: 'short' })).toThrow(/at least 32/);
  });

  it('refuses a non-localhost fnn RPC URL', () => {
    expect(() => loadConfig({ KIOSK_FNN_RPC_URL: 'http://10.0.0.5:8227' })).toThrow(/localhost/);
  });
});
