# Changes to the vendored firewalla-mcp-server

Upstream: https://github.com/amittell/firewalla-mcp-server (MIT), commit in UPSTREAM_COMMIT.
Every change is applied by `scripts/patch-vendor.lua` (re-run it after refreshing `src/`; it skips what's already applied).

Hosted mode
- `config/config.ts`: the module-level `config` holds defaults only, no credentials from env vars.
- `server.ts`: `createServerForClient(client)` builds a server for one MSP account's client.

Fixes found against a real MSP account (Dec 6 2026); candidates to send upstream
- `get_bandwidth_usage` summed only the newest `top × 10` flows, a few minutes on a busy network. It now takes the
  largest flows of the period (`sortBy=total:desc`, 500 to 1000 flows), which carry most of the bytes.
- `get_recent_flow_activity` rounded spans under 30 s to "Last 0 minutes"; it now reports seconds when short and adds
  `time_span_seconds`.
- `get_boxes` gave `last_seen: 0` (1970) when the API sends none, now `null`; its metadata said `flow_trends`.
- `search_flows` read countries only from `source/destination.geo`; it now falls back to the flow's `region` for the
  remote side (destination for outbound flows, source for inbound).
