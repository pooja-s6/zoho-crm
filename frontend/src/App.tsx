import { useState, useEffect } from "react";

interface LogEntry {
  id: number;
  timestamp: string | null;
  service: string;
  direction: string | null;
  method: string;
  url: string;
  response_status: number;
  duration_ms: number;
  deal_id: string | null;
  error: string | null;
}

function App() {
  const [health, setHealth] = useState<string>("checking…");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logCount, setLogCount] = useState(0);

  useEffect(() => {
    fetch("/health")
      .then((r) => r.json())
      .then((d) => setHealth(d.status))
      .catch(() => setHealth("offline"));

    fetch("/api/logs?limit=20")
      .then((r) => r.json())
      .then((d) => {
        setLogs(d.logs);
        setLogCount(d.total);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen p-8">
      <header className="mb-8">
        <h1 className="text-3xl font-bold text-gray-800">
          Complyance Integration Dashboard
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          HubSpot CRM ↔ Zoho Books (UAE · AED · 5% VAT)
        </p>
        <span
          className={`mt-2 inline-block rounded-full px-3 py-1 text-xs font-medium ${
            health === "ok"
              ? "bg-green-100 text-green-800"
              : "bg-red-100 text-red-800"
          }`}
        >
          Backend: {health}
        </span>
      </header>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-gray-700">
          Integration Logs ({logCount})
        </h2>
        {logs.length === 0 ? (
          <p className="text-gray-400 italic">
            No logs yet. Run a sync to see activity here.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-100">
                <tr>
                  <th className="px-4 py-2 text-left font-medium text-gray-600">Time</th>
                  <th className="px-4 py-2 text-left font-medium text-gray-600">Service</th>
                  <th className="px-4 py-2 text-left font-medium text-gray-600">Method</th>
                  <th className="px-4 py-2 text-left font-medium text-gray-600">Status</th>
                  <th className="px-4 py-2 text-left font-medium text-gray-600">Duration</th>
                  <th className="px-4 py-2 text-left font-medium text-gray-600">Deal</th>
                  <th className="px-4 py-2 text-left font-medium text-gray-600">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50">
                    <td className="whitespace-nowrap px-4 py-2">{log.timestamp ?? "—"}</td>
                    <td className="px-4 py-2 capitalize">{log.service}</td>
                    <td className="px-4 py-2 font-mono">{log.method}</td>
                    <td className="px-4 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${
                          log.response_status >= 200 && log.response_status < 300
                            ? "bg-green-100 text-green-700"
                            : log.response_status >= 400
                            ? "bg-red-100 text-red-700"
                            : "bg-yellow-100 text-yellow-700"
                        }`}
                      >
                        {log.response_status || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-2">{log.duration_ms?.toFixed(0)} ms</td>
                    <td className="px-4 py-2 font-mono text-xs">{log.deal_id ?? "—"}</td>
                    <td className="px-4 py-2 text-red-600 text-xs">{log.error ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default App;
