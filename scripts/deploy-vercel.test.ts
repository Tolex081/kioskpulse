import { describe, expect, it } from 'vitest';
import { parseApiOrigin, vercelConfig } from './deploy-vercel.ts';

describe('deploy-vercel', () => {
  it('accepts only an https origin for the API', () => {
    expect(parseApiOrigin('https://grow-radar.trycloudflare.com/')).toBe('https://grow-radar.trycloudflare.com');
    expect(() => parseApiOrigin('http://example.com')).toThrow(/https/);
    expect(() => parseApiOrigin('https://example.com/api')).toThrow(/origin only/);
    expect(() => parseApiOrigin('https://user:pw@example.com')).toThrow(/origin only/);
  });

  it('proxies /api but never the daemon link, and falls back to the app shell', () => {
    const cfg = vercelConfig('https://api.example.com');
    const daemon = cfg.rewrites.findIndex((r) => r.source.startsWith('/api/daemon'));
    const api = cfg.rewrites.findIndex((r) => r.source === '/api/:path*');
    expect(daemon).toBeGreaterThanOrEqual(0);
    expect(daemon).toBeLessThan(api); // first match wins
    expect(cfg.rewrites[daemon]!.destination).not.toContain('/api/daemon');
    expect(cfg.rewrites.at(-1)!.source).toContain('api/'); // the app-shell fallback never catches /api
    expect(cfg.rewrites[api]!.destination).toBe('https://api.example.com/api/:path*');
    expect(cfg.rewrites.at(-1)!.destination).toBe('/index.html');
  });
});
