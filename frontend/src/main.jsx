import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Icon } from './icons';
import { SampleReview } from './SampleReview';
import { CharacterWizard } from './CharacterWizard';
import { defaultVariation, validVariation, VariationControls } from './VariationControls';
import { DraftLinePreview } from './DraftLinePreview';
import './styles.css';

const sections = [
  ['dashboard', 'Dashboard', 'dashboard'],
  ['profiles', 'Handwriting Profiles', 'profiles'],
  ['upload', 'Character Upload', 'upload'],
  ['editor', 'Assignment Editor', 'editor'],
  ['documents', 'Generated Documents', 'documents'],
];
const sectionInfo = Object.fromEntries(sections.map(([key, label, icon]) => [key, { label, icon }]));
const currentSection = () => sectionInfo[location.hash.slice(1)] ? location.hash.slice(1) : 'dashboard';

async function request(path, options = {}) {
  const response = await fetch('/api' + path, options);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === 'string') message = body.detail;
      else if (Array.isArray(body.detail)) message = body.detail.map(item => item.msg).join(', ');
    } catch { /* Keep the status message. */ }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

function HeroArt() {
  return <svg className="hero-art" viewBox="0 0 310 190" fill="none" aria-hidden="true">
    <g transform="rotate(-8 150 95)">
      <rect x="73" y="18" width="153" height="156" rx="8" fill="#c1d5ca" opacity=".65" transform="translate(5 6)"/>
      <rect x="73" y="18" width="153" height="156" rx="8" fill="#fbfcf6" stroke="#94ad9f" strokeWidth="1.5"/>
      <path d="M91 48h116M91 66h116M91 84h116M91 102h116M91 120h116M91 138h90" stroke="#d1ded3" strokeWidth="1.5"/>
      <path d="M94 78c11-21 15-25 17-24 3 2-7 26-3 27 4 1 12-16 16-16 4 0-4 12 0 14 4 1 8-10 12-11 4-1-1 8 2 9 4 2 8-9 12-10 4-1-1 8 2 9 4 1 9-6 14-8 4-2 3 6 7 6 6 0 9-5 17-5" stroke="#668778" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M95 96c8-8 13-13 16-12 3 2-4 12 0 13 4 1 9-8 13-8 3 0 0 6 4 7 4 1 9-8 13-8 4 0 1 6 5 6 6 0 9-5 15-5" stroke="#668778" strokeWidth="2.2" strokeLinecap="round"/>
    </g>
    <g transform="rotate(35 233 94)">
      <path d="M222 38a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v85l-9 21-9-21V38Z" fill="#55786a" stroke="#345b4c" strokeWidth="1.5"/>
      <path d="M222 46h18M222 116h18" stroke="#b7cbbd" strokeWidth="2"/>
      <path d="m222 123 9 21 9-21" fill="#c5a783" stroke="#345b4c" strokeWidth="1.5"/>
      <path d="m228 137 3 7 3-7" fill="#345b4c"/>
      <path d="M227 51v59" stroke="#8ca99a" strokeWidth="2" strokeLinecap="round"/>
    </g>
    <path d="M40 47h10m-5-5v10M260 143h12m-6-6v12" stroke="#91ad9d" strokeWidth="2" strokeLinecap="round"/>
  </svg>;
}

function Sidebar({ section, connected }) {
  return <aside className="sidebar">
    <div className="brand"><span className="brand-mark"><Icon name="pen" size={24}/></span><span>Handwriting<br/> Studio</span></div>
    <div className="nav-label">Workspace</div>
    <nav aria-label="Workspace navigation">
      {sections.map(([key, label, icon]) => <a key={key} href={'#' + key} className={'nav-item ' + (section === key ? 'active' : '')} aria-current={section === key ? 'page' : undefined}>
        <Icon name={icon} size={19}/><span>{label}</span>
      </a>)}
    </nav>
    <div className="sidebar-footer"><span className="local-icon"><Icon name="folder" size={19}/></span><div><strong>Local workspace</strong><small><i className={'dot ' + (connected ? '' : 'offline')}/>{connected ? 'Connected' : 'Disconnected'}</small></div></div>
  </aside>;
}

