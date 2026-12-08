/* eslint-disable */
import { useState, useRef } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from 'sonner';
import { useBranding } from '../../context/BrandingContext';
import { useAuth } from '../../context/AuthContext';
import {
  Type,
  Image,
  Loader2,
  Star,
  Check,
} from 'lucide-react';

const API = process.env.REACT_APP_BACKEND_URL;

export default function BrandingSettings() {
  const { branding, refreshBranding } = useBranding();
  const { token } = useAuth();
  const [saving, setSaving] = useState(false);
  const [platformName, setPlatformName] = useState(branding.platform_name || 'Clara');
  const [uploading, setUploading] = useState(null);
  const logoInputRef = useRef(null);
  const faviconInputRef = useRef(null);

  const headers = { Authorization: `Bearer ${token}` };

  const saveBranding = async (updates) => {
    setSaving(true);
    try {
      await fetch(`${API}/api/branding`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      await refreshBranding();
      toast.success('Branding updated');
    } catch {
      toast.error('Failed to save');
    }
    setSaving(false);
  };

  const uploadFile = async (endpoint, file) => {
    const formData = new FormData();
    formData.append('file', file);
    setUploading(endpoint);
    try {
      await fetch(`${API}/api/branding/${endpoint}`, {
        method: 'POST',
        headers,
        body: formData,
      });
      await refreshBranding();
      toast.success('Uploaded successfully');
    } catch {
      toast.error('Upload failed');
    }
    setUploading(null);
  };

  const resolveUrl = (url) => {
    if (!url) return null;
    return url.startsWith('/') ? `${API}${url}` : url;
  };

  const assetRow = (kind) => {
    const isLogo = kind === 'logo';
    const url = isLogo ? branding.logo_url : branding.favicon_url;
    const busy = uploading === (isLogo ? 'upload-logo' : 'upload-favicon');
    const pick = () => (isLogo ? logoInputRef : faviconInputRef).current?.click();
    return (
      <div className="flex items-center gap-4 px-5 py-4" data-testid={`branding-card-${kind}`}>
        <div className="w-16 h-16 rounded-2xl clara-well flex items-center justify-center shrink-0 overflow-hidden">
          {url
            ? <img src={resolveUrl(url)} alt={isLogo ? 'Logo' : 'Favicon'} className={isLogo ? 'max-w-[52px] max-h-[40px] object-contain' : 'w-8 h-8 object-contain'} data-testid={isLogo ? 'logo-preview' : 'favicon-preview'} />
            : (isLogo ? <Image className="w-5 h-5 text-zinc-300" /> : <Star className="w-5 h-5 text-zinc-300" />)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-zinc-900">{isLogo ? 'Logo' : 'Favicon'}</p>
          <p className="text-[12px] text-zinc-500">{isLogo ? 'PNG, JPG, SVG or WebP. Shown in the menu and headers.' : '.ico, PNG or SVG. Shown in the browser tab.'}</p>
        </div>
        <Button variant="outline" size="sm" onClick={pick} disabled={busy} data-testid={isLogo ? undefined : 'upload-favicon-btn'}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          {url ? 'Replace' : 'Upload'}
        </Button>
      </div>
    );
  };

  const name = branding.platform_name || 'Clara';
  const showImage = branding.logo_type === 'image' && branding.logo_url;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] items-start" data-testid="branding-settings">
      <div className="clara-card divide-y divide-black/[0.05]">
        <div className="px-5 py-4" data-testid="branding-card-name">
          <p className="text-sm font-medium text-zinc-900">Platform name</p>
          <p className="text-[12px] text-zinc-500">Shown in the menu, on the login page and in emails.</p>
          <div className="flex gap-2 mt-3">
            <Input
              data-testid="platform-name-input"
              value={platformName}
              onChange={(e) => setPlatformName(e.target.value)}
              placeholder="Clara"
              className="max-w-sm"
            />
            <Button
              data-testid="save-platform-name-btn"
              onClick={() => saveBranding({ platform_name: platformName })}
              disabled={saving || platformName === branding.platform_name}
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Save
            </Button>
          </div>
        </div>

        <div className="px-5 py-4 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-zinc-900">Menu shows</p>
            <p className="text-[12px] text-zinc-500">Use the name as text, or your uploaded logo.</p>
          </div>
          <div className="flex p-1 rounded-full bg-zinc-100">
            {[{ id: 'text', label: 'Name', icon: Type }, { id: 'image', label: 'Logo', icon: Image }].map(o => (
              <button
                key={o.id}
                data-testid={`logo-type-${o.id}`}
                onClick={() => (o.id === 'image' && !branding.logo_url) ? logoInputRef.current?.click() : saveBranding({ logo_type: o.id })}
                className={`h-8 px-3.5 rounded-full text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors ${branding.logo_type === o.id ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-800'}`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {assetRow('logo')}
        {assetRow('favicon')}
      </div>

      <div className="space-y-3">
        <p className="text-[12px] font-medium text-zinc-500 px-1">Preview</p>
        <div className="clara-card p-4 space-y-4">
          <div className="flex items-center gap-2 h-9 px-3 rounded-xl bg-zinc-100">
            {branding.favicon_url ? <img src={resolveUrl(branding.favicon_url)} alt="" className="w-4 h-4 object-contain" /> : <span className="w-4 h-4 rounded bg-zinc-300" />}
            <span className="text-[12px] text-zinc-600 truncate">{name}</span>
          </div>
          <div className="flex items-center gap-3 h-14 px-4 rounded-2xl clara-well">
            {showImage
              ? <img src={resolveUrl(branding.logo_url)} alt="" className="h-7 max-w-[160px] object-contain" />
              : <span className="font-display font-bold text-[20px] tracking-tight text-zinc-900">{name}</span>}
          </div>
          <p className="text-[11px] text-zinc-400">Browser tab and menu, as your users see them.</p>
        </div>
      </div>

      {/* Hidden file inputs */}
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/svg+xml,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files[0]) uploadFile('upload-logo', e.target.files[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={faviconInputRef}
        type="file"
        accept=".ico,image/png,image/svg+xml"
        className="hidden"
        onChange={(e) => {
          if (e.target.files[0]) uploadFile('upload-favicon', e.target.files[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
