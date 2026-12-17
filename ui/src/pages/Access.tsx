import { useState, type FormEvent } from "react";
import { api, currentSession, type Role } from "../api";
import { ROLE_LABELS, type PageProps } from "../App";
import { Card, messageOf, Field, Modal, Note, Pill, Required, useLive } from "../ui";

interface Rule { endpoint: string; label: string; access: Record<Role, "L" | "E" | null> }
interface User { id: string; email: string; is_active: boolean; roles: Role[] }
const ROLES: Role[] = ["admin", "catalog_manager", "analyst", "logistics", "service_account", "customer"];

function NewUser({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ email: "", password: "", role: "analyst" as Role }), [error, setError] = useState("");
  const submit = async (event: FormEvent) => { event.preventDefault(); try { await api("/v1/admin/users", { method: "POST", body: form }); onSaved(); } catch (e) { setError(messageOf(e)); } };
  return (
    <Modal title="Nouvel utilisateur" onClose={onClose}><form onSubmit={submit}>
      <Required />
      <Field label="Email" required><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required autoFocus /></Field>
      <Field label="Mot de passe" required hint="Entre 12 et 72 caractères." aside={`${form.password.length} / 12 minimum`}><input type="password" minLength={12} maxLength={72} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" required /></Field>
      <Field label="Rôle" required><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>{ROLES.filter((r) => r !== "service_account").map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select></Field>
      <Note>{error}</Note><footer><button type="button" onClick={onClose}>Annuler</button><button className="primary">Créer</button></footer>
    </form></Modal>
  );
}

export function Access(_: PageProps) {
  const [creating, setCreating] = useState(false), [problem, setProblem] = useState("");
  const users = useLive(() => api<User[]>("/v1/admin/users"), 30_000);
  const matrix = useLive(async () => (await api<{ rules: Rule[] }>("/v1/access/matrix")).rules, 600_000);
  const me = currentSession()?.email;
  const run = async (path: string, method: string, body: unknown) => { setProblem(""); try { await api(path, { method, body }); } catch (e) { setProblem(messageOf(e)); } void users.refresh(); };
  return (
    <>
      <Note>{users.error || matrix.error || problem}</Note>
      <Card title="Utilisateurs" aside={<button className="primary" onClick={() => setCreating(true)}>Nouvel utilisateur</button>}>
        <div className="scroll"><table><thead><tr><th>Email</th><th>Rôle</th><th>État</th><th /></tr></thead>
          <tbody>{users.data?.map((u) => { const fixed = u.email === me || u.roles.includes("service_account"); return <tr key={u.id}><td>{u.email}</td>
            <td>{fixed ? u.roles.map((r) => ROLE_LABELS[r]).join(", ") : <select aria-label={`Rôle de ${u.email}`} value={u.roles[0] ?? ""} onChange={(e) => run("/v1/admin/roles", "POST", { user_id: u.id, role: e.target.value })}>{ROLES.filter((r) => r !== "service_account").map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select>}</td>
            <td>{u.is_active ? <Pill tone="ok">Actif</Pill> : <Pill tone="mute">Bloqué</Pill>}</td>
            <td className="num">{!fixed && <button onClick={() => run(`/v1/admin/users/${u.id}`, "PATCH", { is_active: !u.is_active })}>{u.is_active ? "Bloquer" : "Débloquer"}</button>}</td></tr>; })}</tbody></table></div>
      </Card>
      <Card title="Droits par rôle" aside="L : lecture, E : écriture. Vérifiés par la passerelle puis par chaque service.">
        <div className="scroll"><table className="matrix"><thead><tr><th>Action</th>{ROLES.map((r) => <th key={r}>{ROLE_LABELS[r]}</th>)}</tr></thead>
          <tbody>{matrix.data?.map((r) => <tr key={r.endpoint}><td>{r.label}<small className="mono">{r.endpoint}</small></td>{ROLES.map((role) => <td key={role}>{r.access[role] ? <b className={r.access[role] === "E" ? "write" : "read"}>{r.access[role]}</b> : <span className="none" title="Refusé (403)">–</span>}</td>)}</tr>)}</tbody></table></div>
      </Card>
      {creating && <NewUser onClose={() => setCreating(false)} onSaved={() => { setCreating(false); void users.refresh(); }} />}
    </>
  );
}
