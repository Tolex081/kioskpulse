// Minimal Server-Sent Events helper on top of Fastify's raw response.
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface SseStream {
  send(event: string, data: string, id?: number | string): void;
  onClose(fn: () => void): void;
}

export function openSse(request: FastifyRequest, reply: FastifyReply, heartbeatMs = 15_000): SseStream {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(': connected\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), heartbeatMs);
  const closers: (() => void)[] = [() => clearInterval(heartbeat)];
  request.raw.on('close', () => {
    for (const fn of closers) fn();
  });
  return {
    send(event, data, id) {
      if (res.writableEnded) return;
      let frame = '';
      if (id !== undefined) frame += `id: ${id}\n`;
      frame += `event: ${event}\n`;
      for (const line of data.split('\n')) frame += `data: ${line}\n`;
      res.write(`${frame}\n`);
    },
    onClose(fn) {
      closers.push(fn);
    },
  };
}