function Button({ children, icon, variant = 'primary', ...props }) {
  return <button className={'button ' + variant} {...props}>{icon && <Icon name={icon} size={18}/>} {children}</button>;
}

function EmptyState({ icon, title, children, action }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name={icon} size={25}/></span>
    <h3>{title}</h3><p>{children}</p>{action}</div>;
}

function Dashboard({ profiles, documents, createProfile, openProfile }) {
  const stats = [
    ['profiles', 'Handwriting profiles', profiles.length],
    ['image', 'Uploaded samples', profiles.reduce((sum, profile) => sum + profile.sample_count + profile.character_sample_count, 0)],
    ['documents', 'Generated documents', documents.length],
  ];
  return <>
    <section className="hero">
      <div className="hero-copy"><div className="eyebrow"><span className="eyebrow-line"/> Your workspace</div>
        <h2>Handwriting, organized.</h2>
        <p>Collect handwriting samples, manage profiles, and prepare assignments in your local studio.</p>
        <Button icon="plus" onClick={createProfile}>Create profile</Button>
      </div>
      <HeroArt/>
    </section>
    <section className="stats" aria-label="Workspace statistics">
      {stats.map(([icon, label, count]) => <div className="stat-card" key={label}>
        <span className="stat-icon"><Icon name={icon} size={21}/></span>
        <div className="stat-number">{count}</div><div className="stat-label">{label}</div>
      </div>)}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h2>Recent profiles</h2><p>Your latest handwriting profiles.</p></div>
        <a className="text-link" href="#profiles">View all <Icon name="arrow" size={17}/></a></div>
      {profiles.length ? <div className="profile-list">{profiles.slice(0, 4).map(profile =>
        <ProfileRow key={profile.id} profile={profile} onClick={() => openProfile(profile.id)}/>)}</div>
        : <EmptyState icon="profiles" title="No profiles yet" action={<Button variant="secondary" icon="plus" onClick={createProfile}>Create profile</Button>}>
          Create your first profile to start collecting handwriting samples.
        </EmptyState>}
    </section>
  </>;
}

function ProfileRow({ profile, onClick }) {
  return <button className="profile-row" onClick={onClick}>
    <span className="profile-avatar">{profile.name.slice(0, 1).toUpperCase()}</span>
    <span className="profile-details"><strong>{profile.name}</strong><small>{profile.description || 'Handwriting profile'}</small></span>
    <span className="count-pill">{profile.character_count} / {profile.character_total} characters</span><Icon name="arrow" size={18}/>
  </button>;
}

function Profiles({ profiles, createProfile, openProfile }) {
  return <section className="panel">
    <div className="panel-heading"><div><h2>All profiles</h2><p>Profiles group samples from the same handwriting style.</p></div>
      <Button icon="plus" onClick={createProfile}>Create profile</Button></div>
    {profiles.length ? <div className="profile-list">{profiles.map(profile =>
      <ProfileRow key={profile.id} profile={profile} onClick={() => openProfile(profile.id)}/>)}</div>
      : <EmptyState icon="profiles" title="No profiles yet">Create a profile to begin adding samples.</EmptyState>}
  </section>;
}

