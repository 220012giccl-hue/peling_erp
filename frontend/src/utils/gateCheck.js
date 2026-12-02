// Owner setting "gatepass.verifyAtGate". Off (default): a pass is handed over and the goods are taken,
// it can be billed at once and the Gate check screen is hidden. On: the gate verifies each pass first.
import { useEffect, useState } from 'react';
import { erp } from '../api';

let cached = null;
export function loadGateCheck(force = false) {
  if (!cached || force) cached = erp.get('/business/settings').then(r => r.data?.['gatepass.verifyAtGate'] === true).catch(() => false);
  return cached;
}

export function useGateCheck() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    loadGateCheck().then(v => { if (alive) setOn(v); });
    const onChange = () => loadGateCheck().then(v => { if (alive) setOn(v); });
    window.addEventListener('erp:gate-check', onChange);
    return () => { alive = false; window.removeEventListener('erp:gate-check', onChange); };
  }, []);
  return on;
}

// After the Owner changes the setting.
export async function refreshGateCheck() {
  await loadGateCheck(true);
  window.dispatchEvent(new Event('erp:gate-check'));
}
