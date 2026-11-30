import { useEffect, useState } from "react";
import { Activity, Archive, Bell, CheckCircle2, Clock3, Inbox, Loader2, Pin, RefreshCw } from "lucide-react";
import { loadJoyInboxAnalytics, type JoyInboxAnalytics } from "../services/analytics";

const metrics = [
  { key: "conversations", label: "Total conversations", icon: Inbox },
  { key: "open", label: "Open", icon: Activity },
  { key: "pending", label: "Pending", icon: Clock3 },
  { key: "resolved", label: "Resolved", icon: CheckCircle2 },
  { key: "unreadConversations", label: "Unread conversations", icon: Bell },
  { key: "unreadMessages", label: "Unread messages", icon: Bell },
  { key: "pinned", label: "Pinned", icon: Pin },
  { key: "archived", label: "Archived", icon: Archive },
  { key: "activeLast7Days", label: "Active in last 7 days", icon: Activity },
] as const;

export default function AnalyticsPanel() {
  const [data, setData] = useState<JoyInboxAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try { setData(await loadJoyInboxAnalytics()); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Analytics could not be loaded."); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  return (
    <section className="analytics-panel" aria-label="Inbox analytics">
      <header>
        <div><p className="eyebrow">JOY INBOX</p><h2>Analytics overview</h2></div>
        <button type="button" className="icon-button" onClick={() => void refresh()} disabled={loading} aria-label="Refresh analytics">
          {loading ? <Loader2 className="spin" size={17} /> : <RefreshCw size={17} />}
        </button>
      </header>
      {error && <p className="contacts-error" role="alert">{error}</p>}
      {loading && !data ? <div className="center-state"><Loader2 className="spin" size={20} />Loading analytics…</div> : data ? (
        <>
          <div className="analytics-grid">
            {metrics.map(({ key, label, icon: Icon }) => (
              <article className="analytics-card" key={key}>
                <span><Icon size={17} /> {label}</span>
                <strong>{data.counts[key].toLocaleString()}</strong>
              </article>
            ))}
          </div>
          <p className="helper-text">Based on conversation records. Refreshed {new Date(data.generatedAt).toLocaleString()}.{data.partial ? " Showing the first 1,000 conversations only." : ""}</p>
        </>
      ) : null}
    </section>
  );
}
