/**
 * metrics-dashboard — Hermes web dashboard tab bundle (v0.3.0).
 *
 * Live LLM metrics in the official Hermes dashboard: a stat header (server
 * reachability, rolling avg output tok/s, requests + output tokens in the
 * last hour) over four sub-tabs — Overview (per-model breakdown), Findings,
 * Usage map, and Routing (model-router interop). Data comes from this
 * plugin's own backend namespace (/api/plugins/metrics-dashboard/) via
 * SDK.fetchJSON; the standalone app.py dashboard stays linked at the bottom.
 *
 * Plain IIFE classic script, no build step, no JSX (``h`` alias for
 * React.createElement). Pure helpers are exported for node --test via
 * window.__METRICS_PAGE_HELPERS__ (and module.exports under node).
 */
(function () {
  "use strict";

  const API = "/api/plugins/metrics-dashboard";
  const POLL_MS = 10000;
  const FULL_DASHBOARD_URL = "http://100.73.11.35:8899";

  // -------------------------------------------------------------------------
  // Pure helpers (no SDK/window dependencies — unit-tested under node).
  // The tok/s and per-model math mirror desktop-plugin/plugin.js exactly so
  // the chip, pane, and this tab always agree.
  // -------------------------------------------------------------------------

  // Tolerate both `{ records: [...] }` and bare `[...]` shapes.
  function recordsOf(data) {
    if (Array.isArray(data)) return data;
    if (data && typeof data === "object") {
      if (Array.isArray(data.records)) return data.records;
      if (Array.isArray(data.items)) return data.items;
    }
    return [];
  }

  function outputTokensOf(r) {
    const v = r.output_tokens != null ? r.output_tokens
      : r.completion_tokens != null ? r.completion_tokens : r.tokens_out;
    return typeof v === "number" ? v : 0;
  }

  // tps can be null on LM Studio 0.4.x builds — fall back to out/duration.
  function tpsOf(r, out) {
    if (typeof r.tps === "number" && r.tps > 0) return r.tps;
    if (typeof r.tokens_per_sec === "number" && r.tokens_per_sec > 0) return r.tokens_per_sec;
    return r.duration_s > 0 && out > 0 ? out / r.duration_s : null;
  }

  function summarize(data) {
    const records = recordsOf(data).filter(function (r) { return r && r.kind === "api"; });
    let tokens = 0;
    let tpsSum = 0;
    let tpsN = 0;
    const byModel = new Map();

    for (const r of records) {
      const out = outputTokensOf(r);
      tokens += out;
      const tps = tpsOf(r, out);
      if (tps) {
        tpsSum += tps;
        tpsN += 1;
      }

      const model = r.model || "unknown";
      const m = byModel.get(model) || { model: model, requests: 0, tokens: 0, tpsSum: 0, tpsN: 0 };
      m.requests += 1;
      m.tokens += out;
      if (tps) {
        m.tpsSum += tps;
        m.tpsN += 1;
      }
      byModel.set(model, m);
    }

    return {
      requests: records.length,
      tokens: tokens,
      avgTps: tpsN ? tpsSum / tpsN : null,
      models: Array.from(byModel.values()).sort(function (a, b) { return b.tokens - a.tokens; }),
    };
  }

  function modelAvgTps(m) {
    return m.tpsN ? m.tpsSum / m.tpsN : null;
  }

  function fmt(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
    if (n >= 1000) return (n / 1000).toFixed(1) + "k";
    return String(n);
  }

  function fmtTps(v) {
    return typeof v === "number" && isFinite(v) ? v.toFixed(1) : "—";
  }

  // Health section -> human label for the active metrics source.
  function sourceLabel(health) {
    if (!health || typeof health !== "object") return null;
    if (health.source === "local-file" || health.mode === "local-file") {
      return "local file " + (health.path || "");
    }
    return health.base_url || null;
  }

  // /api/findings payload: {days, since, total, rules: [...]}.
  function findingsRules(data) {
    return data && Array.isArray(data.rules) ? data.rules : [];
  }

  // /api/usage-map payload: flat {model: usage} dict — normalize to sorted rows.
  function usageMapEntries(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return [];
    return Object.keys(data)
      .filter(function (k) { return k !== "available" && k !== "error"; })
      .sort()
      .map(function (k) { return { model: k, usage: String(data[k]) }; });
  }

  // --- router-view payload (defensive-parsed; the sibling plugin's exact
  // shapes are its own contract) --------------------------------------------

  function roleEntries(status) {
    if (!status || typeof status !== "object") return [];
    const src = status.roles || status.resolutions || status.role_map || null;
    if (!src || typeof src !== "object" || Array.isArray(src)) return [];
    return Object.keys(src).map(function (role) {
      return { role: role, model: describeResolution(src[role]) };
    });
  }

  function describeResolution(val) {
    if (val == null) return "—";
    if (typeof val === "string") return val;
    if (typeof val === "object") {
      const v = val.model || val.live_model || val.resolved || val.current;
      if (v != null) return String(v);
      // Known resolution keys present but empty (e.g. strict role with no
      // live candidate) — render a dash, not raw JSON.
      if ("resolved" in val || "model" in val || "live_model" in val || "current" in val) return "—";
      return JSON.stringify(val);
    }
    return String(val);
  }

  function noteText(n) {
    if (typeof n === "string") return n;
    if (n && typeof n === "object") {
      const v = n.text || n.note || n.message;
      return v != null ? String(v) : JSON.stringify(n);
    }
    return String(n);
  }

  function notesOf(data) {
    const list = Array.isArray(data) ? data
      : (data && Array.isArray(data.notes) ? data.notes : []);
    return list.map(noteText);
  }

  const HELPERS = {
    recordsOf: recordsOf, outputTokensOf: outputTokensOf, tpsOf: tpsOf,
    summarize: summarize, modelAvgTps: modelAvgTps, fmt: fmt, fmtTps: fmtTps,
    findingsRules: findingsRules, usageMapEntries: usageMapEntries,
    roleEntries: roleEntries, describeResolution: describeResolution,
    noteText: noteText, notesOf: notesOf, sourceLabel: sourceLabel,
  };
  if (typeof window !== "undefined") window.__METRICS_PAGE_HELPERS__ = HELPERS;
  if (typeof module !== "undefined" && module.exports) module.exports = HELPERS;

  if (typeof window === "undefined" || !window.__HERMES_PLUGIN_SDK__) return;

  // -------------------------------------------------------------------------
  // Page (SDK components only)
  // -------------------------------------------------------------------------

  const SDK = window.__HERMES_PLUGIN_SDK__;
  const React = SDK.React;
  const h = React.createElement;
  const {
    Card, CardHeader, CardTitle, CardContent,
    Badge, Button, Tabs, TabsList, TabsTrigger,
  } = SDK.components;
  const { useState, useEffect } = SDK.hooks;
  const { cn, timeAgo } = SDK.utils;

  // Poll a plugin endpoint. State: {data, error, loading}. The interval is
  // cleared on unmount; callers render tabs conditionally so inactive tabs
  // never poll.
  function useEndpoint(path, pollMs) {
    const [state, setState] = useState({ data: null, error: null, loading: true });
    useEffect(function () {
      let cancelled = false;
      function load() {
        SDK.fetchJSON(API + path).then(function (data) {
          if (!cancelled) setState({ data: data, error: null, loading: false });
        }).catch(function (err) {
          if (!cancelled) {
            setState(function (prev) {
              return { data: prev.data, error: String(err && err.message || err), loading: false };
            });
          }
        });
      }
      load();
      const id = pollMs ? setInterval(load, pollMs) : null;
      return function () {
        cancelled = true;
        if (id) clearInterval(id);
      };
    }, [path, pollMs]);
    return state;
  }

  // Shared loading / error / unavailable wrappers.
  function StateCard(props) {
    return h(Card, null,
      h(CardContent, { className: cn("p-6 text-sm", props.tone || "text-muted-foreground") },
        props.children));
  }

  function guard(state, unavailableText) {
    if (state.loading && !state.data) return h(StateCard, null, "loading…");
    if (state.error && !state.data) {
      return h(StateCard, { tone: "text-destructive" }, "request failed: " + state.error);
    }
    if (state.data && state.data.available === false) {
      return h(StateCard, null,
        unavailableText + (state.data.error ? " — " + state.data.error : ""));
    }
    return null;
  }

  function StatCard(props) {
    return h(Card, null,
      h(CardHeader, { className: "pb-2" },
        h(CardTitle, { className: "text-xs font-medium text-muted-foreground" }, props.title)),
      h(CardContent, null,
        h("div", { className: "text-lg font-semibold" }, props.value),
        props.sub && h("div", { className: "mt-1 truncate text-xs text-muted-foreground" }, props.sub)));
  }

  function StatHeader(props) {
    const summary = props.summary;
    const health = summary && summary.health;
    const recent = summary && summary.recent_1h;
    const up = Boolean(health && health.available);
    const source = up ? sourceLabel(health.data) : null;
    const stats = recent && recent.available ? summarize(recent.data) : null;

    return h("div", { className: "grid grid-cols-2 gap-3 md:grid-cols-4" },
      h(StatCard, {
        title: "Server",
        value: h(Badge, { tone: up ? "success" : "destructive" }, up ? "reachable" : "unreachable"),
        sub: source || (health && health.error) || "…",
      }),
      h(StatCard, { title: "Avg output tok/s (1h)",
        value: stats && stats.avgTps != null ? fmtTps(stats.avgTps) : "—" }),
      h(StatCard, { title: "Requests (1h)", value: stats ? String(stats.requests) : "—" }),
      h(StatCard, { title: "Output tokens (1h)", value: stats ? fmt(stats.tokens) : "—" }));
  }

  function OverviewTab(props) {
    const recent = props.summary && props.summary.recent_1h;
    if (recent && !recent.available) {
      return h(StateCard, null,
        "recent records unavailable" + (recent.error ? " — " + recent.error : ""));
    }
    const stats = recent ? summarize(recent.data) : null;
    if (!stats) return h(StateCard, null, "loading…");
    if (stats.models.length === 0) {
      return h(StateCard, null, "no api records in the last hour");
    }
    return h(Card, null,
      h(CardHeader, null, h(CardTitle, { className: "text-sm" }, "Per-model breakdown (last hour)")),
      h(CardContent, null,
        h("table", { className: "w-full text-sm" },
          h("thead", null,
            h("tr", { className: "border-b text-left text-xs text-muted-foreground" },
              h("th", { className: "py-1 pr-2 font-medium" }, "model"),
              h("th", { className: "py-1 pr-2 text-right font-medium" }, "requests"),
              h("th", { className: "py-1 pr-2 text-right font-medium" }, "output tokens"),
              h("th", { className: "py-1 text-right font-medium" }, "avg tok/s"))),
          h("tbody", null,
            stats.models.map(function (m) {
              return h("tr", { key: m.model, className: "border-b last:border-0" },
                h("td", { className: "max-w-[16rem] truncate py-1.5 pr-2 font-mono text-xs" }, m.model),
                h("td", { className: "py-1.5 pr-2 text-right" }, String(m.requests)),
                h("td", { className: "py-1.5 pr-2 text-right" }, fmt(m.tokens)),
                h("td", { className: "py-1.5 text-right" }, fmtTps(modelAvgTps(m))));
            })))));
  }

  function FindingsTab() {
    const state = useEndpoint("/findings", POLL_MS);
    const blocked = guard(state, "findings unavailable");
    if (blocked) return blocked;
    const rules = findingsRules(state.data);
    if (rules.length === 0) {
      return h(StateCard, null, "no health-rule findings in the window");
    }
    return h(Card, null,
      h(CardHeader, null, h(CardTitle, { className: "text-sm" }, "Health-rule findings")),
      h(CardContent, { className: "flex flex-col gap-2" },
        rules.map(function (r) {
          return h("div", { key: r.rule, className: "border-b pb-2 text-sm last:border-0" },
            h("div", { className: "flex items-center gap-2" },
              h("span", { className: "font-mono text-xs" }, r.rule),
              h(Badge, { tone: r.worst_sev === "ok" ? "secondary" : "destructive" }, r.worst_sev || "?"),
              h("span", { className: "text-xs text-muted-foreground" },
                r.count + "× · " + (r.days_fired || 0) + "d" +
                (r.last_ts ? " · last " + timeAgo(r.last_ts) : ""))),
            r.label && h("div", { className: "mt-0.5 text-xs text-muted-foreground" }, r.label),
            r.example_text && h("div", { className: "mt-0.5 truncate text-xs" }, r.example_text));
        })));
  }

  function UsageMapTab() {
    const state = useEndpoint("/usage-map", POLL_MS);
    const blocked = guard(state, "usage map unavailable");
    if (blocked) return blocked;
    const entries = usageMapEntries(state.data);
    if (entries.length === 0) {
      return h(StateCard, null, "usage map not set on the dashboard server");
    }
    return h(Card, null,
      h(CardHeader, null, h(CardTitle, { className: "text-sm" }, "Usage map (model → usage)")),
      h(CardContent, null,
        h("table", { className: "w-full text-sm" },
          h("tbody", null,
            entries.map(function (e) {
              return h("tr", { key: e.model, className: "border-b last:border-0" },
                h("td", { className: "max-w-[16rem] truncate py-1.5 pr-2 font-mono text-xs" }, e.model),
                h("td", { className: "py-1.5 text-right" },
                  h(Badge, { tone: "secondary" }, e.usage)));
            })))));
  }

  function RoutingTab() {
    const state = useEndpoint("/router-view", POLL_MS);
    if (state.loading && !state.data) return h(StateCard, null, "loading…");
    if (state.error && !state.data) {
      return h(StateCard, { tone: "text-destructive" }, "request failed: " + state.error);
    }
    const data = state.data || {};
    // Never an error state for a missing sibling plugin — muted card only.
    if (data.available !== true) {
      return h(StateCard, null, "model-router plugin unavailable");
    }
    const status = data.status && data.status.available ? data.status.data : null;
    const roles = roleEntries(status);
    const notes = data.notes && data.notes.available ? notesOf(data.notes.data) : [];
    return h(Card, null,
      h(CardHeader, null,
        h(CardTitle, { className: "text-sm" }, "Routing (via " + (data.source || "?") + ")")),
      h(CardContent, { className: "flex flex-col gap-3" },
        roles.length > 0
          ? h("table", { className: "w-full text-sm" },
              h("tbody", null,
                roles.map(function (r) {
                  return h("tr", { key: r.role, className: "border-b last:border-0" },
                    h("td", { className: "py-1.5 pr-2 text-xs" }, r.role),
                    h("td", { className: "max-w-[16rem] truncate py-1.5 text-right font-mono text-xs" },
                      r.model));
                })))
          : h("div", { className: "text-sm text-muted-foreground" },
              status ? "no role resolutions reported" : "router status unavailable"),
        notes.length > 0 && h("div", { className: "flex flex-col gap-1" },
          h("div", { className: "text-xs font-medium text-muted-foreground" }, "router notes"),
          notes.slice(-5).map(function (n, i) {
            return h("div", { key: i, className: "truncate text-xs text-muted-foreground" }, "· " + n);
          }))));
  }

  const SUB_TABS = [
    ["overview", "Overview"],
    ["findings", "Findings"],
    ["usage-map", "Usage map"],
    ["routing", "Routing"],
  ];

  // The full dashboard lives on the metrics server itself — only offer the
  // link when this backend is actually talking to that server over HTTP.
  function FullDashLink(props) {
    const health = props.summary && props.summary.health;
    const d = health && health.available ? health.data : null;
    if (!d || d.source === "local-file" || d.mode === "local-file" || !d.base_url) {
      const note = d
        ? "Full dashboard lives on the metrics server — off-network right now (showing local data)"
        : "Full dashboard unavailable — metrics server unreachable";
      return h("div", null,
        h("span", { className: "text-sm text-muted-foreground" }, note));
    }
    return h("div", null,
      h("a", {
        className: "text-sm text-primary hover:underline",
        href: FULL_DASHBOARD_URL,
        target: "_blank",
        rel: "noopener noreferrer",
      }, "Open full dashboard ↗"));
  }

  function MetricsPage() {
    const summary = useEndpoint("/summary", POLL_MS);

    return h("div", { className: "flex flex-col gap-4 p-4" },
      summary.error && !summary.data &&
        h(StateCard, { tone: "text-destructive" }, "summary poll failed: " + summary.error),
      h(StatHeader, { summary: summary.data }),
      h(Tabs, { defaultValue: "overview" }, function (active, setActive) {
        return h(React.Fragment, null,
          h(TabsList, null,
            SUB_TABS.map(function (pair) {
              return h(TabsTrigger, {
                key: pair[0],
                value: pair[0],
                active: active === pair[0],
                onClick: function () { setActive(pair[0]); },
              }, pair[1]);
            })),
          active === "overview" && h(OverviewTab, { summary: summary.data }),
          active === "findings" && h(FindingsTab, null),
          active === "usage-map" && h(UsageMapTab, null),
          active === "routing" && h(RoutingTab, null));
      }),
      h(FullDashLink, { summary: summary.data }));
  }

  window.__HERMES_PLUGINS__.register("metrics-dashboard", MetricsPage);
})();
