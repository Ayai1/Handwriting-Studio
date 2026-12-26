import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { TemplateImport } from './TemplateImport';

const edges = ['left', 'top', 'right', 'bottom'];
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const fullCrop = (width, height) => ({ left: 0, top: 0, right: width, bottom: height });
const sampleUrl = (profile, sample, type) => `/api/profiles/${profile}/characters/${sample.id}/${type}?v=${encodeURIComponent(type === 'processed' ? sample.processed_path : sample.original_path)}`;

function CropCanvas({ src, dimensions, crop, setCrop, onLoad }) {
  const overlay = useRef(null);
  const drag = useRef(null);
  const [tool, setTool] = useState('draw');
  const { width, height } = dimensions;
  function point(event) {
    const rect = overlay.current.getBoundingClientRect();
    return { x: clamp(Math.round((event.clientX - rect.left) * width / rect.width), 0, width),
      y: clamp(Math.round((event.clientY - rect.top) * height / rect.height), 0, height) };
  }
  function start(event, mode) {
    if (event.button !== 0) return;
    event.stopPropagation();
    drag.current = { mode, point: point(event), crop: { ...crop } };
    overlay.current.setPointerCapture(event.pointerId);
  }
  function move(event) {
    const d = drag.current;
    if (!d) return;
    const p = point(event);
    if (d.mode === 'draw') {
      const next = { left: Math.min(p.x, d.point.x), top: Math.min(p.y, d.point.y),
        right: Math.max(p.x, d.point.x), bottom: Math.max(p.y, d.point.y) };
      if (next.right > next.left && next.bottom > next.top) setCrop(next);
    } else if (d.mode === 'move') {
      const dx = clamp(p.x - d.point.x, -d.crop.left, width - d.crop.right);
      const dy = clamp(p.y - d.point.y, -d.crop.top, height - d.crop.bottom);
      setCrop({ left: d.crop.left + dx, right: d.crop.right + dx, top: d.crop.top + dy, bottom: d.crop.bottom + dy });
    } else {
      setCrop({ ...d.crop, right: clamp(p.x, d.crop.left + 1, width), bottom: clamp(p.y, d.crop.top + 1, height) });
    }
  }
  const handle = Math.max(width, height) / 65;
  return <>
    <div className="review-tabs">{['draw', 'move'].map(mode => <button key={mode}
      className={'button ' + (tool === mode ? 'primary' : 'secondary')} aria-pressed={tool === mode}
      onClick={() => setTool(mode)}>{mode === 'draw' ? 'Draw crop' : 'Move crop'}</button>)}</div>
    <div className="crop-stage">
    <div className="crop-image" style={{ width: `min(100%, ${45 * width / height}vh)` }}>
      <img src={src} alt="Original photo to crop" onLoad={onLoad}/>
      {crop && <svg ref={overlay} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
        onPointerDown={e => start(e, 'draw')} onPointerMove={move}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <path d={`M0 0H${width}V${height}H0Z M${crop.left} ${crop.top}H${crop.right}V${crop.bottom}H${crop.left}Z`}
          fill="rgba(25,35,28,.35)" fillRule="evenodd" pointerEvents="none"/>
        <rect x={crop.left} y={crop.top} width={crop.right - crop.left} height={crop.bottom - crop.top}
          className="crop-outline" vectorEffect="non-scaling-stroke" onPointerDown={e => start(e, tool)}/>
        <rect x={crop.right - handle / 2} y={crop.bottom - handle / 2} width={handle} height={handle}
          className="resize-handle" onPointerDown={e => start(e, 'resize')}/>
      </svg>}
    </div>
    </div>
  </>;
}

