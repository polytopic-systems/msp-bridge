// MSP Bridge dashboard. Plain JS, no build step. Clerk loads from the instance's own Frontend API host
// (clerk-js@6 + ui@1, the "JavaScript" quickstart pattern also used by Textyo).

const CLERK_JS = '/npm/@clerk/clerk-js@6/dist/clerk.browser.js';
const CLERK_UI = '/npm/@clerk/ui@1/dist/ui.browser.js';
const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.content?.trim() ?? '';
const KEY = meta('clerk-publishable-key');
const MCP_URL = meta('mcp-url');
const root = document.getElementById('root');

let Clerk;
let me = null;
let tab = new URLSearchParams(location.hash.slice(1)).get('tab') || 'accounts';

// ---------------------------------------------------------------------------------------------------------------
// helpers

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const h = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content;
};
const fmtLocal = (ms) => new Date(ms).toLocaleString();
const fmtUtc = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', ' UTC');
const ago = (ms) => {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

function frontendApi(key) {
  try {
    const b64 = key.split('_').slice(2).join('_').replace(/-/g, '+').replace(/_/g, '/');
    const host = atob(b64).replace(/\$$/, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host) ? host.toLowerCase() : null;
  } catch {
    return null;
  }
}

function loadScript(src, attrs = {}) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.crossOrigin = 'anonymous';
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.append(s);
  });
}

async function api(path, opts = {}) {
  const token = await Clerk.session?.getToken();
  const res = await fetch(path, {
    ...opts,
    headers: { accept: 'application/json', ...(opts.body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${token}` },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data;
}

const APPEARANCE = {
  variables: {
    colorPrimary: '#4fd1c5',
    colorPrimaryForeground: '#04110f',
    colorBackground: '#0c1015',
    colorForeground: '#eef2f6',
    colorMutedForeground: '#9aa5b1',
    colorMuted: '#0f141a',
    colorInput: '#05070a',
    colorInputForeground: '#eef2f6',
    colorNeutral: '#eef2f6',
    colorBorder: '#2a333e',
    colorRing: '#4fd1c5',
    colorDanger: '#ff6b61',
    colorSuccess: '#3fd68a',
    colorShadow: '#000000',
    borderRadius: '8px',
  },
};

// ---------------------------------------------------------------------------------------------------------------
// boot

async function boot() {
  const host = frontendApi(KEY);
  if (!host) {
    root.replaceChildren(h('<div class="notice error">Sign-in is not configured on this deployment.</div>'));
    return;
  }
  await Promise.all([loadScript(`https://${host}${CLERK_UI}`), loadScript(`https://${host}${CLERK_JS}`, { 'data-clerk-publishable-key': KEY })]);
  Clerk = window.Clerk;
  await Clerk.load({
    ui: { ClerkUI: window.__internal_ClerkUICtor },
    telemetry: false,
    appearance: APPEARANCE,
    signInFallbackRedirectUrl: '/app',
    signUpFallbackRedirectUrl: '/app',
    afterSignOutUrl: '/',
  });
  let lastKey = '';
  const rerender = () => {
    const key = `${Clerk.user?.id ?? '-'}|${Clerk.organization?.id ?? '-'}|${Clerk.session?.status ?? '-'}`;
    if (key === lastKey) return;
    lastKey = key;
    render().catch(showError);
  };
  Clerk.addListener(rerender);
  rerender();
}

function showError(e) {
  root.replaceChildren(h(`<div class="notice error">${esc(e?.message || e)}</div>`));
}

async function render() {
  const orgEl = document.getElementById('org-switcher');
  const userEl = document.getElementById('user-button');
  if (!Clerk.user) {
    orgEl.replaceChildren();
    userEl.replaceChildren();
    root.replaceChildren(h('<div class="signin"><div id="signin"></div></div>'));
    Clerk.mountSignIn(document.getElementById('signin'), { appearance: APPEARANCE });
    return;
  }
  if (Clerk.session?.status === 'pending') {
    // The instance asks every user to pick or create an organization first (their own counts).
    root.replaceChildren(h('<div class="signin"><div id="task"></div></div>'));
    const el = document.getElementById('task');
    if (typeof Clerk.mountTaskChooseOrganization === 'function') Clerk.mountTaskChooseOrganization(el, { redirectUrlComplete: '/app' });
    else Clerk.mountOrganizationList(el, { hidePersonal: true, afterSelectOrganizationUrl: '/app', afterCreateOrganizationUrl: '/app' });
    return;
  }
  if (!orgEl.childElementCount) {
    Clerk.mountOrganizationSwitcher(orgEl, { afterSelectOrganizationUrl: '/app', afterCreateOrganizationUrl: '/app', appearance: APPEARANCE });
    Clerk.mountUserButton(userEl, { appearance: APPEARANCE });
  }
  root.replaceChildren(h('<div class="loading">Loading…</div>'));
  me = await api('/api/me');
  const tabs = [
    ['accounts', 'MSP accounts'],
    ['connect', 'Connect'],
    ['audit', 'Audit log'],
    ['settings', 'Settings'],
  ];
  root.replaceChildren(
    h(`<div class="tabs" role="tablist">${tabs
      .map(([id, label]) => `<button role="tab" data-tab="${id}" aria-selected="${id === tab}">${label}</button>`)
      .join('')}</div><div id="panel"></div>`),
  );
  root.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab;
      history.replaceState(null, '', `#tab=${tab}`);
      root.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === tab)));
      showTab().catch(showPanelError);
    }),
  );
  await showTab().catch(showPanelError);
}

