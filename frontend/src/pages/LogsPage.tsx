import { useState, useEffect, useCallback } from "react";
import { api, type LogEntry } from "../api";

export default function LogsPage() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [serviceFilter, setServiceFilter] = useState<string>("");
  const [dealFilter, setDealFilter] = useState("");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const limit = 30;

  const loadLogs = useCallback(() => {
    api
      .getLogs({
        service: serviceFilter || undefined,
        deal_id: dealFilter || undefined,
        limit,
        offset,
      })
      .then((r) => {
        setLogs(r.logs);
        setTotal(r.total);
      });
  }, [serviceFilter, dealFilter, offset]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const totalPages = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-gray-800">Integration Logs</h2>
        <button
          onClick={loadLogs}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"
        >
          🔄 Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <select
          value={serviceFilter}
          onChange={(e) => { setServiceFilter(e.target.value); setOffset(0); }}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
        >
          <option value="">All Services</option>
          <option value="hubspot">HubSpot</option>
          <option value="zoho">Zoho Books</option>
        </select>
        <input
          type="text"
          placeholder="Filter by Deal ID…"
          value={dealFilter}
          onChange={(e) => { setDealFilter(e.target.value); setOffset(0); }}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm w-48"
        />
        <span className="flex items-center text-sm text-gray-500">
          {total} total log{total !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2.5 text-left font-medium text-gray-600">Time</th>
              <th className="px-3 py-2.5 text-left font-medium text-gray-600">Service</th>
              <th className="px-3 py-2.5 text-left font-medium text-gray-600">Method</th>
              <th className="px-3 py-2.5 text-left font-medium text-gray-600">URL</th>
              <th className="px-3 py-2.5 text-left font-medium text-gray-600">Status</th>
              <th className="px-3 py-2.5 text-left font-medium text-gray-600">Duration</th>
              <th className="px-3 py-2.5 text-left font-medium text-gray-600">Deal</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {logs.map((log) => (
              <tr
                key={log.id}
                className={`cursor-pointer hover:bg-gray-50 ${expandedId === log.id ? "bg-blue-50" : ""}`}
                onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}
              >
                <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-500">
                  {log.timestamp
                    ? new Date(log.timestamp).toLocaleString()
                    : "—"}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-medium ${
                      log.service === "hubspot"
                        ? "bg-orange-100 text-orange-700"
                        : "bg-teal-100 text-teal-700"
                    }`}
                  >
                    {log.service}
                  </span>
                </td>
                <td className="px-3 py-2 font-mono text-xs">{log.method}</td>
                <td className="max-w-xs truncate px-3 py-2 text-xs text-gray-500" title={log.url}>
                  {log.url ? new URL(log.url).pathname : "—"}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge code={log.response_status} />
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-500">
                  {log.duration_ms ? `${log.duration_ms.toFixed(0)} ms` : "—"}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-gray-400">
                  {log.deal_id || "—"}
                </td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-gray-400 italic">
                  No logs found. Run a sync to generate activity.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <button
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
            className="rounded border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-40"
          >
            ← Previous
          </button>
          <span className="text-sm text-gray-500">
            Page {currentPage} of {totalPages}
          </span>
          <button
            disabled={offset + limit >= total}
            onClick={() => setOffset(offset + limit)}
            className="rounded border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-40"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ code }: { code: number }) {
  if (!code) return <span className="text-xs text-gray-400">—</span>;
  const color =
    code >= 200 && code < 300
      ? "bg-green-100 text-green-700"
      : code >= 400
      ? "bg-red-100 text-red-700"
      : "bg-yellow-100 text-yellow-700";
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-medium ${color}`}>
      {code}
    </span>
  );
}
