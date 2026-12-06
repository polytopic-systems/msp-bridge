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
