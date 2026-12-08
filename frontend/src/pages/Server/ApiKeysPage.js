/* eslint-disable */
import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useMainSite } from '../../context/MainSiteContext';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { toast } from 'sonner';
import { Plus, Trash2, Copy, Eye, EyeOff } from 'lucide-react';
import { confirmAction, promptText } from '../../lib/dialogs';
import { PageHeader, HeaderButton, PageTabs } from '../../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

export default function ApiKeysPage() {
  const { mainSite } = useMainSite();
  const [keys, setKeys] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState(null);
  const [showKey, setShowKey] = useState(false);

  const fetchKeys = useCallback(async () => {
    if (!mainSite) return;
    try {
      const { data } = await axios.get(`${API}/xml-imports/api-keys?main_site_id=${mainSite.id}`);
      setKeys(data);
    } catch { toast.error('Failed to load API keys'); }
  }, [mainSite]);

  useEffect(() => { fetchKeys(); }, [fetchKeys]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setCreating(true);
    try {
      const { data } = await axios.post(`${API}/xml-imports/api-keys`, {
        name: newKeyName,
        main_site_id: mainSite.id,
      });
      setNewKey(data.api_key);
      setNewKeyName('');
      setShowCreate(false);
      toast.success('API key created');
      fetchKeys();
    } catch { toast.error('Failed to create key'); }
    setCreating(false);
  };

  const handleDelete = async (id) => {
    if (!await confirmAction('Deactivate this API key?')) return;
    try {
      await axios.delete(`${API}/xml-imports/api-keys/${id}`);
      toast.success('API key deactivated');
      fetchKeys();
    } catch { toast.error('Failed to delete'); }
  };

  const copyKey = () => {
    if (newKey) {
      navigator.clipboard.writeText(newKey);
      toast.success('API key copied to clipboard');
    }
  };

  return (
    <div className="space-y-6" data-testid="api-keys-page">
      <PageHeader
        className="!mb-0"
        title="API keys"
        subtitle="Keys that let outside sync agents talk to Clara"
        actions={<HeaderButton primary icon={Plus} onClick={() => { setShowCreate(true); setNewKey(null); }} data-testid="create-key-btn">New API key</HeaderButton>}
      />

      {/* New key reveal */}
      {newKey && (
        <div className="bg-[#7380b6]/5 border border-[#7380b6]/20 rounded-full p-5" data-testid="new-key-reveal">
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <p className="text-sm font-medium text-[#7380b6]">New API Key Created</p>
              <p className="text-xs text-zinc-400 mt-1">Copy this key now. It will not be shown again.</p>
              <div className="mt-3 flex items-center gap-2">
                <div className="flex-1 bg-zinc-900 border border-zinc-300 rounded-lg px-3 py-2 font-mono text-sm text-white flex items-center gap-2">
                  {showKey ? newKey : '•'.repeat(40)}
                  <button onClick={() => setShowKey(!showKey)} className="text-zinc-500 hover:text-zinc-600 ml-auto">
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <Button size="sm" onClick={copyKey} className="bg-zinc-100 hover:bg-zinc-200 text-zinc-700" data-testid="copy-key-btn">
                  <Copy className="w-4 h-4" />
                </Button>
              </div>
              <div className="mt-3 bg-white/60 border border-zinc-200 rounded-lg p-3">
                <p className="text-xs text-zinc-500 mb-1">Usage example:</p>
                <code className="text-xs text-zinc-400 font-mono">
                  curl -X POST {process.env.REACT_APP_BACKEND_URL}/api/xml-imports/agent/upload \<br/>
                  &nbsp;&nbsp;-H "Authorization: Bearer {showKey ? newKey : '<API_KEY>'}" \<br/>
                  &nbsp;&nbsp;-F "file=@yourfile.xml"
                </code>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create form */}
      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white/60 border border-zinc-200 rounded-xl p-4 flex items-end gap-3" data-testid="create-key-form">
          <div className="flex-1">
            <Label className="text-zinc-400 text-xs">Key name</Label>
            <Input
              value={newKeyName}
              onChange={e => setNewKeyName(e.target.value)}
              placeholder="e.g. Production Sync Agent"
              className="bg-zinc-50 border-zinc-200 text-zinc-900 mt-1"
              autoFocus
              data-testid="key-name-input"
            />
          </div>
          <Button type="submit" disabled={creating} className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white" data-testid="save-key-btn">
            {creating ? 'Creating...' : 'Create Key'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setShowCreate(false)} className="text-zinc-400">Cancel</Button>
        </form>
      )}

      {/* Keys list */}
      <div className="bg-white/60 border border-zinc-200 rounded-xl overflow-hidden">
        {keys.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-zinc-500 text-sm">No API keys yet</p>
            <p className="text-zinc-600 text-xs mt-1">Create a key to allow sync agents to upload XML files</p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-800">
            {keys.map(k => (
              <div key={k.id} className={`flex items-center px-4 py-3 gap-3 ${!k.active ? 'opacity-40' : ''}`} data-testid={`key-${k.id}`}>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-zinc-700 font-medium">{k.name}</span>
                    {!k.active && <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#7380b6]/10 text-[#7380b6]">Inactive</span>}
                  </div>
                  <div className="flex items-center gap-3 mt-0.5">
                    <span className="text-xs text-zinc-500 font-mono">{k.key_prefix}</span>
                    <span className="text-[10px] text-zinc-600">Created {new Date(k.created_at).toLocaleDateString('en-GB')}</span>
                    {k.last_used && (
                      <span className="text-[10px] text-zinc-600 flex items-center gap-1">
                        Last used {new Date(k.last_used).toLocaleDateString('en-GB')}
                      </span>
                    )}
                  </div>
                </div>
                {k.active && (
                  <button onClick={() => handleDelete(k.id)} className="p-1.5 rounded hover:bg-[#7380b6]/20 text-zinc-500 hover:text-[#7380b6]" title="Deactivate">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
