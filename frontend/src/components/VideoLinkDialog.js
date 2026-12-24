/** Connection keys that let Clara Frames Studio broadcast to the video endpoints of this site. */
import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Copy, Trash2 } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { confirmAction } from '../lib/dialogs';

const API = `${process.env.REACT_APP_BACKEND_URL}/api/video-link/keys`;
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export default function VideoLinkDialog({ open, onClose, headers }) {
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState('');
  const [made, setMade] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => axios.get(API, { headers })
    .then(({ data }) => setKeys(data))
    .catch((err) => toast.error(err.response?.data?.detail || 'Failed to load the connection keys')), [headers]);

  useEffect(() => { if (open) { setMade(''); setName(''); load(); } }, [open, load]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await axios.post(API, { name: name.trim() || 'Studio computer' }, { headers });
      setMade(data.key);
      setName('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not make a key');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (key) => {
    if (!await confirmAction(`Remove "${key.name}"? That studio can no longer broadcast to Clara.`)) return;
    try {
      await axios.delete(`${API}/${key.id}`, { headers });
      load();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not remove the key');
    }
  };

  const copy = () => navigator.clipboard.writeText(made)
    .then(() => toast.success('Key copied')).catch(() => toast.error('Copy failed'));

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-white text-zinc-900 max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect Clara Frames</DialogTitle>
          <DialogDescription className="text-zinc-500 text-sm">
            Broadcast from Clara Frames Studio straight to a video endpoint. Make a key here, then in Clara Frames go to
            Studio, Add output, and choose Clara Video Endpoint.
          </DialogDescription>
        </DialogHeader>

        {made ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <Label className="text-xs text-emerald-800">Copy this key now, it is shown only once</Label>
            <div className="mt-1.5 flex gap-2">
              <Input readOnly value={made} className="bg-white font-mono text-xs" onFocus={(e) => e.target.select()} data-testid="video-link-key" />
              <Button onClick={copy} variant="outline"><Copy className="w-4 h-4 mr-1.5" />Copy</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={create} className="flex items-end gap-2">
            <div className="flex-1">
              <Label htmlFor="video-link-name" className="text-xs">Name of the studio computer</Label>
              <Input id="video-link-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Studio computer" className="mt-1.5" />
            </div>
            <Button type="submit" disabled={busy} className="bg-[#7380b6] !text-white hover:bg-[#5f6ca3]" data-testid="video-link-create">Make key</Button>
          </form>
        )}

        {keys.length > 0 && (
          <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{k.name}</div>
                  <div className="text-xs text-zinc-500">{k.last_used ? `Last used ${day(k.last_used)}` : `Made ${day(k.created_at)}, not used yet`}</div>
                </div>
                <button type="button" onClick={() => remove(k)} className="p-1.5 text-zinc-400 hover:text-zinc-700" title="Remove" aria-label={`Remove ${k.name}`}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