const panel = () => document.getElementById('panel');
function showPanelError(e) {
  panel().replaceChildren(h(`<div class="notice error">${esc(e?.message || e)}</div>`));
}

async function showTab() {
  panel().replaceChildren(h('<div class="loading">Loading…</div>'));
  if (tab === 'accounts') return showAccounts();
  if (tab === 'connect') return showConnect();
  if (tab === 'audit') return showAudit();
  if (tab === 'settings') return showSettings();
}

const orgLabel = () => (me.personal ? 'your personal workspace' : Clerk.organization?.name || 'this organization');

// ---------------------------------------------------------------------------------------------------------------
// accounts

async function showAccounts(flash) {
  const { accounts, default_account_id } = await api('/api/accounts');
  const head = `<div class="panel-head"><div><h2>MSP accounts</h2><div class="muted">Firewalla MSP accounts for ${esc(orgLabel())}.${me.admin ? '' : ' Only org admins can add or change them.'}</div></div>${
    me.admin ? '<button class="btn primary" id="add-btn">Add MSP account</button>' : ''
  }</div>`;
  const list = accounts.length
    ? accounts
        .map(
          (a) => `<div class="acct" data-id="${esc(a.id)}">
      <div>
        <h3>${esc(a.name)} ${a.id === default_account_id ? '<span class="tag">Default</span>' : ''} ${a.write_enabled ? '<span class="tag write">Write tools on</span>' : ''}</h3>
        <div class="meta"><span class="mono">${esc(a.msp_domain)}</span><span>slug <span class="mono">${esc(a.slug)}</span></span>
        <span>token ••••${esc(a.token_hint)}</span><span>${a.box_id ? `box <span class="mono">${esc(a.box_id)}</span>` : 'every box'}</span>
        <span>checked ${esc(ago(a.verified_at))}</span></div>
      </div>
      ${
        me.admin
          ? `<div class="actions">
        ${a.id === default_account_id ? '' : '<button class="btn small" data-act="default">Make default</button>'}
        <button class="btn small" data-act="verify">Check</button>
        <button class="btn small" data-act="edit">Edit</button>
        <button class="btn small danger" data-act="delete">Remove</button></div>`
          : ''
      }
    </div>`,
        )
        .join('')
    : `<div class="empty">No MSP accounts yet.${me.admin ? ' Add one with its MSP domain and API token.' : ' Ask an org admin to add one.'}</div>`;
  panel().replaceChildren(h(`${flash ? `<div class="notice ${flash.kind}">${esc(flash.text)}</div>` : ''}${head}${list}`));
  document.getElementById('add-btn')?.addEventListener('click', () => openAccountDialog(null));
  panel().querySelectorAll('.acct [data-act]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.closest('.acct').dataset.id;
      const acct = accounts.find((x) => x.id === id);
      const act = b.dataset.act;
      try {
        if (act === 'edit') return openAccountDialog(acct);
        b.disabled = true;
        if (act === 'verify') {
          const r = await api(`/api/accounts/${id}/verify`, { method: 'POST' });
          return showAccounts({ kind: 'ok', text: `${acct.name}: Firewalla accepted the token (${r.boxes.length} box${r.boxes.length === 1 ? '' : 'es'}).` });
        }
        if (act === 'default') {
          await api('/api/settings', { method: 'PUT', body: { default_account_id: id } });
          return showAccounts({ kind: 'ok', text: `${acct.name} is now the default for MCP calls in ${orgLabel()}.` });
        }
        if (act === 'delete') {
          if (!confirm(`Remove "${acct.name}"? Its sealed token is deleted and AI clients can no longer use it.`)) return (b.disabled = false);
          await api(`/api/accounts/${id}`, { method: 'DELETE' });
          return showAccounts({ kind: 'ok', text: `Removed ${acct.name}.` });
        }
      } catch (e) {
        showAccounts({ kind: 'error', text: e.message });
      }
    }),
  );
}

