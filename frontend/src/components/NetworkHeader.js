/* eslint-disable */
import McpChatHead from './chat/McpChatHead';
import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { Button } from './ui/button';
import usePageTitle from '../hooks/usePageTitle';
import {
  Menu,
  X,
  Check,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import {
  TooltipProvider,
} from './ui/tooltip';
import { getAvatarUrl } from '../utils/avatar';
import { NotificationBell } from './inbox/NotificationCenter';
import { SupportButton } from './support/SupportCenter';
import { useBranding } from '../context/BrandingContext';
import FloatingRail from './shell/FloatingRail';
import RailSwitcher from './shell/RailSwitcher';
import ProfileDock from './shell/ProfileDock';
import { useThemeMode } from './shell/ThemeSync';
import { MI } from '../lib/menuIcons';
import { nextChange, formatTime } from '../lib/theme';

const API = process.env.REACT_APP_BACKEND_URL;

const roleLabels = {
  admin: 'Admin',
  network_admin: 'Network Admin',
  news_admin: 'News Admin',
  editor: 'Editor',
  presenter: 'Presenter',
  viewer: 'Viewer',
};

/**
 * Reusable Network-level top navigation header.
 *
 * Props:
 *  - activePage: 'network' | 'backups' | 'explorer'
 *  - activeSection: string (e.g. 'sites', 'admins') — used by NetworkDashboard for tab switching
 *  - onSectionChange: (sectionId) => void — callback for tab switching within NetworkDashboard
 *  - environments: array — pre-fetched environments (optional, avoids double-fetch)
 *  - selectedEnvId / onEnvChange — environment switcher state (optional)
 */
export default function NetworkHeader({
  activePage = 'network',
  activeSection,
  onSectionChange,
  environments: externalEnvs,
  selectedEnvId: externalEnvId,
  onEnvChange,
}) {
  const { user, token, logout } = useAuth();
  const navigate = useNavigate();
  const { branding } = useBranding();
  usePageTitle('Network Management', 'Clara');
  const [internalEnvs, setInternalEnvs] = useState([]);
  const [internalEnvId, setInternalEnvId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [supportCount, setSupportCount] = useState(0);
  const { theme, mode: themeMode, label: themeLabel, cycle: cycleTheme } = useThemeMode();

  const isSystemAdmin = user?.is_system_admin === true;
  const brandLogoUrl = branding.logo_type === 'image' && branding.logo_url
    ? (branding.logo_url.startsWith('/') ? `${API}${branding.logo_url}` : branding.logo_url)
    : '/koodh_clara_logo.png';
  const brandName = branding.platform_name || 'Koodh Clara';

  useEffect(() => {
    if (!token) return;
    fetch(`${API}/api/support-tickets/counts`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : {})
      .then(d => setSupportCount(d.open || 0))
      .catch(() => {});
    const interval = setInterval(() => {
      fetch(`${API}/api/support-tickets/counts`, { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.ok ? r.json() : {})
        .then(d => setSupportCount(d.open || 0))
        .catch(() => {});
    }, 30000);
    return () => clearInterval(interval);
  }, [token]);

  // Use external environments if provided, else fetch internally
  const environments = externalEnvs || internalEnvs;
  const selectedEnvId = externalEnvId ?? internalEnvId;
  const setSelectedEnvId = onEnvChange || setInternalEnvId;

  const NAV_ITEMS = [
    { id: 'sites', icon: MI.sites, label: 'Sites', longLabel: 'Sites Overview' },
    ...(isSystemAdmin ? [{ id: 'admins', icon: MI.admins, label: 'Admins', longLabel: 'Network Admins' }] : []),
    { id: 'environments', icon: MI.environments, label: 'Environments' },
    ...(isSystemAdmin ? [{ id: 'domains', icon: MI.domains, label: 'Domains', longLabel: 'Domain Manager' }] : []),
    ...(isSystemAdmin ? [{ id: 'licenses', icon: MI.licenses, label: 'Licenses', longLabel: 'License Manager' }] : []),
  ];

  const OVERFLOW_ITEMS = [
    { id: 'support-tickets', icon: MI.support, label: 'Support', badge: supportCount },
    ...(user?.is_support_staff ? [{ id: 'themes', icon: MI.branding, label: 'Themes' }] : []),
    ...(isSystemAdmin ? [{ id: 'notifications', icon: MI.notifications, label: 'Notifications' }] : []),
    ...(isSystemAdmin ? [{ id: 'branding', icon: MI.branding, label: 'Branding' }] : []),
    ...(isSystemAdmin ? [{ id: 'audit', icon: MI.audit, label: 'Permission Audit' }] : []),
    ...(isSystemAdmin ? [{ id: 'user-access', icon: MI.userAccess, label: 'User Access' }] : []),
    { id: 'security', icon: MI.security, label: 'Account Security' },
  ];

  const LINK_ITEMS = [
    { id: 'backups', icon: MI.backups, label: 'Backups', path: '/backups' },
    { id: 'explorer', icon: MI.explorer, label: 'API Explorer', path: '/explorer' },
  ];

  // Only fetch environments internally if not provided externally
  useEffect(() => {
    if (externalEnvs || !token) return;
    fetch(`${API}/api/environments`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : [])
      .then(data => {
        setInternalEnvs(data);
        if (data.length > 0 && !internalEnvId) {
          const def = data.find(e => e.is_default) || data[0];
          setInternalEnvId(def.id);
        }
      })
      .catch(() => {});
  }, [token, externalEnvs]);

  const handleLogout = () => { logout(); navigate('/login'); };

  // Personal settings live on a site (AI connector and Microsoft 365 belong to an
  // organisation), so open them on your first site.
  const openPersonalSettings = async () => {
    try {
      const { data } = await axios.get(`${process.env.REACT_APP_BACKEND_URL}/api/main-sites/my/access`);
      const first = (data.main_sites || [])[0];
      if (first?.slug) navigate(`/${first.slug}/settings`);
      else toast.error('You need access to a site for personal settings.');
    } catch (e) {
      toast.error('Could not open your settings');
    }
  };

  const handleNavClick = (item) => {
    if (onSectionChange) {
      onSectionChange(item.id);
    } else {
      navigate(item.id === 'sites' ? '/network' : `/network?section=${item.id}`);
    }
  };

  const isActive = (item) => {
    // Section-based active state (NetworkDashboard)
    if (activeSection) return activeSection === item.id;
    // Page-based active state (standalone pages)
    if (item.id === 'sites' && activePage === 'network') return true;
    if (item.id === 'backups' && activePage === 'backups') return true;
    if (item.id === 'explorer' && activePage === 'explorer') return true;
    return false;
  };

  const currentEnv = environments.find(e => e.id === selectedEnvId);
  const currentLabel = [...NAV_ITEMS, ...OVERFLOW_ITEMS, ...LINK_ITEMS].find(isActive);
  const currentLabelText = currentLabel ? (currentLabel.longLabel || currentLabel.label) : '';

  return (
    <TooltipProvider delayDuration={0}>
      {/* Floating side navigation */}
      <FloatingRail
        layoutId="network-rail-active"
        top={
          <RailSwitcher label={currentEnv?.name || 'Clara'} testId="env-switcher">
            <div className="px-3 pt-2 pb-1.5 text-[11px] font-semibold text-zinc-400">Environment</div>
            <DropdownMenuItem
              onClick={() => setSelectedEnvId(null)}
              className={`cursor-pointer rounded-2xl px-3 py-2.5 ${!selectedEnvId ? 'bg-zinc-100 text-zinc-900 font-medium' : 'text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100'}`}
              data-testid="env-all"
            >
              <span className="w-2.5 h-2.5 rounded-full mr-2.5 shrink-0 bg-zinc-400" />
              <span className="truncate">All sites</span>
              {!selectedEnvId && <Check className="w-3.5 h-3.5 ml-auto text-[#7380b6]" />}
            </DropdownMenuItem>
            {environments.map(env => (
              <DropdownMenuItem
                key={env.id}
                onClick={() => setSelectedEnvId(env.id)}
                className={`cursor-pointer rounded-2xl px-3 py-2.5 ${selectedEnvId === env.id ? 'bg-zinc-100 text-zinc-900 font-medium' : 'text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100'}`}
              >
                <span className="w-2.5 h-2.5 rounded-full mr-2.5 shrink-0" style={{ backgroundColor: env.color || '#3b82f6' }} />
                <span className="truncate">{env.name}</span>
                <span className="ml-auto pl-2 text-xs text-zinc-400">{env.site_count || 0}</span>
                {selectedEnvId === env.id && <Check className="w-3.5 h-3.5 ml-2 text-[#7380b6]" />}
              </DropdownMenuItem>
            ))}
          </RailSwitcher>
        }
        groups={[
          NAV_ITEMS.map(item => ({ key: item.id, label: item.longLabel || item.label, icon: item.icon, active: isActive(item), badge: item.badge, onClick: () => handleNavClick(item), testId: `pill-${item.id}` })),
          OVERFLOW_ITEMS.filter(i => ['support-tickets', 'themes', 'notifications', 'branding'].includes(i.id)).map(item => ({ key: item.id, label: item.label, icon: item.icon, active: isActive(item), badge: item.badge, onClick: () => handleNavClick(item), testId: `pill-${item.id}` })),
          OVERFLOW_ITEMS.filter(i => ['audit', 'user-access', 'security'].includes(i.id)).map(item => ({ key: item.id, label: item.label, icon: item.icon, active: isActive(item), onClick: () => handleNavClick(item), testId: `pill-${item.id}` })),
          LINK_ITEMS.map(item => ({ key: item.id, label: item.label, icon: item.icon, active: isActive(item), onClick: () => navigate(item.path), testId: `pill-${item.id}` })),
        ]}
      />

      {/* Top bar */}
      <nav className="h-20 flex-shrink-0 sticky top-0 z-50 clara-topbar" data-testid="workspace-topbar">
        <div className="max-w-[1400px] mx-auto px-6 h-full flex items-center gap-3">
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            data-testid="mobile-menu-btn"
            className="lg:hidden w-9 h-9 flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
          >
            <Menu className="w-5 h-5" />
          </button>

          <Link
            to="/network"
            className="flex items-center gap-3 shrink-0 hover:opacity-80 transition-opacity"
            data-testid="logo-pill"
            aria-label="Clara"
          >
            <img src="/clara-mark.png" alt="" className="h-7 w-auto object-contain" />
            <span className="h-6 w-px bg-zinc-200" />
            <span className="font-display font-bold text-zinc-900 text-[20px] leading-none tracking-tight" data-testid="enterprise-global-label">
              Clara
            </span>
          </Link>

          {currentLabelText && (
            <span className="hidden sm:flex items-center gap-3 min-w-0">
              <span className="h-1 w-1 rounded-full bg-zinc-300" />
              <span className="truncate text-[15px] font-medium text-zinc-500">{currentLabelText}</span>
            </span>
          )}

          <div className="ml-auto flex items-center gap-2.5">
            {currentEnv && (
              <span className="hidden md:inline-flex items-center gap-2 h-9 px-3.5 rounded-full bg-white text-sm font-medium text-zinc-600 clara-soft">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: currentEnv.color || '#3b82f6' }} />
                {currentEnv.name}
              </span>
            )}
            <SupportButton />
            <NotificationBell />
          </div>
        </div>
      </nav>

      {/* Profile */}
      <McpChatHead />
      <ProfileDock user={user} badge={supportCount}>
        <div className="px-3 py-2.5 flex items-center gap-3">
          {getAvatarUrl(user) ? (
            <img src={getAvatarUrl(user)} alt={user?.name} className="w-10 h-10 rounded-full object-cover" />
          ) : (
            <div className="w-10 h-10 rounded-full bg-slate-900 flex items-center justify-center text-white font-semibold">
              {user?.name?.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-medium text-zinc-900 truncate">{user?.name}</p>
            <p className="text-xs text-zinc-400 truncate">{user?.email}</p>
          </div>
        </div>
        <DropdownMenuSeparator className="bg-zinc-100" />
        <DropdownMenuItem onClick={openPersonalSettings} className="cursor-pointer rounded-xl text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100" data-testid="network-personal-settings">
          <MI.profile className="w-4 h-4 mr-2" />Personal Settings
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => handleNavClick({ id: 'security' })} className="cursor-pointer rounded-xl text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">
          <MI.security className="w-4 h-4 mr-2" />Account security
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); cycleTheme(); }} className="cursor-pointer rounded-xl text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100" data-testid="theme-toggle">
            {themeMode === 'auto' ? <MI.auto className="w-4 h-4 mr-2" /> : themeMode === 'light' ? <MI.light className="w-4 h-4 mr-2" /> : <MI.dark className="w-4 h-4 mr-2" />}
            <span className="flex-1">Theme</span>
            <span className="text-xs text-zinc-400 ml-3">{themeMode === 'auto' ? `Auto · ${theme === 'light' ? 'dark' : 'light'} at ${formatTime(nextChange())}` : themeLabel}</span>
          </DropdownMenuItem>
        <DropdownMenuSeparator className="bg-zinc-100" />
        <DropdownMenuItem onClick={handleLogout} className="cursor-pointer rounded-xl text-[#7380b6] focus:text-[#5f6ca3] focus:bg-[#7380b6]/10">
          <MI.signOut className="w-4 h-4 mr-2" />Sign out
        </DropdownMenuItem>
      </ProfileDock>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 bg-black/40 z-40" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Mobile Sidebar */}
      <aside
        className={`lg:hidden fixed top-0 left-0 h-full z-50 w-72 bg-white border-r border-slate-200 transform transition-transform duration-300 ease-in-out ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="p-5 h-full flex flex-col">
          <div className="flex justify-between items-center mb-6">
            <div className="flex items-center">
              {brandLogoUrl ? (
                <img src={brandLogoUrl} alt={brandName} className="h-7 object-contain" />
              ) : (
                <span className="text-sm font-bold text-zinc-900">{brandName}</span>
              )}
            </div>
            <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(false)} className="text-zinc-400 hover:text-zinc-700">
              <X className="w-5 h-5" />
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto">
            <nav className="space-y-1">
              {NAV_ITEMS.map(item => {
                const Icon = item.icon;
                const active = isActive(item);
                return (
                  <button
                    key={item.id}
                    onClick={() => { handleNavClick(item); setSidebarOpen(false); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 ${active ? 'bg-[#7380b6]/10 text-[#5f6ca3]' : 'text-zinc-500 hover:text-zinc-800 hover:bg-black/5'}`}
                  >
                    <span className="font-medium">{item.label}</span>
                  </button>
                );
              })}
              {OVERFLOW_ITEMS.map(item => {
                const Icon = item.icon;
                const active = isActive(item);
                return (
                  <button
                    key={item.id}
                    onClick={() => { handleNavClick(item); setSidebarOpen(false); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 ${active ? 'bg-[#7380b6]/10 text-[#5f6ca3]' : 'text-zinc-500 hover:text-zinc-800 hover:bg-black/5'}`}
                  >
                    <span className="font-medium">{item.label}</span>
                  </button>
                );
              })}
              {LINK_ITEMS.map(item => {
                const Icon = item.icon;
                const active = isActive(item);
                return (
                  <Link
                    key={item.id}
                    to={item.path}
                    onClick={() => setSidebarOpen(false)}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl ${active ? 'bg-[#7380b6]/10 text-[#5f6ca3]' : 'text-zinc-500 hover:text-zinc-800 hover:bg-black/5'}`}
                  >
                    <span className="font-medium">{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
          <div className="pt-4 border-t border-black/[0.06] mt-4">
            <Button variant="ghost" onClick={handleLogout} className="w-full justify-start gap-2 text-[#7380b6] hover:text-[#5f6ca3] hover:bg-[#7380b6]/10">
              <MI.signOut className="w-4 h-4" />Sign out
            </Button>
          </div>
        </div>
      </aside>
    </TooltipProvider>
  );
}
