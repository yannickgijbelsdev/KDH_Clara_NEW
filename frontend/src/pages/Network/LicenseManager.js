/* eslint-disable */
import { useState, useEffect, useCallback } from 'react';
import LoadingSkeleton from '../../components/shell/LoadingSkeleton';
import { useAuth } from '../../context/AuthContext';
import { PageTabs, HeaderButton } from '../../components/shell/PageHeader';
import { StatRow, Section, ListCard, ListRow, RowIcon, RowButton, Pill, EmptyState } from '../../components/shell/Overview';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../components/ui/dialog';
import { Checkbox } from '../../components/ui/checkbox';
import { toast } from 'sonner';
import {
  Package,
  Plus,
  Globe,
  Check,
  X,
  CreditCard,
  Infinity,
  AlertTriangle,
  Clock,
  CheckCircle,
  XCircle,
  FileText,
} from 'lucide-react';

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../../components/ui/alert-dialog';

const API = process.env.REACT_APP_BACKEND_URL;

const BILLING_CYCLES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'lifetime', label: 'Lifetime' },
];

const SITE_TYPE_LABELS = {
  radio: 'Main Site',
  technical: 'Technical Site',
  server: 'Server Site',
  task_scheduler: 'Task Site',
};

const SITE_TYPE_COLORS = {
  radio: 'bg-blue-500/20 text-blue-400',
  technical: 'bg-purple-500/20 text-purple-400',
  server: 'bg-emerald-500/20 text-emerald-400',
  task_scheduler: 'bg-amber-500/20 text-amber-400',
};

