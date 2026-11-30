import { useState, type FormEvent } from "react";
import { FileText, Loader2, Send, X } from "lucide-react";
import { loadApprovedTemplates, sendApprovedTemplate, type WhatsAppTemplate } from "../services/templates";

interface Props {
  chatId: string;
  to: string;
}

export default function TemplateComposer({ chatId, to }: Props) {
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [selected, setSelected] = useState("");
  const [componentsJson, setComponentsJson] = useState("[]");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function openPicker() {
    setOpen((value) => !value);
    if (open || templates.length) return;
    setLoading(true);
    setError("");
    try {
      const result = await loadApprovedTemplates();
      setTemplates(result);
      if (result.length) setSelected(result[0].name + "|" + result[0].language);
      else setError("No approved WhatsApp templates were found for this business account.");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Templates could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  const current = templates.find((item) => item.name + "|" + item.language === selected);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current) return;
    setSending(true);
    setError("");
    setSuccess("");
    try {
      let components: unknown;
      try { components = JSON.parse(componentsJson); }
      catch { throw new Error("Template parameters must be valid JSON."); }
      if (!Array.isArray(components)) throw new Error("Template parameters must be a JSON array.");
      const result = await sendApprovedTemplate({
        to, chatId, name: current.name, language: current.language, components: components as unknown[]
      });
      setSuccess(result.pending ? "Template send is being confirmed." : "Template accepted by WhatsApp.");
      setComponentsJson("[]");
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Template could not be sent.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="template-composer">
      <button type="button" className="template-toggle" onClick={() => void openPicker()} aria-expanded={open}>
        <FileText size={15} /> {open ? "Close templates" : "Approved templates"}
      </button>
      {open && (
        <form className="template-panel" onSubmit={send}>
          <header>
            <strong>WhatsApp templates</strong>
            <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close templates"><X size={16} /></button>
          </header>
          {loading ? <p className="helper-text"><Loader2 className="spin" size={14} /> Loading approved templates…</p> : (
            <>
              <label>
                Approved template
                <select value={selected} onChange={(event) => setSelected(event.target.value)} disabled={sending || !templates.length}>
                  {templates.map((template) => (
                    <option key={template.name + template.language} value={template.name + "|" + template.language}>
                      {template.name} · {template.language} · {template.category}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Dynamic components JSON
                <textarea value={componentsJson} onChange={(event) => setComponentsJson(event.target.value)} rows={3} disabled={sending} spellCheck={false} />
              </label>
              <p className="helper-text">Use WhatsApp component parameters when the selected template contains variables. Example: <code>{'[{ "type": "body", "parameters": [{ "type": "text", "text": "Customer" }] }]'}</code></p>
              <button type="submit" className="template-send" disabled={sending || loading || !current}>
                {sending ? <Loader2 className="spin" size={15} /> : <Send size={15} />}
                {sending ? "Sending…" : "Send approved template"}
              </button>
            </>
          )}
          {error && <p className="workspace-error" role="alert">{error}</p>}
          {success && <p className="workspace-success" role="status">{success}</p>}
        </form>
      )}
    </div>
  );
}