function fillBoxes(form, boxes, current) {
  for (const [field, empty] of [
    ['box_id', 'Every box on the account'],
    ['default_box_id', 'None'],
  ]) {
    const sel = form.elements[field];
    const keep = current?.[field] ?? sel.value;
    sel.replaceChildren(new Option(empty, ''));
    for (const b of boxes) sel.append(new Option(`${b.name}${b.model ? ` (${b.model})` : ''} · ${b.gid}`, b.gid));
    if (keep && ![...sel.options].some((o) => o.value === keep)) sel.append(new Option(keep, keep));
    sel.value = keep || '';
  }
}

function openAccountDialog(acct) {
  const dlg = document.getElementById('account-dialog');
  const form = document.getElementById('account-form');
  const notice = document.getElementById('account-notice');
  const result = document.getElementById('check-result');
  form.reset();
  notice.hidden = true;
  result.textContent = '';
  document.getElementById('account-dialog-title').textContent = acct ? `Edit ${acct.name}` : 'Add MSP account';
  document.getElementById('token-hint').textContent = acct
    ? `Leave empty to keep the current token (••••${acct.token_hint}). A new one is checked before it replaces it.`
    : "Account Settings → API in the MSP portal. Sealed on save, never shown again.";
  form.elements.token.required = !acct;
  if (acct) {
    form.elements.name.value = acct.name;
    form.elements.msp_domain.value = acct.msp_domain;
    form.elements.write_enabled.checked = acct.write_enabled;
  }
  fillBoxes(form, [], acct);

  document.getElementById('check-btn').onclick = async () => {
    result.textContent = 'Checking…';
    try {
      if (acct && !form.elements.token.value) {
        const r = await api(`/api/accounts/${acct.id}/verify`, { method: 'POST' });
        fillBoxes(form, r.boxes, acct);
        result.textContent = `OK: ${r.boxes.length} box${r.boxes.length === 1 ? '' : 'es'}.`;
      } else {
        const r = await api('/api/accounts/test', { method: 'POST', body: { msp_domain: form.elements.msp_domain.value, token: form.elements.token.value } });
        fillBoxes(form, r.boxes, acct);
        result.textContent = `OK: ${r.boxes.length} box${r.boxes.length === 1 ? '' : 'es'}.`;
      }
    } catch (e) {
      result.textContent = e.message;
    }
  };

  form.onsubmit = async (ev) => {
    if (ev.submitter?.value !== 'save') return;
    ev.preventDefault();
    const btn = document.getElementById('save-btn');
    btn.disabled = true;
    notice.hidden = true;
    const body = {
      name: form.elements.name.value,
      msp_domain: form.elements.msp_domain.value,
      box_id: form.elements.box_id.value || null,
      default_box_id: form.elements.default_box_id.value || null,
      write_enabled: form.elements.write_enabled.checked,
    };
    if (form.elements.token.value) body.token = form.elements.token.value;
    try {
      if (acct) await api(`/api/accounts/${acct.id}`, { method: 'PATCH', body });
      else await api('/api/accounts', { method: 'POST', body });
      form.elements.token.value = '';
      dlg.close();
      showAccounts({ kind: 'ok', text: acct ? `Saved ${body.name}.` : `Added ${body.name}. Its token is sealed and won't be shown again.` });
    } catch (e) {
      notice.className = 'notice error';
      notice.textContent = e.message;
      notice.hidden = false;
    } finally {
      btn.disabled = false;
    }
  };
  dlg.addEventListener('close', () => (form.elements.token.value = ''), { once: true });
  dlg.showModal();
}

