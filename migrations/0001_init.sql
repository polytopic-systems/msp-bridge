-- MSP Bridge schema. A tenant is a Clerk organization (org_...) or, without one, the user (user_...).

-- Firewalla MSP accounts. The MSP API token is never stored in plain text: token_ct is the sealed
-- envelope from src/vault.ts (X25519 + ML-KEM-768 hybrid KEM, AES-256-GCM, bound to tenant + account id).
CREATE TABLE msp_accounts (
  id               TEXT PRIMARY KEY,                 -- acc_<hex>
  tenant_id        TEXT NOT NULL,
  name             TEXT NOT NULL,
  slug             TEXT NOT NULL,                    -- unique per tenant, used as the MCP `account` argument
  msp_domain       TEXT NOT NULL,                    -- e.g. acme.firewalla.net
  box_id           TEXT,                             -- optional: scope every query to this box GID
  default_box_id   TEXT,                             -- optional: default box for single-box tools only
  write_enabled    INTEGER NOT NULL DEFAULT 0,       -- 1 = the 11 upstream write tools are offered
  token_ct         TEXT NOT NULL,                    -- sealed MSP API token (base64url envelope)
  token_hint       TEXT NOT NULL,                    -- last 4 characters, for the dashboard
  key_id           TEXT NOT NULL,                    -- which master key sealed it (rotation)
  created_by       TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  verified_at      INTEGER                           -- last successful test call to the MSP API
);
CREATE UNIQUE INDEX msp_accounts_slug ON msp_accounts (tenant_id, slug);

-- Per-tenant settings.
CREATE TABLE tenants (
  id                    TEXT PRIMARY KEY,
  audit_enabled         INTEGER NOT NULL DEFAULT 1,
  audit_retention_days  INTEGER NOT NULL DEFAULT 90,
  default_account_id    TEXT,
  updated_at            INTEGER NOT NULL
);

-- Memberships as Clerk last reported them (Backend API), so MCP calls don't hit Clerk every time.
CREATE TABLE memberships (
  user_id     TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  role        TEXT NOT NULL,                         -- org:admin, org:member, ... or 'owner' for personal
  tenant_name TEXT,
  checked_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, tenant_id)
);
CREATE TABLE membership_sync (
  user_id    TEXT PRIMARY KEY,
  synced_at  INTEGER NOT NULL
);

-- Audit log: every MCP tool call and every dashboard change, with the Firewalla MSP API requests it made,
-- so it can be matched against the MSP portal's own logs (UTC milliseconds, method, path, status).
CREATE TABLE audit_log (
  id               TEXT PRIMARY KEY,                 -- aud_<hex>
  tenant_id        TEXT NOT NULL,
  account_id       TEXT,
  user_id          TEXT NOT NULL,
  actor            TEXT NOT NULL,                    -- 'mcp' or 'dashboard'
  client_id        TEXT,                             -- OAuth client (MCP) or null
  action           TEXT NOT NULL,                    -- tool name, or account.create / account.update / ...
  args             TEXT,                             -- JSON, secrets removed, truncated
  msp_requests     TEXT,                             -- JSON array of {at, method, path, status, ms}
  status           TEXT NOT NULL,                    -- ok | error | denied
  error            TEXT,
  duration_ms      INTEGER,
  request_id       TEXT,                             -- Cloudflare ray id
  created_at       INTEGER NOT NULL
);
CREATE INDEX audit_tenant_time ON audit_log (tenant_id, created_at DESC);
CREATE INDEX audit_account_time ON audit_log (account_id, created_at DESC);
