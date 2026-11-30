import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, FileText } from "lucide-react";
import { getActiveCustomerWhatsAppTemplates, type CustomerWhatsAppTemplate } from "../services/whatsapp";

export default function WhatsAppTemplatesPanel() {
  const [templates, setTemplates] = useState<CustomerWhatsAppTemplate[]>([]);
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await getActiveCustomerWhatsAppTemplates();
      setTemplates(result.templates);
      setPhone(result.displayPhoneNumber || result.phoneNumberId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Templates could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section style={{ padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>WhatsApp message templates</h2>
          <p className="helper-text" style={{ margin: "5px 0 0" }}>{phone ? `Connected number: ${phone}` : "Templates approved in WhatsApp Manager appear here."}</p>
        </div>
        <button type="button" className="connection-check-button" onClick={() => void load()} disabled={loading} aria-label="Refresh templates">
          {loading ? <Loader2 className="spin" size={16} /> : <RefreshCw size={16} />}
          Refresh
        </button>
      </div>
      {loading ? (
        <div className="center-state"><Loader2 className="spin" size={20} />Loading templates from Meta…</div>
      ) : error ? (
        <div className="empty-state"><p role="alert">{error}</p><button type="button" className="text-button" onClick={() => void load()}>Try again</button></div>
      ) : templates.length === 0 ? (
        <div className="empty-state"><div className="empty-icon"><FileText size={24} /></div><h2>No templates found</h2><p>Create or submit templates in WhatsApp Manager. Approved templates will appear here after refresh.</p></div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {templates.map((template) => (
            <article key={template.id} style={{ border: "1px solid var(--border, #e5e7eb)", borderRadius: 12, padding: 13 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <strong style={{ overflowWrap: "anywhere" }}>{template.name}</strong>
                <span style={{ fontSize: 11, borderRadius: 999, padding: "4px 8px", background: template.status === "APPROVED" ? "rgba(16,185,129,.12)" : "rgba(148,163,184,.16)" }}>{template.status.replace(/_/g, " ")}</span>
              </div>
              <p className="helper-text" style={{ margin: "7px 0 0" }}>{[template.category, template.language].filter(Boolean).join(" · ") || "WhatsApp template"}</p>
            </article>
          ))}
        </div>
      )}
      <p className="helper-text" style={{ marginTop: 14 }}>This panel lists templates from the connected WhatsApp Business Account. Sending templates from the inbox is not enabled yet.</p>
    </section>
  );
}
