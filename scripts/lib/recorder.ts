// Records raw JSON-RPC exchanges made through the typed client, so live responses from
// fnn can be saved as unit-test fixtures (apps/server/src/fiber/__fixtures__/).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../node-setup/lib.ts';

export const FIXTURE_DIR = join(REPO_ROOT, 'apps', 'server', 'src', 'fiber', '__fixtures__');

export interface RecordedCall {
  url: string;
  method: string;
  request: unknown;
  response: unknown;
}

export function createRecorder() {
  const calls: RecordedCall[] = [];
  const recordingFetch: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    const text = await res.clone().text();
    const request = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    let response: unknown = text;
    try {
      response = JSON.parse(text);
    } catch {
      // keep raw text
    }
    calls.push({ url: String(input), method: request?.method ?? '?', request, response });
    return res;
  };

  /** Saves the most recent call of `method` as `<name>.json` (request + response). */
  function save(method: string, name: string): void {
    const call = calls.findLast((c) => c.method === method);
    if (!call) throw new Error(`no recorded call for ${method}`);
    mkdirSync(FIXTURE_DIR, { recursive: true });
    const fixture = { recorded_at: new Date().toISOString(), fnn: 'v0.10.1', request: call.request, response: call.response };
    writeFileSync(join(FIXTURE_DIR, `${name}.json`), `${JSON.stringify(fixture, null, 2)}\n`);
  }

  return { fetch: recordingFetch, calls, save };
}
