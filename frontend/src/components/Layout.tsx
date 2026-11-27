type Page = "dashboard" | "logs" | "aging" | "resolve";

const NAV_ITEMS: { key: Page; label: string; icon: string }[] = [
  { key: "dashboard", label: "Dashboard", icon: "📊" },
  { key: "logs",      label: "Integration Logs", icon: "📋" },
  { key: "aging",     label: "Collections Aging", icon: "💰" },
  { key: "resolve",   label: "Manual Resolution", icon: "🔧" },
];

export default function Layout({
  children,
  currentPage,
  onNavigate,
  health,
}: {
  children: React.ReactNode;
  currentPage: Page;
  onNavigate: (p: Page) => void;
  health: string;
}) {
  return (
    <div className="min-h-screen bg-gray-50">
      {/* Top bar */}
      <header className="border-b border-gray-200 bg-white shadow-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold text-gray-800">
              Complyance
            </h1>
            <span className="text-xs text-gray-400">
              HubSpot ↔ Zoho Books
            </span>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              health === "ok"
                ? "bg-green-100 text-green-800"
                : "bg-red-100 text-red-800"
            }`}
          >
            API: {health}
          </span>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl">
        {/* Sidebar */}
        <nav className="w-56 shrink-0 border-r border-gray-200 bg-white">
          <ul className="py-4">
            {NAV_ITEMS.map(({ key, label, icon }) => (
              <li key={key}>
                <button
                  onClick={() => onNavigate(key)}
                  className={`flex w-full items-center gap-2 px-4 py-2.5 text-sm transition ${
                    currentPage === key
                      ? "bg-blue-50 font-semibold text-blue-700 border-r-2 border-blue-600"
                      : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                  }`}
                >
                  <span>{icon}</span>
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* Main content */}
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}

export type { Page };