export default function LicenseManager() {
  const { token } = useAuth();
  const [packages, setPackages] = useState([]);
  const [overview, setOverview] = useState([]);
  const [availableFeatures, setAvailableFeatures] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');

  // Package dialog
  const [pkgDialog, setPkgDialog] = useState(false);
  const [editingPkg, setEditingPkg] = useState(null);
  const [pkgForm, setPkgForm] = useState({
    name: '', slug: '', description: '', features: [],
    monthly_price: 0, yearly_price: 0, currency: 'EUR', sort_order: 0,
  });

  // Assignment dialog
  const [assignDialog, setAssignDialog] = useState(false);
  const [assignForm, setAssignForm] = useState({
    main_site_id: '', package_id: '', billing_cycle: 'monthly', notes: '',
  });

  // Delete confirmation
  const [deleteDialog, setDeleteDialog] = useState({ open: false, type: '', id: '', name: '' });
  // License requests
  const [licenseRequests, setLicenseRequests] = useState([]);

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const fetchData = useCallback(async () => {
    setLoading(true);
    let hasError = false;

    // Fetch each endpoint independently so one failure doesn't break everything
    try {
      const pkgRes = await fetch(`${API}/api/licenses/packages`, { headers });
      if (pkgRes.ok) {
        const data = await pkgRes.json();
        setPackages(Array.isArray(data) ? data : []);
      } else { hasError = true; }
    } catch { hasError = true; }

    try {
      const overRes = await fetch(`${API}/api/licenses/overview`, { headers });
      if (overRes.ok) {
        const data = await overRes.json();
        setOverview(Array.isArray(data) ? data : []);
      } else { hasError = true; }
    } catch { hasError = true; }

    try {
      const featRes = await fetch(`${API}/api/main-sites/features`, { headers });
      if (featRes.ok) {
        const featData = await featRes.json();
        setAvailableFeatures(featData.features || []);
      } else { hasError = true; }
    } catch { hasError = true; }

    try {
      const reqRes = await fetch(`${API}/api/licenses/requests`, { headers });
      if (reqRes.ok) {
        const data = await reqRes.json();
        setLicenseRequests(Array.isArray(data) ? data : []);
      }
    } catch { /* requests tab is non-critical */ }

    if (hasError) toast.error('Some license data could not be loaded');
    setLoading(false);
  }, [token]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ---- Package CRUD ----
  const openCreatePkg = () => {
    setEditingPkg(null);
    setPkgForm({ name: '', slug: '', description: '', features: [], monthly_price: 0, yearly_price: 0, currency: 'EUR', sort_order: packages.length });
    setPkgDialog(true);
  };

  const openEditPkg = (pkg) => {
    setEditingPkg(pkg);
    setPkgForm({
      name: pkg.name, slug: pkg.slug, description: pkg.description || '',
      features: pkg.features || [], monthly_price: pkg.monthly_price || 0,
      yearly_price: pkg.yearly_price || 0, currency: pkg.currency || 'EUR',
      sort_order: pkg.sort_order || 0,
    });
    setPkgDialog(true);
  };

  const savePkg = async () => {
    try {
      const url = editingPkg
        ? `${API}/api/licenses/packages/${editingPkg.id}`
        : `${API}/api/licenses/packages`;
      const method = editingPkg ? 'PUT' : 'POST';
      const body = editingPkg
        ? { name: pkgForm.name, description: pkgForm.description, features: pkgForm.features, monthly_price: pkgForm.monthly_price, yearly_price: pkgForm.yearly_price, currency: pkgForm.currency, sort_order: pkgForm.sort_order }
        : pkgForm;

      const res = await fetch(url, { method, headers, body: JSON.stringify(body) });
      if (!res.ok) {
        const err = await res.json();
        toast.error(err.detail || 'Failed to save package');
        return;
      }
      toast.success(editingPkg ? 'Package updated' : 'Package created');
      setPkgDialog(false);
      fetchData();
    } catch {
      toast.error('Failed to save package');
    }
  };

  const confirmDelete = async () => {
    const { type, id } = deleteDialog;
    try {
      const url = type === 'package'
        ? `${API}/api/licenses/packages/${id}`
        : `${API}/api/licenses/assignments/${id}`;
      const res = await fetch(url, { method: 'DELETE', headers });
      if (!res.ok) {
        const err = await res.json();
        toast.error(err.detail || 'Delete failed');
      } else {
        toast.success(`${type === 'package' ? 'Package' : 'License'} deleted`);
        fetchData();
      }
    } catch {
      toast.error('Delete failed');
    }
    setDeleteDialog({ open: false, type: '', id: '', name: '' });
  };

  // ---- Assignment ----
  const openAssign = (siteId) => {
    setAssignForm({ main_site_id: siteId || '', package_id: packages[0]?.id || '', billing_cycle: 'monthly', notes: '' });
    setAssignDialog(true);
  };

  const saveAssign = async () => {
    try {
      const res = await fetch(`${API}/api/licenses/assignments`, {
        method: 'POST', headers, body: JSON.stringify(assignForm),
      });
      if (!res.ok) {
        const err = await res.json();
        toast.error(err.detail || 'Failed to assign license');
        return;
      }
      toast.success('License assigned');
      setAssignDialog(false);
      fetchData();
    } catch {
      toast.error('Failed to assign license');
    }
  };

  const toggleFeature = (featureId) => {
    setPkgForm(prev => ({
      ...prev,
      features: prev.features.includes(featureId)
        ? prev.features.filter(f => f !== featureId)
        : [...prev.features, featureId],
    }));
  };

  const toggleDemo = async (siteId, currentDemo) => {
    try {
      const res = await fetch(`${API}/api/main-sites/${siteId}`, {
        method: 'PUT', headers,
        body: JSON.stringify({ is_demo: !currentDemo }),
      });
      if (!res.ok) {
        toast.error('Failed to toggle demo mode');
        return;
      }
      toast.success(!currentDemo ? 'Demo mode enabled' : 'Demo mode disabled');
      fetchData();
    } catch {
      toast.error('Failed to toggle demo mode');
    }
  };

  const handleRequestAction = async (requestId, status) => {
    try {
      const res = await fetch(`${API}/api/licenses/requests/${requestId}`, {
        method: 'PUT', headers,
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        toast.error('Failed to update request');
        return;
      }
      toast.success(status === 'approved' ? 'Request approved' : 'Request denied');
      fetchData();
    } catch {
      toast.error('Failed to update request');
    }
  };

  const featureGroups = availableFeatures.reduce((acc, f) => {
    if (!acc[f.group]) acc[f.group] = [];
    acc[f.group].push(f);
    return acc;
  }, {});

  const unassignedSites = overview.filter(s => !s.has_license);
  const assignedSites = overview.filter(s => s.has_license);

  if (loading) {
    return (
      <div className="w-full py-2"><LoadingSkeleton /></div>
    );
  }

  const pendingCount = licenseRequests.filter(r => r.status === 'pending').length;
  const money = (pkg, v) => (v > 0 ? `${pkg.currency || 'EUR'} ${Number(v).toFixed(2)}` : 'Free');
  const typeLabel = (t) => SITE_TYPE_LABELS[t] || t;
  const sortedSites = [...unassignedSites.filter(s => !s.is_demo), ...unassignedSites.filter(s => s.is_demo), ...assignedSites];

  return (
    <div className="space-y-6" data-testid="license-manager">
      <div className="flex flex-wrap items-center gap-3">
        <PageTabs
          value={activeTab}
          onChange={setActiveTab}
          tabs={[
            { id: 'overview', label: 'Sites', icon: Globe, count: overview.length, testId: 'license-tab-overview' },
            { id: 'requests', label: 'Requests', icon: FileText, count: pendingCount || null, testId: 'license-tab-requests' },
            { id: 'packages', label: 'Packages', icon: Package, count: packages.length, testId: 'license-tab-packages' },
          ]}
        />
        <div className="ml-auto flex items-center gap-2">
          {activeTab === 'overview' && unassignedSites.length > 0 && (
            <HeaderButton primary icon={CreditCard} onClick={() => openAssign('')} data-testid="assign-license-btn">Assign license</HeaderButton>
          )}
          {activeTab === 'packages' && (
            <HeaderButton primary icon={Plus} onClick={openCreatePkg} data-testid="create-package-btn">New package</HeaderButton>
          )}
        </div>
      </div>

      {activeTab === 'overview' && (
        <div className="space-y-6">
          <StatRow items={[
            { label: 'Sites', value: overview.length, icon: Globe, tone: 'neutral' },
            { label: 'Licensed', value: assignedSites.length, tone: 'green', ratio: overview.length ? assignedSites.length / overview.length : 0, hint: overview.length ? `${Math.round(assignedSites.length / overview.length * 100)}% of all sites` : undefined },
            { label: 'Without license', value: unassignedSites.filter(s => !s.is_demo).length, icon: AlertTriangle, tone: unassignedSites.some(s => !s.is_demo) ? 'red' : 'neutral' },
            { label: 'Demo', value: overview.filter(s => s.is_demo).length, icon: Clock, tone: 'amber' },
            { label: 'Lifetime', value: assignedSites.filter(s => s.is_lifetime).length, icon: Infinity, tone: 'violet' },
          ]} />

          {overview.length === 0 ? (
            <EmptyState icon={Globe} title="No sites yet" hint="Sites appear here as soon as they are created." />
          ) : (
            <ListCard testId="license-site-list">
              <div className="hidden md:grid grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] gap-4 px-4 py-2.5 text-[12px] font-medium text-zinc-500 bg-zinc-50/60">
                <span>Site</span><span>License</span><span>Billing</span><span className="w-[180px] text-right">Actions</span>
              </div>
              {sortedSites.map((site) => (
                <div key={site.site_id} className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] gap-x-4 gap-y-2 items-center px-4 py-3" data-testid={`license-row-${site.site_slug}`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <RowIcon tone={site.has_license ? 'green' : site.is_demo ? 'amber' : 'red'}>{(site.site_name || '?').charAt(0).toUpperCase()}</RowIcon>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-900 truncate">{site.site_name}</div>
                      <div className="text-[12px] text-zinc-500 truncate">{typeLabel(site.site_type)}{site.site_slug ? ` · /${site.site_slug}` : ''}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {site.has_license
                      ? <Pill tone="green" dot>{site.license_package}</Pill>
                      : <Pill tone="red" dot>No license</Pill>}
                    {site.is_demo && <Pill tone="amber">Demo</Pill>}
                  </div>
                  <div className="text-[13px] text-zinc-600">
                    {site.has_license
                      ? (site.is_lifetime ? <span className="inline-flex items-center gap-1">Lifetime</span> : <span className="capitalize">{site.billing_cycle}</span>)
                      : <span className="text-zinc-400">—</span>}
                  </div>
                  <div className="flex items-center justify-start md:justify-end gap-1 md:w-[180px]">
                    {site.has_license ? (
                      <RowButton danger icon={X} onClick={() => setDeleteDialog({ open: true, type: 'assignment', id: site.assignment_id, name: site.site_name })} data-testid={`remove-license-${site.site_slug}`}>Remove</RowButton>
                    ) : (
                      <>
                        <RowButton onClick={() => toggleDemo(site.site_id, site.is_demo)} data-testid={`toggle-demo-${site.site_slug}`}>{site.is_demo ? 'End demo' : 'Demo'}</RowButton>
                        <RowButton primary icon={CreditCard} onClick={() => openAssign(site.site_id)} data-testid={`assign-license-${site.site_slug}`}>Assign</RowButton>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </ListCard>
          )}
        </div>
      )}

      {activeTab === 'requests' && (
        <Section hint="A request is created automatically for every new site. Approve or deny it here." className="space-y-4" >
          <div data-testid="license-requests-tab">
            {licenseRequests.length === 0 ? (
              <EmptyState icon={FileText} title="No license requests" hint="New sites will show up here for review." />
            ) : (
              <ListCard>
                {licenseRequests.map((req) => {
                  const isPending = req.status === 'pending';
                  const isApproved = req.status === 'approved';
                  return (
                    <ListRow
                      key={req.id}
                      testId={`license-request-${req.id}`}
                      lead={<RowIcon icon={isPending ? Clock : isApproved ? CheckCircle : XCircle} tone={isPending ? 'brand' : isApproved ? 'green' : 'red'} />}
                      title={<span>{req.site_name} <span className="font-normal text-zinc-400">/{req.site_slug}</span></span>}
                      meta={[
                        typeLabel(req.site_type),
                        req.environment_name,
                        req.requester_name && `by ${req.requester_name}`,
                        req.created_at && new Date(req.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
                        req.reviewed_by && `reviewed by ${req.reviewed_by}`,
                      ].filter(Boolean).join(' · ')}
                    >
                      {isPending ? (
                        <>
                          <RowButton danger icon={X} onClick={() => handleRequestAction(req.id, 'denied')} data-testid={`deny-request-${req.id}`}>Deny</RowButton>
                          <RowButton primary icon={Check} onClick={() => handleRequestAction(req.id, 'approved')} data-testid={`approve-request-${req.id}`}>Approve</RowButton>
                        </>
                      ) : (
                        <Pill tone={isApproved ? 'green' : 'red'} dot><span className="capitalize">{req.status}</span></Pill>
                      )}
                    </ListRow>
                  );
                })}
              </ListCard>
            )}
          </div>
        </Section>
      )}

      {activeTab === 'packages' && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 clara-stagger">
          {packages.map((pkg) => {
            const feats = pkg.features || [];
            const inUse = assignedSites.filter(s => s.license_package === pkg.name).length;
            return (
              <div key={pkg.id} className="clara-card clara-lift p-5 flex flex-col" data-testid={`package-card-${pkg.slug}`}>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[15px] font-semibold text-zinc-900 truncate">{pkg.name}</h3>
                      {pkg.is_default && <Pill>Default</Pill>}
                    </div>
                    <p className="text-[12px] text-zinc-500 truncate">{pkg.description || `${feats.length} features`}</p>
                  </div>
                </div>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-[24px] font-semibold tracking-tight text-zinc-900 tabular-nums">{money(pkg, pkg.monthly_price)}</span>
                  {pkg.monthly_price > 0 && <span className="text-[12px] text-zinc-500">/ month</span>}
                </div>
                <p className="text-[12px] text-zinc-500">{pkg.yearly_price > 0 ? `${money(pkg, pkg.yearly_price)} per year` : 'No yearly price'} · {inUse} site{inUse === 1 ? '' : 's'}</p>
                <div className="flex flex-wrap gap-1.5 mt-4">
                  {feats.slice(0, 6).map(fId => {
                    const feat = availableFeatures.find(f => f.id === fId);
                    return <Pill key={fId}>{feat?.name || fId}</Pill>;
                  })}
                  {feats.length > 6 && <Pill tone="brand">+{feats.length - 6} more</Pill>}
                </div>
                <div className="mt-auto pt-4 flex items-center gap-1 border-t border-black/[0.05] -mx-5 px-5 mt-5">
                  <RowButton onClick={() => openEditPkg(pkg)} data-testid={`edit-pkg-${pkg.slug}`}>Edit</RowButton>
                  {!pkg.is_default && (
                    <RowButton danger onClick={() => setDeleteDialog({ open: true, type: 'package', id: pkg.id, name: pkg.name })} data-testid={`delete-pkg-${pkg.slug}`}>Delete</RowButton>
                  )}
                </div>
              </div>
            );
          })}
          <button onClick={openCreatePkg} className="rounded-[22px] border-2 border-dashed border-black/[0.08] hover:border-[#7380b6]/40 hover:bg-[#7380b6]/[0.03] min-h-[220px] flex flex-col items-center justify-center gap-2 text-zinc-500 hover:text-[#5f6ca3] transition-colors" data-testid="create-package-card">
            <span className="text-sm font-medium">+ New package</span>
          </button>
        </div>
      )}

      {/* Package Create/Edit Dialog */}
      <Dialog open={pkgDialog} onOpenChange={setPkgDialog}>
        <DialogContent className="bg-white border-zinc-300 max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingPkg ? 'Edit Package' : 'Create Package'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Name</Label>
                <Input value={pkgForm.name} onChange={e => setPkgForm(p => ({ ...p, name: e.target.value }))} placeholder="Premium" data-testid="pkg-name-input" />
              </div>
              <div>
                <Label>Slug</Label>
                <Input value={pkgForm.slug} onChange={e => setPkgForm(p => ({ ...p, slug: e.target.value }))} placeholder="premium" disabled={!!editingPkg} data-testid="pkg-slug-input" />
              </div>
            </div>
            <div>
              <Label>Description</Label>
              <Input value={pkgForm.description} onChange={e => setPkgForm(p => ({ ...p, description: e.target.value }))} placeholder="Package description" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Monthly Price</Label>
                <Input type="number" step="0.01" min="0" value={pkgForm.monthly_price} onChange={e => setPkgForm(p => ({ ...p, monthly_price: parseFloat(e.target.value) || 0 }))} data-testid="pkg-monthly-price" />
              </div>
              <div>
                <Label>Yearly Price</Label>
                <Input type="number" step="0.01" min="0" value={pkgForm.yearly_price} onChange={e => setPkgForm(p => ({ ...p, yearly_price: parseFloat(e.target.value) || 0 }))} data-testid="pkg-yearly-price" />
              </div>
              <div>
                <Label>Currency</Label>
                <Input value={pkgForm.currency} onChange={e => setPkgForm(p => ({ ...p, currency: e.target.value }))} />
              </div>
            </div>
            <div>
              <Label className="mb-2 block">Included Features</Label>
              <div className="space-y-3 max-h-[300px] overflow-y-auto">
                {Object.entries(featureGroups).map(([group, features]) => (
                  <div key={group}>
                    <p className="text-[12px] font-medium text-zinc-500 mb-1 capitalize">{group}</p>
                    <div className="space-y-1">
                      {features.map(f => (
                        <label key={f.id} className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-zinc-50 cursor-pointer">
                          <Checkbox
                            checked={pkgForm.features.includes(f.id)}
                            onCheckedChange={() => toggleFeature(f.id)}
                            data-testid={`feature-checkbox-${f.id}`}
                          />
                          <span className="text-sm text-zinc-600">{f.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPkgDialog(false)}>Cancel</Button>
            <Button onClick={savePkg} disabled={!pkgForm.name || !pkgForm.slug} data-testid="save-package-btn">
              {editingPkg ? 'Update' : 'Create'} Package
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assignment Dialog */}
      <Dialog open={assignDialog} onOpenChange={setAssignDialog}>
        <DialogContent className="bg-white border-zinc-300 max-w-md">
          <DialogHeader>
            <DialogTitle>Assign License</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Site</Label>
              <select
                className="w-full h-10 rounded-xl border border-black/[0.08] bg-white px-3.5 text-sm text-zinc-800 focus:outline-none focus:border-[#7380b6]/60 focus:ring-4 focus:ring-[#7380b6]/15"
                value={assignForm.main_site_id}
                onChange={e => setAssignForm(p => ({ ...p, main_site_id: e.target.value }))}
                data-testid="assign-site-select"
              >
                <option value="">Select a site...</option>
                {unassignedSites.map(s => (
                  <option key={s.site_id} value={s.site_id}>
                    {s.site_name} ({SITE_TYPE_LABELS[s.site_type] || s.site_type})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Package</Label>
              <select
                className="w-full h-10 rounded-xl border border-black/[0.08] bg-white px-3.5 text-sm text-zinc-800 focus:outline-none focus:border-[#7380b6]/60 focus:ring-4 focus:ring-[#7380b6]/15"
                value={assignForm.package_id}
                onChange={e => setAssignForm(p => ({ ...p, package_id: e.target.value }))}
                data-testid="assign-package-select"
              >
                {packages.filter(p => p.is_active).map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <Label>Billing Cycle</Label>
              <div className="flex gap-2 mt-1">
                {BILLING_CYCLES.map(c => (
                  <button
                    key={c.value}
                    onClick={() => setAssignForm(p => ({ ...p, billing_cycle: c.value }))}
                    className={`flex-1 h-9 px-3 rounded-full text-sm font-medium transition-colors ${
                      assignForm.billing_cycle === c.value
                        ? 'bg-zinc-900 text-white'
                        : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900'
                    }`}
                    data-testid={`billing-cycle-${c.value}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              {assignForm.billing_cycle === 'lifetime' && (
                <p className="text-xs text-violet-600 mt-1.5">Lifetime licenses do not require payment.</p>
              )}
            </div>
            <div>
              <Label>Notes (optional)</Label>
              <Input
                value={assignForm.notes}
                onChange={e => setAssignForm(p => ({ ...p, notes: e.target.value }))}
                placeholder="Internal notes..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignDialog(false)}>Cancel</Button>
            <Button onClick={saveAssign} disabled={!assignForm.main_site_id || !assignForm.package_id} data-testid="save-assignment-btn">
              Assign License
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={deleteDialog.open} onOpenChange={open => !open && setDeleteDialog(prev => ({ ...prev, open: false }))}>
        <AlertDialogContent className="bg-white border-zinc-300">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteDialog.type === 'package' ? 'Package' : 'License'}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteDialog.type === 'package'
                ? `This will permanently delete the "${deleteDialog.name}" package.`
                : `This will remove the license from "${deleteDialog.name}". The site will no longer have access to licensed features.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-[#7380b6] hover:bg-[#5f6ca3]">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
