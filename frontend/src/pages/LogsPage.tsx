import { useState, useEffect, useCallback } from "react";
import { RefreshCw, Search } from "lucide-react";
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
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Integration Logs
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Full audit trail of every outbound HubSpot &amp; Zoho Books API call
          </p>
        </div>
        <button
          onClick={loadLogs}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4 text-slate-500" />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={serviceFilter}
          onChange={(e) => {
            setServiceFilter(e.target.value);
            setOffset(0);
          }}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        >
          <option value="">All Services</option>
          <option value="hubspot">HubSpot CRM</option>
          <option value="zoho">Zoho Books</option>
        </select>

        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Filter by Deal ID…"
            value={dealFilter}
            onChange={(e) => {
              setDealFilter(e.target.value);
              setOffset(0);
            }}
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <span className="text-sm tabular-nums text-slate-500">
          {total} total log{total !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50/70">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Time
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Service
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Method
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Endpoint
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Status
                </th>
                <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-slate-500">
                  Latency
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Deal ID
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((log) => (
                <tr
                  key={log.id}
                  className={`cursor-pointer transition hover:bg-slate-50/80 ${
                    expandedId === log.id ? "bg-indigo-50/50" : ""
                  }`}
                  onClick={() =>
                    setExpandedId(expandedId === log.id ? null : log.id)
                  }
                >
                  <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-slate-500">
                    {log.timestamp
                      ? new Date(log.timestamp).toLocaleString()
                      : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        log.service === "hubspot"
                          ? "bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-600/20"
                          : "bg-teal-50 text-teal-700 ring-1 ring-inset ring-teal-600/20"
                      }`}
                    >
                      {log.service === "hubspot" ? "HubSpot" : "Zoho Books"}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs font-medium text-slate-700">
                    {log.method}
                  </td>
                  <td
                    className="max-w-xs truncate px-4 py-3 font-mono text-xs text-slate-500"
                    title={log.url}
                  >
                    {log.url ? new URL(log.url).pathname : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge code={log.response_status} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                    {log.duration_ms ? `${log.duration_ms.toFixed(0)} ms` : "—"}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-400">
                    {log.deal_id || "—"}
                  </td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-sm text-slate-400"
                  >
                    No logs found. Run a sync to generate API activity.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <button
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-sm tabular-nums text-slate-500">
            Page {currentPage} of {totalPages}
          </span>
          <button
            disabled={offset + limit >= total}
            onClick={() => setOffset(offset + limit)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ code }: { code: number }) {
  if (!code) return <span className="text-xs text-slate-400">—</span>;
  const color =
    code >= 200 && code < 300
      ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
      : code >= 400
      ? "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20"
      : "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20";
  return (
    <span className={`rounded-full px-2 py-0.5 font-mono text-xs font-medium ${color}`}>
      {code}
    </span>
  );
}
