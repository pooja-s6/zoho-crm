import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Play,
  RefreshCw,
  Settings,
  Search,
  X,
  CheckCircle2,
  AlertTriangle,
  TrendingUp,
  Wallet,
  Clock,
} from "lucide-react";
import { api, type DealSync, type SyncResult } from "../api";
import { getStatusMeta, formatAED } from "../utils/format";

type StageTab = "all" | "in_progress" | "collected" | "errors";

export default function DashboardPage() {
  const [deals, setDeals] = useState<DealSync[]>([]);
  const [total, setTotal] = useState(0);
  const [syncing, setSyncing] = useState<"forward" | "reverse" | null>(null);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);
  const [setupResult, setSetupResult] = useState<Record<string, string> | null>(null);
  const [search, setSearch] = useState("");
  const [stageTab, setStageTab] = useState<StageTab>("all");

  const loadDeals = useCallback(() => {
    api.getSyncStatus({ limit: 100 }).then((r) => {
      setDeals(r.deals);
      setTotal(r.total);
    });
  }, []);

  useEffect(() => {
    loadDeals();
  }, [loadDeals]);

  const triggerSync = async (type: "forward" | "reverse") => {
    setSyncing(type);
    setLastResult(null);
    try {
      const result =
        type === "forward"
          ? await api.triggerForwardSync()
          : await api.triggerReverseSync();
      setLastResult(result);
      loadDeals();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Sync failed";
      setLastResult({
        errors: 1,
        details: [{ deal_id: "-", status: "error", error: msg }],
      });
    } finally {
      setSyncing(null);
    }
  };

  const setupProperties = async () => {
    try {
      const r = await api.setupHubSpotProperties();
      setSetupResult(r.properties);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Setup failed";
      setSetupResult({ error: msg });
    }
  };

  const metrics = useMemo(() => {
    let totalPipeline = 0;
    let collectedAED = 0;
    let collectedCount = 0;
    let inProgressAED = 0;
    let inProgressCount = 0;
    let errorCount = 0;

    for (const d of deals) {
      const amt = d.amount || 0;
      totalPipeline += amt;
      if (d.status === "FULLY_COLLECTED") {
        collectedCount += 1;
        collectedAED += amt;
      } else if (d.status === "ERROR") {
        errorCount += 1;
      } else {
        inProgressCount += 1;
        inProgressAED += amt;
      }
    }
    return {
      totalPipeline,
      collectedAED,
      collectedCount,
      inProgressAED,
      inProgressCount,
      errorCount,
    };
  }, [deals]);

  const filteredDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deals.filter((d) => {
      if (stageTab === "collected" && d.status !== "FULLY_COLLECTED") return false;
      if (stageTab === "errors" && d.status !== "ERROR") return false;
      if (
        stageTab === "in_progress" &&
        (d.status === "FULLY_COLLECTED" || d.status === "ERROR")
      ) {
        return false;
      }
      if (q) {
        const nameMatch = (d.deal_name || "").toLowerCase().includes(q);
        const idMatch = d.hubspot_deal_id.toLowerCase().includes(q);
        const soMatch = (d.zoho_salesorder_id || "").toLowerCase().includes(q);
        return nameMatch || idMatch || soMatch;
      }
      return true;
    });
  }, [deals, search, stageTab]);

  const tabs: { key: StageTab; label: string; count: number }[] = [
    { key: "all", label: "All", count: total },
    { key: "in_progress", label: "In Progress", count: metrics.inProgressCount },
    { key: "collected", label: "Collected", count: metrics.collectedCount },
    { key: "errors", label: "Errors", count: metrics.errorCount },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Operations Overview
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Real-time HubSpot CRM ↔ Zoho Books UAE milestone billing &amp; collections
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={setupProperties}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            <Settings className="h-4 w-4 text-slate-500" />
            Setup Properties
          </button>
          <button
            onClick={() => triggerSync("forward")}
            disabled={syncing !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {syncing === "forward" ? "Syncing…" : "Forward Sync"}
          </button>
          <button
            onClick={() => triggerSync("reverse")}
            disabled={syncing !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing === "reverse" ? "animate-spin" : ""}`} />
            {syncing === "reverse" ? "Syncing…" : "Reverse Sync"}
          </button>
        </div>
      </div>

      {/* Dismissible Last Sync Status Bar */}
      {lastResult && (
        <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm text-indigo-900">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-indigo-600" />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-medium">Last Sync Complete</span>
              {lastResult.discovered !== undefined && (
                <span className="text-indigo-700">Discovered: {lastResult.discovered}</span>
              )}
              {lastResult.processed !== undefined && (
                <span className="text-indigo-700">Processed: {lastResult.processed}</span>
              )}
              {lastResult.deals_checked !== undefined && (
                <span className="text-indigo-700">Checked: {lastResult.deals_checked}</span>
              )}
              {lastResult.deals_updated !== undefined && (
                <span className="text-indigo-700">Updated: {lastResult.deals_updated}</span>
              )}
              <span
                className={`font-medium ${
                  lastResult.errors > 0 ? "text-rose-600" : "text-emerald-700"
                }`}
              >
                Errors: {lastResult.errors}
              </span>
            </div>
          </div>
          <button
            onClick={() => setLastResult(null)}
            className="rounded-md p-1 text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800"
            aria-label="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Setup Properties Result */}
      {setupResult && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">
              HubSpot Custom Properties
            </h3>
            <button
              onClick={() => setSetupResult(null)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
            {Object.entries(setupResult).map(([k, v]) => (
              <div
                key={k}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 ring-1 ring-slate-200/70"
              >
                <code className="truncate text-slate-600">{k}</code>
                <span
                  className={`ml-2 font-medium ${
                    v === "created"
                      ? "text-emerald-600"
                      : v === "exists"
                      ? "text-indigo-600"
                      : "text-rose-600"
                  }`}
                >
                  {v}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Pipeline"
          value={formatAED(metrics.totalPipeline)}
          sub={`${total} synced deals`}
          icon={TrendingUp}
          accent="text-slate-900"
        />
        <KpiCard
          label="Fully Collected"
          value={formatAED(metrics.collectedAED)}
          sub={`${metrics.collectedCount} deals settled`}
          icon={Wallet}
          accent="text-emerald-600"
        />
        <KpiCard
          label="In Progress"
          value={formatAED(metrics.inProgressAED)}
          sub={`${metrics.inProgressCount} active milestones`}
          icon={Clock}
          accent="text-indigo-600"
        />
        <KpiCard
          label="Sync Errors"
          value={String(metrics.errorCount)}
          sub={metrics.errorCount > 0 ? "Needs manual review" : "All systems healthy"}
          icon={AlertTriangle}
          accent={metrics.errorCount > 0 ? "text-rose-600" : "text-slate-900"}
        />
      </div>

      {/* Deals Table Card */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {/* Toolbar: Tabs + Search */}
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                onClick={() => setStageTab(t.key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  stageTab === t.key
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t.label}{" "}
                <span className="ml-1 tabular-nums text-slate-400">
                  {t.count}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search deal, ID, or SO…"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50/70">
              <tr>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Deal
                </th>
                <th className="px-5 py-3 text-right text-xs font-medium uppercase tracking-wider text-slate-500">
                  Amount
                </th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Status
                </th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  50 / 30 / 20 Progress
                </th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Zoho SO ID
                </th>
                <th className="px-5 py-3 text-right text-xs font-medium uppercase tracking-wider text-slate-500">
                  Updated
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filteredDeals.map((d) => {
                const meta = getStatusMeta(d.status);
                return (
                  <tr key={d.hubspot_deal_id} className="transition hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-slate-900">
                        {d.deal_name || "—"}
                      </div>
                      <div className="font-mono text-xs text-slate-400">
                        #{d.hubspot_deal_id}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right font-mono font-medium tabular-nums text-slate-900">
                      {formatAED(d.amount)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${meta.pill}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                        {meta.label}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all ${
                              d.status === "ERROR"
                                ? "bg-rose-500"
                                : d.status === "FULLY_COLLECTED"
                                ? "bg-emerald-500"
                                : "bg-indigo-500"
                            }`}
                            style={{ width: `${meta.progressPct}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs tabular-nums text-slate-500">
                          {meta.progressPct}%
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs text-slate-500">
                      {d.zoho_salesorder_id || "—"}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right text-xs tabular-nums text-slate-400">
                      {d.updated_at ? new Date(d.updated_at).toLocaleString() : "—"}
                    </td>
                  </tr>
                );
              })}
              {filteredDeals.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-10 text-center text-sm text-slate-400"
                  >
                    No deals match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  icon: typeof TrendingUp;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
          {label}
        </span>
        <Icon className="h-4 w-4 text-slate-400" />
      </div>
      <div className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${accent}`}>
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-500">{sub}</div>
    </div>
  );
}
