/**
 * Clara Webview: the customer's own website inside Clara. Click a text, photo or
 * link on the website to change it; publish when it is right. The editing itself
 * happens on the website (backend/static/webview/editor.js). This page opens it
 * and shows the changes and earlier versions.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Check, Copy, ExternalLink, Monitor, Plus, RotateCcw, Smartphone, Tablet, Undo2 } from 'lucide-react';
import { PageHeader, HeaderButton, PageTabs } from '../components/shell/PageHeader';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { useAuth } from '../context/AuthContext';
import { useMainSite } from '../context/MainSiteContext';
import { usePermissions } from '../context/PermissionsContext';
import usePageTitle from '../hooks/usePageTitle';
import { confirmAction } from '../lib/dialogs';
import { EXAMPLES, frameSetting, instructions, snippet } from '../lib/webviewGuide';

const API = `${process.env.REACT_APP_BACKEND_URL}/api/webview/sites`;
const CLARA = new URL(process.env.REACT_APP_BACKEND_URL || '/', window.location.origin).origin;
const WIDTHS = { desktop: '100%', tablet: '820px', phone: '390px' };
const WAIT_MS = 10000; // this long without a sign from the website: it isn't ready for Webview

const problem = (e, fallback) => toast.error(typeof e.response?.data?.detail === 'string' ? e.response.data.detail : fallback);
const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A value of a field as one readable line. */
function asText(value, kind) {
  if (!value) return '';
  const parts = [];
  if (value.text !== undefined) parts.push(value.text || '(empty)');
  if (value.html !== undefined) parts.push(new DOMParser().parseFromString(value.html.replace(/<\/(p|h\d|li|div|blockquote)>|<br\b[^>]*>/gi, '$& '), 'text/html').body.textContent.trim() || '(empty)');
  if (value.href !== undefined) parts.push(`→ ${value.href || '(no address)'}`);
  if (value.alt !== undefined && kind === 'image') parts.push(`“${value.alt}”`);
  if (value.hidden) parts.push('Hidden from visitors');
  return parts.join('  ');
}