function LegacySamples({ selectedId, refresh }) {
  const [review, setReview] = useState(null);
  const [samples, setSamples] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const profileId = selectedId;
  useEffect(() => {
    if (!profileId) { setSamples([]); return; }
    let active = true;
    setLoading(true); setSamples([]);
    request(`/profiles/${profileId}/samples`).then(data => { if (active) setSamples(data); })
      .catch(err => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [profileId, revision]);
  async function remove(sample) {
    if (!confirm(`Delete “${sample.original_name}” from this profile?`)) return;
    setBusy(true); setError('');
    try {
      await request(`/profiles/${profileId}/samples/${sample.id}`, { method: 'DELETE' });
      setRevision(n => n + 1); await refresh();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <>
    {error && <p className="error" role="alert">{error}</p>}
    <section className="panel"><div className="panel-heading"><div><h2>Uploaded samples</h2><p>Images saved to the selected profile.</p></div></div>
      {loading ? <p className="panel-message">Loading samples…</p> : samples.length ? <div className="sample-grid">
        {samples.map(sample => <article className="sample-card" key={sample.id}>
          <a href={`/api/profiles/${profileId}/samples/${sample.id}/image`} target="_blank" rel="noreferrer">
            <img src={`/api/profiles/${profileId}/samples/${sample.id}/image`} alt={sample.original_name}/></a>
          <div><span title={sample.original_name}>{sample.original_name}<small>{sample.width} × {sample.height}</small></span>
            <button className="icon-button" aria-label={'Delete ' + sample.original_name} disabled={busy} onClick={() => remove(sample)}><Icon name="trash" size={17}/></button></div>
          {(sample.quality_warnings?.length > 0) && <p className="sample-quality">Review suggested · {sample.quality_warnings.length} warning{sample.quality_warnings.length === 1 ? '' : 's'}</p>}
          <button className="sample-review-button" onClick={() => setReview(sample)}>Review image and boxes</button>
        </article>)}</div> : <EmptyState icon="image" title="No samples uploaded">Upload an image to see it here.</EmptyState>}
    </section>
    {review && <SampleReview profileId={profileId} sample={review} request={request} close={() => setReview(null)}/>}
  </>;
}

function AssignmentEditor({ profiles, onDocumentCreated }) {
  const [draft, setDraft] = useState(() => {
    const empty = { title: '', text: '', profileId: '', variation: { ...defaultVariation } };
    try {
      const saved = JSON.parse(localStorage.getItem('handwriting-studio-draft'));
      return saved ? { ...empty, ...saved, variation: {
        seed: Number.isSafeInteger(saved.variation?.seed) ? saved.variation.seed : defaultVariation.seed,
      } } : empty;
    } catch { return empty; }
  });
  const [notice, setNotice] = useState('');
  function update(key, value) { setDraft(old => ({ ...old, [key]: value })); setNotice(''); }
  function save() {
    if (!validVariation(draft.variation)) {
      setNotice('The generation seed must be a whole number.');
      return;
    }
    try { localStorage.setItem('handwriting-studio-draft', JSON.stringify(draft)); setNotice('Draft saved in this browser.'); }
    catch { setNotice('Unable to save the draft in this browser.'); }
  }
  return <>
  <section className="panel form-panel">
    <h2>Assignment draft</h2><p className="muted">Prepare text and select a profile for your assignment.</p>
    <label className="field">Assignment title<input value={draft.title} onChange={e => update('title', e.target.value)} placeholder="Enter a title" maxLength={150}/></label>
    <label className="field">Handwriting profile<select value={draft.profileId} onChange={e => update('profileId', e.target.value)}>
      <option value="">Select a profile</option>{profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label className="field">Assignment text<textarea value={draft.text} onChange={e => update('text', e.target.value)} placeholder="Write or paste your assignment here…" rows={12}/></label>
    <VariationControls value={draft.variation} onChange={value => update('variation', value)}/>
    <div className="editor-footer"><span className="muted">{draft.text.trim() ? draft.text.trim().split(/\s+/).length : 0} words</span>
      <Button icon="check" onClick={save}>Save draft</Button></div>
    {notice && <p className="notice" role="status">{notice}</p>}
    <p className="footnote">Drafts are saved in this browser. Generate an A4 PDF from the preview below.</p>
  </section>
  <DraftLinePreview draft={draft} profiles={profiles} onDocumentCreated={onDocumentCreated}/>
  </>;
}

function Documents({ documents }) {
  return <section className="panel"><div className="panel-heading"><div><h2>Document library</h2><p>Locally stored generated PDFs.</p></div></div>
    {documents.length ? <div className="profile-list">{documents.map(doc => <a className="profile-row" key={doc.id} href={`/api/documents/${doc.id}/pdf`} target="_blank" rel="noreferrer">
      <span className="profile-avatar"><Icon name="documents"/></span><span className="profile-details"><strong>{doc.title}</strong><small>{doc.created_at}</small></span><Icon name="arrow"/>
    </a>)}</div> : <EmptyState icon="documents" title="No generated documents">Generate an A4 PDF from the Assignment Editor to add it here.</EmptyState>}
  </section>;
}

function CreateDialog({ close, onCreated }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const handler = e => { if (e.key === 'Escape' && !busy) close(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [busy, close]);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const profile = await request('/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, description }) });
      await onCreated(profile); close();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close(); }}>
    <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onSubmit={submit}>
      <h2 id="dialog-title">Create handwriting profile</h2><p className="muted">Give this collection of samples a name.</p>
      <label className="field">Profile name<input autoFocus required maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Everyday handwriting"/></label>
      <label className="field">Description <span className="optional">(optional)</span><textarea rows={3} maxLength={500} value={description} onChange={e => setDescription(e.target.value)} placeholder="Add a short description"/></label>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="dialog-actions"><Button type="button" variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
        <Button type="submit" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create profile'}</Button></div>
    </form>
  </div>;
}

function App() {
  const [section, setSection] = useState(currentSection);
  const [profiles, setProfiles] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  useEffect(() => {
    const handler = () => setSection(currentSection());
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);
  async function refresh() {
    try {
      const [, p, d] = await Promise.all([request('/health'), request('/profiles'), request('/documents')]);
      setProfiles(p); setDocuments(d); setConnected(true); setError('');
    } catch (err) { setConnected(false); setError('Cannot connect to the local backend. ' + err.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);
  function openProfile(id) { setSelectedId(id); location.hash = 'upload'; }
  async function created(profile) { await refresh(); setSelectedId(profile.id); location.hash = 'upload'; }
  const createProfile = () => setDialog(true);
  const descriptions = {
    dashboard: 'An overview of your local handwriting workspace.',
    profiles: 'Manage your handwriting collections.',
    upload: 'Build your handwriting profile one character at a time.',
    editor: 'Prepare an assignment draft for your studio.',
    documents: 'Browse your locally stored documents.',
  };
  return <div className="app-shell">
    <Sidebar section={section} connected={connected}/>
    <div className="main-shell">
      <header className="topbar"><div className="breadcrumb"><span>Workspace</span><span className="crumb-separator">/</span><strong>{sectionInfo[section].label}</strong></div>
        <span className="status-badge"><i className={'dot ' + (connected ? '' : 'offline')}/>{connected ? 'Local mode' : 'Connecting'}</span></header>
      <main>
        <div className="page-heading"><h1>{sectionInfo[section].label}</h1><p>{descriptions[section]}</p></div>
        {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={refresh}>Retry</button></div>}
        {loading ? <p className="muted">Loading workspace…</p> : <>
          {section === 'dashboard' && <Dashboard {...{profiles, documents, createProfile, openProfile}}/>}
          {section === 'profiles' && <Profiles {...{profiles, createProfile, openProfile}}/>}
          {section === 'upload' && <>
            <CharacterWizard {...{profiles, selectedId, setSelectedId, createProfile, refresh, request}}/>
            {profiles.find(p => p.id === selectedId)?.sample_count > 0 && <details className="legacy-samples">
              <summary>Existing page samples</summary>
              <LegacySamples {...{selectedId, refresh}}/>
            </details>}
          </>}
          {section === 'editor' && <AssignmentEditor profiles={profiles}
            onDocumentCreated={document => setDocuments(old => [document, ...old])}/>}
          {section === 'documents' && <Documents documents={documents}/>}
        </>}
      </main>
    </div>
    {dialog && <CreateDialog close={() => setDialog(false)} onCreated={created}/>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App/>);
