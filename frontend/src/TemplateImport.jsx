import React, { useRef, useState } from 'react';

const sheetLabels = {
  'numbers-symbols': 'Numbers and symbols',
  'capitals-numbers-punctuation': 'Capitals, numbers and punctuation',
  'letters-words': 'Letters and words',
};

export function TemplateImport({ profileId, request, changed }) {
  const inputRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [results, setResults] = useState([]);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function importPages() {
    if (!files.length || busy) return;
    setBusy(true); setError(''); setResults([]);
    const failed = [];
    let imported = 0;
    try {
      for (const [index, file] of files.entries()) {
        setProgress('Importing ' + (index + 1) + ' of ' + files.length);
        try {
          const form = new FormData();
          form.append('file', file);
          const data = await request('/profiles/' + profileId + '/template-import', { method: 'POST', body: form });
          setResults(previous => [...previous, { name: file.name, data }]);
          imported += 1;
        } catch (err) {
          failed.push(file);
          setResults(previous => [...previous, { name: file.name, error: err.message || 'Import failed.' }]);
        }
      }
      setFiles(failed);
      if (inputRef.current) inputRef.current.value = '';
      if (imported) {
        try { await changed(); }
        catch { setError('Photos were imported, but the profile could not be refreshed.'); }
      }
    } finally { setBusy(false); setProgress(''); }
  }

  return <section className="panel form-panel">
    <h2>Import printed sheets</h2>
    <p className="muted">Photograph each of the three template pages separately, then select all three photos together. Keep the four markers and header visible on each page.</p>
    <a className="button secondary" href="/api/templates/handwriting.pdf" download>Download A4 template</a>
    <div className="review-tabs">
      <a className="button secondary" href="/api/templates/handwriting.pdf?sheet=letters-words" download>Letters and words only</a>
      <a className="button secondary" href="/api/templates/handwriting.pdf?sheet=capitals-numbers-punctuation" download>Capitals and punctuation</a>
      <a className="button secondary" href="/api/templates/handwriting.pdf?sheet=numbers-symbols" download>Numbers and symbols only</a>
    </div>
    <label className="field">Filled sheet photos
      <input ref={inputRef} type="file" multiple accept=".jpg,.jpeg,.png,image/jpeg,image/png" disabled={busy}
        onChange={e => { setFiles(Array.from(e.target.files || [])); setResults([]); setError(''); }}/></label>
    {files.length > 0 && <ul>{files.map((file, index) => <li key={index}>{file.name}</li>)}</ul>}
    <button className="button primary" disabled={!files.length || busy} onClick={importPages}>
      {busy ? progress || 'Importing…' : 'Import selected photos'}
    </button>
    {error && <p className="error" role="alert">{error}</p>}
    <div aria-live="polite">{results.map((result, index) => <div className="notice" key={index}>
      <strong>{result.name}</strong>
      {result.error ? <p className="error">{result.error}</p> : <>
        <p>{sheetLabels[result.data.sheet] || 'Template'} sheet · Imported {result.data.imported.length} entries. Skipped {result.data.skipped.length}.</p>
        <a className="text-link" href={'/api/profiles/' + profileId + '/template-imports/' + result.data.import_id + '/original'}
          target="_blank" rel="noreferrer">View original photo</a>
        <p>Imported: {result.data.imported.map(item => item.value).join(', ') || 'None'}</p>
        {result.data.skipped.length > 0 && <ul>{result.data.skipped.map(item => <li key={item.value}>{item.value} · {item.reason}</li>)}</ul>}
      </>}
    </div>)}</div>
  </section>;
}
