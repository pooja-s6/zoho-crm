import type { ReactNode } from "react";
import {
  LayoutDashboard,
  ScrollText,
  Clock,
  Wrench,
  ShieldCheck,
  LogOut,
} from "lucide-react";

export type Page = "dashboard" | "logs" | "aging" | "resolve";

const NAV_ITEMS: { key: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { key: "logs", label: "Integration Logs", icon: ScrollText },
  { key: "aging", label: "Collections Aging", icon: Clock },
  { key: "resolve", label: "Manual Resolution", icon: Wrench },
];

export default function Layout({
  children,
  currentPage,
  onNavigate,
  health,
  userEmail,
  onLogout,
}: {
  children: ReactNode;
  currentPage: Page;
  onNavigate: (p: Page) => void;
  health: string;
  userEmail: string;
  onLogout: () => void;
}) {
  const isOnline = health === "ok";

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Deep Slate Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col bg-[#0F172A] text-slate-300">
        {/* Brand */}
        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-400/30">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">
              Complyance
            </div>
            <div className="text-[11px] text-slate-400">
              HubSpot ↔ Zoho Books
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 px-3 py-4">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = currentPage === key;
            return (
              <button
                key={key}
                onClick={() => onNavigate(key)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-indigo-500/15 text-white ring-1 ring-inset ring-indigo-400/25"
                    : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-100"
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${
                    active ? "text-indigo-400" : "text-slate-500"
                  }`}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Live Connection Status */}
        <div className="border-t border-slate-800 p-4">
          <div className="rounded-lg bg-slate-900/80 p-3 ring-1 ring-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Live Connectors</span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  isOnline
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-rose-500/15 text-rose-400"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isOnline ? "bg-emerald-400 animate-pulse" : "bg-rose-400"
                  }`}
                />
                {isOnline ? "Connected" : health}
              </span>
            </div>
            <div className="mt-2.5 space-y-1.5 text-[11px] text-slate-400">
              <div className="flex items-center justify-between">
                <span>HubSpot CRM</span>
                <span className="text-slate-300">v3 API</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Zoho Books UAE</span>
                <span className="text-slate-300">AED · 5% VAT</span>
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between px-1 text-xs">
            <span className="truncate text-slate-400" title={userEmail}>
              {userEmail}
            </span>
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto w-full max-w-7xl flex-1 p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
