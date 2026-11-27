import { useState, useEffect, useCallback } from "react";
import { api, type DealSync, type SyncResult } from "../api";

export default function DashboardPage() {
  const [deals, setDeals] = useState<DealSync[]>([]);
  const [total, setTotal] = useState(0);
  const [syncing, setSyncing] = useState<"forward" | "reverse" | null>(null);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);
  const [setupResult, setSetupResult] = useState<Record<string, string> | null>(null);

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
    } catch (e: any) {
      setLastResult({ errors: 1, details: [{ deal_id: "-", status: "error", error: e.message }] });
    } finally {
      setSyncing(null);
    }
  };

  const setupProperties = async () => {
    try {
      const r = await api.setupHubSpotProperties();
      setSetupResult(r.properties);
    } catch (e: any) {
      setSetupResult({ error: e.message });
    }
  };

  // Status breakdown
  const statusCounts: Record<string, number> = {};
  deals.forEach((d) => {
    statusCounts[d.status] = (statusCounts[d.status] || 0) + 1;
  });

  const statusColors: Record<string, string> = {
    PENDING: "bg-yellow-100 text-yellow-800",
    CUSTOMER_MATCHED: "bg-blue-100 text-blue-800",
    SO_CREATED: "bg-indigo-100 text-indigo-800",
    DEPOSIT_INVOICED: "bg-purple-100 text-purple-800",
    PROGRESS_INVOICED: "bg-violet-100 text-violet-800",
    FINAL_INVOICED: "bg-pink-100 text-pink-800",
    FULLY_COLLECTED: "bg-green-100 text-green-800",
    ERROR: "bg-red-100 text-red-800",
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-gray-800">Dashboard</h2>
        <div className="flex gap-2">
          <button
            onClick={setupProperties}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            ⚙️ Setup Properties
          </button>
          <button
            onClick={() => triggerSync("forward")}
            disabled={syncing !== null}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {syncing === "forward" ? "⏳ Syncing…" : "▶ Forward Sync"}
          </button>
          <button
            onClick={() => triggerSync("reverse")}
            disabled={syncing !== null}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {syncing === "reverse" ? "⏳ Syncing…" : "◀ Reverse Sync"}
          </button>
        </div>
      </div>

      {/* Status Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard label="Total Deals" value={total} color="text-gray-900" />
        <StatCard
          label="Fully Collected"
          value={statusCounts["FULLY_COLLECTED"] || 0}
          color="text-green-600"
        />
        <StatCard
          label="In Progress"
          value={total - (statusCounts["FULLY_COLLECTED"] || 0) - (statusCounts["ERROR"] || 0)}
          color="text-blue-600"
        />
        <StatCard label="Errors" value={statusCounts["ERROR"] || 0} color="text-red-600" />
      </div>

      {/* Status Breakdown */}
      {Object.keys(statusCounts).length > 0 && (
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-600">Status Breakdown</h3>
          <div className="flex flex-wrap gap-2">
            {Object.entries(statusCounts).map(([status, count]) => (
              <span
                key={status}
                className={`rounded-full px-3 py-1 text-xs font-medium ${statusColors[status] || "bg-gray-100 text-gray-800"}`}
              >
                {status}: {count}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Sync Result */}
      {lastResult && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
          <h3 className="mb-2 text-sm font-semibold text-blue-800">Last Sync Result</h3>
          <div className="text-sm text-blue-700">
            {lastResult.discovered !== undefined && <p>Discovered: {lastResult.discovered}</p>}
            {lastResult.processed !== undefined && <p>Processed: {lastResult.processed}</p>}
            {lastResult.deals_checked !== undefined && <p>Checked: {lastResult.deals_checked}</p>}
            {lastResult.deals_updated !== undefined && <p>Updated: {lastResult.deals_updated}</p>}
            <p>Errors: {lastResult.errors}</p>
          </div>
        </div>
      )}

      {/* Setup Result */}
      {setupResult && (
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold text-gray-700">Property Setup</h3>
          <div className="grid grid-cols-2 gap-1 text-xs">
            {Object.entries(setupResult).map(([k, v]) => (
              <div key={k} className="flex justify-between">
                <code className="text-gray-600">{k}</code>
                <span
                  className={`font-medium ${v === "created" ? "text-green-600" : v === "exists" ? "text-blue-600" : "text-red-600"}`}
                >
                  {v}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Deals Table */}
      {deals.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Deal</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Amount</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Status</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">SO ID</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Retries</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {deals.map((d) => (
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
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusColors[d.status] || "bg-gray-100"}`}
                    >
                      {d.status}
                    </span>
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-500">
                    {d.zoho_salesorder_id || "—"}
                  </td>
                  <td className="px-4 py-2 text-center">{d.retry_count}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-gray-400">
                    {d.updated_at ? new Date(d.updated_at).toLocaleString() : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${color}`}>{value}</p>
    </div>
  );
}
