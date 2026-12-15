/* eslint-disable */
import axios from 'axios';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { HeaderButton } from '../../components/shell/PageHeader';
import { StatRow, Section, ListCard, ListRow, RowButton, Pill, EmptyState } from '../../components/shell/Overview';
import { KoodhMark } from '../../components/support/SupportQueue';
import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../components/ui/dialog';
import { Switch } from '../../components/ui/switch';
import { toast } from 'sonner';
import {
  Shield,
  Trash2,
  Edit,
  Copy,
  Eye,
  Settings,
  Users,
  Globe,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { getAvatarUrl } from '../../utils/avatar';
import { confirmAction, promptText } from '../../lib/dialogs';

const API = process.env.REACT_APP_BACKEND_URL;

const PERMISSION_CATEGORIES = [
  { id: 'manage_sites', label: 'Manage Main Sites', description: 'Create, edit and delete sites', icon: Globe },
  { id: 'manage_users', label: 'Manage Users', description: 'Invite and assign roles', icon: Users },
  { id: 'manage_roles', label: 'Manage Roles', description: 'Create and edit roles', icon: ShieldCheck },
  { id: 'view_firewall', label: 'View Firewall', description: 'Firewall logs and sessions', icon: Shield },
  { id: 'view_logs', label: 'View Activity Logs', description: 'View audit logs', icon: Eye },
  { id: 'manage_settings', label: 'Manage Settings', description: 'System configuration', icon: Settings },
];

export default function NetworkAdminManager({ open, onClose, inline = false }) {
  const { token, user } = useAuth();
  const [admins, setAdmins] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState(null);
  const [formData, setFormData] = useState({ name: '', email: '' });
  const [permissions, setPermissions] = useState({});
  const [readOnly, setReadOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tempPassword, setTempPassword] = useState(null);

  const toggleStaff = async (admin) => {
    const enabled = !admin.is_support_staff;
    setAdmins((cur) => cur.map((a) => (a.id === admin.id ? { ...a, is_support_staff: enabled } : a)));
    try {
      await axios.put(`${API}/api/support-staff/members/${admin.id}`, { enabled });
      toast.success(enabled ? `${admin.name} is now Koodh Support Staff` : `${admin.name} left Koodh Support Staff`);
    } catch (e) {
      setAdmins((cur) => cur.map((a) => (a.id === admin.id ? { ...a, is_support_staff: !enabled } : a)));
      toast.error(e.response?.data?.detail || 'Could not change this');
    }
  };

  // With Noxdock, dev mode is chosen per colleague in Noxdock (Koodh Support staff → Accounts)
  const [devInNoxdock, setDevInNoxdock] = useState(false);
  useEffect(() => {
    axios.get(`${API}/api/noxdock/status`).then(({ data }) => setDevInNoxdock(!!data?.enabled)).catch(() => {});
  }, []);

  const toggleDev = async (admin) => {
    if (devInNoxdock) { toast.info('Dev mode is set per colleague in Noxdock now — Koodh Support staff → Accounts'); return; }
    const enabled = !admin.dev_mode_access;
    setAdmins((cur) => cur.map((a) => (a.id === admin.id ? { ...a, dev_mode_access: enabled } : a)));
    try {
      await axios.put(`${API}/api/support-staff/members/${admin.id}/dev-mode`, { enabled });
      toast.success(enabled ? `${admin.name} gets development mode (on at sign-in)` : `${admin.name} no longer has development mode`);
    } catch (e) {
      setAdmins((cur) => cur.map((a) => (a.id === admin.id ? { ...a, dev_mode_access: !enabled } : a)));
      toast.error(e.response?.data?.detail || 'Could not change this');
    }
  };

  const isPrimary = user?.is_primary_network_admin;
  const isNetworkAdmin = user?.is_network_admin || user?.role === 'admin';

  useEffect(() => {
    if (open) { fetchAdmins(); fetchAllUsers(); }
  }, [open]);

  const fetchAllUsers = async () => {
    try {
      const res = await fetch(`${API}/api/users`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) setAllUsers(await res.json());
    } catch { /* noop */ }
  };

  const fetchAdmins = async () => {
    try {
      const res = await fetch(`${API}/api/users/network-admins`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) setAdmins(await res.json());
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleAdd = async () => {
    if (!formData.name || !formData.email) {
      toast.error('Name and email are required');
      return;
    }
    setSaving(true);
    try {
      const na_permissions = { ...permissions, read_only: readOnly };
      const res = await fetch(`${API}/api/users/network-admins`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: formData.name, email: formData.email, network_permissions: na_permissions })
      });
      const data = await res.json();
      if (res.ok) {
        toast.success('Network admin created');
        if (data.temp_password) setTempPassword(data.temp_password);
        fetchAdmins();
        if (!data.temp_password) {
          setShowAddDialog(false);
          resetForm();
        }
      } else {
        toast.error(data.detail || 'Failed to add admin');
      }
    } catch (err) {
      toast.error('Failed to add admin');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdatePermissions = async () => {
    if (!editingAdmin) return;
    setSaving(true);
    try {
      const na_permissions = { ...permissions, read_only: readOnly };
      const res = await fetch(`${API}/api/users/network-admins/${editingAdmin.id}/permissions`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ network_permissions: na_permissions })
      });
      if (res.ok) {
        toast.success('Permissions updated');
        setEditingAdmin(null);
        resetForm();
        fetchAdmins();
      } else {
        const data = await res.json();
        toast.error(data.detail || 'Failed to update');
      }
    } catch (err) {
      toast.error('Failed to update');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (adminId) => {
    if (!await confirmAction('Are you sure you want to remove this network admin?')) return;
    try {
      const res = await fetch(`${API}/api/users/network-admins/${adminId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        toast.success('Network admin removed');
        fetchAdmins();
      } else {
        const data = await res.json();
        toast.error(data.detail || 'Failed to remove');
      }
    } catch (err) {
      toast.error('Failed to remove');
    }
  };

  const openEditPermissions = (admin) => {
    setEditingAdmin(admin);
    const np = admin.network_permissions || {};
    setPermissions(np);
    setReadOnly(np.read_only || false);
  };

  const resetForm = () => {
    setFormData({ name: '', email: '' });
    setPermissions({});
    setReadOnly(false);
    setTempPassword(null);
  };

  const PermissionToggles = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between p-3 rounded-2xl bg-white ring-1 ring-black/[0.06]">
        <div className="flex items-center gap-3">
          <div>
            <p className="text-sm font-medium text-zinc-900">Read Only</p>
            <p className="text-xs text-zinc-500">Can view everything but cannot make changes</p>
          </div>
        </div>
        <Switch
          checked={readOnly}
          onCheckedChange={setReadOnly}
          data-testid="read-only-toggle"
        />
      </div>

      <div className="space-y-2">
        {PERMISSION_CATEGORIES.map(cat => {
          const Icon = cat.icon;
          return (
            <div key={cat.id} className="flex items-center justify-between p-3 rounded-2xl bg-white ring-1 ring-black/[0.06]">
              <div className="flex items-center gap-3">
                <div>
                  <p className="text-sm font-medium text-zinc-900">{cat.label}</p>
                  <p className="text-xs text-zinc-500">{cat.description}</p>
                </div>
              </div>
              <Switch
                checked={permissions[cat.id] || false}
                onCheckedChange={(v) => setPermissions(prev => ({ ...prev, [cat.id]: v }))}
                disabled={readOnly}
                data-testid={`perm-toggle-${cat.id}`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );

  if (!open) return null;

  const content = (
    <>
      {loading ? (
        <div className="w-full py-2"><LoadingSkeleton /></div>
      ) : (
        <div className="space-y-6">
          <StatRow items={[
            { label: 'Network admins', value: admins.length, tone: 'brand' },
            { label: 'Koodh Support Staff', value: admins.filter(a => a.is_support_staff).length, tone: 'blue' },
            { label: 'Read-only', value: admins.filter(a => a.network_permissions?.read_only).length, tone: 'amber' },
          ]} />
          <Section
            title="Admins"
            count={admins.length}
            actions={(isPrimary || isNetworkAdmin) && (
              <HeaderButton primary onClick={() => { resetForm(); setShowAddDialog(true); }} data-testid="add-network-admin-btn">Add admin</HeaderButton>
            )}
          >
            {admins.length === 0 ? (
              <EmptyState title="No network admins yet" />
            ) : (
              <ListCard>
                {admins.map(admin => (
                  <ListRow
                    key={admin.id}
                    lead={
                      <img
                        src={getAvatarUrl({ avatar_url: admin.avatar_url })}
                        alt={admin.name || 'avatar'}
                        className="w-9 h-9 rounded-full object-cover bg-zinc-100 flex-shrink-0"
                      />
                    }
                    title={
                      <span className="inline-flex items-center gap-2">
                        {admin.name}
                        {admin.is_primary_network_admin && <Pill tone="brand">Primary</Pill>}
                        {admin.network_permissions?.read_only && <Pill tone="amber">Read-only</Pill>}
                      </span>
                    }
                    meta={admin.email}
                  >
                    {(isPrimary || isNetworkAdmin) && (
                      <button
                        type="button"
                        onClick={() => toggleStaff(admin)}
                        className={`h-8 pl-1.5 pr-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${admin.is_support_staff ? 'bg-[#004cb4]/10 text-[#004cb4]' : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200'}`}
                        title={admin.is_support_staff ? 'In the Koodh Support Queue at sign-in — click to remove' : 'Make Koodh Support Staff (signed in to the queue at sign-in)'}
                        data-testid={`support-staff-${admin.id}`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white flex items-center justify-center"><KoodhMark className="w-3.5 h-3.5" /></span>
                        {admin.is_support_staff ? 'Support staff' : 'Not support staff'}
                      </button>
                    )}
                    {(isPrimary || isNetworkAdmin) && (
                      <button
                        type="button"
                        onClick={() => toggleDev(admin)}
                        className={`h-8 pl-1.5 pr-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${admin.dev_mode_access ? 'bg-orange-100 text-orange-700' : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200'}`}
                        title={devInNoxdock ? 'Set in Noxdock (Koodh Support staff → Accounts)' : admin.dev_mode_access ? 'Development mode turns on when they sign in — click to remove' : 'Give development mode (turns on when they sign in)'}
                        data-testid={`dev-mode-${admin.id}`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white flex items-center justify-center"><KoodhMark className="w-3.5 h-3.5" color="#f97316" /></span>
                        {admin.dev_mode_access ? 'Dev mode' : 'No dev mode'}{devInNoxdock ? ' · Noxdock' : ''}
                      </button>
                    )}
                    {(isPrimary || isNetworkAdmin) && !admin.is_primary_network_admin && admin.id !== user?.id && (
                      <>
                        <RowButton icon={Edit} title="Edit permissions" onClick={() => openEditPermissions(admin)} data-testid={`edit-admin-${admin.id}`} />
                        <RowButton danger icon={Trash2} title="Remove admin" onClick={() => handleRemove(admin.id)} data-testid={`remove-admin-${admin.id}`} />
                      </>
                    )}
                  </ListRow>
                ))}
              </ListCard>
            )}
          </Section>
        </div>
      )}

      {/* Add Admin Dialog */}
      <Dialog open={showAddDialog} onOpenChange={(v) => { if (!v) { setShowAddDialog(false); resetForm(); } }}>
        <DialogContent className="bg-white border-zinc-200 max-w-lg max-h-[80vh] overflow-y-auto" data-testid="add-admin-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {tempPassword ? 'Admin Created' : 'Add Network Admin'}
            </DialogTitle>
          </DialogHeader>

          {tempPassword ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                <p className="text-sm text-emerald-400 mb-2">Temporary password:</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 p-2 bg-zinc-100 rounded text-zinc-900 font-mono text-sm">{tempPassword}</code>
                  <Button size="icon" variant="ghost" onClick={() => { navigator.clipboard.writeText(tempPassword); toast.success('Copied!'); }}>
                    <Copy className="w-4 h-4" />
                  </Button>
                </div>
                <p className="text-xs text-zinc-500 mt-2">Share this password securely with the new admin. They must change it on first login.</p>
              </div>
              <Button onClick={() => { setShowAddDialog(false); resetForm(); }} className="w-full">Close</Button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Select existing user */}
              {allUsers.length > 0 && (
                <div>
                  <Label className="text-sm text-zinc-600 mb-2 block">Select existing user</Label>
                  <select
                    className="w-full h-10 px-3.5 rounded-xl bg-white border border-black/[0.08] text-zinc-900 text-sm"
                    value=""
                    onChange={(e) => {
                      const selected = allUsers.find(u => u.id === e.target.value);
                      if (selected) {
                        setFormData({ name: selected.name, email: selected.email });
                      }
                    }}
                    data-testid="select-existing-user"
                  >
                    <option value="">Select a user...</option>
                    {allUsers
                      .filter(u => !admins.some(a => a.id === u.id))
                      .map(u => (
                        <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
                      ))
                    }
                  </select>
                  <div className="flex items-center gap-2 my-3">
                    <div className="h-px flex-1 bg-zinc-100" />
                    <span className="text-xs text-zinc-500">or enter manually</span>
                    <div className="h-px flex-1 bg-zinc-100" />
                  </div>
                </div>
              )}

              <div className="grid gap-3">
                <div>
                  <Label>Name</Label>
                  <Input
                    placeholder="John Doe"
                    value={formData.name}
                    onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                    
                    data-testid="admin-name-input"
                  />
                </div>
                <div>
                  <Label>Email</Label>
                  <Input
                    type="email"
                    placeholder="john@example.com"
                    value={formData.email}
                    onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                    
                    data-testid="admin-email-input"
                  />
                </div>
              </div>

              <div>
                <Label className="text-sm text-zinc-600 mb-2 block">Permissions</Label>
                <PermissionToggles />
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => { setShowAddDialog(false); resetForm(); }}>Cancel</Button>
                <Button onClick={handleAdd} disabled={saving} className="gap-2">
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Add
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Permissions Dialog */}
      <Dialog open={!!editingAdmin} onOpenChange={(v) => { if (!v) { setEditingAdmin(null); resetForm(); } }}>
        <DialogContent className="bg-white border-zinc-200 max-w-lg max-h-[80vh] overflow-y-auto" data-testid="edit-permissions-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              Permissions: {editingAdmin?.name}
            </DialogTitle>
          </DialogHeader>

          <PermissionToggles />

          <DialogFooter>
            <Button variant="outline" onClick={() => { setEditingAdmin(null); resetForm(); }}>Cancel</Button>
            <Button onClick={handleUpdatePermissions} disabled={saving} className="gap-2">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  // Inline mode: render content directly
  if (inline) {
    return <div data-testid="network-admin-manager">{content}</div>;
  }

  // Dialog mode
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-white border-zinc-200 max-w-2xl max-h-[85vh] overflow-y-auto" data-testid="network-admin-manager">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            Network Admins
          </DialogTitle>
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}
