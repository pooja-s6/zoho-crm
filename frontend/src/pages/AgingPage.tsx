import { useState, useEffect, useCallback } from "react";
import { RefreshCw } from "lucide-react";
import { api, type DealSync, type Invoice } from "../api";
import { formatAED } from "../utils/format";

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
          // skip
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

  const buckets: { key: AgingBucket; label: string; pill: string; accent: string }[] = [
    {
      key: "current",
      label: "Current",
      pill: "bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-600/20",
      accent: "text-sky-600",
    },
    {
      key: "1-30",
      label: "1–30 Days",
      pill: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20",
      accent: "text-amber-600",
    },
    {
      key: "31-60",
      label: "31–60 Days",
      pill: "bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-600/20",
      accent: "text-orange-600",
    },
    {
      key: "60+",
      label: "60+ Days",
      pill: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20",
      accent: "text-rose-600",
    },
    {
      key: "collected",
      label: "Collected",
      pill: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20",
      accent: "text-emerald-600",
    },
  ];

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-400">
        Loading collections aging data…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Collections Aging
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Receivables breakdown across 50/30/20 milestone invoices
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4 text-slate-500" />
          Refresh
        </button>
      </div>

      {/* 5 Aging Buckets */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        {buckets.map((b) => {
          const inBucket = deals.filter((d) => d.bucket === b.key);
          const total = inBucket.reduce((s, d) => s + d.totalUnpaid, 0);
          return (
            <div
              key={b.key}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                {b.label}
              </p>
              <p className={`mt-2 text-xl font-semibold tabular-nums ${b.accent}`}>
                {inBucket.length} deal{inBucket.length !== 1 ? "s" : ""}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-slate-500">
                {formatAED(total)}
              </p>
            </div>
          );
        })}
      </div>

      {/* Deals Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50/70">
              <tr>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Deal
                </th>
                <th className="px-5 py-3 text-right text-xs font-medium uppercase tracking-wider text-slate-500">
                  Contract Total
                </th>
                <th className="px-5 py-3 text-right text-xs font-medium uppercase tracking-wider text-slate-500">
                  Unpaid Balance
                </th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Aging
                </th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Milestones
                </th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  Bucket
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {deals.map((d) => {
                const bucketInfo = buckets.find((b) => b.key === d.bucket)!;
                return (
                  <tr
                    key={d.hubspot_deal_id}
                    className="cursor-pointer transition hover:bg-slate-50/80"
                    onClick={() =>
                      setSelectedDeal(
                        selectedDeal?.hubspot_deal_id === d.hubspot_deal_id
                          ? null
                          : d
                      )
                    }
                  >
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
                    <td className="whitespace-nowrap px-5 py-3.5 text-right font-mono font-semibold tabular-nums text-rose-600">
                      {d.totalUnpaid > 0 ? formatAED(d.totalUnpaid) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-xs tabular-nums text-slate-600">
                      {d.oldestOverdueDays > 0
                        ? `${d.oldestOverdueDays} days overdue`
                        : "Current"}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap gap-1">
                        {d.invoices.map((inv) => (
                          <span
                            key={inv.zoho_invoice_id}
                            className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                              inv.status === "paid"
                                ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                                : (inv.balance_due || 0) > 0 &&
                                  inv.due_date &&
                                  new Date(inv.due_date) < new Date()
                                ? "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {inv.milestone_label?.replace("_", " ")}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${bucketInfo.pill}`}
                      >
                        {bucketInfo.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {deals.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-10 text-center text-sm text-slate-400"
                  >
                    No deals with invoices yet. Run a forward sync first.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invoice Detail Panel */}
      {selectedDeal && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-5">
          <h3 className="mb-3 text-sm font-semibold text-indigo-950">
            Milestone Invoices — {selectedDeal.deal_name} (#{selectedDeal.hubspot_deal_id})
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-slate-500">
                  <th className="pb-2 pr-4 text-left font-medium">Milestone</th>
                  <th className="pb-2 pr-4 text-left font-medium">Invoice #</th>
                  <th className="pb-2 pr-4 text-right font-medium">Total</th>
                  <th className="pb-2 pr-4 text-right font-medium">Balance Due</th>
                  <th className="pb-2 pr-4 text-left font-medium">Due Date</th>
                  <th className="pb-2 pr-4 text-left font-medium">Status</th>
                  <th className="pb-2 text-left font-medium">Paid At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-indigo-100">
                {selectedDeal.invoices.map((inv) => (
                  <tr key={inv.zoho_invoice_id}>
                    <td className="py-2 pr-4 font-medium text-slate-800">
                      {inv.milestone_label}
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-600">
                      {inv.invoice_number || inv.zoho_invoice_id}
                    </td>
                    <td className="py-2 pr-4 text-right font-mono tabular-nums">
                      {formatAED(inv.total)}
                    </td>
                    <td className="py-2 pr-4 text-right font-mono font-semibold tabular-nums">
                      {formatAED(inv.balance_due)}
                    </td>
                    <td className="py-2 pr-4 text-xs tabular-nums text-slate-600">
                      {inv.due_date || "—"}
                    </td>
                    <td className="py-2 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          inv.status === "paid"
                            ? "bg-emerald-100 text-emerald-700"
                            : inv.status === "overdue"
                            ? "bg-rose-100 text-rose-700"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="py-2 text-xs tabular-nums text-slate-500">
                      {inv.paid_at
                        ? new Date(inv.paid_at).toLocaleDateString()
                        : "—"}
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
