/**
 * One upstream FirewallaClient per MSP account, built from the decrypted token and cached per isolate (so its
 * response cache and rate limiter carry over between calls). Every HTTP exchange with the MSP API is recorded into
 * the audit context of the tool call that caused it, at the adapter level, so retries show up too.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import axios, { type AxiosAdapter } from 'axios';
import { FirewallaClient } from '../../vendor/firewalla-mcp-server/src/firewalla/client.js';
import type { FirewallaConfig } from '../../vendor/firewalla-mcp-server/src/types.js';
import type { Env } from '../env';
import { ApiError } from '../http';
import { revealToken, type AccountRow, type MspRequest } from '../store';

// Workers have fetch, not Node's http client: every axios instance created from here on uses the fetch adapter.
axios.defaults.adapter = 'fetch';

export const auditContext = new AsyncLocalStorage<{ requests: MspRequest[] }>();

const fetchAdapter = axios.getAdapter('fetch') as AxiosAdapter;

const recordingAdapter: AxiosAdapter = async (config) => {
  const started = Date.now();
  const query = config.params ? new URLSearchParams(Object.entries(config.params).map(([k, v]) => [k, String(v)])).toString() : '';
  const path = `${config.url ?? ''}${query ? `?${query}` : ''}`.slice(0, 600);
  const method = (config.method ?? 'get').toUpperCase();
  const push = (status: number | null) => auditContext.getStore()?.requests.push({ at: started, method, path, status, ms: Date.now() - started });
  try {
    const res = await fetchAdapter(config);
    push(res.status);
    return res;
  } catch (e) {
    push((e as { response?: { status?: number } }).response?.status ?? null);
    throw e;
  }
};

export function configFor(row: AccountRow, token: string): FirewallaConfig {
  return {
    mspToken: token,
    mspId: row.msp_domain,
    mspBaseUrl: `https://${row.msp_domain}`,
    boxId: row.box_id ?? undefined,
    defaultBoxId: row.default_box_id ?? undefined,
    apiTimeout: 25_000,
    rateLimit: 100,
    cacheTtl: 120,
    cacheMaxEntries: 500,
    defaultPageSize: 100,
    maxPageSize: 10_000,
    transport: { type: 'http', port: 0, path: '/mcp' },
  };
}

const clients = new Map<string, FirewallaClient>();
const MAX_CLIENTS = 64;

/** The account's client; a changed row (new token, box, domain) gets a fresh one. */
export async function clientFor(env: Env, row: AccountRow): Promise<FirewallaClient> {
  const key = `${row.id}|${row.updated_at}|${row.key_id}`;
  const hit = clients.get(key);
  if (hit) {
    clients.delete(key);
    clients.set(key, hit);
    return hit;
  }
  for (const k of clients.keys()) if (k.startsWith(`${row.id}|`)) clients.delete(k);
  const token = await revealToken(env, row);
  const client = new FirewallaClient(configFor(row, token));
  // Swap the transport under the client's own interceptors for the recording one.
  (client as unknown as { api: { defaults: { adapter: unknown } } }).api.defaults.adapter = recordingAdapter;
  clients.set(key, client);
  while (clients.size > MAX_CLIENTS) clients.delete(clients.keys().next().value as string);
  return client;
}

/**
 * A client for a token sent in the request headers (no sign-in): built for this request only, never cached, so the
 * token isn't kept after the request.
 */
export function directClient(row: AccountRow, token: string): FirewallaClient {
  const client = new FirewallaClient(configFor(row, token));
  (client as unknown as { api: { defaults: { adapter: unknown } } }).api.defaults.adapter = recordingAdapter;
  return client;
}

/** A client that is never used to call out: lets tools/list work before an account is picked. */
export function placeholderClient(): FirewallaClient {
  return new FirewallaClient(configFor({ msp_domain: 'unset.invalid', box_id: null, default_box_id: null } as AccountRow, 'none'));
}

export type Box = { gid: string; name: string; model?: string; online?: boolean };

/** Checks an MSP domain + token by listing the account's boxes (GET /v2/boxes). Never logs the token. */
export async function testCredentials(mspDomain: string, token: string): Promise<Box[]> {
  let res: Response;
  try {
    res = await fetch(`https://${mspDomain}/v2/boxes`, {
      headers: { authorization: `Token ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError('msp_unreachable', `Could not reach ${mspDomain}.`);
  }
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel();
    throw new ApiError('bad_request', 'Firewalla refused that API token for this MSP domain.');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new ApiError('msp_unreachable', `${mspDomain} answered HTTP ${res.status}.`);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  const list = Array.isArray(body) ? body : Array.isArray((body as { results?: unknown })?.results) ? (body as { results: unknown[] }).results : [];
  return list.slice(0, 500).map((b) => {
    const o = (b ?? {}) as Record<string, unknown>;
    return {
      gid: String(o.gid ?? o.id ?? ''),
      name: String(o.name ?? o.gid ?? ''),
      model: typeof o.model === 'string' ? o.model : undefined,
      online: typeof o.online === 'boolean' ? o.online : undefined,
    };
  });
}
