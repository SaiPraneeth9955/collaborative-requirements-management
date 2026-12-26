'use client';
import { Profiler, useEffect, useRef, useState, type ProfilerOnRenderCallback } from 'react';
import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { blockKinds, canonicalContent, compareRevisions, insertBlock, priorities, type Block, type Content } from '../shared/document';
import { encodeFrame, frame } from '../shared/protocol';
import { api, gatewayOrigin } from './workspace';

type Selection = { tenant: string; document: string; title: string };
type Pending = { id: string; data: string };
type Review = { key: string; version: number; status: string; snapshot: string; hash: string };
type Snapshot = { key: string; sequence: number; hash: string; content: Content };
const empty: Content = { version: 1, blocks: [] };
const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
const decode = (data: string) => Uint8Array.from(atob(data), char => char.charCodeAt(0));
type RenderSample = { id: string; phase: string; actualDuration: number; baseDuration: number; startTime: number; commitTime: number };
const recordRender: ProfilerOnRenderCallback = (id, phase, actualDuration, baseDuration, startTime, commitTime) => {
  if (sessionStorage.getItem('crm:profile') !== '1') return;
  const target = window as Window & { crmRenderSamples?: RenderSample[] };
  const samples = target.crmRenderSamples ??= [];
  if (samples.length < 2000) samples.push({ id, phase, actualDuration, baseDuration, startTime, commitTime });
};

function replaceText(text: Y.Text, value: string) {
  const previous = text.toString();
  let start = 0;
  while (start < previous.length && start < value.length && previous[start] === value[start]) start++;
  let end = 0;
  while (end < previous.length - start && end < value.length - start && previous[previous.length - end - 1] === value[value.length - end - 1]) end++;
  text.delete(start, previous.length - start - end);
  text.insert(start, value.slice(start, value.length - end));
}

