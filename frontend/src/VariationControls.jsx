import React from 'react';

export const defaultVariation = {
  seed: 0,
};

export function validVariation(v) {
  return Number.isSafeInteger(v.seed);
}

export function VariationControls({ value, onChange }) {
  return <label className="variation-field">Generation seed
    <input type="number" min={Number.MIN_SAFE_INTEGER} max={Number.MAX_SAFE_INTEGER} step="1" value={value.seed}
      onChange={e => onChange({ seed: e.target.value === '' ? 0 : Number(e.target.value) })}/>
    <span className="optional">The same seed repeats sample and naturalization choices.</span>
  </label>;
}