// ---------------------------------------------------------------------------------------------------------------
// connect

function showConnect() {
  const snippets = [
    ['Claude (web, desktop, mobile)', 'Settings → Connectors → Add custom connector, then paste:', MCP_URL],
    ['Claude Code', 'In a terminal:', `claude mcp add --transport http msp-bridge ${MCP_URL}`],
    ['Cursor, VS Code, Windsurf', 'In the MCP settings JSON:', JSON.stringify({ mcpServers: { 'msp-bridge': { url: MCP_URL } } }, null, 2)],
  ];
  panel().replaceChildren(
    h(`<div class="panel-head"><div><h2>Connect an AI client</h2><div class="muted">One URL for every organization. When the client opens the sign-in page, pick the organization it should act for; it can still reach your other organizations' accounts with the <span class="mono">account</span> argument.</div></div></div>
    ${snippets
      .map(
        ([title, how, code], i) => `<div class="card" style="margin-bottom:14px"><h3 style="margin-top:0">${esc(title)}</h3><p class="muted" style="margin:0 0 10px">${esc(how)}</p>
        <div class="copy-row"><div class="code" id="snip-${i}">${esc(code)}</div><button class="btn small" data-copy="snip-${i}">Copy</button></div></div>`,
      )
      .join('')}`),
  );
  panel().querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      await navigator.clipboard.writeText(document.getElementById(b.dataset.copy).textContent);
      b.textContent = 'Copied';
      setTimeout(() => (b.textContent = 'Copy'), 1500);
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// audit

async function showAudit() {
  const { accounts } = await api('/api/accounts');
  const names = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  let entries = [];
  let next = null;
  let account = '';
  const people = {};

  panel().replaceChildren(
    h(`<div class="panel-head"><div><h2>Audit log</h2><div class="muted">Every MCP tool call and dashboard change in ${esc(orgLabel())}. Times in your local zone with UTC beside them; each row lists the Firewalla MSP API requests it sent, to match against the MSP portal.</div></div>
    <div style="display:flex;gap:8px"><select id="audit-account" style="width:auto"><option value="">All accounts</option>${accounts
      .map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`)
      .join('')}</select><button class="btn small" id="audit-csv">Export CSV</button></div></div>
    <table class="audit"><thead><tr><th>When</th><th>Action</th><th>Account</th><th>Who</th><th>Status</th><th>MSP calls</th><th>Time</th></tr></thead><tbody id="audit-body"></tbody></table>
    <div style="text-align:center;margin-top:16px"><button class="btn small" id="audit-more" hidden>Load older</button></div>`),
  );
  const body = document.getElementById('audit-body');
  const more = document.getElementById('audit-more');

  async function load(reset) {
    if (reset) {
      entries = [];
      next = null;
      body.replaceChildren();
    }
    const q = new URLSearchParams();
    if (next) q.set('before', String(next));
    if (account) q.set('account', account);
    const r = await api(`/api/audit?${q}`);
    Object.assign(people, r.users || {});
    entries.push(...r.entries);
    next = r.next_before;
    more.hidden = !next;
    if (!entries.length) body.replaceChildren(h('<tr><td colspan="7" class="muted" style="padding:30px;text-align:center">Nothing logged yet.</td></tr>'));
    for (const e of r.entries) body.append(row(e));
  }

  function row(e) {
    const reqs = Array.isArray(e.msp_requests) ? e.msp_requests : [];
    const frag = h(`<tr class="row"><td title="${esc(fmtUtc(e.created_at))}">${esc(fmtLocal(e.created_at))}<div class="dim mono" style="font-size:11px">${esc(fmtUtc(e.created_at))}</div></td>
      <td class="mono">${esc(e.action)}<div class="dim" style="font-size:11px">${esc(e.actor === 'mcp' ? 'via MCP' : 'dashboard')}</div></td>
      <td>${esc(names[e.account_id] ?? (e.account_id ? 'removed account' : '—'))}</td>
      <td style="font-size:12px" title="${esc(e.user_id)}">${esc(people[e.user_id]?.name || people[e.user_id]?.email || e.user_id)}${people[e.user_id]?.name && people[e.user_id]?.email ? `<div class="dim">${esc(people[e.user_id].email)}</div>` : ''}${e.client_id ? `<div class="dim mono">${esc(e.client_id)}</div>` : ''}</td>
      <td><span class="st ${esc(e.status)}">${esc(e.status)}</span></td>
      <td>${reqs.length}</td><td>${e.duration_ms != null ? `${e.duration_ms} ms` : ''}</td></tr>
      <tr class="detail" hidden><td colspan="7"><dl class="kv">
        <dt>Entry</dt><dd>${esc(e.id)}</dd>
        ${e.request_id ? `<dt>Cloudflare ray</dt><dd>${esc(e.request_id)}</dd>` : ''}
        ${e.args ? `<dt>Arguments</dt><dd>${esc(JSON.stringify(e.args))}</dd>` : ''}
        ${e.error ? `<dt>Error</dt><dd>${esc(e.error)}</dd>` : ''}
        ${reqs.map((q) => `<dt>${esc(fmtUtc(q.at))}</dt><dd>${esc(q.method)} ${esc(q.path)} → ${esc(q.status ?? 'no answer')} (${esc(q.ms)} ms)</dd>`).join('')}
      </dl></td></tr>`);
    const [tr, detail] = frag.children;
    tr.addEventListener('click', () => (detail.hidden = !detail.hidden));
    return frag;
  }

  document.getElementById('audit-account').addEventListener('change', (ev) => {
    account = ev.target.value;
    load(true).catch(showPanelError);
  });
  more.addEventListener('click', () => load(false).catch(showPanelError));
  document.getElementById('audit-csv').addEventListener('click', () => {
    const cols = ['created_at_utc', 'action', 'actor', 'account', 'user_id', 'user_email', 'client_id', 'status', 'duration_ms', 'msp_method', 'msp_path', 'msp_status', 'msp_at_utc', 'error', 'entry_id'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [cols.join(',')];
    for (const e of entries) {
      const reqs = Array.isArray(e.msp_requests) && e.msp_requests.length ? e.msp_requests : [null];
      for (const r of reqs) {
        lines.push(
          [new Date(e.created_at).toISOString(), e.action, e.actor, names[e.account_id] ?? e.account_id, e.user_id, people[e.user_id]?.email, e.client_id, e.status, e.duration_ms, r?.method, r?.path, r?.status, r ? new Date(r.at).toISOString() : '', e.error, e.id]
            .map(q)
            .join(','),
        );
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    a.download = `msp-bridge-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  await load(true);
}

// ---------------------------------------------------------------------------------------------------------------
// settings

async function showSettings(flash) {
  const [s, { accounts }] = await Promise.all([api('/api/settings'), api('/api/accounts')]);
  const dis = me.admin ? '' : 'disabled';
  panel().replaceChildren(
    h(`${flash ? `<div class="notice ${flash.kind}">${esc(flash.text)}</div>` : ''}<div class="panel-head"><div><h2>Settings</h2><div class="muted">For ${esc(orgLabel())}.${me.admin ? '' : ' Only org admins can change these.'}</div></div></div>
    <form id="settings-form" class="card" style="display:grid;gap:18px;max-width:640px">
      <label>Default MSP account for MCP calls<select name="default_account_id" ${dis}><option value="">None (ask when there are several)</option>${accounts
        .map((a) => `<option value="${esc(a.id)}" ${a.id === s.default_account_id ? 'selected' : ''}>${esc(a.name)}</option>`)
        .join('')}</select></label>
      <label class="check"><input type="checkbox" name="audit_enabled" ${s.audit_enabled ? 'checked' : ''} ${dis}><span>Log MCP tool calls in the audit log. Dashboard changes to accounts and settings are always logged.</span></label>
      <label>Keep audit entries for (days)<input type="number" name="audit_retention_days" min="1" max="365" value="${esc(s.audit_retention_days)}" ${dis}></label>
      ${me.admin ? '<div><button class="btn primary">Save settings</button></div>' : ''}
    </form>`),
  );
  document.getElementById('settings-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target.elements;
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: { default_account_id: f.default_account_id.value || null, audit_enabled: f.audit_enabled.checked, audit_retention_days: Number(f.audit_retention_days.value) },
      });
      showSettings({ kind: 'ok', text: 'Settings saved.' });
    } catch (e) {
      showSettings({ kind: 'error', text: e.message });
    }
  });
}

boot().catch(showError);
