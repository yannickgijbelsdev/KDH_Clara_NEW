/* eslint-disable */
import { useState, useEffect, useRef, useCallback } from 'react';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import AddFromSitesDialog from '../components/team/AddFromSitesDialog';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import {
  UserPlus,
  Eye,
  Pencil,
  Crown,
  Copy,
  Check,
  Mic,
  Loader2,
  FileCheck,
  ChevronLeft,
  X,
  Zap,
  Search,
  MoreHorizontal,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { toast } from 'sonner';
import { getAvatarUrl } from '../utils/avatar';
import { AnimatePresence, motion } from 'framer-motion';
import WizardStepIndicator from '../components/workspace/WizardStepIndicator';
import { ImpersonateDialog } from '../components/shell/Impersonation';
import { PageHeader, HeaderButton, PageTabs } from '../components/shell/PageHeader';
import { StatRow, ListCard, RowIcon, Pill, EmptyState, initials } from '../components/shell/Overview';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Fallback icons for known system roles
const SYSTEM_ROLE_ICONS = {
  admin: Crown,
  news_admin: FileCheck,
  editor: Pencil,
  presenter: Mic,
  viewer: Eye,
};

const TeamSettingsPage = () => {
  const { user, isAdmin: isGlobalAdmin, switchToUser } = useAuth();
  const [impersonateTarget, setImpersonateTarget] = useState(null);
  const { mainSiteSlug } = useParams();
  const navigate = useNavigate();
  const [team, setTeam] = useState(null);
  const [mainSite, setMainSite] = useState(null);
  const [users, setUsers] = useState([]);
  const [teamQuery, setTeamQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);
  const [inviteData, setInviteData] = useState({ email: '', name: '', role: 'editor' });
  const [inviting, setInviting] = useState(false);
  const [tempPassword, setTempPassword] = useState('');
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  
  // Dynamic roles from RBAC system
  const [availableRoles, setAvailableRoles] = useState([
    // Fallback defaults until dynamic roles are loaded
    { slug: 'admin', name: 'Admin', color: '#ef4444', description: 'Full access to everything' },
    { slug: 'editor', name: 'Editor', color: '#7c1ac8', description: 'Can manage content and shows' },
    { slug: 'presenter', name: 'Presenter', color: '#3b82f6', description: 'Can view and manage assigned shows' },
    { slug: 'viewer', name: 'Viewer', color: '#6b7280', description: 'Read-only access' },
  ]);
  
  // Add existing user state
  const [addExistingUserDialogOpen, setAddExistingUserDialogOpen] = useState(false);
  const [availableUsers, setAvailableUsers] = useState([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [selectedExistingUser, setSelectedExistingUser] = useState(null);
  const [addingExistingUser, setAddingExistingUser] = useState(false);
  const [existingUserRole, setExistingUserRole] = useState('editor');

  // Per-user custom permission overrides
  const [permissionsDialogOpen, setPermissionsDialogOpen] = useState(false);
  const [permissionsTarget, setPermissionsTarget] = useState(null);
  const [permissionsSchema, setPermissionsSchema] = useState(null); // {categories,actions}
  const [permissionsOverrides, setPermissionsOverrides] = useState({}); // {feature:{action:bool}}
  const [permissionsRolePerms, setPermissionsRolePerms] = useState({}); // {feature:{action:bool}}
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [permissionsSaving, setPermissionsSaving] = useState(false);

  const openPermissionsDialog = async (member) => {
    if (!mainSite?.id) return;
    setPermissionsTarget(member);
    setPermissionsDialogOpen(true);
    setPermissionsLoading(true);
    try {
      // Schema (feature catalog) — fetched once
      let schema = permissionsSchema;
      if (!schema) {
        try {
          const r = await axios.get(`${API}/roles/schema`);
          schema = r.data;
          setPermissionsSchema(schema);
        } catch (_e) {
          // Fallback: build a flat list from the main role so the dialog still works
          const flatRole = (availableRoles.find(r => r.slug === member.role) || {}).permissions || {};
          const featureIds = Object.keys(flatRole);
          schema = { categories: [{ group: 'All features', permissions: featureIds.map(id => ({ id, label: id })) }], actions: ['view','create','edit','delete'] };
          setPermissionsSchema(schema);
        }
      }
      // Current overrides for this user
      const r2 = await axios.get(`${API}/roles/custom-permissions/${mainSite.id}/${member.id}`);
      setPermissionsOverrides(r2.data.custom_permissions || {});
      // Role-derived base permissions — fetch the role so we can show inherited state
      const rolesRes = await axios.get(`${API}/roles/${mainSite.id}/available`);
      const roleRow = (rolesRes.data.roles || []).find(r => r.slug === r2.data.role);
      let rolePerms = {};
      if (roleRow?.id) {
        try {
          const roleDetail = await axios.get(`${API}/roles/${mainSite.id}`);
          const full = (roleDetail.data.roles || []).find(r => r.id === roleRow.id);
          rolePerms = full?.permissions || {};
        } catch (_e) {}
      }
      setPermissionsRolePerms(rolePerms);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not load permissions');
      setPermissionsDialogOpen(false);
    } finally {
      setPermissionsLoading(false);
    }
  };

  const togglePermissionOverride = (feature, action) => {
    setPermissionsOverrides((prev) => {
      const next = { ...prev, [feature]: { ...(prev[feature] || {}) } };
      const current = next[feature][action];
      const inherited = !!(permissionsRolePerms[feature]?.[action]);
      // Three-state cycle: inherit → grant → revoke → inherit
      if (current === undefined) {
        next[feature][action] = !inherited; // first click flips the inherited value
      } else if (current === true) {
        next[feature][action] = false;
      } else {
        delete next[feature][action];
      }
      if (!Object.keys(next[feature]).length) delete next[feature];
      return next;
    });
  };

  const clearPermissionOverrides = () => setPermissionsOverrides({});

  const savePermissionOverrides = async () => {
    if (!mainSite?.id || !permissionsTarget) return;
    setPermissionsSaving(true);
    try {
      await axios.put(`${API}/roles/custom-permissions/${mainSite.id}/${permissionsTarget.id}`, {
        custom_permissions: permissionsOverrides,
      });
      toast.success(`Permissions updated for ${permissionsTarget.name}`);
      setPermissionsDialogOpen(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to save permissions');
    } finally {
      setPermissionsSaving(false);
    }
  };


  // Helper: get icon for a role slug
  // Helper: get display label for a role slug
  const getRoleLabel = useCallback((slug) => {
    const role = availableRoles.find(r => r.slug === slug);
    if (role) return role.name;
    // Fallback for unrecognized slugs
    return slug?.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || 'Unknown';
  }, [availableRoles]);

  // Helper: get color classes for a role
  const getRoleColor = useCallback((slug) => {
    const role = availableRoles.find(r => r.slug === slug);
    if (role?.color) {
      return { style: { backgroundColor: `${role.color}20`, color: role.color } };
    }
    // Fallback
    return { className: 'bg-zinc-500/20 text-zinc-400' };
  }, [availableRoles]);
  
  // Helper for context-aware navigation - uses URL param directly
  const navTo = (path) => mainSiteSlug ? `/${mainSiteSlug}${path}` : path;
  
  // Edit user state
  const [editUserDialogOpen, setEditUserDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [editUserData, setEditUserData] = useState({ name: '', email: '' });
  const [savingUser, setSavingUser] = useState(false);
  
  // Reset password state
  const [resetPasswordDialogOpen, setResetPasswordDialogOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [resettingPassword, setResettingPassword] = useState(false);
  
  // Avatar upload state
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarTargetUserId, setAvatarTargetUserId] = useState(null);
  const avatarInputRef = useRef(null);
  
  // State for main site admin check
  const [isMainSiteAdmin, setIsMainSiteAdmin] = useState(false);
  const [adminCheckDone, setAdminCheckDone] = useState(false);

  // Check if user is admin for this main site
  useEffect(() => {
    const checkMainSiteAdmin = async () => {
      if (!mainSiteSlug) {
        // Not in main site context, use global admin
        setIsMainSiteAdmin(isGlobalAdmin);
        setAdminCheckDone(true);
        return;
      }
      
      try {
        const response = await axios.get(`${API}/main-sites/my/access`);
        const siteAccess = response.data.main_sites?.find(s => s.slug === mainSiteSlug);
        const hasAdminAccess = response.data.is_network_admin || siteAccess?.role === 'admin';
        setIsMainSiteAdmin(hasAdminAccess);
      } catch (error) {
        console.error('Failed to check admin access:', error);
        setIsMainSiteAdmin(false);
      } finally {
        setAdminCheckDone(true);
      }
    };
    
    checkMainSiteAdmin();
  }, [mainSiteSlug, isGlobalAdmin]);

  useEffect(() => {
    if (!adminCheckDone) return;
    
    if (!isMainSiteAdmin) {
      setLoading(false); // Stop loading to show access denied message
      return;
    }
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMainSiteAdmin, adminCheckDone, mainSiteSlug]);

  const fetchData = async () => {
    try {
      // Fetch users and team data
      const usersRes = await axios.get(`${API}/users`);
      const teamRes = await axios.get(`${API}/teams/current`);
      setTeam(teamRes.data);
      setUsers(usersRes.data);
      
      // In multisite context, fetch main site info and available roles
      if (mainSiteSlug) {
        try {
          const mainSitesRes = await axios.get(`${API}/main-sites`);
          const currentMainSite = mainSitesRes.data.find(s => s.slug === mainSiteSlug);
          if (currentMainSite) {
            setMainSite(currentMainSite);
            // Fetch available roles for this main site
            try {
              const rolesRes = await axios.get(`${API}/roles/${currentMainSite.id}/available`);
              if (rolesRes.data.roles?.length > 0) {
                setAvailableRoles(rolesRes.data.roles);
              }
            } catch (rolesErr) {
              console.error('Failed to load roles:', rolesErr);
            }
          }
        } catch (msErr) {
          console.error('Failed to load main site info:', msErr);
        }
      }
    } catch (error) {
      console.error('Failed to load data:', error);
      toast.error('Failed to load team data');
    } finally {
      setLoading(false);
    }
  };

  const handleInviteUser = async (e) => {
    e.preventDefault();
    setInviting(true);
    try {
      const response = await axios.post(`${API}/users/invite`, inviteData);
      const newUser = response.data;
      setUsers([...users, newUser]);
      
      // Get temporary password
      const pwResponse = await axios.get(`${API}/users/invite/${newUser.id}/password`);
      setTempPassword(pwResponse.data.temp_password);
      
      setInviteDialogOpen(false);
      setPasswordDialogOpen(true);
      setInviteData({ email: '', name: '', role: 'editor' });
      toast.success('User invited successfully');
    } catch (error) {
      const detail = error.response?.data?.detail;
      // Already has a Clara account (on another site): give them access here instead.
      if (mainSite && typeof detail === 'string' && /already registered/i.test(detail)) {
        try {
          const { data: found } = await axios.get(`${API}/main-sites/${mainSite.id}/users/available`, { params: { search: inviteData.email } });
          const match = (found || []).find((p) => (p.email || '').toLowerCase() === inviteData.email.trim().toLowerCase());
          if (match) {
            const { data: res } = await axios.post(`${API}/main-sites/${mainSite.id}/users/bulk`, { people: [{ user_id: match.id, role: inviteData.role }] });
            if (res?.added?.length) {
              toast.success(`${match.name || inviteData.email} already had an account and now has access to ${mainSite.name}`);
              setInviteDialogOpen(false);
              setInviteData({ email: '', name: '', role: 'editor' });
              await fetchData();
              return;
            }
          }
          toast.error(users.some((u) => (u.email || '').toLowerCase() === inviteData.email.trim().toLowerCase())
            ? 'This person is already on this site'
            : 'This email already has an account that you cannot add from here. Ask a network admin.');
        } catch {
          toast.error(detail);
        }
      } else {
        toast.error(detail || 'Failed to invite user');
      }
    } finally {
      setInviting(false);
    }
  };

  // Search for available users (from other main sites)
  const searchAvailableUsers = async (query = '') => {
    if (!mainSite) return;
    setSearchingUsers(true);
    try {
      const response = await axios.get(
        `${API}/main-sites/${mainSite.id}/users/available${query ? `?search=${encodeURIComponent(query)}` : ''}`
      );
      setAvailableUsers(response.data);
    } catch (error) {
      console.error('Failed to search available users:', error);
      toast.error('Failed to search users');
    } finally {
      setSearchingUsers(false);
    }
  };

  // Add existing user to this main site
  const handleAddExistingUser = async () => {
    if (!selectedExistingUser || !mainSite) return;
    setAddingExistingUser(true);
    try {
      await axios.post(`${API}/main-sites/${mainSite.id}/users`, {
        user_id: selectedExistingUser.id,
        role: existingUserRole
      });
      
      // Refresh users list
      await fetchData();
      
      setAddExistingUserDialogOpen(false);
      setSelectedExistingUser(null);
      setExistingUserRole('editor');
      setUserSearchQuery('');
      setAvailableUsers([]);
      toast.success(`${selectedExistingUser.name} added to ${mainSite.name}`);
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to add user');
    } finally {
      setAddingExistingUser(false);
    }
  };

  const handleUpdateRole = async (userId, newRole) => {
    try {
      await axios.put(`${API}/users/${userId}/role`, { role: newRole });
      setUsers(users.map(u => u.id === userId ? { ...u, role: newRole } : u));
      toast.success('Role updated');
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to update role');
    }
  };

  const handleRemoveUser = async () => {
    if (!selectedUser) return;
    try {
      await axios.delete(`${API}/users/${selectedUser.id}`);
      setUsers(users.filter(u => u.id !== selectedUser.id));
      setDeleteDialogOpen(false);
      setSelectedUser(null);
      toast.success('User removed');
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to remove user');
    }
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const openEditUser = (member) => {
    setEditingUser(member);
    setEditUserData({ name: member.name, email: member.email });
    setEditUserDialogOpen(true);
  };

  const handleUpdateUser = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingUser(true);
    
    try {
      await axios.put(`${API}/users/${editingUser.id}`, editUserData);
      setUsers(users.map(u => u.id === editingUser.id ? { ...u, ...editUserData } : u));
      setEditUserDialogOpen(false);
      setEditingUser(null);
      toast.success('User updated successfully');
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to update user');
    } finally {
      setSavingUser(false);
    }
  };

  const openResetPassword = (member) => {
    setEditingUser(member);
    setNewPassword('');
    setResetPasswordDialogOpen(true);
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setResettingPassword(true);
    
    try {
      await axios.put(`${API}/users/${editingUser.id}/password`, { password: newPassword });
      setResetPasswordDialogOpen(false);
      setEditingUser(null);
      setNewPassword('');
      toast.success('Password reset successfully');
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to reset password');
    } finally {
      setResettingPassword(false);
    }
  };

  const handleAvatarUpload = async (file, userId) => {
    if (!file) return;
    setUploadingAvatar(true);
    
    try {
      const formData = new FormData();
      formData.append('file', file);
      
      const response = await axios.post(`${API}/users/${userId}/avatar`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      
      setUsers(users.map(u => u.id === userId ? { ...u, avatar: response.data.avatar } : u));
      toast.success('Avatar uploaded successfully');
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to upload avatar');
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) {
        avatarInputRef.current.value = '';
      }
    }
  };

  const handleRemoveAvatar = async (userId) => {
    try {
      await axios.delete(`${API}/users/${userId}/avatar`);
      setUsers(users.map(u => u.id === userId ? { ...u, avatar: null } : u));
      toast.success('Avatar removed');
    } catch (error) {
      toast.error('Failed to remove avatar');
    }
  };

  if (loading) {
    return (
      <LoadingSkeleton variant="page" />
    );
  }

  if (adminCheckDone && !isMainSiteAdmin) {
    return (
      <div className="max-w-md mx-auto py-16" data-testid="no-access-message">
        <EmptyState title="Only admins can manage the team" hint="Ask an admin of this site if you need someone added or a role changed." />
      </div>
    );
  }

  return (
    <div data-testid="team-settings-page">
      <PageHeader
        title="Team"
        subtitle={`${users.length} ${users.length === 1 ? 'person works' : 'people work'} on ${mainSite?.name || team?.name || 'this site'}`}
        actions={
          <>
            {mainSite && (
              <HeaderButton onClick={() => setAddExistingUserDialogOpen(true)} data-testid="add-existing-user-btn">Add from other sites</HeaderButton>
            )}
            <HeaderButton primary icon={UserPlus} onClick={() => setInviteDialogOpen(true)} data-testid="invite-user-btn">Invite</HeaderButton>
          </>
        }
      />

      <div className="space-y-6">
        <StatRow items={[
          { label: 'People', value: users.length, tone: 'brand' },
          { label: 'Admins', value: users.filter((u) => u.role === 'admin').length, tone: 'violet' },
          { label: 'Also on other sites', value: users.filter((u) => u.other_sites?.length).length, tone: 'blue', hint: mainSite ? 'Share work across sites' : undefined },
          { label: 'Roles in use', value: new Set(users.map((u) => u.role)).size, tone: 'neutral' },
        ]} />

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex flex-1 min-w-[220px] max-w-md items-center gap-2.5 h-11 px-4 rounded-full bg-white clara-soft text-zinc-400">
            <Search className="w-4 h-4" />
            <input
              value={teamQuery}
              onChange={(e) => setTeamQuery(e.target.value)}
              placeholder="Search people"
              className="flex-1 bg-transparent outline-none text-sm text-zinc-900 placeholder:text-zinc-400"
              data-testid="team-search"
            />
          </label>
          <PageTabs
            value={roleFilter}
            onChange={setRoleFilter}
            tabs={[
              { id: 'all', label: 'Everyone', count: users.length },
              ...[...new Set(users.map((u) => u.role))].map((slug) => ({ id: slug, label: getRoleLabel(slug), count: users.filter((u) => u.role === slug).length })),
            ]}
          />
        </div>

        {(() => {
          const q = teamQuery.trim().toLowerCase();
          const shown = users
            .filter((u) => roleFilter === 'all' || u.role === roleFilter)
            .filter((u) => !q || (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q))
            .sort((x, y) => (x.id === user?.id ? -1 : y.id === user?.id ? 1 : (x.name || '').localeCompare(y.name || '')));
          if (!shown.length) {
            return <EmptyState title={users.length ? 'Nobody matches' : 'No one on this team yet'} hint={users.length ? undefined : 'Invite someone, or add colleagues from your other sites.'} />;
          }
          return (
            <ListCard testId="team-list">
              {shown.map((member) => {
                const isCurrentUser = member.id === user?.id;
                const roleMeta = availableRoles.find((r) => r.slug === member.role);
                const roleColor = roleMeta?.color || '#7380b6';
                const avatar = getAvatarUrl(member);
                return (
                  <div key={member.id} data-testid={`user-row-${member.id}`} className="flex flex-wrap sm:flex-nowrap items-center gap-3.5 px-4 py-3.5">
                    {avatar ? (
                      <img src={avatar} alt="" key={avatar} className="w-10 h-10 rounded-full object-cover bg-zinc-100 shrink-0" />
                    ) : (
                      <RowIcon color={roleColor}>{initials(member.name)}</RowIcon>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-zinc-900 truncate">{member.name}</span>
                        {isCurrentUser && <Pill tone="brand">You</Pill>}
                      </div>
                      <div className="text-[12px] text-zinc-500 truncate">
                        {member.email}
                        {mainSite && member.other_sites?.length > 0 && (
                          <span data-testid={`user-other-sites-${member.id}`}>
                            {' · Also '}{member.other_sites.map((o) => `${getRoleLabel(o.role)} on ${o.name}`).join(', ')}
                          </span>
                        )}
                      </div>
                    </div>

                    {isCurrentUser ? (
                      <span className="inline-flex items-center gap-2 h-9 px-3.5 rounded-full bg-zinc-100 text-[13px] text-zinc-700">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: roleColor }} />
                        {getRoleLabel(member.role)}
                      </span>
                    ) : (
                      <Select value={member.role} onValueChange={(value) => handleUpdateRole(member.id, value)}>
                        <SelectTrigger className="w-auto min-w-[150px] h-9 rounded-full" data-testid={`role-select-${member.id}`}>
                          <div className="flex items-center gap-2 text-[13px]">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: roleColor }} />
                            {getRoleLabel(member.role)}
                          </div>
                        </SelectTrigger>
                        <SelectContent>
                          {!availableRoles.find((r) => r.slug === member.role) && (
                            <SelectItem value={member.role}>{getRoleLabel(member.role)} (old role)</SelectItem>
                          )}
                          {availableRoles.map((role) => (
                            <SelectItem key={role.slug} value={role.slug}>
                              <span className="flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: role.color || '#7380b6' }} />
                                {role.name}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100" aria-label={`Options for ${member.name}`} data-testid={`user-menu-${member.id}`}>
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem onClick={() => openEditUser(member)}>Edit profile</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => { setAvatarTargetUserId(member.id); setTimeout(() => avatarInputRef.current?.click(), 100); }}>
                          {member.avatar ? 'Change photo' : 'Add photo'}
                        </DropdownMenuItem>
                        {member.avatar && <DropdownMenuItem onClick={() => handleRemoveAvatar(member.id)}>Remove photo</DropdownMenuItem>}
                        <DropdownMenuItem onClick={() => openResetPassword(member)}>{isCurrentUser ? 'Change password' : 'Reset password'}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => openPermissionsDialog(member)} data-testid={`custom-permissions-item-${member.id}`}>Custom permissions</DropdownMenuItem>
                        {!isCurrentUser && (
                          <DropdownMenuItem onClick={() => setImpersonateTarget(member)} data-testid={`impersonate-item-${member.id}`}>
                            View as {member.name?.split(' ')[0]}
                          </DropdownMenuItem>
                        )}
                        {!isCurrentUser && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => { setSelectedUser(member); setDeleteDialogOpen(true); }}
                              className="text-rose-600 focus:text-rose-600"
                              data-testid={`remove-user-${member.id}`}
                            >
                              {mainSite ? `Remove from ${mainSite.name}` : 'Remove user'}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              })}
            </ListCard>
          );
        })()}
      </div>

      {/* Invite User Dialog */}
      <Dialog open={inviteDialogOpen} onOpenChange={setInviteDialogOpen}>
        <DialogContent hideClose className="bg-white border-zinc-200 max-w-xl max-h-[92vh] overflow-hidden p-0 rounded-[24px] flex flex-col shadow-[0_8px_40px_rgba(0,0,0,0.1)]" data-testid="invite-user-wizard">
          {/* Header */}
          <div className="flex items-center justify-between px-8 pt-6 pb-0 flex-shrink-0">
            <WizardStepIndicator currentStep={0} steps={['User Info', 'Role']} />
            <button onClick={() => setInviteDialogOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-zinc-100 transition-colors">
              <X className="w-4 h-4 text-zinc-400" />
            </button>
          </div>

          <form onSubmit={handleInviteUser} className="flex flex-col flex-1 min-h-0">
            <div className="px-8 pt-4 pb-2 overflow-y-auto flex-1">
              <h2 className="text-2xl font-bold text-zinc-900 mb-1">Invite new member</h2>
              <p className="text-sm text-zinc-500 mb-6">Add a new team member. They'll receive a temporary password.</p>

              <div className="space-y-5">
                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Name</Label>
                  <Input
                    data-testid="invite-name-input"
                    value={inviteData.name}
                    onChange={(e) => setInviteData({ ...inviteData, name: e.target.value })}
                    placeholder="John Doe"
                    required
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Email</Label>
                  <Input
                    data-testid="invite-email-input"
                    type="email"
                    value={inviteData.email}
                    onChange={(e) => setInviteData({ ...inviteData, email: e.target.value })}
                    placeholder="john@example.com"
                    required
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Role</Label>
                  <div className="space-y-2">
                    {availableRoles.map((role) => {
                      const isActive = inviteData.role === role.slug;
                      return (
                        <button
                          key={role.slug}
                          type="button"
                          onClick={() => setInviteData({ ...inviteData, role: role.slug })}
                          className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 text-left transition-all ${
                            isActive ? 'border-zinc-900 bg-zinc-50' : 'border-zinc-200 hover:border-zinc-300'
                          }`}
                        >
                          <div className="flex-1">
                            <span className={`text-sm font-semibold ${isActive ? 'text-zinc-900' : 'text-zinc-600'}`}>{role.name}</span>
                            {role.description && <p className="text-xs text-zinc-400">{role.description}</p>}
                          </div>
                          {isActive && <Check className="w-4 h-4 text-zinc-900" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-8 py-4 border-t border-zinc-100 flex-shrink-0">
              <Button type="button" variant="ghost" onClick={() => setInviteDialogOpen(false)} className="gap-2 text-zinc-500">
                <ChevronLeft className="w-4 h-4" /> Cancel
              </Button>
              <Button type="submit" data-testid="submit-invite-btn" disabled={inviting}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white px-6 rounded-full">
                {inviting ? <><Loader2 className="w-4 h-4 animate-spin" /> Inviting...</> : <><Zap className="w-4 h-4" /> Send Invite</>}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AddFromSitesDialog
        open={addExistingUserDialogOpen}
        onClose={() => setAddExistingUserDialogOpen(false)}
        mainSite={mainSite}
        roles={availableRoles}
        onAdded={fetchData}
      />

      {/* Temporary Password Dialog */}
      <Dialog open={passwordDialogOpen} onOpenChange={setPasswordDialogOpen}>
        <DialogContent hideClose className="bg-white border-zinc-200 max-w-md max-h-[92vh] overflow-hidden p-0 rounded-[24px] flex flex-col shadow-[0_8px_40px_rgba(0,0,0,0.1)]" data-testid="temp-password-dialog">
          <div className="flex items-center justify-between px-8 pt-6 pb-0 flex-shrink-0">
            <h2 className="text-lg font-bold text-zinc-900">User Invited!</h2>
            <button onClick={() => { setPasswordDialogOpen(false); setTempPassword(''); }}
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-zinc-100 transition-colors">
              <X className="w-4 h-4 text-zinc-400" />
            </button>
          </div>

          <div className="px-8 pt-4 pb-2 flex-1">
            <p className="text-sm text-zinc-500 mb-6">Share this temporary password with the new user. They should change it after first login.</p>
            <div className="space-y-3">
              <Label className="text-zinc-700 font-medium">Temporary Password</Label>
              <div className="flex items-center gap-2">
                <Input value={tempPassword} readOnly className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 font-mono rounded-xl" />
                <Button onClick={() => copyToClipboard(tempPassword)} className="h-12 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white rounded-full">
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>
              <p className="text-xs text-zinc-400">The user can log in with their email and this password.</p>
            </div>
          </div>

          <div className="flex items-center justify-end px-8 py-4 border-t border-zinc-100 flex-shrink-0">
            <Button onClick={() => { setPasswordDialogOpen(false); setTempPassword(''); }}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white px-6 rounded-full">Done</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete User Confirmation */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
      <AlertDialogContent className="bg-white border-zinc-200 rounded-[24px] shadow-[0_8px_40px_rgba(0,0,0,0.1)]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900">{mainSite ? `Remove from ${mainSite.name}?` : 'Remove user?'}</AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-500">
              {mainSite
                ? `${selectedUser?.name} loses access to ${mainSite.name}. Their account and their access to other sites stay as they are.`
                : `${selectedUser?.name} will be removed from the team and lose access to all team shows.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-zinc-200 text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 rounded-full">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleRemoveUser}
              className="bg-[#7380b6] hover:bg-[#7380b6] text-white rounded-full"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit User Dialog */}
      <Dialog open={editUserDialogOpen} onOpenChange={setEditUserDialogOpen}>
        <DialogContent hideClose className="bg-white border-zinc-200 max-w-xl max-h-[92vh] overflow-hidden p-0 rounded-[24px] flex flex-col shadow-[0_8px_40px_rgba(0,0,0,0.1)]" data-testid="edit-user-wizard">
          <div className="flex items-center justify-between px-8 pt-6 pb-0 flex-shrink-0">
            <WizardStepIndicator currentStep={0} steps={['Profile Info']} />
            <button onClick={() => setEditUserDialogOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-zinc-100 transition-colors">
              <X className="w-4 h-4 text-zinc-400" />
            </button>
          </div>

          <form onSubmit={handleUpdateUser} className="flex flex-col flex-1 min-h-0">
            <div className="px-8 pt-4 pb-2 overflow-y-auto flex-1">
              <h2 className="text-2xl font-bold text-zinc-900 mb-1">Edit user</h2>
              <p className="text-sm text-zinc-500 mb-6">Update user profile information.</p>

              <div className="space-y-5">
                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Display Name</Label>
                  <Input
                    data-testid="edit-user-name-input"
                    value={editUserData.name}
                    onChange={(e) => setEditUserData({ ...editUserData, name: e.target.value })}
                    placeholder="John Doe"
                    required
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Email Address</Label>
                  <Input
                    data-testid="edit-user-email-input"
                    type="email"
                    value={editUserData.email}
                    onChange={(e) => setEditUserData({ ...editUserData, email: e.target.value })}
                    placeholder="john@example.com"
                    required
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between px-8 py-4 border-t border-zinc-100 flex-shrink-0">
              <Button type="button" variant="ghost" onClick={() => setEditUserDialogOpen(false)} className="gap-2 text-zinc-500">
                <ChevronLeft className="w-4 h-4" /> Cancel
              </Button>
              <Button type="submit" data-testid="save-user-btn" disabled={savingUser}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white px-6 rounded-full">
                {savingUser ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</> : <><Zap className="w-4 h-4" /> Save Changes</>}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog open={resetPasswordDialogOpen} onOpenChange={setResetPasswordDialogOpen}>
        <DialogContent hideClose className="bg-white border-zinc-200 max-w-md max-h-[92vh] overflow-hidden p-0 rounded-[24px] flex flex-col shadow-[0_8px_40px_rgba(0,0,0,0.1)]" data-testid="reset-password-wizard">
          <div className="flex items-center justify-between px-8 pt-6 pb-0 flex-shrink-0">
            <WizardStepIndicator currentStep={0} steps={['New Password']} />
            <button onClick={() => setResetPasswordDialogOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-zinc-100 transition-colors">
              <X className="w-4 h-4 text-zinc-400" />
            </button>
          </div>

          <form onSubmit={handleResetPassword} className="flex flex-col flex-1 min-h-0">
            <div className="px-8 pt-4 pb-2 overflow-y-auto flex-1">
              <h2 className="text-2xl font-bold text-zinc-900 mb-1">Reset password</h2>
              <p className="text-sm text-zinc-500 mb-6">Set a new password for {editingUser?.name}.</p>

              <div className="space-y-2">
                <Label className="text-zinc-700 font-medium">New Password</Label>
                <Input
                  data-testid="reset-password-input"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  required
                  minLength={6}
                  className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl"
                />
                <p className="text-xs text-zinc-400">Minimum 6 characters</p>
              </div>
            </div>

            <div className="flex items-center justify-between px-8 py-4 border-t border-zinc-100 flex-shrink-0">
              <Button type="button" variant="ghost" onClick={() => setResetPasswordDialogOpen(false)} className="gap-2 text-zinc-500">
                <ChevronLeft className="w-4 h-4" /> Cancel
              </Button>
              <Button type="submit" data-testid="confirm-reset-password-btn" disabled={resettingPassword}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white px-6 rounded-full">
                {resettingPassword ? <><Loader2 className="w-4 h-4 animate-spin" /> Resetting...</> : <><Zap className="w-4 h-4" /> Reset Password</>}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Hidden Avatar File Input */}
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.[0] && avatarTargetUserId) {
            handleAvatarUpload(e.target.files[0], avatarTargetUserId);
          }
        }}
      />

      {/* Custom Permissions Dialog — per-user overrides on top of the role */}
      <Dialog open={permissionsDialogOpen} onOpenChange={setPermissionsDialogOpen}>
        <DialogContent className="bg-white border-zinc-200 text-zinc-900 sm:max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="text-zinc-900 flex items-center gap-2">
              Custom permissions
              {permissionsTarget && (
                <span className="text-zinc-400 font-normal">— {permissionsTarget.name}</span>
              )}
            </DialogTitle>
            <p className="text-sm text-zinc-500 mt-1">
              Grant or revoke individual actions without changing this user's role. Blank boxes inherit from the role.
            </p>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto -mx-1 px-1">
            {permissionsLoading ? (
              <div className="py-10 flex items-center justify-center text-zinc-400">
                <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading permissions…
              </div>
            ) : (
              <div className="space-y-5 py-2">
                {(permissionsSchema?.categories || []).map((group) => (
                  <div key={group.group}>
                    <h3 className="text-[11px] font-semibold text-zinc-400 mb-2">{group.group}</h3>
                    <div className="rounded-lg border border-zinc-200 overflow-hidden">
                      <table className="w-full text-sm">
                        <thead className="bg-zinc-50 text-zinc-500 text-[11px]">
                          <tr>
                            <th className="text-left py-2 px-3 font-semibold">Feature</th>
                            {(permissionsSchema?.actions || ['view','create','edit','delete']).map((a) => (
                              <th key={a} className="py-2 px-3 font-semibold text-center capitalize w-24">{a}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {(group.permissions || []).map((feat) => (
                            <tr key={feat.id} className="border-t border-zinc-100">
                              <td className="py-2 px-3 text-zinc-700 font-medium">{feat.label}</td>
                              {(permissionsSchema?.actions || ['view','create','edit','delete']).map((a) => {
                                const inherited = !!(permissionsRolePerms[feat.id]?.[a]);
                                const override = permissionsOverrides[feat.id]?.[a];
                                const effective = override === undefined ? inherited : override;
                                const state = override === undefined ? 'inherit' : (override ? 'grant' : 'revoke');
                                return (
                                  <td key={a} className="py-1.5 px-3 text-center">
                                    <button
                                      type="button"
                                      onClick={() => togglePermissionOverride(feat.id, a)}
                                      data-testid={`perm-cell-${feat.id}-${a}`}
                                      className={`inline-flex items-center justify-center w-8 h-8 rounded-md border text-xs font-semibold transition-colors ${
                                        state === 'grant' ? 'bg-[#7380b6] border-[#5f6ca3] text-white' :
                                        state === 'revoke' ? 'bg-rose-50 border-rose-200 text-rose-500' :
                                        effective ? 'bg-emerald-50 border-emerald-200 text-emerald-600' :
                                                    'bg-white border-zinc-200 text-zinc-300'
                                      }`}
                                      title={
                                        state === 'inherit'
                                          ? `Inheriting from role (${inherited ? 'allowed' : 'denied'})`
                                          : state === 'grant' ? 'Explicitly granted' : 'Explicitly revoked'
                                      }
                                    >
                                      {state === 'grant' ? '✓' : state === 'revoke' ? '✕' : (inherited ? '✓' : '–')}
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
                {/* Legend */}
                <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500 pt-2 border-t border-zinc-100">
                  <span>Click a cell to cycle: inherit → grant → revoke → inherit.</span>
                  <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-emerald-50 border border-emerald-200" /> inherited allow</span>
                  <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-white border border-zinc-200" /> inherited deny</span>
                  <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#7380b6] border border-[#5f6ca3]" /> override: grant</span>
                  <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-rose-50 border border-rose-200" /> override: revoke</span>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="pt-3 border-t border-zinc-100 flex-shrink-0">
            <Button
              variant="outline"
              onClick={clearPermissionOverrides}
              disabled={permissionsSaving || !Object.keys(permissionsOverrides || {}).length}
              className="bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50 rounded-full"
              data-testid="clear-overrides-btn"
            >
              Reset all to role defaults
            </Button>
            <div className="flex-1" />
            <Button
              variant="outline"
              onClick={() => setPermissionsDialogOpen(false)}
              disabled={permissionsSaving}
              className="bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50 rounded-full"
            >
              Cancel
            </Button>
            <Button
              onClick={savePermissionOverrides}
              disabled={permissionsSaving || permissionsLoading}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white rounded-full gap-2"
              data-testid="save-overrides-btn"
            >
              {permissionsSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ImpersonateDialog
        member={impersonateTarget}
        role={impersonateTarget?.role}
        onClose={() => setImpersonateTarget(null)}
        after={navTo('')}
      />
    </div>
  );
};

export default TeamSettingsPage;
