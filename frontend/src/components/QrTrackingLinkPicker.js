import { useEffect, useState } from 'react';
import axios from 'axios';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const short = (u) => (u || '').replace(/^https?:\/\//, '').slice(0, 48);

// Choose which tracking link the QR code contains: an existing (printed) one or a new one.
export const QrTrackingLinkPicker = ({ qrId, link, onChoose }) => {
  const [items, setItems] = useState(null);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    axios.get(`${API}/qr-codes`).then((r) => setItems(r.data)).catch(() => setItems([]));
  }, []);
  useEffect(() => {
    // Auto-fill: reuse the tracking link that already points to this link
    if (qrId || manual || !items?.length || !link.trim()) return undefined;
    const t = setTimeout(() => {
      const match = items.find((q) => q.tracking_enabled && [q.target_url, q.fallback_url].includes(link.trim()));
      if (match) onChoose(match);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, link, qrId, manual]);
  return (
    <div className="space-y-1.5">
      <label className="text-xs text-zinc-600" htmlFor="qr-tracking-select">Tracking link inside the QR code (stays fixed)</label>
      <select id="qr-tracking-select" value={qrId || ''} disabled={items === null}
        onChange={(e) => setManual(true) || onChoose(e.target.value ? items.find((q) => q.id === e.target.value) : null)}
        className="h-9 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs text-zinc-800 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40"
        data-testid="qr-tracking-select">
        <option value="">+ New tracking link</option>
        {(items || []).map((q) => (
          <option key={q.id} value={q.id}>{`${q.code}  →  ${short(q.target_url)}  (${q.scan_count || 0} scans)`}</option>
        ))}
      </select>
    </div>
  );
};