export default function WebviewPage() {
  usePageTitle('Webview');
  const { user } = useAuth();
  const { mainSite } = useMainSite();
  const { canEdit } = usePermissions();
  const isKoodh = !!(user?.is_network_admin || user?.is_system_admin);
  const mayEdit = canEdit('webview');

  const [sites, setSites] = useState(null);
  const [siteId, setSiteId] = useState(null);
  const [tab, setTab] = useState('website');
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(null); // null, {} (new) or the website
  const [setup, setSetup] = useState(false);
  const site = sites?.find((s) => s.id === siteId) || null;

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(API, { headers: { 'X-Main-Site-ID': mainSite.id } });
      setSites(data);
      setSiteId((id) => (data.some((s) => s.id === id) ? id : data[0]?.id || null));
    } catch (e) {
      setSites([]);
      problem(e, 'The websites could not be loaded');
    }
  }, [mainSite.id]);
  useEffect(() => { load(); }, [load]);

  const loadDetail = useCallback(async () => {
    if (!siteId) return setDetail(null);
    try {
      const { data } = await axios.get(`${API}/${siteId}/changes`);
      setDetail(data);
      setSites((all) => all.map((s) => (s.id === siteId ? data.site : s)));
    } catch (e) {
      problem(e, 'The changes could not be loaded');
    }
  }, [siteId]);
  useEffect(() => { setDetail(null); loadDetail(); }, [loadDetail]);

  const act = async (request, done) => {
    try { await request(); if (done) toast.success(done); } catch (e) { problem(e, 'That did not work. Try again.'); }
    loadDetail();
  };

  const remove = async () => {
    if (!await confirmAction({ title: `Remove ${site.name} from Clara?`, description: 'All changes made in Clara and their history are deleted. The website shows its own texts and photos again.', confirmLabel: 'Remove' })) return;
    try { await axios.delete(`${API}/${site.id}`); setSetup(false); load(); } catch (e) { problem(e, 'The website could not be removed'); }
  };

  if (!sites) return <LoadingSkeleton />;

  return (
    <div className="flex flex-col" data-testid="webview-page">
      <PageHeader
        title="Webview"
        subtitle={site ? 'Click something on your website to change it. Visitors see it after you publish.' : 'Change your website yourself'}
        tabs={site ? [
          { id: 'website', label: 'Website', testId: 'webview-tab-website' },
          { id: 'changes', label: 'Changes', count: site.drafts || undefined, testId: 'webview-tab-changes' },
          { id: 'history', label: 'History', testId: 'webview-tab-history' },
        ] : []}
        tab={tab}
        onTab={setTab}
        actions={<>
          {sites.length > 1 && (
            <Select value={siteId} onValueChange={setSiteId}>
              <SelectTrigger className="h-11 w-44 rounded-full bg-white" aria-label="Website"><SelectValue /></SelectTrigger>
              <SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          {isKoodh && site && <HeaderButton onClick={() => setSetup(true)} data-testid="webview-setup">Setup</HeaderButton>}
          {isKoodh && <HeaderButton primary={!site} onClick={() => setForm({})} data-testid="webview-add"><Plus className="w-4 h-4" />Connect website</HeaderButton>}
        </>}
      />

      {!site && (
        <div className="rounded-3xl bg-white clara-soft p-8 text-sm text-zinc-600 max-w-xl">
          {isKoodh ? 'No website is connected for this customer yet. Connect one and put the script on it; after that this page is in the customer\'s menu.'
            : 'No website is connected yet. Koodh does this for you.'}
        </div>
      )}
      {site && tab === 'website' && (mayEdit
        ? <Website key={site.id + site.url} site={site} isKoodh={isKoodh} onChange={loadDetail} onSetup={() => setSetup(true)} />
        : <div className="rounded-3xl bg-white clara-soft p-8 text-sm text-zinc-600">You can see the changes and the history, but you don't have the right to change this website.</div>)}
      {site && tab === 'changes' && <Changes detail={detail} mayEdit={mayEdit}
        onDiscard={(key) => act(() => axios.delete(`${API}/${site.id}/drafts`, { params: key ? { key } : {} }))}
        onPublish={() => act(() => axios.post(`${API}/${site.id}/publish`), 'The changes are live')} />}
      {site && tab === 'history' && <History detail={detail} mayEdit={mayEdit}
        onRestore={(number) => act(() => axios.post(`${API}/${site.id}/restore/${number}`), 'This version is live again')} />}

      {form && <WebsiteForm site={form} onClose={() => setForm(null)} onSaved={async (saved, isNew) => {
        setForm(null); await load(); setSiteId(saved.id); if (isNew) setSetup(true);
      }} />}
      {setup && site && <Setup site={site} onClose={() => setSetup(false)} onEdit={() => { setSetup(false); setForm(site); }} onRemove={remove} />}
    </div>
  );
}

/* ── The website with the editor on it ─────────────────────────────── */
function Website({ site, isKoodh, onChange, onSetup }) {
  const frame = useRef(null);
  const [address, setAddress] = useState(null);
  const [state, setState] = useState('loading'); // loading, ready, silent, ended
  const [width, setWidth] = useState('desktop');

  const open = useCallback(async () => {
    setState('loading');
    setAddress(null);
    try {
      const { data } = await axios.post(`${API}/${site.id}/open`);
      setAddress(data.url);
    } catch (e) {
      problem(e, 'The website could not be opened');
      setState('ended');
    }
  }, [site.id]);
  useEffect(() => { open(); }, [open]);

  useEffect(() => {
    if (!address || state !== 'loading') return undefined;
    const timer = setTimeout(() => setState('silent'), WAIT_MS);
    return () => clearTimeout(timer);
  }, [address, state]);

  useEffect(() => {
    const listen = (e) => {
      if (e.source !== frame.current?.contentWindow || e.data?.clara !== 'webview' || e.data.key !== site.key) return;
      if (e.data.event === 'ended') setState('ended');
      else setState('ready');
      if (['draft', 'published', 'fields'].includes(e.data.event)) onChange();
      if (e.data.event === 'published') toast.success('The changes are live');
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [site.key, onChange]);

  // A separate tab needs a code of its own. The tab opens first, or the browser blocks it as a pop-up.
  const openTab = async () => {
    const tab = window.open('about:blank', '_blank');
    try {
      const { data } = await axios.post(`${API}/${site.id}/open`);
      if (tab) { tab.opener = null; tab.location.replace(data.url); } else window.location.assign(data.url);
    } catch (e) {
      tab?.close();
      problem(e, 'The website could not be opened');
    }
  };

  return (
    <div className="rounded-3xl bg-white clara-soft overflow-hidden flex flex-col h-[calc(100vh-190px)] min-h-[480px]">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-zinc-100">
        <div className="hidden sm:flex">
          <PageTabs size="sm" value={width} onChange={setWidth} tabs={[
            { id: 'desktop', label: <Monitor className="w-4 h-4" aria-label="Computer" /> },
            { id: 'tablet', label: <Tablet className="w-4 h-4" aria-label="Tablet" /> },
            { id: 'phone', label: <Smartphone className="w-4 h-4" aria-label="Phone" /> },
          ]} />
        </div>
        <span className="text-xs text-zinc-500 truncate mr-auto">{site.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
        <Button variant="ghost" size="sm" onClick={open}><RotateCcw className="w-4 h-4 mr-1.5" />Reload</Button>
        <Button variant="ghost" size="sm" onClick={openTab} data-testid="webview-open-tab"><ExternalLink className="w-4 h-4 mr-1.5" />Open in a tab</Button>
      </div>
      <div className="relative flex-1 bg-zinc-100 flex justify-center">
        {address && (
          <iframe
            ref={frame} src={address} title={site.name} data-testid="webview-frame"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            className="h-full bg-white border-0 max-w-full transition-[width] duration-300" style={{ width: WIDTHS[width] }}
          />
        )}
        {state === 'silent' && (
          <Message title="The website can't be edited here">
            {isKoodh ? <>
              <p>Clara got no answer from the website. Either the script isn't on this page, or the website doesn't allow Clara to show it. Editing in a separate tab only needs the script.</p>
              <div className="flex flex-wrap gap-2 mt-4"><Button onClick={onSetup}>Show setup</Button><Button variant="outline" onClick={openTab}>Open in a tab</Button></div>
            </> : <>
              <p>Open it in a separate tab and change it there. If that doesn't work either, contact Koodh.</p>
              <Button className="mt-4" onClick={openTab}>Open in a tab</Button>
            </>}
          </Message>
        )}
        {state === 'ended' && (
          <Message title="Editing has ended"><p>Your saved changes are kept.</p><Button className="mt-4" onClick={open}>Continue editing</Button></Message>
        )}
      </div>
    </div>
  );
}

const Message = ({ title, children }) => (
  <div className="absolute inset-0 bg-zinc-100/95 flex items-center justify-center p-6">
    <div className="max-w-md rounded-3xl bg-white clara-soft p-7 text-sm text-zinc-600" role="status">
      <h2 className="text-base font-semibold text-zinc-900 mb-1.5">{title}</h2>{children}
    </div>
  </div>
);

/* ── What is waiting to be published ───────────────────────────────── */
function Side({ label, value, kind, fallback }) {
  const picture = kind === 'image' || kind === 'background';
  const src = value?.src ?? (picture ? fallback : null);
  return (
    <div className="min-w-0 flex-1">
      <p className="text-[11px] text-zinc-400 mb-1">{label}</p>
      {picture && /^https?:/.test(src || '') && <img src={src} alt="" className="h-20 max-w-full rounded-lg object-cover mb-1" />}
      <p className="text-sm text-zinc-700 whitespace-pre-line break-words line-clamp-4">{asText(value, kind) || (picture ? (value?.src ? '' : 'Original photo') : fallback || 'Original')}</p>
    </div>
  );
}

function Changes({ detail, mayEdit, onDiscard, onPublish }) {
  const [busy, setBusy] = useState(false);
  if (!detail) return <LoadingSkeleton />;
  const { drafts } = detail;
  if (!drafts.length) return <div className="rounded-3xl bg-white clara-soft p-8 text-sm text-zinc-600">Everything is published. New changes appear here first.</div>;
  return (
    <div className="rounded-3xl bg-white clara-soft divide-y divide-zinc-100">
      {drafts.map((d) => (
        <div key={d.key} className="p-5 flex flex-wrap sm:flex-nowrap items-start gap-4" data-testid="webview-change">
          <div className="w-full sm:w-44 shrink-0">
            <p className="text-sm font-medium text-zinc-900 break-words">{d.label}</p>
            <p className="text-xs text-zinc-500 truncate">{d.page === '/' ? 'Home page' : d.page}{d.draft_by ? `, by ${d.draft_by}` : ''}</p>
          </div>
          <Side label="Now" value={d.live} kind={d.type} fallback={d.original} />
          <Side label="After publishing" value={d.draft} kind={d.type} fallback={d.original} />
          {mayEdit && <Button variant="ghost" size="sm" onClick={() => onDiscard(d.key)} aria-label={`Discard the change of ${d.label}`}><Undo2 className="w-4 h-4 mr-1.5" />Discard</Button>}
        </div>
      ))}
      {mayEdit && (
        <div className="p-4 flex justify-end gap-2">
          <Button variant="outline" onClick={async () => { if (await confirmAction({ title: 'Discard all changes?', description: 'The website stays as it is now.', confirmLabel: 'Discard' })) onDiscard(); }}>Discard all</Button>
          <Button disabled={busy} onClick={async () => { setBusy(true); await onPublish(); setBusy(false); }} data-testid="webview-publish">Publish</Button>
        </div>
      )}
    </div>
  );
}

/* ── Earlier versions ──────────────────────────────────────────────── */
function History({ detail, mayEdit, onRestore }) {
  if (!detail) return <LoadingSkeleton />;
  const { versions, site } = detail;
  const what = (v) => (v.restored === 0 ? 'Back to the original website' : v.restored ? `Version ${v.restored} restored` : v.changed.join(', '));
  const restore = async (number, name) => {
    if (await confirmAction({ title: `Put ${name} live again?`, description: 'Visitors see it right away. Changes that are not published yet stay in the list of changes.', confirmLabel: 'Put live' })) onRestore(number);
  };
  return (
    <div className="rounded-3xl bg-white clara-soft divide-y divide-zinc-100">
      {versions.map((v) => (
        <div key={v.number} className="p-5 flex items-center gap-4">
          <div className="min-w-0 mr-auto">
            <p className="text-sm font-medium text-zinc-900">Version {v.number}{v.number === site.version && <span className="ml-2 text-xs font-normal text-emerald-700">Live now</span>}</p>
            <p className="text-xs text-zinc-500">{when(v.at)}{v.by ? `, ${v.by}` : ''}</p>
            <p className="text-sm text-zinc-600 mt-1 break-words line-clamp-2">{what(v)}</p>
          </div>
          {mayEdit && v.number !== site.version && <Button variant="outline" size="sm" onClick={() => restore(v.number, `version ${v.number}`)}>Restore</Button>}
        </div>
      ))}
      <div className="p-5 flex items-center gap-4">
        <div className="mr-auto"><p className="text-sm font-medium text-zinc-900">Original website</p><p className="text-xs text-zinc-500">As it was built, without changes from Clara</p></div>
        {mayEdit && site.version > 0 && <Button variant="outline" size="sm" onClick={() => restore(0, 'the original website')}>Restore</Button>}
      </div>
    </div>
  );
}

/* ── For Koodh: connect and set up ─────────────────────────────────── */
function WebsiteForm({ site, onClose, onSaved }) {
  const [name, setName] = useState(site.name || '');
  const [url, setUrl] = useState(site.url || '');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = site.id ? await axios.put(`${API}/${site.id}`, { name, url }) : await axios.post(API, { name, url });
      onSaved(data, !site.id);
    } catch (err) {
      problem(err, 'The website could not be saved');
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={save}>
          <DialogHeader>
            <DialogTitle>{site.id ? 'Change website' : 'Connect website'}</DialogTitle>
            <DialogDescription>The website the customer will change in Clara.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-5">
            <div><Label htmlFor="wv-name">Name</Label><Input id="wv-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></div>
            <div><Label htmlFor="wv-url">Address</Label><Input id="wv-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.example.be" required /></div>
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{site.id ? 'Save' : 'Connect'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CopyBlock({ title, text, children }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { toast.error('Copying is not allowed by the browser'); }
  };
  return (
    <section>
      <div className="flex items-center gap-2 mb-1.5">
        <h3 className="text-sm font-medium text-zinc-900 mr-auto">{title}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={copy}>{done ? <Check className="w-4 h-4 mr-1.5" /> : <Copy className="w-4 h-4 mr-1.5" />}{done ? 'Copied' : 'Copy'}</Button>
      </div>
      {children && <p className="text-sm text-zinc-500 mb-2">{children}</p>}
      <pre className="rounded-xl bg-zinc-100 text-zinc-800 text-xs p-3 overflow-x-auto max-h-48">{text}</pre>
    </section>
  );
}

function Setup({ site, onClose, onEdit, onRemove }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Set up {site.name}</DialogTitle>
          <DialogDescription>
            {site.seen_at ? `The website works with Webview: ${site.fields} ${site.fields === 1 ? 'part' : 'parts'} can be changed.` : 'The website has not been opened with the script yet.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-6 py-3 min-w-0">
          <CopyBlock title="Everything for Claude or a developer" text={instructions(site, CLARA)}>Paste this in the thread where the website is made. It holds all the steps below.</CopyBlock>
          <CopyBlock title="1. Script in the head of every page" text={snippet(site)} />
          <CopyBlock title="2. Mark what the customer may change" text={EXAMPLES} />
          <CopyBlock title="3. Let Clara show the website" text={frameSetting(CLARA)}>In the VDC, in the environment of the application. Deploy the website after that.</CopyBlock>
          <CopyBlock title="Published values as JSON" text={site.json_url}>For a website that builds its pages on the server.</CopyBlock>
        </div>
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" className="text-red-700" onClick={onRemove}>Remove from Clara</Button>
          <Button variant="outline" onClick={onEdit}>Change name or address</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
