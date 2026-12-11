import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { FileText, Loader2, Mic, Music, Radio, Upload, X, Check } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Playout systems whose playlist Clara can read. More can follow.
const SOURCES = [
  { id: 'powerstudio', name: 'PowerStudio', hint: 'Playlist printed as PDF (Start time, Artist, Title, Intro, Duration)' },
];

const ICONS = { music: Music, talk: Mic, item: FileText, ad: Radio };
const TYPE_LABEL = { music: 'Music', talk: 'Talk', item: 'Jingle / item', ad: 'Commercial break' };

/** Import a playout playlist into the rundown: pick the system, drop the PDF,
 *  check the blocks Clara made, then add them (or replace the rundown). */
export default function ImportPlaylistDialog({ open, onOpenChange, showId, hasItems, onImported }) {
  const [source, setSource] = useState('powerstudio');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mode, setMode] = useState('append');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) { setFile(null); setPreview(null); setMode('append'); setBusy(false); }
  }, [open]);

  const send = async (f, doPreview) => {
    const body = new FormData();
    body.append('file', f);
    const { data } = await axios.post(`${API}/shows/${showId}/rundown/import`, body, {
      params: { source, mode, preview: doPreview },
    });
    return data;
  };

  const pick = async (f) => {
    if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') {
      toast.error('Choose the playlist as a PDF file');
      return;
    }
    setFile(f);
    setPreview(null);
    setBusy(true);
    try {
      setPreview(await send(f, true));
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Clara could not read this playlist');
      setFile(null);
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const data = await send(file, false);
      onImported?.(data.rundown || []);
      toast.success(`${data.imported} block${data.imported === 1 ? '' : 's'} added from ${data.source}`);
      onOpenChange(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Import failed');
      setBusy(false);
    }
  };

  const counts = (preview?.items || []).reduce((m, i) => ({ ...m, [i.type]: (m[i.type] || 0) + 1 }), {});

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden rounded-[28px] bg-white border-zinc-200 p-6 [&>*]:min-w-0" data-testid="import-playlist-dialog">
        <DialogTitle className="text-lg text-zinc-900">Import a playlist</DialogTitle>
        <DialogDescription className="text-sm text-zinc-500">
          Clara turns every song, jingle and commercial break into a block, with its length, so the times match your playlist.
        </DialogDescription>

        <p className="mt-5 mb-2 text-xs font-medium text-zinc-500">From</p>
        <div className="grid sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Playout system">
          {SOURCES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={source === s.id}
              onClick={() => setSource(s.id)}
              data-testid={`import-source-${s.id}`}
              className={`text-left rounded-2xl border p-3 clara-trans ${source === s.id ? 'border-[#7380b6] bg-[#7380b6]/5 ring-2 ring-[#7380b6]/20' : 'border-zinc-200 hover:border-zinc-300'}`}
            >
              <span className="flex items-center justify-between">
                <span className="text-sm font-semibold text-zinc-900">{s.name}</span>
                {source === s.id && <Check className="w-4 h-4 text-[#7380b6]" />}
              </span>
              <span className="block text-xs text-zinc-500 mt-0.5">{s.hint}</span>
            </button>
          ))}
        </div>

        {!file && (
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
            onClick={() => inputRef.current?.click()}
            className={`mt-4 rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer clara-trans ${drag ? 'border-[#7380b6] bg-[#7380b6]/5' : 'border-zinc-200 hover:border-zinc-300'}`}
            data-testid="import-drop"
          >
            <Upload className="w-6 h-6 mx-auto text-zinc-400" />
            <p className="mt-2 text-sm text-zinc-700">Drop the playlist PDF here, or click to choose it</p>
            <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          </div>
        )}

        {file && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl bg-zinc-50 border border-zinc-200 px-3 py-2">
            <FileText className="w-4 h-4 text-zinc-500 shrink-0" />
            <span className="text-sm text-zinc-800 truncate flex-1">{file.name}</span>
            {busy && !preview && <Loader2 className="w-4 h-4 animate-spin text-zinc-400" />}
            <button type="button" aria-label="Choose another file" onClick={() => { setFile(null); setPreview(null); }} className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-200">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {preview && (
          <>
            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-zinc-900">
                {preview.items.length} blocks · {preview.starts_at?.slice(0, 5)} – {preview.ends_at?.slice(0, 5)}
              </p>
              <p className="text-xs text-zinc-500">
                {Object.entries(counts).map(([t, n]) => `${n} ${TYPE_LABEL[t]?.toLowerCase() || t}`).join(' · ')}
              </p>
            </div>
            <div className="mt-2 max-h-72 overflow-y-auto rounded-2xl border border-zinc-200 divide-y divide-zinc-100" data-testid="import-preview">
              {preview.items.map((it, n) => {
                const Icon = ICONS[it.type] || FileText;
                return (
                  <div key={n} className="flex items-center gap-3 px-3 py-2">
                    <span className="font-mono text-xs text-[#7380b6] w-16 shrink-0">{it.start}</span>
                    <Icon className="w-4 h-4 text-zinc-400 shrink-0" aria-label={TYPE_LABEL[it.type]} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-zinc-800 truncate">{it.title}</span>
                      {it.type === 'ad' && <span className="block text-xs text-zinc-500 truncate">{it.notes.split('\n').slice(0, -1).join(' · ')}</span>}
                    </span>
                    <span className="font-mono text-xs text-zinc-500 shrink-0">{it.duration}</span>
                  </div>
                );
              })}
            </div>

            {hasItems && (
              <div className="mt-4 flex gap-1 p-1 rounded-full bg-zinc-100 w-fit" role="radiogroup" aria-label="What to do with the current rundown">
                {[['append', 'Add after the current blocks'], ['replace', 'Replace the rundown']].map(([v, label]) => (
                  <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
                    data-testid={`import-mode-${v}`}
                    className={`h-8 px-3 rounded-full text-sm ${mode === v ? 'bg-white text-zinc-900 clara-soft' : 'text-zinc-500 hover:text-zinc-800'}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {hasItems && mode === 'replace' && (
              <p className="mt-2 text-xs text-amber-700">The blocks in this rundown now are removed and can't be brought back.</p>
            )}
          </>
        )}

        <div className="flex justify-end gap-2 mt-6">
          <button type="button" onClick={() => onOpenChange(false)} className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100">Cancel</button>
          <button
            type="button"
            onClick={doImport}
            disabled={!preview || busy}
            data-testid="import-confirm"
            className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium disabled:opacity-50"
          >
            {busy && preview && <Loader2 className="w-4 h-4 animate-spin" />}
            {preview ? `Import ${preview.items.length} blocks` : 'Import'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
