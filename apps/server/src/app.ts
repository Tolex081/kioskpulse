// Fastify app factory. Routes are kept small; dependencies are injected so tests can use fakes.
import Fastify, { type FastifyInstance } from 'fastify';
import type { FiberRpc } from './fiber/rpc.ts';
import { getNodeStatus } from './nodes.ts';

export interface AppDeps {
  kioskRpc: FiberRpc;
  customerRpc: FiberRpc;
  logger?: boolean;
}

const startedAt = Date.now();

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

  app.get('/api/health', async () => ({
    status: 'ok' as const,
    service: 'kioskpulse-server',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    time: new Date().toISOString(),
  }));

  app.get('/api/nodes', async () => {
    const nodes = await Promise.all([
      getNodeStatus('kiosk', deps.kioskRpc),
      getNodeStatus('customer', deps.customerRpc),
    ]);
    return { network: 'CKB testnet', nodes };
  });

  return app;
}
