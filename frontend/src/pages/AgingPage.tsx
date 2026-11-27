import { useState, useEffect, useCallback } from "react";
import { api, type DealSync, type Invoice } from "../api";

/**
 * Collections Aging Page
 * ──────────────────────
 * Shows every deal that has invoices, grouped by aging bucket:
 *   Current  |  1–30 days  |  31–60 days  |  60+ days  |  Collected
 */

type AgingBucket = "current" | "1-30" | "31-60" | "60+" | "collected";

interface DealWithInvoices extends DealSync {
  invoices: Invoice[];
  totalUnpaid: number;
  oldestOverdueDays: number;
  bucket: AgingBucket;
}

export default function AgingPage() {
  const [deals, setDeals] = useState<DealWithInvoices[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDeal, setSelectedDeal] = useState<DealWithInvoices | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const syncResp = await api.getSyncStatus({ limit: 500 });
      const enriched: DealWithInvoices[] = [];

      for (const deal of syncResp.deals) {
        if (!deal.zoho_salesorder_id) continue;
        try {
          const detail = await api.getDealDetail(deal.hubspot_deal_id);
          if (!detail.invoices || detail.invoices.length === 0) continue;

          const totalUnpaid = detail.invoices.reduce(
            (sum, inv) => sum + (inv.balance_due || 0),
            0
          );

          const today = new Date();
          let oldestOverdueDays = 0;
          for (const inv of detail.invoices) {
            if ((inv.balance_due || 0) > 0.01 && inv.due_date) {
              const due = new Date(inv.due_date);
              const days = Math.floor(
                (today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24)
              );
              if (days > oldestOverdueDays) oldestOverdueDays = days;
            }
          }

          let bucket: AgingBucket;
          if (totalUnpaid < 0.01) bucket = "collected";
          else if (oldestOverdueDays <= 0) bucket = "current";
          else if (oldestOverdueDays <= 30) bucket = "1-30";
          else if (oldestOverdueDays <= 60) bucket = "31-60";
          else bucket = "60+";

          enriched.push({
            ...deal,
            invoices: detail.invoices,
            totalUnpaid,
            oldestOverdueDays,
            bucket,
          });
        } catch {
          // skip deals we can't fetch
        }
      }

      setDeals(enriched);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const buckets: { key: AgingBucket; label: string; color: string; border: string }[] = [
    { key: "current",   label: "Current",    color: "bg-green-50",  border: "border-green-300" },
    { key: "1-30",      label: "1–30 Days",  color: "bg-yellow-50", border: "border-yellow-300" },
    { key: "31-60",     label: "31–60 Days", color: "bg-orange-50", border: "border-orange-300" },
    { key: "60+",       label: "60+ Days",   color: "bg-red-50",    border: "border-red-300" },
    { key: "collected", label: "Collected",  color: "bg-blue-50",   border: "border-blue-300" },
  ];

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-gray-400">
        Loading collections data…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-gray-800">Collections Aging</h2>
        <button
          onClick={load}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"
        >
          🔄 Refresh
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        {buckets.map((b) => {
          const inBucket = deals.filter((d) => d.bucket === b.key);
          const total = inBucket.reduce((s, d) => s + d.totalUnpaid, 0);
          return (
            <div
              key={b.key}
              className={`rounded-lg border ${b.border} ${b.color} p-4`}
            >
              <p className="text-xs font-medium text-gray-600">{b.label}</p>
              <p className="mt-1 text-lg font-bold text-gray-900">
                {inBucket.length} deal{inBucket.length !== 1 ? "s" : ""}
              </p>
              <p className="text-sm text-gray-600">
                {total.toLocaleString(undefined, { minimumFractionDigits: 2 })} AED
              </p>
            </div>
          );
        })}
      </div>

      {/* Deals Table */}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Deal</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Amount</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Unpaid</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Aging</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Invoices</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Bucket</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {deals.map((d) => {
              const bucketInfo = buckets.find((b) => b.key === d.bucket)!;
              return (
                <tr
                  key={d.hubspot_deal_id}
                  className="cursor-pointer hover:bg-gray-50"
                  onClick={() => setSelectedDeal(selectedDeal?.hubspot_deal_id === d.hubspot_deal_id ? null : d)}
                >
                  <td className="px-4 py-2">
                    <div className="font-medium text-gray-900">{d.deal_name || "—"}</div>
                    <div className="text-xs text-gray-400">{d.hubspot_deal_id}</div>
                  </td>
                  <td className="px-4 py-2 font-mono">{d.amount?.toLocaleString()} AED</td>
                  <td className="px-4 py-2 font-mono font-semibold text-red-600">
                    {d.totalUnpaid > 0
                      ? `${d.totalUnpaid.toLocaleString(undefined, { minimumFractionDigits: 2 })} AED`
                      : "—"}
                  </td>
                  <td className="px-4 py-2 text-sm">
                    {d.oldestOverdueDays > 0 ? `${d.oldestOverdueDays} days` : "Current"}
                  </td>
                  <td className="px-4 py-2">
                    {d.invoices.map((inv) => (
                      <span
                        key={inv.zoho_invoice_id}
                        className={`mr-1 inline-block rounded px-1.5 py-0.5 text-xs font-medium ${
                          inv.status === "paid"
                            ? "bg-green-100 text-green-700"
                            : (inv.balance_due || 0) > 0 && inv.due_date && new Date(inv.due_date) < new Date()
                            ? "bg-red-100 text-red-700"
                            : "bg-gray-100 text-gray-700"
                        }`}
                      >
                        {inv.milestone_label?.replace("_", " ")}
                      </span>
                    ))}
                  </td>
                  <td className="px-4 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium border ${bucketInfo.border} ${bucketInfo.color}`}>
                      {bucketInfo.label}
                    </span>
                  </td>
                </tr>
              );
            })}
            {deals.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-gray-400 italic">
                  No deals with invoices yet. Run a forward sync first.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Invoice Detail Panel */}
      {selectedDeal && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
          <h3 className="mb-3 text-sm font-semibold text-blue-800">
            Invoices for: {selectedDeal.deal_name} ({selectedDeal.hubspot_deal_id})
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-xs text-gray-600">
                  <th className="pb-2 pr-4 text-left">Milestone</th>
                  <th className="pb-2 pr-4 text-left">Invoice #</th>
                  <th className="pb-2 pr-4 text-right">Total</th>
                  <th className="pb-2 pr-4 text-right">Balance Due</th>
                  <th className="pb-2 pr-4 text-left">Due Date</th>
                  <th className="pb-2 pr-4 text-left">Status</th>
                  <th className="pb-2 text-left">Paid At</th>
                </tr>
              </thead>
              <tbody>
                {selectedDeal.invoices.map((inv) => (
                  <tr key={inv.zoho_invoice_id} className="border-t border-blue-100">
                    <td className="py-1.5 pr-4 font-medium">{inv.milestone_label}</td>
                    <td className="py-1.5 pr-4 font-mono text-xs">{inv.invoice_number || inv.zoho_invoice_id}</td>
                    <td className="py-1.5 pr-4 text-right font-mono">{inv.total?.toFixed(2)}</td>
                    <td className="py-1.5 pr-4 text-right font-mono font-semibold">
                      {(inv.balance_due || 0) > 0 ? inv.balance_due?.toFixed(2) : "0.00"}
                    </td>
                    <td className="py-1.5 pr-4">{inv.due_date || "—"}</td>
                    <td className="py-1.5 pr-4">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${
                          inv.status === "paid"
                            ? "bg-green-100 text-green-700"
                            : inv.status === "overdue"
                            ? "bg-red-100 text-red-700"
                            : "bg-gray-100 text-gray-700"
                        }`}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="py-1.5 text-xs text-gray-500">
                      {inv.paid_at ? new Date(inv.paid_at).toLocaleDateString() : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
