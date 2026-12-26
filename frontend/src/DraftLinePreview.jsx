import React, { useEffect, useState } from 'react';

const defaultPdfVariation = {
  enabled: true, margin_jitter_mm: 1.5, indent_drift_mm: 0.6, baseline_wave_mm: 0.5,
  slope_degrees: 0.4, line_spacing_fraction: 0.05, word_scale_fraction: 0.03,
  letter_scale_fraction: 0.015, rotation_degrees: 1, word_spacing_fraction: 0.2,
};

export function DraftLinePreview({ draft, profiles, onDocumentCreated }) {
  const [text, setText] = useState(draft.text || '');
  const [testProfileId, setTestProfileId] = useState(null);
  const [xHeight, setXHeight] = useState(32);
  const [overlap, setOverlap] = useState(1);
  const [wordSpacing, setWordSpacing] = useState(0.78125);
  const [lineGap, setLineGap] = useState(12);
  const [wrapWidth, setWrapWidth] = useState(1100);
  const [wrap, setWrap] = useState(true);
  const [cleanPaste, setCleanPaste] = useState(false);
  const [physicalXHeight, setPhysicalXHeight] = useState(2.8);
  const [lineSpacing, setLineSpacing] = useState(8);
  const [pdfVariation, setPdfVariation] = useState(defaultPdfVariation);
  const [edgeWarnings, setEdgeWarnings] = useState(null);
  const [margin, setMargin] = useState(20);
  const [marginVariation, setMarginVariation] = useState(0.2);
  const [pdfDocument, setPdfDocument] = useState(null);
  const [image, setImage] = useState(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const draftProfileExists = profiles.some(profile => String(profile.id) === String(draft.profileId));
  const profileId = testProfileId ?? (draftProfileExists ? draft.profileId : profiles.length === 1 ? profiles[0].id : '');
  useEffect(() => {
    if (!image) { setUrl(''); return; }
    const url = URL.createObjectURL(image);
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  function updateVariation(key, value) {
    setPdfVariation(old => ({ ...old, [key]: value }));
  }
  async function checkEdges() {
    setError('');
    if (!profileId) { setError('Select a handwriting profile first.'); return; }
    try {
      const response = await fetch('/api/profiles/' + profileId + '/sample-edges');
      if (!response.ok) throw new Error('Unable to inspect sample edges.');
      setEdgeWarnings((await response.json()).warnings);
    } catch (err) { setError(err.message); }
  }
  function firstSentence() {
    setText(draft.text.trim().match(/^[^.!?\n]*[.!?]?/)?.[0] || '');
    setError('');
  }
  async function render(format) {
    setError('');
    if (!profileId) { setError('Select a handwriting profile for the test.'); return; }
    if (!text.trim()) { setError('Enter some test text or use your draft text.'); return; }
    if (text.length > 5000) { setError('Test text must be 5,000 characters or fewer.'); return; }
    setBusy(true);
    setImage(null); setPdfDocument(null); setEdgeWarnings(null);
    try {
      const options = { profile_id: Number(profileId), text, seed: draft.variation.seed,
        x_height: xHeight, overlap, word_spacing: wordSpacing, line_gap: lineGap,
        wrap_width: wrap ? wrapWidth : null, clean_paste: cleanPaste };
      const response = await fetch(format === 'pdf' ? '/api/documents' : '/api/render-draft', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(format === 'pdf' ? { profile_id: Number(profileId), text, seed: draft.variation.seed,
          title: draft.title?.trim() || 'Handwriting draft', overlap, word_spacing: wordSpacing,
          clean_paste: cleanPaste, x_height_mm: physicalXHeight, line_spacing_mm: lineSpacing,
          margin_mm: margin, margin_variation_mm: marginVariation, variation: pdfVariation } : options),
      });
      if (!response.ok) {
        let message = 'Unable to render the draft.';
        try {
          const body = await response.json();
          if (typeof body.detail === 'string') message = body.detail;
          else if (Array.isArray(body.detail)) message = body.detail.map(item => item.msg).join(', ');
        } catch { /* Keep the default error. */ }
        throw new Error(message);
      }
      if (format === 'pdf') {
        const document = await response.json();
        setEdgeWarnings(document.sample_warnings);
        setPdfDocument(document);
        onDocumentCreated?.(document);
      } else {
        setImage(await response.blob());
      }
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <section className="panel form-panel">
    <h2>Generate draft PDF</h2>
    <p className="muted">Generate a 300-DPI A4 PDF using exact saved handwriting samples. Missing characters must be uploaded before rendering.</p>
    <label className="field">Test handwriting profile<select value={profileId} onChange={e => { setTestProfileId(e.target.value); setEdgeWarnings(null); }}>
      <option value="">Select a profile</option>
      {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
    </select></label>
    <label className="field">Test text<textarea rows={10} value={text} onChange={e => setText(e.target.value)}/></label>
    <p className={text.length > 5000 ? 'error' : 'muted'}>{text.length} / 5,000 characters</p>
    <div className="review-tabs">
      <button className="button secondary" onClick={() => { setText(draft.text); setError(''); }}>Use draft text</button>
      <button className="button secondary" disabled={!draft.text.trim()} onClick={firstSentence}>Use first sentence</button>
    </div>
    <div className="variation-grid">
      <label className="variation-field">PNG raster x-height (pixels)<input type="number" min="16" max="128" value={xHeight}
        onChange={e => setXHeight(Number(e.target.value))}/></label>
      <label className="variation-field">PDF handwriting x-height (mm)<input type="number" min="2" max="6" step="0.1" value={physicalXHeight}
        onChange={e => setPhysicalXHeight(Number(e.target.value))}/></label>
      <label className="variation-field">PDF line spacing (mm)<input type="number" min="4" max="20" step="0.1" value={lineSpacing}
        onChange={e => setLineSpacing(Number(e.target.value))}/></label>
      <label className="variation-field">PDF margins (mm)<input type="number" min="10" max="40" value={margin}
        onChange={e => setMargin(Number(e.target.value))}/></label>
      <label className="variation-field">PDF margin variation (± mm)<input type="number" min="0" max="2" step="0.1" value={marginVariation}
        onChange={e => setMarginVariation(Number(e.target.value))}/></label>
      <label className="variation-field">Letter overlap (pixels)<input type="number" min="0" step="0.1" value={overlap}
        onChange={e => setOverlap(Number(e.target.value))}/></label>
      <label className="variation-field">Word spacing (× x-height, PDF minimum 1.75 mm)<input type="number" min="0" step="any" value={wordSpacing}
        onChange={e => setWordSpacing(Number(e.target.value))}/></label>
      <label className="variation-field">Extra line gap (pixels)<input type="number" min="0" max="128" value={lineGap}
        onChange={e => setLineGap(Number(e.target.value))}/></label>
      {wrap && <label className="variation-field">PNG wrap width (pixels)<input type="number" min="200" max="10000" value={wrapWidth}
        onChange={e => setWrapWidth(Number(e.target.value))}/></label>}
    </div>
    <details className="variation-settings">
      <summary>PDF natural variation</summary>
      <label className="variation-toggle"><input type="checkbox" checked={pdfVariation.enabled}
        onChange={e => updateVariation('enabled', e.target.checked)}/> Enable natural variation</label>
      <div className="variation-grid">
        {[
          ['Left margin jitter (mm)', 'margin_jitter_mm', 1.5, 0.1],
          ['Indent drift (mm)', 'indent_drift_mm', 1.5, 0.1],
          ['Baseline wave (mm)', 'baseline_wave_mm', 0.5, 0.05],
          ['Slope (degrees)', 'slope_degrees', 0.4, 0.05],
          ['Line spacing (fraction)', 'line_spacing_fraction', 0.05, 0.005],
          ['Word scale (fraction)', 'word_scale_fraction', 0.03, 0.005],
          ['Letter scale (fraction)', 'letter_scale_fraction', 0.015, 0.005],
          ['Rotation (degrees)', 'rotation_degrees', 1, 0.1],
          ['Word spacing (fraction)', 'word_spacing_fraction', 0.2, 0.01],
        ].map(([label, key, max, step]) => <label className="variation-field" key={key}>{label}
          <input type="number" min="0" max={max} step={step} disabled={!pdfVariation.enabled} value={pdfVariation[key]}
            onChange={e => updateVariation(key, Number(e.target.value))}/></label>)}
      </div>
    </details>
    <label className="variation-toggle"><input type="checkbox" checked={wrap} onChange={e => setWrap(e.target.checked)}/> Wrap long lines in PNG previews</label>
    <label className="variation-toggle"><input type="checkbox" checked={cleanPaste} onChange={e => setCleanPaste(e.target.checked)}/> Remove Markdown paste artifacts</label>
    <p className="footnote">PDFs use the draft seed and the PDF variation settings. Joined word samples stay intact. The PNG preview uses the earlier layout. PDFs are saved in Generated Documents.</p>
    <div className="dialog-actions">
      <button className="button secondary" disabled={busy} onClick={checkEdges}>Check sample edges</button>
      <button className="button secondary" disabled={busy} onClick={() => render('png')}>Preview PNG</button>
      <button className="button primary" disabled={busy} onClick={() => render('pdf')}>{busy ? 'Rendering…' : 'Generate A4 PDF'}</button>
    </div>
    {!profiles.length && <p className="muted">Create a handwriting profile before rendering.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {edgeWarnings && <div className="notice" role="status">
      {edgeWarnings.length ? <>
        <p>Possible clipped samples. Tight horizontal crops can also touch an edge.</p>
        <ul>{edgeWarnings.map(w => <li key={w.sample_id}>Sample {w.sample_id} · {w.character} · {w.edges.join(', ')}</li>)}</ul>
      </> : <p>No ink touching sample boundaries was found.</p>}
    </div>}
    {(url || pdfDocument) && <div className="line-preview">
      {pdfDocument ? <>
        <p className="muted">Saved PDF · {pdfDocument.page_count} page{pdfDocument.page_count === 1 ? '' : 's'}</p>
        <iframe className="pdf-preview" title="A4 handwriting PDF" src={'/api/documents/' + pdfDocument.id + '/pdf'}/>
        <a className="button secondary" href={'/api/documents/' + pdfDocument.id + '/pdf'} download="handwriting-draft.pdf">Download PDF</a>
      </> : <>
        <img src={url} alt="Rendered handwriting draft"/>
        <a className="button secondary" href={url} download="handwriting-draft.png">Download PNG</a>
      </>}
    </div>}
  </section>;
}
