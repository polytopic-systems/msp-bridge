-- LuaJIT: re-apply MSP Bridge's edits to the vendored upstream sources after refreshing them from
-- github.com/amittell/firewalla-mcp-server. Run from the repo root: luajit scripts/patch-vendor.lua
local root = "vendor/firewalla-mcp-server/src/"
local function read(p) local f = assert(io.open(root .. p, "rb")); local s = f:read("*a"); f:close(); return s end
local function write(p, s) local f = assert(io.open(root .. p, "wb")); f:write(s); f:close() end
local function replace(p, from, to)
  local s = read(p)
  if s:find(to, 1, true) then return print("already patched: " .. p) end
  local i, j = s:find(from, 1, true)
  assert(i, "pattern not found in " .. p)
  write(p, s:sub(1, i - 1) .. to .. s:sub(j + 1)); print("patched: " .. p)
end

replace("config/config.ts", "export const config = getConfig();",
[[// MSP Bridge: hosted mode builds one FirewallaConfig per MSP account (src/mcp/firewalla.ts), so the module-level
// config only carries the defaults that pagination and markdown output read. No credentials come from the env.
export const config: FirewallaConfig = {
  mspToken: '',
  mspId: 'unset.invalid',
  mspBaseUrl: 'https://unset.invalid',
  apiTimeout: 30000,
  rateLimit: 100,
  cacheTtl: 300,
  cacheMaxEntries: 1000,
  defaultPageSize: 100,
  maxPageSize: 10000,
  transport: { type: 'http', port: 0, path: '/mcp' },
};
void getConfig;]])

local tail = [[

/**
 * MSP Bridge (hosted mode): a Server with every handler registered for a client the caller built (one per MSP
 * account), instead of the process-wide client the constructor makes from env vars.
 */
export function createServerForClient(firewalla: FirewallaClient): Server {
  const instance = Object.create(FirewallaMCPServer.prototype) as unknown as {
    firewalla: FirewallaClient;
    createServerInstance(): Server;
  };
  instance.firewalla = firewalla;
  return instance.createServerInstance();
}
]]
local s = read("server.ts")
if not s:find("createServerForClient", 1, true) then write("server.ts", s .. tail); print("patched: server.ts") end

-- ---------------------------------------------------------------------------------------------------------------
-- Fixes found testing against a real MSP account (Dec 6 2026). Each is skipped once applied.

local function replace_after(p, anchor, from, to)
  local s = read(p)
  if s:find(to, 1, true) then return print("already patched: " .. p) end
  local a = assert(s:find(anchor, 1, true), "anchor not found in " .. p)
  local i, j = s:find(from, a, true)
  assert(i, "pattern not found after anchor in " .. p)
  write(p, s:sub(1, i - 1) .. to .. s:sub(j + 1)); print("patched: " .. p)
end

-- get_bandwidth_usage summed only the newest top*10 flows (a few minutes on a busy network). Take the largest
-- flows of the whole period instead, which carry most of the bytes.
replace("firewalla/client.ts", [[      // Note: groupBy parameter conflicts with query+box combination, so we do client-side grouping
      const params: Record<string, unknown> = {
        query: `ts:${begin}-${end}`,
        sortBy: 'ts:desc',
      };]], [[      // Note: groupBy parameter conflicts with query+box combination, so we do client-side grouping.
      // MSP Bridge: the largest flows of the period (total:desc), not the newest, so the sums cover the period.
      const params: Record<string, unknown> = {
        query: `ts:${begin}-${end}`,
        sortBy: 'total:desc',
      };]])
replace("firewalla/client.ts", "Math.min(validatedTop * 10, 1000)", "Math.min(Math.max(validatedTop * 50, 500), 1000)")

-- get_recent_flow_activity rounded a span of under 30 seconds to "Last 0 minutes".
replace("tools/handlers/analytics.ts", "const timeSpanMinutes = Math.round(timeSpanSeconds / 60);",
  "const timeSpanMinutes = Math.round((Math.max(0, timeSpanSeconds) / 60) * 10) / 10; // MSP Bridge: one decimal")
replace("tools/handlers/analytics.ts", "data_period: `Last ${timeSpanMinutes} minutes`,",
  "data_period: timeSpanSeconds < 120 ? `Last ${Math.max(0, timeSpanSeconds)} seconds` : `Last ${timeSpanMinutes} minutes`,\n        time_span_seconds: Math.max(0, timeSpanSeconds),")

-- get_boxes said its data came from flow trends, and gave last_seen 0 (1970) when the API sends none.
replace_after("tools/handlers/analytics.ts", "export class GetBoxesHandler", [[        data_source: 'flow_trends',
        entity_type: 'historical_flow_data',]], [[        data_source: 'boxes',
        entity_type: 'box',]])
replace("tools/handlers/analytics.ts", "last_seen: SafeAccess.getNestedValue(finalBox, 'lastSeen', 0),",
  "last_seen: finalBox.lastSeen || finalBox.last_seen || null, // MSP Bridge: null, not 0, when not sent")

-- search_flows read countries only from source/destination.geo; flows carry the remote side's country as region.
replace("tools/handlers/search.ts", [[          source_country: SafeAccess.getNestedValue(
            flow as any,
            'source.geo.country',
            'unknown'
          ),]], [[          // MSP Bridge: fall back to the flow's region, which is the remote side's country
          source_country:
            (SafeAccess.getNestedValue(flow as any, 'source.geo.country', '') as string) ||
            ((flow as any).direction === 'inbound' && (flow as any).region) ||
            'unknown',]])
replace("tools/handlers/search.ts", [[          destination_country: SafeAccess.getNestedValue(
            flow as any,
            'destination.geo.country',
            'unknown'
          ),]], [[          destination_country:
            (SafeAccess.getNestedValue(flow as any, 'destination.geo.country', '') as string) ||
            ((flow as any).direction !== 'inbound' && (flow as any).region) ||
            'unknown',]])
