/**
 * API service layer — centralizes all backend fetch calls.
 */

const BASE = "";

export interface LogEntry {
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

export interface LogsResponse {
  total: number;
  offset: number;
  limit: number;
  logs: LogEntry[];
}

export interface DealSync {
  id: number;
  hubspot_deal_id: string;
  deal_name: string;
  amount: number;
  currency: string;
  status: string;
  zoho_contact_id: string | null;
  zoho_salesorder_id: string | null;
  error_message: string | null;
  retry_count: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface Invoice {
  zoho_invoice_id: string;
  milestone_label: string;
  milestone_pct: number;
  invoice_number: string;
  total: number;
  balance_due: number;
  status: string;
  due_date: string;
  paid_at: string | null;
}

export interface DealDetail {
  deal: DealSync;
  invoices: Invoice[];
}

export interface SyncStatusResponse {
  total: number;
  offset: number;
  limit: number;
  deals: DealSync[];
}

export interface SyncResult {
  discovered?: number;
  processed?: number;
  deals_checked?: number;
  deals_updated?: number;
  deals_completed?: number;
  errors: number;
  details: Array<{
    deal_id: string;
    deal_name?: string;
    status: string;
    error?: string | null;
    final_status?: string;
  }>;
}

export interface PropertySetupResult {
  properties: Record<string, string>;
}

// ── Auth & Fetchers ──────────────────────────────────────────

const TOKEN_KEY = "complyance_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string>),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const resp = await fetch(`${BASE}${url}`, { ...init, headers });
  if (resp.status === 401) {
    clearStoredToken();
  }
  if (!resp.ok) {
    let detail = `${resp.status} ${resp.statusText}`;
    try {
      const errBody = await resp.json();
      if (errBody?.detail) detail = errBody.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return resp.json();
}

export const api = {
  health: () => fetchJson<{ status: string }>("/health"),

  login: async (email: string, password: string) => {
    const res = await fetchJson<{ access_token: string; email: string }>(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      }
    );
    localStorage.setItem(TOKEN_KEY, res.access_token);
    return res;
  },

  me: () => fetchJson<{ email: string }>("/api/auth/me"),

  logout: () => {
    clearStoredToken();
  },

  // Logs
  getLogs: (params?: { service?: string; deal_id?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.service) qs.set("service", params.service);
    if (params?.deal_id) qs.set("deal_id", params.deal_id);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.offset) qs.set("offset", String(params.offset));
    return fetchJson<LogsResponse>(`/api/logs?${qs}`);
  },

  // Sync status
  getSyncStatus: (params?: { status?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.offset) qs.set("offset", String(params.offset));
    return fetchJson<SyncStatusResponse>(`/api/sync/status?${qs}`);
  },

  // Deal detail
  getDealDetail: (dealId: string) => fetchJson<DealDetail>(`/api/deals/${dealId}`),

  // Trigger syncs
  triggerForwardSync: () =>
    fetchJson<SyncResult>("/api/sync/forward", { method: "POST" }),
  triggerReverseSync: () =>
    fetchJson<SyncResult>("/api/sync/reverse", { method: "POST" }),

  // Setup
  setupHubSpotProperties: () =>
    fetchJson<PropertySetupResult>("/setup/hubspot-properties", { method: "POST" }),
};
