import { useEffect, useState, type FormEvent } from "react";
import { Loader2, MailPlus, Shield, UserRound, UserX } from "lucide-react";
import { deactivateTeamMember, inviteTeamMember, loadTeamMembers, type TeamMember } from "../services/team";

export default function TeamPanel() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "agent">("agent");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try { setMembers(await loadTeamMembers()); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Team members could not be loaded."); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await inviteTeamMember(email.trim(), role);
      setMembers((current) => [result.member, ...current.filter((item) => item.sub !== result.member.sub)]);
      setEmail("");
      setNotice("Invitation email sent to " + result.member.email + ".");
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : "Team invitation could not be sent.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(member: TeamMember) {
    if (!window.confirm("Deactivate " + member.email + "? They will lose access to the shared inbox.")) return;
    setError("");
    setNotice("");
    try {
      await deactivateTeamMember(member.sub);
      setMembers((current) => current.map((item) => item.sub === member.sub ? { ...item, status: "disabled" } : item));
      setNotice(member.email + " has been deactivated.");
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Team member could not be deactivated.");
    }
  }

  return (
    <section className="team-panel" aria-label="Team management">
      <header><div><p className="eyebrow">JOY INBOX</p><h2><Shield size={19} /> Team & access</h2></div></header>
      <p className="helper-text">Invite teammates by email. Cognito sends the sign-in invitation; all active members share this inbox. Admins can manage automations and greeting settings. Agents can work conversations and send messages.</p>
      <form className="team-invite-form" onSubmit={submit}>
        <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required placeholder="teammate@example.com" /></label>
        <label>Role<select value={role} onChange={(event) => setRole(event.target.value as "admin" | "agent")}><option value="agent">Agent</option><option value="admin">Admin</option></select></label>
        <button type="submit" className="contact-save-button" disabled={saving}>{saving ? <Loader2 className="spin" size={16} /> : <MailPlus size={16} />}{saving ? "Sending invitation…" : "Invite teammate"}</button>
      </form>
      {error && <p className="contacts-error" role="alert">{error}</p>}
      {notice && <p className="workspace-success" role="status">{notice}</p>}
      <div className="team-member-list">
        {loading ? <div className="center-state"><Loader2 className="spin" size={18} />Loading team…</div> : members.length ? members.map((member) => (
          <article className="team-member-row" key={member.sub}>
            <span className="avatar"><UserRound size={17} /></span>
            <div><strong>{member.email}</strong><small>{member.role} · Invited {new Date(member.invitedAt).toLocaleDateString()}</small><span className={member.status === "active" ? "automation-on" : "automation-off"}>{member.status}</span></div>
            {member.status === "active" && <button type="button" className="icon-button" onClick={() => void remove(member)} aria-label={"Deactivate " + member.email}><UserX size={16} /></button>}
          </article>
        )) : <p className="workspace-empty">No teammates invited yet.</p>}
      </div>
    </section>
  );
}
