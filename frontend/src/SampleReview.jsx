import React, { useEffect, useRef, useState } from 'react';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const keys = ['left', 'top', 'right', 'bottom'];

function BoxCanvas({ src, width, height, boxes, setBoxes, selected, setSelected }) {
  const svg = useRef(null);
  const drag = useRef(null);
  const [drawing, setDrawing] = useState(null);
  const handle = Math.max(width, height) / 100;

  function point(e) {
    const matrix = svg.current.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return { x: clamp(Math.round(p.x), 0, width), y: clamp(Math.round(p.y), 0, height) };
  }
  function start(e, mode, index = null) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = point(e);
    drag.current = { mode, index, start: p, box: index === null ? null : { ...boxes[index] } };
    if (index !== null) setSelected(index);
    else setSelected(null);
    svg.current.setPointerCapture(e.pointerId);
  }
  function update(e) {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    if (d.mode === 'draw') {
      setDrawing({ left: Math.min(d.start.x, p.x), top: Math.min(d.start.y, p.y),
        right: Math.max(d.start.x, p.x), bottom: Math.max(d.start.y, p.y) });
      return;
    }
    let box;
    if (d.mode === 'move') {
      const dx = clamp(p.x - d.start.x, -d.box.left, width - d.box.right);
      const dy = clamp(p.y - d.start.y, -d.box.top, height - d.box.bottom);
      box = { left: d.box.left + dx, right: d.box.right + dx, top: d.box.top + dy, bottom: d.box.bottom + dy };
    } else {
      box = { ...d.box, right: clamp(p.x, d.box.left + 1, width), bottom: clamp(p.y, d.box.top + 1, height) };
    }
    setBoxes(old => old.map((item, i) => i === d.index ? box : item));
  }
  function finish(e) {
    const d = drag.current;
    if (!d) return;
    if (d.mode === 'draw') {
      const p = point(e);
      const box = { left: Math.min(d.start.x, p.x), top: Math.min(d.start.y, p.y),
        right: Math.max(d.start.x, p.x), bottom: Math.max(d.start.y, p.y) };
      if (box.right > box.left && box.bottom > box.top && boxes.length < 2000) {
        setBoxes(old => [...old, box]); setSelected(boxes.length);
      }
    }
    drag.current = null; setDrawing(null);
  }
  return <svg ref={svg} className="box-canvas" viewBox={`0 0 ${width} ${height}`}
    onPointerDown={e => start(e, 'draw')} onPointerMove={update} onPointerUp={finish}
    onPointerCancel={() => { drag.current = null; setDrawing(null); }}>
    <image href={src} width={width} height={height}/>
    {boxes.map((box, i) => <g key={i}>
      <rect x={box.left} y={box.top} width={box.right - box.left} height={box.bottom - box.top}
        className={i === selected ? 'selected-box' : 'segment-box'} vectorEffect="non-scaling-stroke"
        onPointerDown={e => start(e, 'move', i)}/>
      {i === selected && <rect x={box.right - handle / 2} y={box.bottom - handle / 2}
        width={handle} height={handle} className="resize-handle" onPointerDown={e => start(e, 'resize', i)}/>}
    </g>)}
    {drawing && <rect x={drawing.left} y={drawing.top} width={drawing.right - drawing.left}
      height={drawing.bottom - drawing.top} className="selected-box" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
  </svg>;
}

