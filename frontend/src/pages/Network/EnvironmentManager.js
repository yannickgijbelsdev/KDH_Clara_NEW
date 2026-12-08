/* eslint-disable */
import { useState, useEffect, useCallback } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { useAuth } from '../../context/AuthContext';
import { HeaderButton } from '../../components/shell/PageHeader';
import { StatRow, Section, ListCard, ListRow, RowIcon, RowButton, Pill, EmptyState, initials } from '../../components/shell/Overview';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../../components/ui/alert-dialog';
import { toast } from 'sonner';
import {
  Server,
  Plus,
  Edit,
  Users,
  Globe,
  Shield,
  Copy,
} from 'lucide-react';
import CreateEnvironmentWizard from '../../components/workspace/CreateEnvironmentWizard';

const API = process.env.REACT_APP_BACKEND_URL;

const DEFAULT_COLORS = ['#ef4444', '#7c1ac8', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899', '#06b6d4'];

export default function EnvironmentManager() {
  const { token, user } = useAuth();
  const [environments, setEnvironments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [envDialog, setEnvDialog] = useState(false);
  const [createWizardOpen, setCreateWizardOpen] = useState(false);
  const [editingEnv, setEditingEnv] = useState(null);
  const [envForm, setEnvForm] = useState({ name: '', slug: '', description: '', color: '#3b82f6', max_racks: 5 });
  const [deleteDialog, setDeleteDialog] = useState({ open: false, id: '', name: '' });

  // Admin management
  const [adminDialog, setAdminDialog] = useState({ open: false, envId: '', envName: '' });
  const [envAdmins, setEnvAdmins] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState('');

  // Copy site
  const [copyDialog, setCopyDialog] = useState({ open: false, envId: '', envName: '' });
  const [availableSites, setAvailableSites] = useState([]);
  const [selectedSiteId, setSelectedSiteId] = useState('');

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const isSystemAdmin = user?.is_system_admin;

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/environments`, { headers });
      setEnvironments(await res.json());
    } catch { toast.error('Failed to load environments'); }
    setLoading(false);
  }, [token]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ---- Environment CRUD ----
  const openCreate = () => {
    setCreateWizardOpen(true);
  };

  const openEdit = (env) => {
    setEditingEnv(env);
    setEnvForm({ name: env.name, slug: env.slug, description: env.description || '', color: env.color || '#3b82f6', max_racks: env.max_racks || 5 });
    setEnvDialog(true);
  };

  const saveEnv = async () => {
    try {
      const url = editingEnv ? `${API}/api/environments/${editingEnv.id}` : `${API}/api/environments`;
      const method = editingEnv ? 'PUT' : 'POST';
      const body = editingEnv
        ? { name: envForm.name, description: envForm.description, color: envForm.color, max_racks: envForm.max_racks }
        : envForm;
      const res = await fetch(url, { method, headers, body: JSON.stringify(body) });
      if (!res.ok) { const err = await res.json(); toast.error(err.detail); return; }
      toast.success(editingEnv ? 'Environment updated' : 'Environment created');
      setEnvDialog(false);
      fetchData();
    } catch { toast.error('Failed to save environment'); }
  };

  const confirmDelete = async () => {
    try {
      const res = await fetch(`${API}/api/environments/${deleteDialog.id}`, { method: 'DELETE', headers });
      if (!res.ok) { const err = await res.json(); toast.error(err.detail); }
      else { toast.success('Environment deleted'); fetchData(); }
    } catch { toast.error('Delete failed'); }
    setDeleteDialog({ open: false, id: '', name: '' });
  };

  // ---- Admin management ----
  const openAdminDialog = async (envId, envName) => {
    setAdminDialog({ open: true, envId, envName });
    try {
      const [adminsRes, usersRes] = await Promise.all([
        fetch(`${API}/api/environments/${envId}/admins`, { headers }),
        fetch(`${API}/api/users`, { headers }),
      ]);
      setEnvAdmins(await adminsRes.json());
      const usersData = await usersRes.json();
      setAllUsers(Array.isArray(usersData) ? usersData : []);
    } catch { toast.error('Failed to load admins'); }
  };

  const addAdmin = async () => {
    if (!selectedUserId) return;
    try {
      const res = await fetch(`${API}/api/environments/${adminDialog.envId}/admins`, {
        method: 'POST', headers, body: JSON.stringify({ user_id: selectedUserId }),
      });
      if (!res.ok) { const err = await res.json(); toast.error(err.detail); return; }
      toast.success('Admin added');
      setSelectedUserId('');
      openAdminDialog(adminDialog.envId, adminDialog.envName);
      fetchData();
    } catch { toast.error('Failed to add admin'); }
  };

  const removeAdmin = async (adminId) => {
    try {
      const res = await fetch(`${API}/api/environments/${adminDialog.envId}/admins/${adminId}`, { method: 'DELETE', headers });
      if (!res.ok) { const err = await res.json(); toast.error(err.detail); return; }
      toast.success('Admin removed');
      openAdminDialog(adminDialog.envId, adminDialog.envName);
      fetchData();
    } catch { toast.error('Failed to remove admin'); }
  };

  // ---- Toggle S3 ----
  const toggleS3 = async (envId, currentValue) => {
    try {
      const res = await fetch(`${API}/api/environments/${envId}`, {
        method: 'PUT', headers, body: JSON.stringify({ s3_enabled: !currentValue }),
      });
      if (!res.ok) { const err = await res.json(); toast.error(err.detail); return; }
      toast.success(`Cloud Resources ${!currentValue ? 'enabled' : 'disabled'}`);
      fetchData();
    } catch { toast.error('Failed to update environment'); }
  };

  // ---- Copy site ----
  const openCopyDialog = async (envId, envName) => {
    setCopyDialog({ open: true, envId, envName });
    try {
      const res = await fetch(`${API}/api/main-sites/my/access`, { headers });
      const data = await res.json();
      setAvailableSites(data.main_sites || []);
    } catch { toast.error('Failed to load sites'); }
  };

  const copySite = async () => {
    if (!selectedSiteId) return;
    try {
      const res = await fetch(`${API}/api/environments/${copyDialog.envId}/copy-site/${selectedSiteId}`, {
        method: 'POST', headers,
      });
      if (!res.ok) { const err = await res.json(); toast.error(err.detail); return; }
      toast.success('Site copied to environment');
      setCopyDialog({ open: false, envId: '', envName: '' });
      fetchData();
    } catch { toast.error('Failed to copy site'); }
  };

  if (loading) {
    return <div className="w-full py-2"><LoadingSkeleton /></div>;
  }

  return (
    <div className="space-y-6" data-testid="environment-manager">
      <div className="flex flex-wrap items-center gap-3">
        <StatRow className="flex-1" items={[
          { label: 'Environments', value: environments.length, icon: Server, tone: 'brand' },
          { label: 'Sites', value: environments.reduce((n, e) => n + (e.site_count || 0), 0), icon: Globe, tone: 'neutral' },
          { label: 'Admins', value: environments.reduce((n, e) => n + (e.admin_count || 0), 0), icon: Users, tone: 'neutral' },
          { label: 'Cloud storage', value: environments.filter(e => e.s3_enabled !== false).length, hint: `of ${environments.length} environments`, ratio: environments.length ? environments.filter(e => e.s3_enabled !== false).length / environments.length : 0, tone: 'green' },
        ]} />
      </div>

      <Section
        title="All environments"
        count={environments.length}
        hint={isSystemAdmin ? 'You are signed in as system administrator.' : undefined}
        actions={isSystemAdmin && <HeaderButton primary icon={Plus} onClick={openCreate} data-testid="create-env-btn">New environment</HeaderButton>}
      >
        {environments.length === 0 ? (
          <EmptyState icon={Server} title="No environments yet" hint="An environment groups sites, racks and admins." />
        ) : (
          <ListCard>
            {environments.map((env) => {
              const color = env.color || '#3b82f6';
              const cloud = env.s3_enabled !== false;
              return (
                <ListRow
                  key={env.id}
                  testId={`env-card-${env.slug}`}
                  lead={
                    <RowIcon color={color}>{initials(env.name)}</RowIcon>
                  }
                  title={<span className="inline-flex items-center gap-2">{env.name}{env.is_default && <Pill tone="brand">Default</Pill>}</span>}
                  meta={[
                    env.description,
                    `${env.site_count || 0} site${(env.site_count || 0) === 1 ? '' : 's'}`,
                    `${env.admin_count || 0} admin${(env.admin_count || 0) === 1 ? '' : 's'}`,
                    `max ${env.max_racks || 5} racks`,
                  ].filter(Boolean).join(' · ')}
                >
                  <Pill tone={cloud ? 'green' : 'neutral'} dot>{cloud ? 'Cloud' : 'No cloud'}</Pill>
                  {isSystemAdmin && (
                    <span className="flex items-center gap-0.5 ml-1">
                      <RowButton icon={Edit} title="Edit" onClick={(e) => { e.stopPropagation(); openEdit(env); }}>Edit</RowButton>
                      <RowButton icon={Shield} title="Admins" onClick={(e) => { e.stopPropagation(); openAdminDialog(env.id, env.name); }}>Admins</RowButton>
                      <RowButton icon={Copy} title="Copy a site into this environment" onClick={(e) => { e.stopPropagation(); openCopyDialog(env.id, env.name); }}>Copy site</RowButton>
                    </span>
                  )}
                </ListRow>
              );
            })}
          </ListCard>
        )}
      </Section>

      {/* Create Wizard */}
      <CreateEnvironmentWizard
        open={createWizardOpen}
        onClose={() => setCreateWizardOpen(false)}
        onCreated={fetchData}
        token={token}
      />

      {/* Edit Dialog (simpler - no deploy animation needed) */}
      <Dialog open={envDialog} onOpenChange={setEnvDialog}>
        <DialogContent className="bg-white border-zinc-200 max-w-md">
          <DialogHeader><DialogTitle className="text-zinc-900">Edit Environment</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div><Label className="text-zinc-700">Name</Label><Input value={envForm.name} onChange={e => setEnvForm(p => ({ ...p, name: e.target.value }))} placeholder="Staging" className="bg-white border-zinc-300 text-zinc-900" data-testid="env-name-input" /></div>
              <div><Label className="text-zinc-700">Slug</Label><Input value={envForm.slug} onChange={e => setEnvForm(p => ({ ...p, slug: e.target.value }))} placeholder="staging" className="bg-white border-zinc-300 text-zinc-900 font-mono" data-testid="env-slug-input" /></div>
            </div>
            <div><Label className="text-zinc-700">Description</Label><Input value={envForm.description} onChange={e => setEnvForm(p => ({ ...p, description: e.target.value }))} placeholder="Test environment" className="bg-white border-zinc-300 text-zinc-900" /></div>
            <div>
              <Label className="text-zinc-700">Color</Label>
              <div className="flex gap-2 mt-1">
                {DEFAULT_COLORS.map(c => (
                  <button key={c} onClick={() => setEnvForm(p => ({ ...p, color: c }))}
                    className={`w-7 h-7 rounded-full border-2 transition-all ${envForm.color === c ? 'border-zinc-900 scale-110' : 'border-transparent opacity-60 hover:opacity-100'}`}
                    style={{ backgroundColor: c }} />
                ))}
              </div>
            </div>
            <div>
              <Label className="text-zinc-700">Maximum Racks</Label>
              <div className="flex items-center gap-3 mt-1">
                <div className="flex items-center bg-white border border-zinc-200 rounded-xl overflow-hidden">
                  <button onClick={() => setEnvForm(p => ({ ...p, max_racks: Math.max(1, (p.max_racks || 5) - 1) }))} className="px-3 py-1.5 text-zinc-500 hover:bg-zinc-50 font-bold">-</button>
                  <span className="px-4 py-1.5 font-bold text-zinc-900 tabular-nums">{envForm.max_racks || 5}</span>
                  <button onClick={() => setEnvForm(p => ({ ...p, max_racks: Math.min(50, (p.max_racks || 5) + 1) }))} className="px-3 py-1.5 text-zinc-500 hover:bg-zinc-50 font-bold">+</button>
                </div>
                <span className="text-sm text-zinc-500">racks</span>
              </div>
            </div>
          </div>
          <DialogFooter className="flex !justify-between">
            {editingEnv && !editingEnv.is_default ? (
              <Button variant="ghost" className="text-[#7380b6] hover:text-[#7380b6] hover:bg-[#7380b6]/10 gap-1.5" onClick={() => { setEnvDialog(false); setDeleteDialog({ open: true, id: editingEnv.id, name: editingEnv.name }); }} data-testid="env-delete-btn">
                Delete
              </Button>
            ) : <div />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setEnvDialog(false)}>Cancel</Button>
              <Button onClick={saveEnv} disabled={!envForm.name || !envForm.slug} data-testid="save-env-btn">Update</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Admin Dialog */}
      <Dialog open={adminDialog.open} onOpenChange={open => !open && setAdminDialog(prev => ({ ...prev, open: false }))}>
        <DialogContent className="bg-white border-zinc-200 max-w-md">
          <DialogHeader><DialogTitle className="text-zinc-900">Admins - {adminDialog.envName}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {envAdmins.map(a => (
              <div key={a.id} className="flex items-center justify-between bg-zinc-50 rounded-lg px-3 py-2">
                <div>
                  <p className="text-sm text-zinc-800 flex items-center gap-1.5">
                    {a.user_name}
                  </p>
                  <p className="text-xs text-zinc-500">{a.user_email}</p>
                </div>
                {isSystemAdmin && !a.is_system_admin && (
                  <Button size="sm" variant="ghost" onClick={() => removeAdmin(a.id)} className="h-7 text-xs text-[#7380b6]">Remove</Button>
                )}
              </div>
            ))}
            {isSystemAdmin && (
              <div className="flex gap-2 pt-2 border-t border-zinc-100">
                <select className="flex-1 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-800"
                  value={selectedUserId} onChange={e => setSelectedUserId(e.target.value)}>
                  <option value="">Select user...</option>
                  {allUsers.filter(u => !envAdmins.some(a => a.user_id === u.id)).map(u => (
                    <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
                  ))}
                </select>
                <Button size="sm" onClick={addAdmin} disabled={!selectedUserId}>Add</Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Copy Site Dialog */}
      <Dialog open={copyDialog.open} onOpenChange={open => !open && setCopyDialog(prev => ({ ...prev, open: false }))}>
        <DialogContent className="bg-white border-zinc-200 max-w-md">
          <DialogHeader><DialogTitle className="text-zinc-900">Copy Site to {copyDialog.envName}</DialogTitle></DialogHeader>
          <p className="text-sm text-zinc-500">Select a site to copy its structure (features, roles). Data will not be copied.</p>
          <select className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-800"
            value={selectedSiteId} onChange={e => setSelectedSiteId(e.target.value)} data-testid="copy-site-select">
            <option value="">Select a site...</option>
            {availableSites.map(s => (
              <option key={s.id} value={s.id}>{s.name} {s.environment_name ? `(${s.environment_name})` : ''}</option>
            ))}
          </select>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCopyDialog(prev => ({ ...prev, open: false }))}>Cancel</Button>
            <Button onClick={copySite} disabled={!selectedSiteId} data-testid="copy-site-btn">Copy Site</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={deleteDialog.open} onOpenChange={open => !open && setDeleteDialog(prev => ({ ...prev, open: false }))}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900">Delete Environment?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete "{deleteDialog.name}". Sites in this environment will be moved to Production.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-[#7380b6] hover:bg-[#5f6ca3]">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
