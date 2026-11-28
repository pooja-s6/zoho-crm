export interface StatusMeta {
  label: string;
  dot: string;
  pill: string;
  progressPct: number;
}

export const STATUS_META: Record<string, StatusMeta> = {
  PENDING: {
    label: "Pending",
    dot: "bg-amber-500",
    pill: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20",
    progressPct: 0,
  },
  CUSTOMER_MATCHED: {
    label: "Customer Matched",
    dot: "bg-sky-500",
    pill: "bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-600/20",
    progressPct: 10,
  },
  SO_CREATED: {
    label: "Sales Order Created",
    dot: "bg-indigo-500",
    pill: "bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20",
    progressPct: 20,
  },
  DEPOSIT_INVOICED: {
    label: "Deposit Invoiced 50%",
    dot: "bg-violet-500",
    pill: "bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-600/20",
    progressPct: 50,
  },
  PROGRESS_INVOICED: {
    label: "Progress Invoiced 80%",
    dot: "bg-blue-500",
    pill: "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20",
    progressPct: 80,
  },
  FINAL_INVOICED: {
    label: "Final Invoiced 100%",
    dot: "bg-cyan-500",
    pill: "bg-cyan-50 text-cyan-700 ring-1 ring-inset ring-cyan-600/20",
    progressPct: 100,
  },
  FULLY_COLLECTED: {
    label: "Fully Collected",
    dot: "bg-emerald-500",
    pill: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20",
    progressPct: 100,
  },
  ERROR: {
    label: "Sync Error",
    dot: "bg-rose-500",
    pill: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20",
    progressPct: 0,
  },
};

export function getStatusMeta(status: string): StatusMeta {
  return (
    STATUS_META[status] ?? {
      label: status,
      dot: "bg-slate-400",
      pill: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-600/20",
      progressPct: 0,
    }
  );
}

export function formatAED(amount?: number | null): string {
  const val = amount ?? 0;
  return `${val.toLocaleString("en-AE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })} AED`;
}
