---
title: Tool reference
description: Every MCP tool MSP Bridge offers, and how account selection and write tools work.
---

MSP Bridge offers the tools of [firewalla-mcp-server](https://github.com/amittell/firewalla-mcp-server) plus one of
its own. Every tool takes an optional `account` argument (an account id or slug); see
[choosing an account](/docs/connect/#choosing-an-organization-and-account). Read tools also take `response_format`
(`json` or `markdown`).

## MSP Bridge

| Tool | What it does |
| --- | --- |
| `list_msp_accounts` | Lists the MSP accounts you can use across your organizations: id, slug, organization, MSP domain, box scope, whether write tools are on, and the default. |

## Read tools (28, always on)

**Alarms**

| Tool | What it does |
| --- | --- |
| `get_active_alarms` | Active alarms (or archived with `status:2`), filtered by a query, optionally grouped. |
| `get_specific_alarm` | One alarm with its full details. |
| `search_alarms` | Alarms matching a search query. |
| `get_alarm_trends` | Alarm counts over time. |

**Flows and bandwidth**

| Tool | What it does |
| --- | --- |
| `get_flow_data` | Network flows, filtered by a query. |
| `search_flows` | Flows matching a search query, with source and destination details. |
| `get_recent_flow_activity` | A snapshot of the most recent flows. |
| `get_flow_insights` | Top categories and traffic over a period. |
| `get_flow_trends` | Flow counts over time. |
| `get_bandwidth_usage` | The heaviest devices over 1 hour, 24 hours, 7 days or 30 days, from the largest flows of the period. |

**Devices**

| Tool | What it does |
| --- | --- |
| `get_device_status` | Devices and whether they are online. |
| `search_devices` | Devices by name, IP, MAC or status. |
| `get_offline_devices` | Devices that are offline. |

**Rules and target lists**

| Tool | What it does |
| --- | --- |
| `get_network_rules` | Firewall rules. |
| `search_rules` | Rules matching a search query. |
| `get_network_rules_summary` | Rules counted by action, target and status. |
| `get_rule_trends` | Rule counts over time. |
| `get_target_lists` | Target lists. |
| `get_specific_target_list` | One target list with its entries. |
| `search_target_lists` | Target lists matching a search query. |

**Boxes and statistics**

| Tool | What it does |
| --- | --- |
| `get_boxes` | Boxes on the account, with online status, model and version. |
| `get_simple_statistics` | Online and offline boxes, alarms and rules at a glance. |
| `get_statistics_by_region` | Top regions by blocked flows. |
| `get_statistics_by_box` | Top boxes by blocked flows. |

**Wi-Fi**

| Tool | What it does |
| --- | --- |
| `get_access_points` | Access points on a box. |
| `get_access_point_channels` | Active channels and DFS radar states of an access point. |
| `get_wifi_networks` | Configured SSIDs, encryption and bands. |
| `get_wifi_settings` | Wi-Fi controller settings. |

## Write tools (11, off by default)

These change your Firewalla setup. They appear only when an org admin has turned on **write tools** for the account,
and only org admins can call them. A member who tries gets a refusal, which is logged as `denied`.

| Tool | What it does |
| --- | --- |
| `create_rule` | Creates a block or allow rule. |
| `pause_rule` / `resume_rule` | Pauses or resumes a rule. |
| `delete_rule` | Deletes a rule. |
| `create_target_list` / `update_target_list` / `delete_target_list` | Manages target lists. |
| `rename_device` | Renames a device. |
| `archive_alarm` / `mute_alarm` / `delete_alarm` | Archives, mutes or deletes an alarm. |

## Search queries

Search tools take Firewalla's query syntax: `field:value` terms joined by spaces or `AND`, `OR` between values of one
field (`region:US,CN`), `NOT` or a leading `-` to exclude, `*` wildcards, and relative times such as `ts:>1h`. For
example `protocol:tcp blocked:true` or `device.ip:192.168.1.*`.

## Differences from running the server yourself

- One URL for every organization and account, with OAuth sign-in instead of an API token in your client.
- Settings that the self-hosted server reads from environment variables (`FIREWALLA_BOX_ID`, write tools) are per
  account on the dashboard.
- Geographic lookups of IP addresses (the self-hosted server's GeoIP database) are not available.
- Firewalla responses are cached in memory for up to two minutes per account.
