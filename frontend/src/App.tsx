import { useState, useEffect } from "react";
import Layout, { type Page } from "./components/Layout";
import DashboardPage from "./pages/DashboardPage";
import LogsPage from "./pages/LogsPage";
import AgingPage from "./pages/AgingPage";
import ResolvePage from "./pages/ResolvePage";
import { api } from "./api";
import "./index.css";

function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [health, setHealth] = useState("checking…");

  useEffect(() => {
    api
      .health()
      .then((d) => setHealth(d.status))
      .catch(() => setHealth("offline"));
  }, []);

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
    <Layout currentPage={page} onNavigate={setPage} health={health}>
      {content}
    </Layout>
  );
}

export default App;
