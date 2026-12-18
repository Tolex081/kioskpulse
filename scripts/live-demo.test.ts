import { describe, expect, it } from 'vitest';
import { findTunnelUrl } from './live-demo.ts';

describe('live-demo', () => {
  it('reads the quick-tunnel URL from the cloudflared log', () => {
    const log = '2026-12-18T08:40:01Z INF |  https://penny-statutory-african-frontier.trycloudflare.com  |\n2026-12-18T08:40:02Z INF Registered tunnel connection';
    expect(findTunnelUrl(log)).toBe('https://penny-statutory-african-frontier.trycloudflare.com');
    expect(findTunnelUrl('2026-12-18T08:40:01Z INF Requesting new quick Tunnel on trycloudflare.com...')).toBeUndefined();
  });
});
