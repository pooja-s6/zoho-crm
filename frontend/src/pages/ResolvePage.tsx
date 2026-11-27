import { useState, useEffect, useCallback } from "react";
import { api, type DealSync } from "../api";

/**
 * Manual Resolution Page
 * ──────────────────────
 * Shows deals stuck in ERROR or intermediate states.
 * Allows operators to:
 * - View error details
 * - Retry forward sync for specific deals
 * - Retry reverse sync for specific deals
 * - Trigger a full forward or reverse sync
 */

export default function ResolvePage() {
  const [deals, setDeals] = useState<DealSync[]>([]);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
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
  const stuckDeals = deals.filter((d) =>
    ["PENDING", "CUSTOMER_MATCHED", "SO_CREATED", "DEPOSIT_INVOICED", "PROGRESS_INVOICED"].includes(d.status) &&
    d.retry_count > 0
  );

  const displayDeals =
    filter === "error" ? errorDeals :
    filter === "stuck" ? stuckDeals :
    deals.filter((d) => d.status === "ERROR" || (d.retry_count > 0 && d.status !== "FULLY_COLLECTED"));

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
    } catch (e: any) {
      setMessage({ type: "error", text: e.message });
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
    } catch (e: any) {
      setMessage({ type: "error", text: e.message });
    } finally {
      setRetrying(null);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-gray-400">
        Loading deal states…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-800">Manual Resolution</h2>
          <p className="mt-1 text-sm text-gray-500">
            Deals that failed or are stuck in intermediate states
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={retryForward}
            disabled={retrying !== null}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {retrying === "forward" ? "⏳ Running…" : "🔄 Retry Forward Sync"}
          </button>
          <button
            onClick={retryReverse}
            disabled={retrying !== null}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {retrying === "reverse" ? "⏳ Running…" : "🔄 Retry Reverse Sync"}
          </button>
        </div>
      </div>

      {/* Alert Message */}
      {message && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            message.type === "success"
              ? "border-green-300 bg-green-50 text-green-800"
              : "border-red-300 bg-red-50 text-red-800"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-3 gap-4">
        <SummaryCard
          label="Error State"
          count={errorDeals.length}
          color="text-red-600"
          bg="bg-red-50 border-red-200"
          active={filter === "error"}
          onClick={() => setFilter(filter === "error" ? "all" : "error")}
        />
        <SummaryCard
          label="Stuck (retried)"
          count={stuckDeals.length}
          color="text-yellow-600"
          bg="bg-yellow-50 border-yellow-200"
          active={filter === "stuck"}
          onClick={() => setFilter(filter === "stuck" ? "all" : "stuck")}
        />
        <SummaryCard
          label="All Problematic"
          count={displayDeals.length}
          color="text-gray-600"
          bg="bg-gray-50 border-gray-200"
          active={filter === "all"}
          onClick={() => setFilter("all")}
        />
      </div>

      {/* Deals Table */}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Deal</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Amount</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Status</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Retries</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Error</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Last Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {displayDeals.map((d) => (
              <tr key={d.hubspot_deal_id} className="hover:bg-gray-50">
                <td className="px-4 py-2">
                  <div className="font-medium text-gray-900">{d.deal_name || "—"}</div>
                  <div className="text-xs text-gray-400">{d.hubspot_deal_id}</div>
                </td>
                <td className="px-4 py-2 font-mono">
                  {d.amount?.toLocaleString()} {d.currency}
                </td>
                <td className="px-4 py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      d.status === "ERROR"
                        ? "bg-red-100 text-red-700"
                        : "bg-yellow-100 text-yellow-700"
                    }`}
                  >
                    {d.status}
                  </span>
                </td>
                <td className="px-4 py-2 text-center font-mono">
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${
                      d.retry_count >= 5
                        ? "bg-red-100 text-red-700 font-bold"
                        : d.retry_count > 0
                        ? "bg-yellow-100 text-yellow-700"
                        : "text-gray-400"
                    }`}
                  >
                    {d.retry_count}
                  </span>
                </td>
                <td className="max-w-xs px-4 py-2">
                  {d.error_message ? (
                    <p className="truncate text-xs text-red-600" title={d.error_message}>
                      {d.error_message}
                    </p>
                  ) : (
                    <span className="text-xs text-gray-400">—</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-xs text-gray-400">
                  {d.updated_at ? new Date(d.updated_at).toLocaleString() : "—"}
                </td>
              </tr>
            ))}
            {displayDeals.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-gray-400 italic">
                  🎉 No problematic deals! Everything is syncing cleanly.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  count,
  color,
  bg,
  active,
  onClick,
}: {
  label: string;
  count: number;
  color: string;
  bg: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg border p-4 text-left transition ${bg} ${
        active ? "ring-2 ring-blue-400" : ""
      }`}
    >
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${color}`}>{count}</p>
    </button>
  );
}