export default function Editor({ user, csrf, selection, back }: { user: string; csrf: string; selection: Selection; back: () => void }) {
  const [content, setContent] = useState<Content>(empty);
  const [status, setStatus] = useState('Opening local draft');
  const [participants, setParticipants] = useState<{ user: string; name?: string; block: string | null }[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [comments, setComments] = useState<{ key: string; block: string; body: string; author: string; resolved: boolean; orphaned: boolean }[]>([]);
  const [commentBlock, setCommentBlock] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [compareAgainst, setCompareAgainst] = useState<Snapshot | null>(null);
  const [selectedReview, setSelectedReview] = useState<Review | null>(null);
  const [view, setView] = useState<'draft' | 'review' | 'access'>('draft');
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [members, setMembers] = useState<{ user: string; name: string; email: string; role: string; revision: number }[]>([]);
  const [audit, setAudit] = useState<{ _id: string; actor: string; action: string; createdAt: string }[]>([]);
  const ref = useRef<Y.Doc | null>(null);
  const undo = useRef<Y.UndoManager | null>(null);
  const ws = useRef<WebSocket | null>(null);
  const pending = useRef<Pending[]>([]);
  const [ready, setReady] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const storageKey = `crm:${user}:${selection.tenant}:${selection.document}`;
  const endpoint = `/workspaces/${selection.tenant}/documents/${selection.document}`;
  const canEdit = capabilities.includes('edit') && !revoked;

  useEffect(() => {
    let disposed = false, synchronized = false, accessDenied = false, checkingNetwork = false, retry: ReturnType<typeof setTimeout> | undefined;
    const doc = new Y.Doc(); ref.current = doc;
    const blocks = doc.getMap('blocks');
    const manager = new Y.UndoManager(blocks, { trackedOrigins: new Set(['local']) }); undo.current = manager;
    const persistence = new IndexeddbPersistence(storageKey, doc);
    try { pending.current = JSON.parse(localStorage.getItem(`${storageKey}:pending`) ?? '[]') as Pending[]; } catch { pending.current = []; }
    function persistQueue() {
      try { localStorage.setItem(`${storageKey}:pending`, JSON.stringify(pending.current)); return true; }
      catch { setError('Update queue storage is full. Keep this page open and reconnect to preserve work.'); return false; }
    }
    function sendUpdate(update: Pending) {
      if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(encodeFrame(frame.update, decode(update.data), update.id));
    }
    function queue(bytes: Uint8Array) {
      const item = { id: crypto.randomUUID(), data: encode(bytes) };
      pending.current.push(item); persistQueue();
      if (synchronized) sendUpdate(item);
      setStatus(synchronized ? 'Pending durable acknowledgement' : 'Local edits · awaiting connection');
    }
    const refresh = () => { try { setContent(canonicalContent(doc)); } catch { setError('Local content failed schema validation'); } };
    doc.on('update', (bytes, origin) => { refresh(); if (origin === 'local' || origin === manager) queue(bytes); });
    async function connect() {
      if (disposed || accessDenied || checkingNetwork || ws.current?.readyState === WebSocket.OPEN || ws.current?.readyState === WebSocket.CONNECTING) return;
      checkingNetwork = true;
      try {
        // Browser online events can be missed and some offline emulators allow
        // WebSocket upgrades even while HTTP requests are disconnected.
        const response = await fetch(`${gatewayOrigin()}/health`, { cache: 'no-store', signal: AbortSignal.timeout(2000) });
        if (!response.ok) return;
      } catch { if (!disposed && !accessDenied) setStatus('Offline · local draft retained'); return; }
      finally { checkingNetwork = false; }
      if (disposed || accessDenied || ws.current?.readyState === WebSocket.OPEN || ws.current?.readyState === WebSocket.CONNECTING) return;
      synchronized = false;
      setStatus('Connecting');
      const socket = new WebSocket(`${gatewayOrigin().replace(/^http/, 'ws')}/v1/collaboration`); ws.current = socket; socket.binaryType = 'arraybuffer';
      socket.onopen = () => socket.send(JSON.stringify({ version: 1, type: 'subscribe', tenant: selection.tenant, document: selection.document }));
      socket.onmessage = event => {
        if (disposed) return;
        if (typeof event.data === 'string') {
          const message = JSON.parse(event.data);
          if (message.type === 'subscribed') socket.send(encodeFrame(frame.vector, Y.encodeStateVector(doc)));
          if (message.type === 'ack') { pending.current = pending.current.filter(item => item.id !== message.id); persistQueue(); setStatus(pending.current.length ? 'Pending durable acknowledgement' : `Durably saved · #${message.sequence}`); }
          if (message.type === 'presence') setParticipants(message.participants);
          if (message.type === 'error') { setError(message.message); setStatus('Synchronization rejected'); if (message.status === 401 || message.status === 403) { accessDenied = true; setRevoked(true); } }
          return;
        }
        const bytes = new Uint8Array(event.data);
        if (bytes[0] === frame.state) { Y.applyUpdate(doc, bytes.slice(1), 'remote'); return; }
        if (bytes[0] === frame.vector && !synchronized) {
          synchronized = true;
          if (pending.current.length) { for (const item of pending.current) sendUpdate(item); setStatus('Pending durable acknowledgement'); }
          else {
            const diff = Y.encodeStateAsUpdate(doc, bytes.slice(1));
            if (diff.length > 2) queue(diff); else setStatus('Durably synchronized');
          }
        }
      };
      socket.onclose = event => {
        synchronized = false; setParticipants([]);
        if (disposed) return;
        if (event.code === 1008) { accessDenied = true; setRevoked(true); setStatus('Access revoked'); return; }
        setStatus(navigator.onLine ? 'Reconnecting' : 'Offline · local draft retained');
        if (navigator.onLine) retry = setTimeout(connect, 1500);
      };
      socket.onerror = () => setStatus('Connection unavailable');
    }
    const offline = () => { synchronized = false; ws.current?.close(); setStatus('Offline · local draft retained'); };
    void persistence.whenSynced.then(() => { if (!disposed) { refresh(); setReady(true); if (navigator.onLine) connect(); else offline(); } });
    window.addEventListener('online', connect); window.addEventListener('offline', offline);
    const retryTimer = setInterval(() => { if (ref.current === doc) connect(); }, 3000);
    return () => { disposed = true; clearTimeout(retry); clearInterval(retryTimer); window.removeEventListener('online', connect); window.removeEventListener('offline', offline); ws.current?.close(); manager.destroy(); void persistence.destroy(); doc.destroy(); };
  }, [storageKey, selection.tenant, selection.document]);

  useEffect(() => {
    try { setCapabilities(JSON.parse(localStorage.getItem(`${storageKey}:capabilities`) ?? '[]')); } catch { setCapabilities([]); }
    if (!csrf) return;
    const refresh = () => api<{ capabilities: string[] }>(`${endpoint}/access`).then(value => { setCapabilities(value.capabilities); localStorage.setItem(`${storageKey}:capabilities`, JSON.stringify(value.capabilities)); }).catch(() => {});
    void refresh(); const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [csrf, storageKey, endpoint]);

  function mutate(work: (doc: Y.Doc) => void) { if (!ref.current || !canEdit || !ready) return; const doc = ref.current; doc.transact(() => work(doc), 'local'); }
  function patch(block: Block, field: 'title' | 'content' | 'kind' | 'priority', value: string) {
    mutate(doc => { const map = doc.getMap<Y.Map<unknown>>('blocks').get(block.id); if (!map) return; if (field === 'title' || field === 'content') replaceText(map.get(field) as Y.Text, value); else map.set(field, value); });
  }
  function add() {
    const id = crypto.randomUUID(); mutate(doc => insertBlock(doc, { id, title: '', content: '', kind: 'functional', priority: 'normal', rank: (content.blocks.at(-1)?.rank ?? 0) + 100 })); setActive(id);
  }
  function focus(id: string) { setActive(id); if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ version: 1, type: 'presence', block: id })); }
  function move(block: Block, direction: -1 | 1) {
    const index = content.blocks.findIndex(item => item.id === block.id); const neighbor = content.blocks[index + direction];
    if (!neighbor) return;
    mutate(doc => { const root = doc.getMap<Y.Map<unknown>>('blocks'); root.get(block.id)?.set('rank', neighbor.rank); root.get(neighbor.id)?.set('rank', block.rank); });
  }
  async function refreshComments() { setComments(await api<typeof comments>(`${endpoint}/comments`)); }
  async function refreshAccess() { try { setAudit(await api<typeof audit>(`${endpoint}/audit`)); if (capabilities.includes('manage')) setMembers(await api<typeof members>(`${endpoint}/members`)); } catch (e) { setError((e as Error).message); } }
  useEffect(() => { if (view === 'access' && csrf) void refreshAccess(); }, [view, csrf, capabilities.join(',')]);
  async function grant(event: React.FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; try { await api(`${endpoint}/members`, csrf, Object.fromEntries(new FormData(form))); form.reset(); await refreshAccess(); } catch (e) { setError((e as Error).message); } }
  async function changeMember(member: string, role: string) { try { await api(`${endpoint}/members/${member}`, csrf, { role }, 'PATCH'); await refreshAccess(); } catch (e) { setError((e as Error).message); } }
  async function postComment() { try { await api(`${endpoint}/comments`, csrf, { block: commentBlock, body: commentText }); setCommentText(''); setCommentBlock(null); await refreshComments(); } catch (e) { setError((e as Error).message); } }
  async function toggleComment(key: string, resolved: boolean) { try { await api(`${endpoint}/comments/${key}`, csrf, { resolved }, 'PATCH'); await refreshComments(); } catch (e) { setError((e as Error).message); } }
  async function refreshReviews() { const items = await api<Review[]>(`${endpoint}/reviews`); setReviews(items); return items; }
  useEffect(() => { if (csrf) { void refreshReviews().then(items => { const key = new URLSearchParams(location.search).get('review'); const selected = items.find(item => item.key === key); if (selected) void selectReview(selected); }).catch(e => setError(e.message)); void refreshComments().catch(e => setError(e.message)); } }, [csrf]);
  async function reviewAction(action: 'create' | 'approve' | 'changes-requested' | 'publish') {
    try {
      if (action === 'create') { const created = await api<Review>(`${endpoint}/reviews`, csrf, {}); await selectReview(created); }
      else if (selectedReview) {
        const base = `${endpoint}/reviews/${selectedReview.key}`; const identity = { snapshot: selectedReview.snapshot, hash: selectedReview.hash };
        const result = action === 'publish' ? await api(`${base}/publish`, csrf, identity) : await api<Review>(`${base}/decision`, csrf, { ...identity, decision: action, reason: '' });
        if (action !== 'publish') setSelectedReview(result as Review); else setSelectedReview({ ...selectedReview, status: 'published' });
      }
      await refreshReviews(); setError('');
    } catch (e) { setError((e as Error).message); }
  }
  async function selectReview(review: Review) { try { const data = await api<Snapshot>(`${endpoint}/snapshots/${review.snapshot}`); setSnapshot(data); setSelectedReview(review); setCompareAgainst(null); setView('review'); history.replaceState(null, '', `/?review=${review.key}`); } catch (e) { setError((e as Error).message); } }
  async function compareWith(id: string) { try { setCompareAgainst(id ? await api<Snapshot>(`${endpoint}/snapshots/${id}`) : null); } catch (e) { setError((e as Error).message); } }
  const comparison = snapshot ? compareRevisions(snapshot.content, compareAgainst?.content ?? content) : null;

  return <Profiler id="requirements-editor" onRender={recordRender}><section className="workspace"><div className="document-header"><div><button className="text-button back" onClick={() => { history.replaceState(null, '', '/'); back(); }}>← Documents</button><span className="eyebrow">REQUIREMENTS SPECIFICATION</span><h1>{selection.title}</h1><div className="document-meta"><span className="status" role="status"><span className={`dot ${revoked ? 'denied' : status.startsWith('Durably') ? 'good' : 'pending'}`}/>{status}</span><span>{content.blocks.length} requirements</span></div></div><div className="collaborators" title="Participants connected to this gateway">{participants.map((person, i) => <span key={`${person.user}-${i}`} className="avatar" title={person.name ?? person.user}> {person.user === user ? 'You' : (person.name ?? person.user).split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase()}</span>)}<span className="muted">{participants.length} connected</span></div></div>
    <div className="modebar"><div className="modes"><button aria-pressed={view === 'draft'} onClick={() => { setView('draft'); history.replaceState(null, '', '/'); }}>Working draft</button><button aria-pressed={view === 'review'} onClick={() => { setView('review'); void refreshReviews().catch(e => setError(e.message)); }}>Review revisions <span>{reviews.length}</span></button><button aria-pressed={view === 'access'} onClick={() => { setView('access'); history.replaceState(null, '', '/'); void refreshAccess(); }}>Access &amp; history</button></div><button className="primary" disabled={!csrf || !capabilities.includes('review') || !status.startsWith('Durably')} onClick={() => reviewAction('create')}>Freeze review revision</button></div>
    {error && <div role="alert" className="notice error">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
    {view === 'draft' ? <div className="editing-layout"><nav className="outline" aria-label="Requirements outline"><h2>Document outline</h2>{content.blocks.map((block, index) => <button key={block.id} className={active === block.id ? 'active' : ''} onClick={() => { focus(block.id); document.getElementById(block.id)?.scrollIntoView({ block: 'nearest' }); }}><span className="mono">{String(index + 1).padStart(2, '0')}</span>{block.title || 'Untitled requirement'}</button>)}<button className="text-button" onClick={add} disabled={!ready || !canEdit}>+ Add requirement</button></nav><div className="document-body"><div className="editor-tools"><span className="muted">Structured requirements</span><button onClick={() => undo.current?.undo()} disabled={!canEdit}>Undo</button><button onClick={() => undo.current?.redo()} disabled={!canEdit}>Redo</button><button className="primary" onClick={add} disabled={!ready || !canEdit}>+ Requirement</button></div>{!content.blocks.length && <div className="empty"><h2>Start the specification</h2><p>Add a requirement, objective, constraint or acceptance criterion.</p></div>}{content.blocks.map((block, index) => <article id={block.id} key={block.id} className={`requirement ${active === block.id ? 'selected' : ''}`} onFocus={() => focus(block.id)}><div className="requirement-top"><span className="mono">REQ-{block.id.slice(0, 8).toUpperCase()}</span><select aria-label="Requirement type" disabled={!canEdit} value={block.kind} onChange={e => patch(block, 'kind', e.target.value)}>{blockKinds.map(kind => <option key={kind}>{kind}</option>)}</select><select aria-label="Priority" disabled={!canEdit} value={block.priority} onChange={e => patch(block, 'priority', e.target.value)}>{priorities.map(priority => <option key={priority}>{priority}</option>)}</select><div className="row-actions"><button aria-label="Move requirement up" disabled={!canEdit || index === 0} onClick={() => move(block, -1)}>↑</button><button aria-label="Move requirement down" disabled={!canEdit || index === content.blocks.length - 1} onClick={() => move(block, 1)}>↓</button><button aria-label="Delete requirement" disabled={!canEdit} onClick={() => mutate(doc => doc.getMap('blocks').delete(block.id))}>×</button></div></div><textarea rows={1} className="requirement-title" aria-label="Requirement title" placeholder="Requirement title" maxLength={240} readOnly={!canEdit} value={block.title} onChange={e => patch(block, 'title', e.target.value)} /><textarea aria-label="Requirement content" placeholder="Describe expected behavior and verifiable criteria…" maxLength={40000} readOnly={!canEdit} value={block.content} onChange={e => patch(block, 'content', e.target.value)} />{participants.some(person => person.block === block.id && person.user !== user) && <p className="remote-presence">Another collaborator is working here</p>}<div className="feedback"><button className="text-button" disabled={!csrf || revoked || !capabilities.includes('comment')} onClick={() => { setCommentBlock(commentBlock === block.id ? null : block.id); void refreshComments().catch(e => setError(e.message)); }}>Feedback ({comments.filter(item => item.block === block.id && !item.resolved && !item.orphaned).length} open)</button>{comments.filter(item => item.block === block.id && !item.orphaned).map(item => <div className="comment" key={item.key}><p>{item.body}</p><span className="muted">{item.author === user ? "You" : item.author.slice(0, 8)} · {item.resolved ? "Resolved" : "Open"}</span><button onClick={() => toggleComment(item.key, !item.resolved)} disabled={!csrf || revoked || !capabilities.includes('comment')}>{item.resolved ? "Reopen" : "Resolve"}</button></div>)}{commentBlock === block.id && <div className="comment-form"><label>Anchored feedback<textarea value={commentText} onChange={e => setCommentText(e.target.value)} maxLength={4000}/></label><button className="primary" disabled={!commentText.trim()} onClick={postComment}>Post comment</button></div>}</div></article>)}{comments.filter(item => item.orphaned || !content.blocks.some(block => block.id === item.block)).map(item => <aside className="notice" key={item.key}><span>Deleted requirement anchor · {item.body}</span><button onClick={() => toggleComment(item.key, !item.resolved)}>{item.resolved ? "Reopen" : "Resolve"}</button></aside>)}</div></div> : view === 'access' ? <section className="access-page"><div><span className="eyebrow">PROJECT ACCESS</span><h2>Collaborator permissions</h2><p>Your capabilities: {capabilities.join(', ') || 'Unavailable'}.</p>{capabilities.includes('manage') && <><form onSubmit={grant} className="member-grant"><label>Registered collaborator email<input name="email" type="email" required /></label><label>Role<select name="role"><option>reader</option><option>editor</option><option>reviewer</option><option>owner</option></select></label><button className="primary" disabled={!csrf}>Grant access</button></form><div className="member-table">{members.map(member => <div className="member-row" key={member.user}><span><strong>{member.name}</strong><small>{member.email}</small></span><label className="member-role">Role<select value={member.role} disabled={member.user === user || !csrf} onChange={e => changeMember(member.user, e.target.value)}><option>reader</option><option>editor</option><option>reviewer</option><option>owner</option><option>revoked</option></select></label><span className="muted">ACL revision {member.revision}</span></div>)}</div></>}</div><div><span className="eyebrow">AUTHORITATIVE RECORDS</span><h2>Audit history</h2>{audit.length ? audit.map(record => <div key={record._id} className="audit-row"><strong>{record.action}</strong><span className="muted">{record.actor === user ? 'You' : record.actor.slice(0,8)} · {new Date(record.createdAt).toLocaleString()}</span></div>) : <p className="muted">No recorded review or access actions yet.</p>}</div></section> : <div className="review-layout"><aside className="revision-index"><h2>Frozen revisions</h2>{reviews.map(review => <button className={selectedReview?.key === review.key ? 'active' : ''} key={review.key} onClick={() => selectReview(review)}><strong>Revision {review.version}</strong><span>{review.status}</span></button>)}{!reviews.length && <p>No review revisions yet.</p>}</aside><div className="review-document">{snapshot && selectedReview ? <><div className="review-summary"><div><span className="eyebrow">IMMUTABLE SNAPSHOT</span><h2>Revision {selectedReview.version}</h2><p>{selectedReview.status} · Update #{snapshot.sequence}</p><code>{snapshot.hash}</code></div><div className="actions"><button disabled={selectedReview.status !== 'in-review' || !capabilities.includes('approve')} onClick={() => reviewAction('changes-requested')}>Request changes</button><button disabled={selectedReview.status !== 'in-review' || !capabilities.includes('approve')} onClick={() => reviewAction('approve')}>Approve</button><button className="primary" disabled={selectedReview.status !== 'approved' || !capabilities.includes('publish')} onClick={() => reviewAction('publish')}>Publish baseline</button></div></div><div className="comparison"><label>Compare revision {selectedReview.version} with<select value={compareAgainst?.key ?? ''} onChange={e => compareWith(e.target.value)}><option value="">Working draft</option>{reviews.filter(item => item.snapshot !== snapshot.key).map(item => <option key={item.key} value={item.snapshot}>Revision {item.version}</option>)}</select></label><span>{comparison?.added.length} added</span><span>{comparison?.modified.length} modified</span><span>{comparison?.removed.length} removed</span></div>{comparison?.modified.map(change => <details key={change.id} className="change-detail"><summary>{change.after.title || change.before.title || 'Requirement'} · {change.fields.join(', ')}</summary>{change.fields.map(field => <div className="change-columns" key={field}><div><strong>Previous {field}</strong><p>{String(change.before[field])}</p></div><div><strong>Compared {field}</strong><p>{String(change.after[field])}</p></div></div>)}</details>)}{comparison?.added.map(block => <p className="change-detail" key={block.id}>Added · {block.title || block.id}</p>)}{comparison?.removed.map(block => <p className="change-detail" key={block.id}>Removed · {block.title || block.id}</p>)}{snapshot.content.blocks.map(block => <article className="review-block" key={block.id}><span className="mono">REQ-{block.id.slice(0, 8).toUpperCase()} · {block.kind} · {block.priority}</span><h3>{block.title || 'Untitled requirement'}</h3><p>{block.content}</p></article>)}</> : <div className="empty"><h2>Select a review revision</h2><p>Compare and approve the frozen requirements, independent of draft changes.</p></div>}</div></div>}
  </section></Profiler>;
}







