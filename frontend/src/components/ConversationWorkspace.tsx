import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { Loader2, Plus, StickyNote, Tag, Trash2, X } from "lucide-react";
import {
  addConversationNote,
  deleteConversationNote,
  getConversationWorkspace,
  updateConversationWorkspace,
  type ConversationNote,
  type ConversationWorkspace as WorkspaceData,
} from "../services/workspace";

interface Props {
  chatId: string;
}

export default function ConversationWorkspace({ chatId }: Props) {
  const [workspace, setWorkspace] = useState<WorkspaceData | null>(null);
  const [tagDraft, setTagDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refresh() {
    try {
      const value = await getConversationWorkspace(chatId);
      setWorkspace(value);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Workspace could not be loaded.");
    }
  }

  useEffect(() => {
    let active = true;
    setWorkspace(null);
    setError("");
    void getConversationWorkspace(chatId).then((value) => {
      if (active) setWorkspace(value);
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : "Workspace could not be loaded.");
    });
    const timer = window.setInterval(() => {
      if (active) void getConversationWorkspace(chatId).then((value) => {
        if (active) setWorkspace(value);
      }).catch(() => undefined);
    }, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [chatId]);

  async function saveStatus(status: WorkspaceData["status"]) {
    setBusy(true);
    setError("");
    try {
      await updateConversationWorkspace(chatId, { status });
      setWorkspace((current) => current ? { ...current, status } : current);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Status could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function addTag(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" && event.key !== ",") return;
    event.preventDefault();
    const tag = tagDraft.trim().replace(/,$/, "").toLowerCase();
    if (!tag || !workspace) return;
    if (workspace.tags.includes(tag)) {
      setTagDraft("");
      return;
    }
    if (workspace.tags.length >= 10) {
      setError("A conversation can have up to 10 tags.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const tags = [...workspace.tags, tag];
      await updateConversationWorkspace(chatId, { tags });
      setWorkspace({ ...workspace, tags });
      setTagDraft("");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Tag could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function removeTag(tag: string) {
    if (!workspace) return;
    setBusy(true);
    setError("");
    try {
      const tags = workspace.tags.filter((item) => item !== tag);
      await updateConversationWorkspace(chatId, { tags });
      setWorkspace({ ...workspace, tags });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Tag could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = noteDraft.trim();
    if (!text) return;
    setBusy(true);
    setError("");
    try {
      const result = await addConversationNote(chatId, text);
      setWorkspace((current) => current ? { ...current, notes: [result.note, ...current.notes] } : current);
      setNoteDraft("");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Note could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function removeNote(note: ConversationNote) {
    setBusy(true);
    setError("");
    try {
      await deleteConversationNote(chatId, note.id);
      setWorkspace((current) => current ? { ...current, notes: current.notes.filter((item) => item.id !== note.id) } : current);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Note could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="conversation-workspace" aria-label="Customer workspace">
      <div className="workspace-controls">
        <label className="workspace-status">
          <span>Conversation status</span>
          <select
            value={workspace?.status || "open"}
            onChange={(event) => void saveStatus(event.target.value as WorkspaceData["status"])}
            disabled={busy || !workspace}
            aria-label="Conversation status"
          >
            <option value="open">Open</option>
            <option value="pending">Pending</option>
            <option value="resolved">Resolved</option>
          </select>
        </label>
        <div className="workspace-tags">
          <span><Tag size={14} /> Tags</span>
          <div className="workspace-tag-list">
            {workspace?.tags.map((tag) => (
              <span className="workspace-tag" key={tag}>
                {tag}
                <button type="button" onClick={() => void removeTag(tag)} disabled={busy} aria-label={"Remove " + tag + " tag"}><X size={12} /></button>
              </span>
            ))}
            <input
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={(event) => void addTag(event)}
              placeholder="Add tag + Enter"
              aria-label="Add conversation tag"
              maxLength={24}
              disabled={busy || !workspace || workspace.tags.length >= 10}
            />
          </div>
        </div>
      </div>
      <div className="workspace-notes">
        <div className="workspace-notes-heading"><StickyNote size={15} /> Internal notes <span>{workspace?.notes.length ?? 0}</span></div>
        <form onSubmit={addNote}>
          <textarea
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            placeholder="Add a private note for your team…"
            maxLength={2000}
            rows={2}
            aria-label="Internal note"
            disabled={busy || !workspace}
          />
          <button type="submit" disabled={busy || !workspace || !noteDraft.trim()} aria-label="Save internal note">
            {busy ? <Loader2 className="spin" size={15} /> : <Plus size={15} />}
            Add note
          </button>
        </form>
        {workspace?.notes.length ? (
          <div className="workspace-note-list">
            {workspace.notes.slice(0, 5).map((note) => (
              <article className="workspace-note" key={note.id}>
                <p>{note.text}</p>
                <small>{note.authorEmail || "You"} · {new Date(note.createdAt).toLocaleString()}</small>
                <button type="button" onClick={() => void removeNote(note)} disabled={busy} aria-label="Delete internal note"><Trash2 size={13} /></button>
              </article>
            ))}
          </div>
        ) : (
          <p className="workspace-empty">No internal notes yet. Notes are private and are not sent to WhatsApp.</p>
        )}
      </div>
      {error && <p className="workspace-error" role="alert">{error}</p>}
    </section>
  );
}
