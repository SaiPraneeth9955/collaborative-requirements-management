'use client';
import { useEffect, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';

const Editor = dynamic(() => import('./editor'), { ssr: false, loading: () => <p role="status">Loading editor…</p> });
const primaryOrigin = process.env.NEXT_PUBLIC_CRM_API ?? 'http://localhost:27481';
const secondaryOrigin = process.env.NEXT_PUBLIC_CRM_SECONDARY_API;
export function gatewayOrigin() {
  if (!secondaryOrigin || typeof window === 'undefined') return primaryOrigin;
  const choice = new URLSearchParams(location.search).get('gateway');
  if (choice === 'b' || choice === 'a') sessionStorage.setItem('crm:gateway', choice);
  return sessionStorage.getItem('crm:gateway') === 'b' ? secondaryOrigin : primaryOrigin;
}
type User = { key: string; name: string; email: string };
type Workspace = { key: string; name: string };
type Project = { key: string; name: string };
type Doc = { key: string; title: string; sequence: number };
type Selection = { tenant: string; project: string; document: string; title: string };
class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function api<T>(path: string, csrf?: string, body?: unknown, method?: string): Promise<T> {
  const response = await fetch(`${gatewayOrigin()}/v1${path}`, { credentials: 'include', cache: 'no-store', method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new ApiError(response.status, data.error ?? `Request failed (${response.status})`); }
  return response.status === 204 ? undefined as T : response.json();
}

const cached = 'crm:active-session';
function localSelection(user: string) {
  try { return JSON.parse(localStorage.getItem(`crm:selection:${user}`) ?? 'null') as Selection | null; } catch { return null; }
}

export default function WorkspacePage() {
  const [user, setUser] = useState<User | null>(null);
  const [csrf, setCsrf] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [register, setRegister] = useState(false);
  const [organizations, setOrganizations] = useState<Workspace[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [tenant, setTenant] = useState('');
  const [project, setProject] = useState('');
  const [showLibrary, setShowLibrary] = useState(true);
  const [creation, setCreation] = useState<'workspace' | 'project' | 'document' | null>(null);
  const [search, setSearch] = useState('');

  function restore(account: User) {
    localStorage.setItem(cached, JSON.stringify(account));
    setUser(account);
    const saved = localSelection(account.key);
    if (saved) { setTenant(saved.tenant); setProject(saved.project); setSelection(saved); setShowLibrary(false); }
  }
  useEffect(() => {
    void navigator.serviceWorker?.register('/sw.js');
    const refresh = () => api<{ user: User; csrf: string }>('/session').then(result => { restore(result.user); setCsrf(result.csrf); }).catch(reason => {
      if (!(reason instanceof ApiError) || reason.status >= 500) { const stored = localStorage.getItem(cached); if (stored) restore(JSON.parse(stored)); }
      else { localStorage.removeItem(cached); setUser(null); setSelection(null); }
    }).finally(() => setReady(true));
    void refresh(); window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, []);
  useEffect(() => {
    if (!user || csrf) return;
    const timer = setInterval(() => {
      void api<{ user: User; csrf: string }>('/session').then(result => { if (result.user.key === user.key) setCsrf(result.csrf); else { restore(result.user); setCsrf(result.csrf); } }).catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [user, csrf]);
  useEffect(() => {
    if (!user || !csrf) return;
    void api<{ organizations: Workspace[] }>('/workspaces').then(result => { setOrganizations(result.organizations); setTenant(current => current || result.organizations[0]?.key || ''); }).catch(e => setError(e.message));
  }, [user, csrf]);
  useEffect(() => {
    if (!tenant || !csrf) return;
    void api<Project[]>(`/workspaces/${tenant}/projects`).then(result => { setProjects(result); setProject(current => result.some(item => item.key === current) ? current : result[0]?.key ?? ''); }).catch(e => setError(e.message));
  }, [tenant, csrf]);
  async function loadDocuments() {
    if (!project || !tenant || !csrf) return;
    const result = await api<{ items: Doc[] }>(`/workspaces/${tenant}/projects/${project}/documents?search=${encodeURIComponent(search)}`);
    setDocuments(result.items);
  }
  useEffect(() => { void loadDocuments().catch(e => setError(e.message)); }, [tenant, project, csrf, search]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (register) await api('/register', undefined, values);
      const result = await api<{ user: User; csrf: string }>('/login', undefined, { email: values.email, password: values.password });
      restore(result.user); setCsrf(result.csrf);
    } catch (e) { setError((e as Error).message); }
  }
  async function signOut() {
    try {
      await api('/logout', csrf, {});
      setUser(null); setSelection(null); setCsrf(''); setShowLibrary(true);
      localStorage.removeItem(cached);
      for (const key of Object.keys(localStorage)) if (key.startsWith('crm:')) localStorage.removeItem(key);
      if (indexedDB.databases) for (const database of await indexedDB.databases()) if (database.name?.startsWith('crm:')) indexedDB.deleteDatabase(database.name);
    } catch (e) { setError((e as Error).message); }
  }
  function openDocument(doc: Doc) {
    if (!user) return;
    const value = { tenant, project, document: doc.key, title: doc.title };
    setSelection(value); localStorage.setItem(`crm:selection:${user.key}`, JSON.stringify(value)); setShowLibrary(false);
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (creation === 'workspace') {
        const result = await api<{ tenant: string; project: string }>('/workspaces', csrf, data);
        setOrganizations(await api<{ organizations: Workspace[] }>('/workspaces').then(r => r.organizations)); setTenant(result.tenant); setProject(result.project);
      } else if (creation === 'project') {
        const result = await api<{ key: string }>(`/workspaces/${tenant}/projects`, csrf, data);
        setProjects(await api<Project[]>(`/workspaces/${tenant}/projects`)); setProject(result.key);
      } else if (creation === 'document') {
        const result = await api<{ key: string }>(`/workspaces/${tenant}/projects/${project}/documents`, csrf, data);
        await loadDocuments(); openDocument({ key: result.key, title: String(data.title), sequence: 0 });
      }
      setCreation(null);
    } catch (e) { setError((e as Error).message); }
  }

  if (!ready) return <div className="loading" role="status">Opening your workspace…</div>;
  if (!user) return <div className="signin"><div className="signin-intro"><span className="eyebrow">ENGINEERING SPECIFICATIONS</span><h1>Requirements<br/>Management</h1><p>Author specifications together. Review an exact revision. Publish an approved baseline.</p><div className="rule"/><p className="muted">Collaborative workspace · Revision control</p></div><form onSubmit={signIn} className="signin-form"><h2>{register ? 'Create an account' : 'Sign in to your workspace'}</h2>{register && <label>Name<input name="name" required /></label>}<label>Email<input type="email" name="email" required autoComplete="email" /></label><label>Password<input type="password" name="password" minLength={12} required autoComplete={register ? 'new-password' : 'current-password'} /></label>{error && <p role="alert" className="error">{error}</p>}<button className="primary">{register ? 'Create account' : 'Sign in'}</button><button type="button" className="text-button" onClick={() => { setRegister(!register); setError(''); }}>{register ? 'Already registered? Sign in' : 'Create an account'}</button></form></div>;

  return <><header className="topbar"><button className="wordmark" onClick={() => setShowLibrary(true)}>Requirements <span>Management</span></button><span className="header-divider"/><span className="crumb">{selection && !showLibrary ? selection.title : 'Project library'}</span><div className="account"><span className="avatar">{user.name.slice(0, 2).toUpperCase()}</span><a className="account-link" href="/account">{user.name}</a><button onClick={signOut} className="text-button">Sign out</button></div></header>{error && <div role="alert" className="notice error">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
    {showLibrary || !selection ? <section className="library"><div className="library-heading"><div><span className="eyebrow">SPECIFICATION LIBRARY</span><h1>Projects & documents</h1></div><button className="primary" onClick={() => setCreation('workspace')}>New workspace</button></div>
      <div className="library-filters"><label>Workspace<select value={tenant} onChange={e => { setTenant(e.target.value); setProject(''); }}><option value="">Select workspace</option>{organizations.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}</select></label><label>Project<select value={project} onChange={e => setProject(e.target.value)}><option value="">Select project</option>{projects.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}</select></label><button disabled={!tenant} onClick={() => setCreation('project')}>New project</button></div>
      <div className="list-heading"><h2>Requirements documents</h2><input placeholder="Search documents" aria-label="Search documents" value={search} onChange={e => setSearch(e.target.value)} /><button className="primary" disabled={!project} onClick={() => setCreation('document')}>New document</button></div>
      <div className="document-list">{documents.length ? documents.map(item => <button key={item.key} onClick={() => openDocument(item)} className="document-row"><span className="file-icon">≡</span><strong>{item.title}</strong><span className="muted">{item.sequence} committed updates</span><span aria-hidden>→</span></button>) : <p className="empty">{project ? 'Create a document to start specifying requirements.' : 'Create or select a workspace and project.'}</p>}</div></section> : <Editor key={`${user.key}:${selection.document}`} user={user.key} csrf={csrf} selection={selection} back={() => setShowLibrary(true)} />}
    {creation && <div className="modal-backdrop"><form className="modal" onSubmit={create} role="dialog" aria-modal="true" aria-label={`New ${creation}`}><h2>New {creation}</h2><label>{creation === 'document' ? 'Document title' : 'Name'}<input required name={creation === 'document' ? 'title' : 'name'} autoFocus /></label>{creation === 'workspace' && <label>First project<input required name="project" /></label>}<div className="actions"><button type="button" onClick={() => setCreation(null)}>Cancel</button><button className="primary">Create</button></div></form></div>}</>;
}

