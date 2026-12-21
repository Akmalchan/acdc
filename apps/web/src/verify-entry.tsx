import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Builder } from './components/Builder';
import { ProofScreen } from './components/ProofScreen';
import { createReferenceHall } from './lib/layout';
import type { Layout } from '@acdc/sim';
import './styles.css';

function Harness() {
  const [layout, setLayout] = useState<Layout>(() => createReferenceHall());
  const [builder, setBuilder] = useState(false);
  const [proof, setProof] = useState(false);
  const [applied, setApplied] = useState<string>('');
  return (
    <div style={{ padding: 20, color: '#dce8ea', fontFamily: 'Inter, sans-serif' }}>
      <h1>Verify harness</h1>
      <button id="open-builder" onClick={() => setBuilder(true)}>Open builder</button>{' '}
      <button id="open-proof" onClick={() => setProof(true)}>Open proof</button>
      <p id="applied">applied: {applied}</p>
      {builder && (
        <div className="builder-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setBuilder(false); }}>
          <Builder
            onApply={(next) => {
              setLayout(next);
              setApplied(JSON.stringify({ racks: next.racks.length, units: next.airUnits.length, outdoor: next.outdoorTempC, containment: next.containment?.length, vents: next.vents?.length, chillers: next.chillers?.map((c) => `${c.id}:${c.status}:${c.capacityKw}`), racks0: next.racks[0] }));
              setBuilder(false);
            }}
            onClose={() => setBuilder(false)}
          />
        </div>
      )}
      {proof && <ProofScreen layout={layout} onClose={() => setProof(false)} />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Harness /></StrictMode>);
