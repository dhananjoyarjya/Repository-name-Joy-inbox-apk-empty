import { useEffect, useMemo, useState } from "react";
import { FileText, Loader2, X } from "lucide-react";
import {
  getActiveCustomerWhatsAppTemplates,
  sendCustomerWhatsAppTemplate,
  type CustomerWhatsAppTemplate,
} from "../services/whatsapp";

type Props = { recipient: string; disabled?: boolean };

function bodyText(template: CustomerWhatsAppTemplate): string {
  const body = template.components.find((item) => String(item.type || "").toUpperCase() === "BODY");
  return typeof body?.text === "string" ? body.text : "";
}

function bodyVariables(template: CustomerWhatsAppTemplate): number[] {
  const matches = bodyText(template).matchAll(/\{\{\s*(\d+)\s*\}\}/g);
  return [...new Set([...matches].map((match) => Number(match[1])))].sort((a, b) => a - b);
}

function hasSequentialBodyVariables(template: CustomerWhatsAppTemplate): boolean {
  const variables = bodyVariables(template);
  return variables.every((value, index) => value === index + 1);
}

function isSimpleTextTemplate(template: CustomerWhatsAppTemplate): boolean {
  return template.components.every((item) => {
    const type = String(item.type || "").toUpperCase();
    if (type === "BODY" || type === "FOOTER") return true;
    if (type !== "HEADER" || String(item.format || "").toUpperCase() !== "TEXT") return false;
    return typeof item.text !== "string" || !/\\{\\{\\s*\\d+\\s*\\}\\}/.test(item.text);
  });
}

export default function WhatsAppTemplateComposer({ recipient, disabled = false }: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [templates, setTemplates] = useState<CustomerWhatsAppTemplate[]>([]);
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [selectedName, setSelectedName] = useState("");
  const [values, setValues] = useState<Record<number, string>>({});
  const [success, setSuccess] = useState("");

  const approved = useMemo(() => templates.filter((template) => template.status.toUpperCase() === "APPROVED"), [templates]);
  const selected = approved.find((template) => template.name === selectedName) || null;
  const variables = selected ? bodyVariables(selected) : [];

  useEffect(() => {
    if (!selected) { setValues({}); return; }
    setValues(Object.fromEntries(bodyVariables(selected).map((index) => [index, ""])));
  }, [selectedName]);

  async function openTemplates() {
    setOpen(true); setError(""); setSuccess("");
    if (templates.length) return;
    setLoading(true);
    try {
      const result = await getActiveCustomerWhatsAppTemplates();
      setPhoneNumberId(result.phoneNumberId);
      setTemplates(result.templates);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Templates could not be loaded.");
    } finally { setLoading(false); }
  }

  async function sendTemplate() {
    if (!selected || !phoneNumberId) return;
    if (!isSimpleTextTemplate(selected)) {
      setError("This template contains media or interactive buttons. This composer currently supports text-only templates.");
      return;
    }
    if (!selected.language || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(selected.language)) {
      setError("This template does not have a valid language code. Refresh templates in WhatsApp Manager.");
      return;
    }
    if (!hasSequentialBodyVariables(selected)) {
      setError("This template uses non-sequential body placeholders. It cannot be safely sent from this composer yet.");
      return;
    }
    const missing = variables.find((index) => !values[index]?.trim());
    if (missing) { setError("Please enter value for {{" + missing + "}}."); return; }
    setSending(true); setError("");
    try {
      const components = variables.length ? [{
        type: "body",
        parameters: variables.map((index) => ({ type: "text", text: values[index].trim() })),
      }] : [];
      await sendCustomerWhatsAppTemplate({
        phoneNumberId, to: recipient, templateName: selected.name,
        language: selected.language, components,
      });
      setSuccess("Template sent. Delivery status will update in the conversation.");
      setSelectedName(""); setValues({});
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Template could not be sent.");
    } finally { setSending(false); }
  }

  return (
    <>
      <button type="button" className="attachment-button" onClick={() => void openTemplates()} disabled={disabled} aria-label="Send approved WhatsApp template" title="Send approved template">
        <FileText size={18} />
      </button>
      {open && (
        <div className="contact-modal-backdrop" onClick={() => !sending && setOpen(false)}>
          <section className="contact-modal" role="dialog" aria-modal="true" aria-labelledby="template-composer-title" onClick={(event) => event.stopPropagation()}>
            <header>
              <h2 id="template-composer-title">Send WhatsApp template</h2>
              <button type="button" className="icon-button" onClick={() => setOpen(false)} disabled={sending} aria-label="Close template dialog"><X size={18} /></button>
            </header>
            <p className="helper-text">To: {recipient}. Only Meta-approved templates can be sent.</p>
            {loading ? (
              <div className="center-state"><Loader2 className="spin" size={18} /> Loading templates…</div>
            ) : (
              <>
                <label className="template-composer-field">
                  <span>Approved template</span>
                  <select value={selectedName} onChange={(event) => setSelectedName(event.target.value)} disabled={sending}>
                    <option value="">Choose a template</option>
                    {approved.map((template) => <option key={template.id || template.name} value={template.name}>{template.name} · {template.language || "language unknown"}</option>)}
                  </select>
                </label>
                {selected && (
                  <>
                    <div className="template-composer-preview">{bodyText(selected) || "This template has no text body."}</div>
                    {variables.map((index) => (
                      <label className="template-composer-field" key={index}>
                        <span>Value for {"{{" + index + "}}"}</span>
                        <input value={values[index] || ""} onChange={(event) => setValues((current) => ({ ...current, [index]: event.target.value }))} placeholder={"Enter value for {{" + index + "}}"} disabled={sending} />
                      </label>
                    ))}
                    {!isSimpleTextTemplate(selected) && <p className="helper-text">Media headers and interactive button templates are not supported in this composer yet.</p>}
                    <button type="button" className="primary-button" onClick={() => void sendTemplate()} disabled={sending || !isSimpleTextTemplate(selected)}>
                      {sending ? <><Loader2 className="spin" size={16} /> Sending…</> : "Send template"}
                    </button>
                  </>
                )}
                {approved.length === 0 && <p className="helper-text">No approved templates were found for this WhatsApp number.</p>}
              </>
            )}
            {error && <p className="contacts-error" role="alert">{error}</p>}
            {success && <p className="helper-text" role="status">{success}</p>}
          </section>
        </div>
      )}
    </>
  );
}