function CropDialog({ profileId, character, sample, request, close, saved }) {
  const [file, setFile] = useState(null);
  const [previewFile, setPreviewFile] = useState(null);
  const [dimensions, setDimensions] = useState(sample ? { width: sample.image_width, height: sample.image_height } : null);
  const [crop, setCrop] = useState(sample?.crop || null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const src = file ? (previewFile?.file === file ? previewFile.url : '') : sample ? sampleUrl(profileId, sample, 'original') : '';
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreviewFile({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  function choose(event) {
    const next = event.target.files?.[0];
    event.target.value = '';
    if (!next) return;
    if (!/\.(jpe?g|png)$/i.test(next.name) || next.size > 10 * 1024 * 1024) {
      setError('Choose a JPG, JPEG or PNG image up to 10 MB.'); return;
    }
    setError(''); setDimensions(null); setCrop(null); setFile(next);
  }
  function loaded(event) {
    if (!file) return;
    const width = event.currentTarget.naturalWidth, height = event.currentTarget.naturalHeight;
    setDimensions({ width, height }); setCrop(fullCrop(width, height));
  }
  function changeEdge(key, value) {
    if (value === '') return;
    const limits = { left: [0, crop.right - 1], top: [0, crop.bottom - 1],
      right: [crop.left + 1, dimensions.width], bottom: [crop.top + 1, dimensions.height] };
    setCrop(old => ({ ...old, [key]: clamp(Math.round(Number(value)), ...limits[key]) }));
  }
  async function save() {
    if (!crop || (!sample && !file)) return;
    setBusy(true); setError('');
    const base = `/profiles/${profileId}/characters`;
    try {
      if (file) {
        const form = new FormData();
        form.append('file', file); form.append('crop', JSON.stringify(crop));
        if (!sample) form.append('character', character);
        await request(sample ? `${base}/${sample.id}` : base, { method: sample ? 'PUT' : 'POST', body: form });
      } else {
        await request(`${base}/${sample.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ crop }) });
      }
      await saved(); close();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <div className="modal-backdrop">
    <section className="review-dialog" role="dialog" aria-modal="true" aria-labelledby="crop-title">
      <div className="review-header"><div><h2 id="crop-title">{sample ? 'Edit character sample' : 'Add character sample'}</h2>
        <p className="muted">Character · {character}</p></div>
        <button className="button secondary" disabled={busy} onClick={close}>Cancel</button></div>
      <input hidden ref={input} type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" onChange={choose}/>
      <button className="button secondary" disabled={busy} onClick={() => input.current?.click()}>
        {sample ? 'Choose replacement photo' : 'Choose photo'}</button>
      {file && <p className="muted">{file.name}</p>}
      {file && src && <img hidden src={src} alt="" onLoad={loaded} onError={() => setError('The selected image could not be opened.')}/>}
      {src && dimensions && crop && <>
        <CropCanvas {...{src, dimensions, crop, setCrop}}/>
        <p className="footnote">Draw a crop around the character, switch to Move crop to reposition it, or drag the corner to resize.</p>
        <div className="box-fields">{edges.map(key => <label key={key}>{key}
          <input type="number" min="0" value={crop[key]} onChange={e => changeEdge(key, e.target.value)}/></label>)}</div>
        <button className="button secondary" onClick={() => setCrop(fullCrop(dimensions.width, dimensions.height))}>Use full image</button>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="button primary" disabled={busy || !crop || (!sample && !file)}
        onClick={save}>{busy ? 'Processing…' : 'Save sample'}</button></div>
    </section>
  </div>;
}

function PreviewDialog({ profileId, sample: initial, request, close, changed }) {
  const [sample, setSample] = useState(initial);
  const [view, setView] = useState(initial.processed_path ? 'processed' : 'original');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true); setError('');
    try {
      const updated = await request(`/profiles/${profileId}/characters/${sample.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usable: !sample.usable }),
      });
      setSample(updated); await changed();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <div className="modal-backdrop"><section className="review-dialog" role="dialog" aria-modal="true" aria-labelledby="preview-title">
    <div className="review-header"><div><h2 id="preview-title">Character preview</h2><p className="muted">{sample.character_value} · {sample.original_name}</p></div>
      <button className="button secondary" onClick={close}>Close</button></div>
    <div className="review-tabs">{['processed', 'original'].map(type => <button key={type}
      className={'button ' + (view === type ? 'primary' : 'secondary')} disabled={type === 'processed' && !sample.processed_path}
      onClick={() => setView(type)}>{type === 'processed' ? 'Processed' : 'Original'}</button>)}</div>
    <div className={'review-image ' + (view === 'processed' ? 'checkerboard' : '')}>
      <img className="original-preview" src={sampleUrl(profileId, sample, view)} alt={view + ' character sample'}/></div>
    {sample.warnings.length > 0 && <div className="quality-warning"><strong>Review suggested</strong>
      <ul>{sample.warnings.map(w => <li key={w}>{w}</li>)}</ul></div>}
    <button className="button secondary" disabled={busy || (!sample.usable && !sample.processed_path)}
      onClick={toggle}>{sample.usable ? 'Mark as not usable' : 'Mark as usable'}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </section></div>;
}

export function CharacterWizard({ profiles, selectedId, setSelectedId, createProfile, refresh, request }) {
  const [progress, setProgress] = useState(null);
  const [category, setCategory] = useState('lowercase');
  const [character, setCharacter] = useState('a');
  const [samples, setSamples] = useState([]);
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const profileId = profiles.some(p => p.id === selectedId) ? selectedId : profiles[0]?.id;
  useEffect(() => { if (profileId && selectedId !== profileId) setSelectedId(profileId); }, [profileId, selectedId]);
  useEffect(() => {
    if (!profileId) return;
    let active = true;
    setProgress(null); setError('');
    request(`/profiles/${profileId}/characters/progress`).then(data => { if (active) setProgress(data); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [profileId, revision]);
  useEffect(() => {
    if (!profileId) return;
    let active = true;
    setLoading(true); setSamples([]);
    const query = new URLSearchParams({ character });
    request(`/profiles/${profileId}/characters?${query}`).then(data => { if (active) setSamples(data); })
      .catch(err => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [profileId, character, revision]);
  async function changed() { setRevision(n => n + 1); await refresh(); }
  async function remove(sample) {
    if (!confirm('Delete this character sample?')) return;
    setError('');
    try { await request(`/profiles/${profileId}/characters/${sample.id}`, { method: 'DELETE' }); await changed(); }
    catch (err) { setError(err.message); }
  }
  function selectCategory(item) { setCategory(item.id); setCharacter(item.characters[0].value); }
  const categories = progress ? [...progress.categories, {
    id: 'words', label: 'Words (optional)', characters: progress.words,
    completed: progress.words.filter(word => word.usable_count > 0).length, total: progress.words.length,
  }] : [];
  const activeCategory = categories.find(c => c.id === category);
  if (!profiles.length) return <section className="panel empty-state"><span className="empty-icon"><Icon name="profiles" size={25}/></span>
    <h3>Create a profile first</h3><p>Save a profile to start adding character samples.</p>
    <button className="button primary" onClick={createProfile}>Create profile</button></section>;
  return <>
    <section className="panel form-panel">
      <div className="panel-heading"><div><h2>Character upload wizard</h2><p>One usable sample completes a character. Add more variations if you wish.</p></div>
        <button className="button secondary" onClick={createProfile}><Icon name="plus" size={17}/> Create profile</button></div>
      <label className="field">Handwriting profile<select value={profileId || ''} onChange={e => setSelectedId(Number(e.target.value))}>
        {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {progress && <div className="completion"><div><strong>Profile completion</strong><span>{progress.completed} / {progress.total} characters</span></div>
        <progress value={progress.completed} max={progress.total}/></div>}
      {progress && <><div className="category-tabs">{categories.map(item => <button key={item.id}
        className={'button ' + (category === item.id ? 'primary' : 'secondary')} onClick={() => selectCategory(item)}>
        {item.label} · {item.completed}/{item.total}</button>)}</div>
        <div className="character-grid">{activeCategory?.characters.map(item => <button key={item.value}
          className={'character-key ' + (character === item.value ? 'selected' : '')}
          aria-label={`Character ${item.value}, ${item.usable_count} usable samples`} aria-pressed={character === item.value}
          onClick={() => setCharacter(item.value)}><strong>{item.value}</strong>
          <small>{item.usable_count ? `✓ ${item.usable_count}` : '—'}</small></button>)}</div></>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    <TemplateImport key={profileId} profileId={profileId} request={request} changed={changed}/>
    <section className="panel">
      <div className="panel-heading"><div><h2>{category === 'words' ? 'Word' : 'Character'} “{character}”</h2><p>Upload a photo or crop this entry from a larger image.</p></div>
        <button className="button primary" onClick={() => setEditor({ sample: null })}><Icon name="plus" size={17}/> Add sample</button></div>
      {loading ? <p className="panel-message">Loading samples…</p> : samples.length ? <div className="sample-grid">
        {samples.map(sample => <article className="sample-card" key={sample.id}>
          <div className="character-thumbnail checkerboard">{sample.processed_path
            ? <img src={sampleUrl(profileId, sample, 'processed')} alt={'Processed ' + character}/>
            : <span>Processing unavailable</span>}</div>
          <div><span>{sample.original_name}<small>{sample.usable ? 'Usable' : 'Not usable'}</small></span></div>
          {sample.warnings.length > 0 && <p className="sample-quality">Review suggested</p>}
          <div className="sample-actions"><button onClick={() => setPreview(sample)}>Preview</button>
            <button onClick={() => setEditor({ sample })}>Edit / replace</button><button onClick={() => remove(sample)}>Delete</button></div>
        </article>)}</div> : <div className="empty-state"><span className="empty-icon"><Icon name="image" size={25}/></span>
          <h3>No samples for this character</h3><p>Add one image to complete this character.</p></div>}
    </section>
    {editor && <CropDialog profileId={profileId} character={character} sample={editor.sample} request={request}
      close={() => setEditor(null)} saved={changed}/>}
    {preview && <PreviewDialog profileId={profileId} sample={preview} request={request} close={() => setPreview(null)} changed={changed}/>}
  </>;
}