export function SampleReview({ profileId, sample, request, close }) {
  const base = `/profiles/${profileId}/samples/${sample.id}`;
  const imageBase = '/api' + base;
  const [result, setResult] = useState(null);
  const [boxes, setBoxes] = useState([]);
  const [selected, setSelected] = useState(null);
  const [view, setView] = useState('processed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dirty = result?.status === 'ready' && JSON.stringify(boxes) !== JSON.stringify(result.boxes);

  function apply(data) { setResult(data); setBoxes(data.boxes); setSelected(null); }
  useEffect(() => {
    let active = true;
    request(base + '/preprocessing').then(data => { if (active) apply(data); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [base]);
  function dismiss() {
    if (busy) return;
    if (dirty && !confirm('Discard unsaved segmentation changes?')) return;
    close();
  }
  useEffect(() => {
    const handler = e => { if (e.key === 'Escape') dismiss(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
  async function process() {
    setBusy(true); setError('');
    try { apply(await request(base + '/preprocessing', { method: 'POST' })); setView('processed'); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setError(''); setNotice('');
    try {
      apply(await request(base + '/segmentation', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ boxes }) }));
      setNotice('Segmentation saved.');
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  function addBox() {
    if (boxes.length >= 2000) return;
    const w = Math.max(1, Math.round(result.width * .08));
    const h = Math.max(1, Math.round(result.height * .08));
    const left = Math.floor((result.width - w) / 2), top = Math.floor((result.height - h) / 2);
    setBoxes(old => [...old, { left, top, right: left + w, bottom: top + h }]);
    setSelected(boxes.length); setNotice('');
  }
  function changeEdge(key, value) {
    if (value === '' || !Number.isFinite(Number(value))) return;
    const box = boxes[selected];
    const limits = { left: [0, box.right - 1], top: [0, box.bottom - 1],
      right: [box.left + 1, result.width], bottom: [box.top + 1, result.height] };
    const [min, max] = limits[key];
    setBoxes(old => old.map((item, i) => i === selected ? { ...item, [key]: clamp(Math.round(Number(value)), min, max) } : item));
    setNotice('');
  }
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) dismiss(); }}>
    <section className="review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-title">
      <div className="review-header"><div><h2 id="review-title">Review sample</h2><p className="muted">{sample.original_name}</p></div>
        <button className="button secondary" onClick={dismiss} disabled={busy}>Close</button></div>
      {!result && !error && <p className="panel-message">Loading review…</p>}
      {result?.status !== 'ready' && result && <div className="review-pending">
        <p>{result.warnings.join(' ') || 'This sample has not been processed yet.'}</p>
        <img className="original-preview" src={imageBase + '/image'} alt="Original sample"/>
        <button className="button primary" disabled={busy} onClick={process}>{busy ? 'Processing…' : 'Process image'}</button>
      </div>}
      {result?.status === 'ready' && <>
        <div className="review-tabs" role="group" aria-label="Image view">
          {['processed', 'original'].map(tab => <button key={tab} className={'button ' + (view === tab ? 'primary' : 'secondary')}
            aria-pressed={view === tab} onClick={() => setView(tab)}>{tab === 'processed' ? 'Processed' : 'Original'}</button>)}
        </div>
        <p className="footnote">Heuristic confidence {Math.round(result.confidence * 100)}% · Rotation {result.rotation_degrees}°.
          Printed lines and texture may remain in the foreground estimate.</p>
        {result.warnings.length > 0 && <div className="quality-warning" role="status"><strong>Review suggested</strong>
          <ul>{result.warnings.map(w => <li key={w}>{w}</li>)}</ul></div>}
        <div className="review-image">
          {view === 'original' ? <img className="original-preview" src={imageBase + '/image'} alt="Original sample"/>
            : <BoxCanvas src={imageBase + '/processed-image'} width={result.width} height={result.height}
              {...{boxes, setBoxes, selected, setSelected}}/>}
        </div>
        {view === 'processed' && <>
          <p className="footnote">Drag empty space to add a box. Select and drag a box to move it, or drag its corner to resize.</p>
          <div className="review-controls">
            <label>Box <select value={selected ?? ''} onChange={e => setSelected(e.target.value === '' ? null : Number(e.target.value))}>
              <option value="">Select a box</option>{boxes.map((_, i) => <option value={i} key={i}>{i + 1}</option>)}
            </select></label>
            <button className="button secondary" disabled={boxes.length >= 2000} onClick={addBox}>Add box</button>
            <button className="button secondary" disabled={selected === null} onClick={() => {
              setBoxes(old => old.filter((_, i) => i !== selected)); setSelected(null); setNotice('');
            }}>Delete box</button>
          </div>
          {selected !== null && boxes[selected] && <div className="box-fields">{keys.map(key => <label key={key}>{key}
            <input type="number" min="0" value={boxes[selected][key]} onChange={e => changeEdge(key, e.target.value)}/></label>)}</div>}
          <div className="dialog-actions"><button className="button secondary" disabled={!dirty || busy} onClick={() => {
            setBoxes(result.boxes); setSelected(null); setNotice('');
          }}>Discard changes</button><button className="button primary" disabled={!dirty || busy} onClick={save}>Save segmentation</button></div>
        </>}
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
    </section>
  </div>;
}
