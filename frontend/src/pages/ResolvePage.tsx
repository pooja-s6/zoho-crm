import { useState, useEffect, useCallback } from "react";
import { RefreshCw, CheckCircle2 } from "lucide-react";
import { api, type DealSync } from "../api";
import { getStatusMeta, formatAED } from "../utils/format";

export default function ResolvePage() {
  const [deals, setDeals] = useState<DealSync[]>([]);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [filter, setFilter] = useState<"all" | "error" | "stuck">("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.getSyncStatus({ limit: 500 });
      setDeals(r.deals);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const errorDeals = deals.filter((d) => d.status === "ERROR");
  const stuckDeals = deals.filter(
    (d) =>
      [
        "PENDING",
        "CUSTOMER_MATCHED",
        "SO_CREATED",
        "DEPOSIT_INVOICED",
        "PROGRESS_INVOICED",
      ].includes(d.status) && d.retry_count > 0
  );

  const displayDeals =
    filter === "error"
      ? errorDeals
      : filter === "stuck"
      ? stuckDeals
      : deals.filter(
          (d) =>
            d.status === "ERROR" ||
            (d.retry_count > 0 && d.status !== "FULLY_COLLECTED")
        );

  const retryForward = async () => {
    setRetrying("forward");
    setMessage(null);
    try {
      const r = await api.triggerForwardSync();
      setMessage({
        type: r.errors > 0 ? "error" : "success",
        text: `Forward sync: ${r.processed || 0} processed, ${r.errors} errors`,
      });
      load();
    } catch (e: unknown) {
      setMessage({
        type: "error",
        text: e instanceof Error ? e.message : "Forward retry failed",
      });
    } finally {
      setRetrying(null);
    }
  };

  const retryReverse = async () => {
    setRetrying("reverse");
    setMessage(null);
    try {
      const r = await api.triggerReverseSync();
      setMessage({
        type: r.errors > 0 ? "error" : "success",
        text: `Reverse sync: ${r.deals_updated || 0} updated, ${r.errors} errors`,
      });
      load();
    } catch (e: unknown) {
      setMessage({
        type: "error",
        text: e instanceof Error ? e.message : "Reverse retry failed",
      });
    } finally {
      setRetrying(null);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-400">
        Loading deal states…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Manual Resolution
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Triage failed operations and retry stuck syncs safely
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            onClick={retryForward}
            disabled={retrying !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${retrying === "forward" ? "animate-spin" : ""}`}
            />
            {retrying === "forward" ? "Running…" : "Retry Forward Sync"}
          </button>
          <button
            onClick={retryReverse}
            disabled={retrying !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${retrying === "reverse" ? "animate-spin" : ""}`}
            />
            {retrying === "reverse" ? "Running…" : "Retry Reverse Sync"}
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`rounded-xl border p-3.5 text-sm ${
            message.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard
          label="Error State"
          count={errorDeals.length}
          color="text-rose-600"
          active={filter === "error"}
          onClick={() => setFilter(filter === "error" ? "all" : "error")}
        />
        <SummaryCard
          label="Stuck (Retried)"
          count={stuckDeals.length}
          color="text-amber-600"
          active={filter === "stuck"}
          onClick={() => setFilter(filter === "stuck" ? "all" : "stuck")}
        />
        <SummaryCard
          label="All Problematic"
          count={displayDeals.length}
          color="text-slate-900"
          active={filter === "all"}
          onClick={() => setFilter("all")}
        />
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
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
                <th className="px-5 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-500">
                  Retries
                </th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Error Detail
                </th>
                <th className="px-5 py-3 text-right text-xs font-medium uppercase tracking-wider text-slate-500">
                  Last Updated
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayDeals.map((d) => {
                const meta = getStatusMeta(d.status);
                return (
                  <tr key={d.hubspot_deal_id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-slate-900">
                        {d.deal_name || "—"}
                      </div>
                      <div className="font-mono text-xs text-slate-400">
                        #{d.hubspot_deal_id}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right font-mono tabular-nums text-slate-700">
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
                    <td className="px-5 py-3.5 text-center font-mono">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                          d.retry_count >= 5
                            ? "bg-rose-50 font-semibold text-rose-700"
                            : d.retry_count > 0
                            ? "bg-amber-50 text-amber-700"
                            : "text-slate-400"
                        }`}
                      >
                        {d.retry_count}
                      </span>
                    </td>
                    <td className="max-w-xs px-5 py-3.5">
                      {d.error_message ? (
                        <p
                          className="truncate text-xs text-rose-600"
                          title={d.error_message}
                        >
                          {d.error_message}
                        </p>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right text-xs tabular-nums text-slate-400">
                      {d.updated_at
                        ? new Date(d.updated_at).toLocaleString()
                        : "—"}
                    </td>
                  </tr>
                );
              })}
              {displayDeals.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-10 text-center text-sm text-slate-500"
                  >
                    <div className="inline-flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      No problematic deals. Everything is syncing cleanly.
                    </div>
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

function SummaryCard({
  label,
  count,
  color,
  active,
  onClick,
}: {
  label: string;
  count: number;
  color: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-xl border bg-white p-5 text-left shadow-sm transition ${
        active
          ? "border-indigo-500 ring-2 ring-indigo-500/20"
          : "border-slate-200 hover:border-slate-300"
      }`}
    >
      <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p className={`mt-2 text-2xl font-semibold tabular-nums ${color}`}>
        {count}
      </p>
    </button>
  );
}
