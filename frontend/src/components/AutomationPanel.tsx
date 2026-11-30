import { useEffect, useState, type FormEvent } from "react";
import { Loader2, Plus, Trash2, Zap } from "lucide-react";
import { deleteWorkflow, loadWorkflows, saveWorkflow, type InboxWorkflow, type WorkflowAction } from "../services/workflows";

type ActionType = WorkflowAction["type"];

export default function AutomationPanel() {
  const [workflows, setWorkflows] = useState<InboxWorkflow[]>([]);
  const [name, setName] = useState("");
  const [keyword, setKeyword] = useState("");
  const [actionType, setActionType] = useState<ActionType>("add_tag");
  const [actionValue, setActionValue] = useState("lead");
  const [enabled, setEnabled] = useState(true);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try { setWorkflows(await loadWorkflows()); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Workflows could not be loaded."); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  function reset() {
    setName("");
    setKeyword("");
    setActionType("add_tag");
    setActionValue("lead");
    setEnabled(true);
    setEditingId(undefined);
  }

  function edit(workflow: InboxWorkflow) {
    setEditingId(workflow.id);
    setName(workflow.name);
    setKeyword(workflow.keyword);
    setEnabled(workflow.enabled);
    setActionType(workflow.action.type);
    setActionValue(workflow.action.type === "set_status" ? workflow.action.status : workflow.action.type === "add_tag" ? workflow.action.tag : workflow.action.text);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    let action: WorkflowAction;
    if (actionType === "set_status") action = { type: "set_status", status: actionValue as "open" | "pending" | "resolved" };
    else if (actionType === "add_tag") action = { type: "add_tag", tag: actionValue.trim() };
    else action = { type: "send_text", text: actionValue.trim() };
    try {
      await saveWorkflow({ ...(editingId ? { workflowId: editingId } : {}), name: name.trim(), enabled, trigger: "incoming_message", keyword: keyword.trim(), action });
      reset();
      await refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Workflow could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(workflow: InboxWorkflow) {
    if (!window.confirm("Delete automation '" + workflow.name + "'?")) return;
    setError("");
    try {
      await deleteWorkflow(workflow.id);
      setWorkflows((current) => current.filter((item) => item.id !== workflow.id));
      if (editingId === workflow.id) reset();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Workflow could not be deleted.");
    }
  }

  function actionLabel(action: WorkflowAction) {
    if (action.type === "set_status") return "Set status → " + action.status;
    if (action.type === "add_tag") return "Add tag → " + action.tag;
    return "Send text → " + action.text;
  }

  return (
    <section className="automation-panel" aria-label="Inbox automations">
      <header><div><p className="eyebrow">JOY INBOX</p><h2><Zap size={19} /> Automations</h2></div></header>
      <p className="helper-text">Rules run when an incoming WhatsApp message arrives. Text replies only send inside WhatsApp's 24-hour customer-service window.</p>
      <form className="automation-form" onSubmit={submit}>
        <label>Workflow name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required placeholder="e.g. Mark new leads" /></label>
        <label>Message contains <span className="optional-label">Optional</span><input value={keyword} onChange={(event) => setKeyword(event.target.value)} maxLength={100} placeholder="e.g. price" /></label>
        <label>Action<select value={actionType} onChange={(event) => { setActionType(event.target.value as ActionType); setActionValue(event.target.value === "set_status" ? "pending" : event.target.value === "add_tag" ? "lead" : "Thanks for contacting us!"); }}>
          <option value="add_tag">Add customer tag</option><option value="set_status">Set conversation status</option><option value="send_text">Send text reply</option>
        </select></label>
        <label>{actionType === "add_tag" ? "Tag" : actionType === "set_status" ? "Status" : "Reply text"}
          {actionType === "set_status" ? (
            <select value={actionValue} onChange={(event) => setActionValue(event.target.value)}><option value="open">Open</option><option value="pending">Pending</option><option value="resolved">Resolved</option></select>
          ) : actionType === "send_text" ? (
            <textarea value={actionValue} onChange={(event) => setActionValue(event.target.value)} maxLength={1024} rows={3} required />
          ) : (
            <input value={actionValue} onChange={(event) => setActionValue(event.target.value)} maxLength={24} required />
          )}
        </label>
        <label className="automation-enabled"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Enabled</label>
        <div className="automation-form-actions">
          <button type="submit" className="contact-save-button" disabled={saving}>{saving ? <Loader2 className="spin" size={16} /> : <Plus size={16} />}{saving ? "Saving…" : editingId ? "Update workflow" : "Create workflow"}</button>
          {editingId && <button type="button" className="text-button" onClick={reset}>Cancel edit</button>}
        </div>
      </form>
      {error && <p className="contacts-error" role="alert">{error}</p>}
      <div className="automation-list">
        {loading ? <div className="center-state"><Loader2 className="spin" size={18} />Loading workflows…</div> : workflows.length ? workflows.map((workflow) => (
          <article className="automation-row" key={workflow.id}>
            <div><strong>{workflow.name}</strong><small>{workflow.keyword ? "Message contains: " + workflow.keyword : "Every incoming message"} · {actionLabel(workflow.action)}</small><span className={workflow.enabled ? "automation-on" : "automation-off"}>{workflow.enabled ? "Enabled" : "Disabled"}</span></div>
            <button type="button" className="text-button" onClick={() => edit(workflow)}>Edit</button>
            <button type="button" className="icon-button" onClick={() => void remove(workflow)} aria-label={"Delete " + workflow.name}><Trash2 size={15} /></button>
          </article>
        )) : <p className="workspace-empty">No automation workflows yet.</p>}
      </div>
    </section>
  );
}
