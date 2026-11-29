import { useState, useEffect } from "react";
import Layout, { type Page } from "./components/Layout";
import DashboardPage from "./pages/DashboardPage";
import LogsPage from "./pages/LogsPage";
import AgingPage from "./pages/AgingPage";
import ResolvePage from "./pages/ResolvePage";
import LoginPage from "./pages/LoginPage";
import { api, getStoredToken } from "./api";
import "./index.css";

function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [health, setHealth] = useState("checking…");
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  useEffect(() => {
    api
      .health()
      .then((d) => setHealth(d.status))
      .catch(() => setHealth("offline"));

    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }

    api
      .me()
      .then((u) => setUserEmail(u.email))
      .catch(() => setUserEmail(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0F172A] text-sm text-slate-400">
        Verifying session…
      </div>
    );
  }

  if (!userEmail) {
    return <LoginPage onLoginSuccess={(email) => setUserEmail(email)} />;
  }

  const handleLogout = () => {
    api.logout();
    setUserEmail(null);
  };

  let content: React.ReactNode;
  switch (page) {
    case "dashboard":
      content = <DashboardPage />;
      break;
    case "logs":
      content = <LogsPage />;
      break;
    case "aging":
      content = <AgingPage />;
      break;
    case "resolve":
      content = <ResolvePage />;
      break;
  }

  return (
    <Layout
      currentPage={page}
      onNavigate={setPage}
      health={health}
      userEmail={userEmail}
      onLogout={handleLogout}
    >
      {content}
    </Layout>
  );
}

export default App;
