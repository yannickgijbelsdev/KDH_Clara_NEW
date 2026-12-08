/* eslint-disable */
import { Suspense, useState, useEffect, useCallback } from 'react';
import LoadingSkeleton from './shell/LoadingSkeleton';
import { Outlet, NavLink, useNavigate, useLocation, useParams } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useMainSite } from '../context/MainSiteContext';
import { usePermissions } from '../context/PermissionsContext';
import usePageTitle from '../hooks/usePageTitle';
import { 
  LayoutList, LogOut, User, Calendar, Settings, Crown, Pencil, Eye, 
  FileText, Globe, MessageSquare, File, Mic, Menu, X, Sliders, Home, 
  ScrollText, ClipboardCheck, Trash2, Users, ChevronDown, ChevronRight,
  UserCog, ArrowLeftRight, FileCheck, Radio, Headphones, Wand2, Play,
  ArrowLeft, Send, Palette, Activity
} from 'lucide-react';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './ui/tooltip';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from './ui/collapsible';
import { getAvatarUrl } from '../utils/avatar';
import { BrandLogo } from './BrandLogo';
import { useBranding } from '../context/BrandingContext';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const roleIcons = {
  admin: Crown,
  news_admin: FileCheck,
  editor: Pencil,
  presenter: Mic,
  viewer: Eye,
};

const roleLabels = {
  admin: 'Admin',
  news_admin: 'News Admin',
  editor: 'Editor',
  presenter: 'Presenter',
  viewer: 'Viewer',
};

// Grouped navigation structure
const navGroups = [
  {
    id: 'shows',
    label: 'Shows',
    icon: LayoutList,
    items: [
      { to: '/shows', icon: LayoutList, label: 'Shows', adminOnly: false },
      { to: '/calendar', icon: Calendar, label: 'Calendar', adminOnly: false },
      { to: '/show-management', icon: Sliders, label: 'Show Management', adminOnly: true },
    ]
  },
  {
    id: 'content',
    label: 'Content',
    icon: FileText,
    items: [
      { to: '/content', icon: FileText, label: 'Content Library', adminOnly: false },
      { to: '/media', icon: File, label: 'Media Library', adminOnly: false },
      { to: '/approvals', icon: ClipboardCheck, label: 'Content Approval', adminOnly: false, approverOnly: true },
      { to: '/trash', icon: Trash2, label: 'Trash', adminOnly: true },
    ]
  },
  {
    id: 'communication',
    label: 'Communication',
    icon: MessageSquare,
    items: [
      { to: '/chat', icon: MessageSquare, label: 'Team Chat', adminOnly: false },
    ]
  },
  {
    id: 'admin',
    label: 'Administration',
    icon: Settings,
    adminOnly: true,
    items: [
      { to: '/team', icon: Users, label: 'Team Settings', adminOnly: true },
      { to: '/wordpress', icon: Globe, label: 'WordPress', adminOnly: true },
      { to: '/rds', icon: Radio, label: 'RDS Settings', adminOnly: true },
      { to: '/rds-builder', icon: Wand2, label: 'RDS Builder', adminOnly: true },
      { to: '/rds-monitor', icon: Activity, label: 'RDS Monitor', adminOnly: true },
      { to: '/sites', icon: Globe, label: 'Sites', adminOnly: true, hasSitesList: true },
      { to: '/logs', icon: ScrollText, label: 'Activity Logs', adminOnly: true },
    ]
  },
];

// Site-specific navigation group (shown when in site context)
const getSiteNavGroup = (currentSite) => ({
  id: 'site',
  label: currentSite?.name || 'Site',
  icon: Globe,
  items: [
    { to: '#general', icon: Settings, label: 'General', tab: 'general' },
    { to: '#media', icon: Play, label: 'Media', tab: 'media' },
    { to: '#form', icon: MessageSquare, label: 'Form', tab: 'form' },
    { to: '#styling', icon: Palette, label: 'Styling', tab: 'styling' },
    { to: '#submissions', icon: Send, label: 'Submissions', tab: 'submissions' },
    { to: '#users', icon: Users, label: 'Users', tab: 'users' },
  ]
});

// Flat navigation (original structure)
const flatNavItems = [
  { to: '/shows', icon: LayoutList, label: 'Shows', adminOnly: false },
  { to: '/calendar', icon: Calendar, label: 'Calendar', adminOnly: false },
  { to: '/content', icon: FileText, label: 'Content Library', adminOnly: false },
  { to: '/media', icon: File, label: 'Media Library', adminOnly: false },
  { to: '/chat', icon: MessageSquare, label: 'Team Chat', adminOnly: false },
  { to: '/approvals', icon: ClipboardCheck, label: 'Content Approval', adminOnly: false, approverOnly: true },
  { to: '/trash', icon: Trash2, label: 'Trash', adminOnly: true },
  { to: '/show-management', icon: Sliders, label: 'Show Management', adminOnly: true },
  { to: '/team', icon: Users, label: 'Team Settings', adminOnly: true },
  { to: '/logs', icon: ScrollText, label: 'Activity Logs', adminOnly: true },
  { to: '/wordpress', icon: Globe, label: 'WordPress', adminOnly: true },
  { to: '/rds', icon: Radio, label: 'RDS Settings', adminOnly: true },
  { to: '/rds-builder', icon: Wand2, label: 'RDS Builder', adminOnly: true },
  { to: '/rds-monitor', icon: Activity, label: 'RDS Monitor', adminOnly: true },
];

const DashboardLayout = () => {
  const { user, logout, isAdmin, impersonating, exitImpersonation } = useAuth();
  const { branding: brandingData } = useBranding();
  const { roleInfo, roleSlug } = usePermissions();
  const brandName = brandingData.platform_name || 'Clara';
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState(['shows', 'content', 'site']);
  const [menuCounts, setMenuCounts] = useState({});
  const [sites, setSites] = useState([]);
  const [currentSite, setCurrentSite] = useState(null);
  const [siteTab, setSiteTab] = useState('general');
  const [submissionCounts, setSubmissionCounts] = useState({});

  // Check if we're in a site context
  // Match both /sites/{id} and /{mainSiteSlug}/sites/{id} patterns
  const siteMatch = location.pathname.match(/(?:^\/sites\/|\/sites\/)([^/]+)/);
  const isInSiteContext = !!siteMatch;
  const currentSiteId = siteMatch ? siteMatch[1] : null;
  
  // Extract mainSiteSlug if present (for multisite navigation)
  const mainSiteSlugMatch = location.pathname.match(/^\/([^/]+)\/sites\//);
  const mainSiteSlug = mainSiteSlugMatch ? mainSiteSlugMatch[1] : null;
  const sitesBasePath = mainSiteSlug ? `/${mainSiteSlug}/sites` : '/sites';

  // Check if user can approve content (admin or news_admin)
  const canApprove = user?.role === 'admin' || user?.role === 'news_admin';

  // Get menu preference (default to grouped)
  const useGroupedMenu = user?.preferences?.grouped_menu ?? true;

  // Fetch menu counts
  const fetchMenuCounts = useCallback(async () => {
    try {
      const response = await axios.get(`${API}/menu/counts`);
      setMenuCounts(response.data);
    } catch (error) {
      console.error('Failed to fetch menu counts:', error);
    }
  }, []);

  // Get mainSite from context to ensure X-Main-Site-ID header is available
  const { mainSite, loading: mainSiteLoading } = useMainSite();

  // Fetch sites for navigation
  const fetchSites = useCallback(async () => {
    if (!isAdmin) return;
    // Wait for mainSite to be loaded to ensure X-Main-Site-ID header is available
    if (mainSiteLoading || !mainSite?.id) return;
    try {
      const response = await axios.get(`${API}/sites`, {
        headers: { 'X-Main-Site-ID': mainSite.id }
      });
      setSites(response.data || []);
    } catch (error) {
      console.error('Failed to fetch sites:', error);
    }
  }, [isAdmin, mainSite?.id, mainSiteLoading]);

  // Fetch current site details when in site context
  const fetchCurrentSite = useCallback(async () => {
    if (!currentSiteId) {
      setCurrentSite(null);
      return;
    }
    // Wait for mainSite to be loaded before making API call
    // This ensures the axios interceptor has the X-Main-Site-ID header set
    if (mainSiteLoading || !mainSite?.id) {
      console.log('DashboardLayout: Waiting for mainSite context...');
      return;
    }
    try {
      console.log('DashboardLayout: Fetching current site:', currentSiteId, 'with main_site_id:', mainSite.id);
      const response = await axios.get(`${API}/sites/${currentSiteId}`, {
        headers: { 'X-Main-Site-ID': mainSite.id }
      });
      console.log('DashboardLayout: Current site loaded:', response.data);
      setCurrentSite(response.data);
    } catch (error) {
      console.error('Failed to fetch current site:', error);
      setCurrentSite(null);
    }
  }, [currentSiteId, mainSite?.id, mainSiteLoading]);

  // Fetch submission counts for current site
  const fetchSubmissionCount = useCallback(async () => {
    if (!currentSiteId) return;
    // Wait for mainSite to be loaded
    if (mainSiteLoading || !mainSite?.id) return;
    try {
      const response = await axios.get(`${API}/sites/${currentSiteId}/submissions/count`, {
        headers: { 'X-Main-Site-ID': mainSite.id }
      });
      setSubmissionCounts(prev => ({ ...prev, [currentSiteId]: response.data.count }));
    } catch (error) {
      console.error('Failed to fetch submission count:', error);
    }
  }, [currentSiteId, mainSite?.id, mainSiteLoading]);

  // Fetch counts on mount and periodically
  useEffect(() => {
    // Wait for mainSite to be loaded to ensure X-Main-Site-ID header is available
    if (user && !mainSiteLoading && mainSite?.id) {
      fetchMenuCounts();
      fetchSites();
      const interval = setInterval(fetchMenuCounts, 30000); // Refresh every 30 seconds
      return () => clearInterval(interval);
    }
  }, [user, mainSite?.id, mainSiteLoading, fetchMenuCounts, fetchSites]);

  // Fetch current site when entering site context
  useEffect(() => {
    fetchCurrentSite();
  }, [fetchCurrentSite]);

  // Fetch submission count when in site context
  useEffect(() => {
    if (isInSiteContext && currentSiteId) {
      fetchSubmissionCount();
      const interval = setInterval(fetchSubmissionCount, 15000); // Refresh every 15 seconds
      return () => clearInterval(interval);
    }
  }, [isInSiteContext, currentSiteId, fetchSubmissionCount]);

  // Listen for submissions viewed event to clear badge
  useEffect(() => {
    const handleSubmissionsViewed = (e) => {
      const siteId = e.detail;
      setSubmissionCounts(prev => ({ ...prev, [siteId]: 0 }));
    };
    window.addEventListener('submissionsViewed', handleSubmissionsViewed);
    return () => window.removeEventListener('submissionsViewed', handleSubmissionsViewed);
  }, []);

  // Update browser tab title dynamically
  usePageTitle(
    isInSiteContext && currentSite ? currentSite.name
      : user?.team_name || null,
    brandName
  );

  // Mark chat as read when visiting chat page
  useEffect(() => {
    if (location.pathname === '/chat' && menuCounts.chat > 0) {
      axios.post(`${API}/chat/mark-read`).then(() => {
        setMenuCounts(prev => ({ ...prev, chat: 0 }));
      });
    }
  }, [location.pathname, menuCounts.chat]);

  // Mark logs as viewed when visiting logs page
  useEffect(() => {
    if (location.pathname === '/logs' && menuCounts.logs > 0) {
      axios.post(`${API}/logs/mark-viewed`).then(() => {
        setMenuCounts(prev => ({ ...prev, logs: 0 }));
      });
    }
  }, [location.pathname, menuCounts.logs]);

  // (title managed by usePageTitle hook above)

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleExitImpersonation = async () => {
    try {
      await exitImpersonation();
      navigate('/team');
    } catch (error) {
      console.error('Failed to exit impersonation:', error);
    }
  };

  const closeSidebar = () => setSidebarOpen(false);

  const toggleGroup = (groupId) => {
    setExpandedGroups(prev => 
      prev.includes(groupId) 
        ? prev.filter(id => id !== groupId)
        : [...prev, groupId]
    );
  };

  const RoleIcon = roleIcons[roleSlug] || roleIcons[user?.role] || User;
  const displayRoleName = roleInfo?.name || roleLabels[roleSlug] || roleLabels[user?.role] || (user?.role?.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));

  // Get badge count for a route
  const getBadgeCount = (route) => {
    const countMap = {
      '/content': menuCounts.content,
      '/trash': menuCounts.trash,
      '/approvals': menuCounts.approvals,
      '/chat': menuCounts.chat,
      '/logs': menuCounts.logs,
    };
    return countMap[route] || 0;
  };

  // Badge component
  const Badge = ({ count, isActive, highlight = false }) => {
    if (!count || count === 0) return null;
    const displayCount = count > 99 ? '99+' : count;
    return (
      <span className={`
        ml-auto px-1.5 py-0.5 text-xs font-medium rounded-full min-w-[20px] text-center
        ${highlight 
          ? 'bg-[#7380b6] !text-white [&_svg]:!text-white' 
          : isActive 
            ? 'bg-[#7380b6]/30 text-[#7380b6]' 
            : 'bg-zinc-600 text-zinc-200'
        }
      `}>
        {displayCount}
      </span>
    );
  };

  // Filter items based on role
  const getFilteredItems = (items) => items.filter(item => {
    if (item.adminOnly && !isAdmin) return false;
    if (item.approverOnly && !canApprove) return false;
    return true;
  });
  const filteredFlatItems = flatNavItems.filter(item => {
    if (item.adminOnly && !isAdmin) return false;
    if (item.approverOnly && !canApprove) return false;
    return true;
  });
  const filteredGroups = navGroups
    .filter(group => !group.adminOnly || isAdmin)
    .map(group => ({
      ...group,
      items: getFilteredItems(group.items)
    }))
    .filter(group => group.items.length > 0);

  // Helper to get the correct route with mainSite slug prefix
  const getNavRoute = (route) => {
    if (mainSite?.slug) {
      return `/${mainSite.slug}${route}`;
    }
    return route;
  };

  // Check if any item in a group is active
  const isGroupActive = (group) => group.items.some(item => location.pathname === getNavRoute(item.to) || location.pathname === item.to);

  return (
    <TooltipProvider delayDuration={0}>
      <div className="min-h-screen">
        {/* Impersonation Banner */}
        {impersonating && (
          <div className="fixed top-0 left-0 right-0 z-[60] bg-[#7380b6] !text-white [&_svg]:!text-white px-4 py-2">
            <div className="flex items-center justify-between max-w-screen-xl mx-auto">
              <div className="flex items-center gap-2 text-sm">
                <ArrowLeftRight className="w-4 h-4" />
                <span>
                  Viewing as <strong>{user?.name}</strong> ({user?.email})
                </span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleExitImpersonation}
                className="text-white hover:bg-[#7380b6] gap-2"
              >
                <LogOut className="w-4 h-4" />
                Return to {impersonating.name}
              </Button>
            </div>
          </div>
        )}

        {/* Mobile Header */}
        <header className={`lg:hidden fixed ${impersonating ? 'top-10' : 'top-0'} left-0 right-0 z-50 glass border-b border-white/10`}>
          <div className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2">
              {brandingData.logo_type === 'image' && brandingData.logo_url ? (
                <img src={brandingData.logo_url.startsWith('/') ? `${process.env.REACT_APP_BACKEND_URL}${brandingData.logo_url}` : brandingData.logo_url} alt={brandName} className="h-7 object-contain" />
              ) : (
                <>
                  <div className="p-2 bg-[#7380b6] rounded-full">
                    <span className="text-zinc-700 font-black text-sm">C</span>
                  </div>
                  <BrandLogo className="text-lg font-bold text-zinc-900" />
                </>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon"
              data-testid="mobile-menu-btn"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="text-zinc-400 hover:text-zinc-700"
            >
              {sidebarOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </Button>
          </div>
        </header>

        {/* Mobile Sidebar Overlay */}
        {sidebarOpen && (
          <div
            className="lg:hidden fixed inset-0 bg-black/60 z-40"
            onClick={closeSidebar}
          />
        )}

        {/* Desktop Sidebar */}
        <aside className={`hidden lg:flex fixed ${impersonating ? 'top-10' : 'top-0'} left-0 h-full z-50 ${useGroupedMenu ? 'w-56' : 'w-[72px]'} flex-col py-6 glass border-r border-white/10 transition-all duration-300`}>
          {/* Logo */}
          <div className={`mb-6 ${useGroupedMenu ? 'px-4' : 'px-2 text-center'}`}>
            {brandingData.logo_type === 'image' && brandingData.logo_url ? (
              <img src={brandingData.logo_url.startsWith('/') ? `${process.env.REACT_APP_BACKEND_URL}${brandingData.logo_url}` : brandingData.logo_url} alt={brandName} className="h-7 object-contain" />
            ) : (
              <BrandLogo className="text-white font-black text-base" />
            )}
          </div>

          {/* Navigation */}
          <nav className={`flex-1 overflow-y-auto ${useGroupedMenu ? 'px-3' : 'flex flex-col items-center gap-2'}`}>
            {useGroupedMenu ? (
              // Grouped Navigation
              <div className="space-y-4">
                {/* Back to Sites link when in site context */}
                {isInSiteContext && (
                  <NavLink
                    to={sitesBasePath}
                    className="flex items-center gap-2 px-3 py-2 text-zinc-400 hover:text-zinc-700 transition text-sm"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back to Sites</span>
                  </NavLink>
                )}
                
                {/* Site-specific navigation group when in site context */}
                {isInSiteContext && currentSite && (() => {
                  const siteGroup = getSiteNavGroup(currentSite);
                  const SiteIcon = siteGroup.icon;
                  const isSiteExpanded = expandedGroups.includes('site');
                  
                  return (
                    <Collapsible
                      key="site"
                      open={isSiteExpanded}
                      onOpenChange={() => toggleGroup('site')}
                      defaultOpen={true}
                    >
                      <CollapsibleTrigger className="w-full">
                        <div className="flex items-center justify-between px-3 py-2 rounded-lg transition-colors text-[#7380b6]">
                          <div className="flex items-center gap-2">
                            {currentSite.logo_url ? (
                              <img 
                                src={currentSite.logo_url.startsWith('http') ? currentSite.logo_url : `${API}${currentSite.logo_url}`}
                                alt={currentSite.name}
                                className="w-4 h-4 rounded object-cover"
                              />
                            ) : (
                              <SiteIcon className="w-4 h-4" />
                            )}
                            <span className="text-sm font-medium">{siteGroup.label}</span>
                          </div>
                          {isSiteExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </div>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="ml-2 mt-1 space-y-1 border-l border-zinc-200 pl-3">
                          {siteGroup.items.map((item) => {
                            const Icon = item.icon;
                            const isActive = siteTab === item.tab;
                            return (
                              <button
                                key={item.tab}
                                onClick={() => {
                                  setSiteTab(item.tab);
                                  window.dispatchEvent(new CustomEvent('siteTabChange', { detail: item.tab }));
                                }}
                                data-testid={`site-nav-${item.tab}`}
                                className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm transition-all duration-200 text-left ${
                                  isActive
                                    ? 'bg-[#7380b6]/20 text-[#7380b6]'
                                    : 'text-zinc-400 hover:text-zinc-700 hover:bg-white/5'
                                }`}
                              >
                                <Icon className="w-4 h-4" />
                                <span>{item.label}</span>
                                {item.tab === 'submissions' && submissionCounts[currentSiteId] > 0 && (
                                  <span className="ml-auto px-1.5 py-0.5 text-xs font-medium rounded-full min-w-[20px] text-center bg-[#7380b6] !text-white [&_svg]:!text-white">
                                    {submissionCounts[currentSiteId] > 99 ? '99+' : submissionCounts[currentSiteId]}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  );
                })()}
                
                {/* Normal navigation groups when not in site context */}
                {!isInSiteContext && filteredGroups.map((group) => {
                  const GroupIcon = group.icon;
                  const isExpanded = expandedGroups.includes(group.id);
                  const groupActive = isGroupActive(group);

                  return (
                    <Collapsible
                      key={group.id}
                      open={isExpanded}
                      onOpenChange={() => toggleGroup(group.id)}
                    >
                      <CollapsibleTrigger className="w-full">
                        <div className={`flex items-center justify-between px-3 py-2 rounded-lg transition-colors ${groupActive ? 'text-[#7380b6]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-white/5'}`}>
                          <div className="flex items-center gap-2">
                            <GroupIcon className="w-4 h-4" />
                            <span className="text-sm font-medium">{group.label}</span>
                          </div>
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </div>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="ml-2 mt-1 space-y-1 border-l border-zinc-200 pl-3">
                          {group.items.map((item) => {
                            const Icon = item.icon;
                            const navRoute = getNavRoute(item.to);
                            const isActive = location.pathname === navRoute;
                            const badgeCount = getBadgeCount(item.to);
                            const isHighlight = ['/chat', '/approvals'].includes(item.to);
                            return (
                              <NavLink
                                key={item.to}
                                to={navRoute}
                                data-testid={`nav-${item.to.slice(1)}-link`}
                                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm transition-all duration-200 ${
                                  isActive
                                    ? 'bg-[#7380b6]/20 text-[#7380b6]'
                                    : 'text-zinc-400 hover:text-zinc-700 hover:bg-white/5'
                                }`}
                              >
                                <Icon className="w-4 h-4" />
                                <span>{item.label}</span>
                                <Badge count={badgeCount} isActive={isActive} highlight={isHighlight && badgeCount > 0} />
                              </NavLink>
                            );
                          })}
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  );
                })}
              </div>
            ) : (
              // Flat Icon Navigation (original)
              <>
                {/* Back to Sites icon when in site context */}
                {isInSiteContext && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <NavLink
                        to={sitesBasePath}
                        className="w-11 h-11 flex items-center justify-center rounded-full transition-all duration-200 text-zinc-500 hover:text-[#7380b6] hover:bg-[#7380b6]/10 mb-2"
                      >
                        <ArrowLeft className="w-5 h-5" />
                      </NavLink>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="bg-white border-zinc-200 text-zinc-900">
                      Back to Sites
                    </TooltipContent>
                  </Tooltip>
                )}
                
                {/* Site-specific icons when in site context */}
                {isInSiteContext && currentSite && getSiteNavGroup(currentSite).items.map((item) => {
                  const Icon = item.icon;
                  const isActive = siteTab === item.tab;
                  const badgeCount = item.tab === 'submissions' ? submissionCounts[currentSiteId] : 0;
                  return (
                    <Tooltip key={item.tab}>
                      <TooltipTrigger asChild>
                        <button
                          onClick={() => {
                            setSiteTab(item.tab);
                            window.dispatchEvent(new CustomEvent('siteTabChange', { detail: item.tab }));
                          }}
                          data-testid={`site-nav-${item.tab}`}
                          className={`
                            w-11 h-11 flex items-center justify-center rounded-xl transition-all duration-200 relative
                            ${isActive 
                              ? 'bg-[#7380b6] !text-white [&_svg]:!text-white shadow-lg shadow-[#7380b6]/30' 
                              : 'text-zinc-500 hover:text-[#7380b6] hover:bg-[#7380b6]/10'
                            }
                          `}
                        >
                          <Icon className="w-5 h-5" />
                          {badgeCount > 0 && (
                            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] flex items-center justify-center text-[10px] font-bold rounded-full bg-[#7380b6] !text-white [&_svg]:!text-white">
                              {badgeCount > 99 ? '99+' : badgeCount}
                            </span>
                          )}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="bg-white border-zinc-200 text-zinc-900">
                        {item.label} {badgeCount > 0 && `(${badgeCount})`}
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
                
                {/* Normal navigation icons when not in site context */}
                {!isInSiteContext && filteredFlatItems.map((item) => {
                  const Icon = item.icon;
                  const navRoute = getNavRoute(item.to);
                  const isActive = location.pathname === navRoute;
                  const badgeCount = getBadgeCount(item.to);
                  const isHighlight = ['/chat', '/approvals'].includes(item.to);
                  return (
                    <Tooltip key={item.to}>
                      <TooltipTrigger asChild>
                        <NavLink
                          to={navRoute}
                          data-testid={`nav-${item.to.slice(1)}-link`}
                          className={`
                            w-11 h-11 flex items-center justify-center rounded-xl transition-all duration-200 relative
                            ${isActive 
                              ? 'bg-[#7380b6] !text-white [&_svg]:!text-white shadow-lg shadow-[#7380b6]/30' 
                              : 'text-zinc-500 hover:text-[#7380b6] hover:bg-[#7380b6]/10'
                            }
                          `}
                        >
                          <Icon className="w-5 h-5" />
                          {badgeCount > 0 && (
                            <span className="absolute -top-1 -right-2.5 min-w-[24px] h-[18px] px-1.5 flex items-center justify-center text-[10px] font-semibold rounded-full bg-zinc-600 text-white shadow-sm">
                              {badgeCount > 99 ? '99+' : badgeCount}
                            </span>
                          )}
                        </NavLink>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="bg-white border-zinc-200 text-zinc-900">
                        {item.label} {badgeCount > 0 && `(${badgeCount})`}
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </>
            )}
          </nav>

          {/* User Avatar at Bottom */}
          <div className={`mt-auto pt-4 ${useGroupedMenu ? 'px-3' : 'flex justify-center'}`}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  data-testid="user-menu-btn"
                  className={`${useGroupedMenu ? 'w-full justify-start gap-3 px-3 h-12' : 'w-11 h-11'} rounded-full hover:bg-[#7380b6]/10`}
                >
                  {getAvatarUrl(user) ? (
                    <img 
                      src={getAvatarUrl(user)}
                      alt={user?.name}
                      className="w-9 h-9 rounded-full object-cover flex-shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#7380b6] to-amber-600 flex items-center justify-center text-white font-semibold text-sm flex-shrink-0">
                      {user?.name?.charAt(0).toUpperCase()}
                    </div>
                  )}
                  {useGroupedMenu && (
                    <div className="flex-1 text-left min-w-0">
                      <p className="text-sm font-medium text-zinc-900 truncate">{user?.name}</p>
                      <p className="text-xs text-zinc-500 truncate">{displayRoleName}</p>
                    </div>
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align={useGroupedMenu ? "end" : "start"} side={useGroupedMenu ? "top" : "right"} className="w-56 bg-zinc-100 border-zinc-200 ml-2">
                <div className="px-3 py-2 flex items-center gap-3">
                  {getAvatarUrl(user) ? (
                    <img 
                      src={getAvatarUrl(user)}
                      alt={user?.name}
                      className="w-10 h-10 rounded-full object-cover"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#7380b6] to-amber-600 flex items-center justify-center text-white font-semibold">
                      {user?.name?.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <p className="text-sm font-medium text-zinc-900">{user?.name}</p>
                    <p className="text-xs text-zinc-500">{user?.email}</p>
                  </div>
                </div>
                <DropdownMenuSeparator className="bg-zinc-200" />
                <DropdownMenuItem className="text-zinc-400">
                  <RoleIcon className="w-4 h-4 mr-2" />
                  {displayRoleName}
                </DropdownMenuItem>
                {user?.team_name && (
                  <DropdownMenuItem 
                    onClick={() => navigate('/shows')}
                    className="text-zinc-400 focus:text-zinc-900 focus:bg-zinc-100 cursor-pointer"
                  >
                    <Home className="w-4 h-4 mr-2" />
                    {user.team_name}
                  </DropdownMenuItem>
                )}
                {isAdmin && sites.length > 0 && (
                  <>
                    <DropdownMenuSeparator className="bg-zinc-200" />
                    <DropdownMenuItem 
                      onClick={() => navigate('/sites')}
                      className="text-zinc-400 focus:text-zinc-900 focus:bg-zinc-100 cursor-pointer"
                    >
                      <Globe className="w-4 h-4 mr-2" />
                      Sites
                    </DropdownMenuItem>
                    {sites.map(site => (
                      <DropdownMenuItem 
                        key={site.id}
                        onClick={() => navigate(`/sites/${site.id}`)}
                        className="text-zinc-500 focus:text-zinc-900 focus:bg-zinc-100 cursor-pointer pl-8"
                      >
                        <Home className="w-4 h-4 mr-2 opacity-60" />
                        {site.name}
                      </DropdownMenuItem>
                    ))}
                  </>
                )}
                <DropdownMenuSeparator className="bg-zinc-200" />
                <DropdownMenuItem
                  onClick={() => navigate('/settings')}
                  className="text-zinc-400 focus:text-zinc-900 focus:bg-zinc-100"
                >
                  <UserCog className="w-4 h-4 mr-2" />
                  Personal Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-zinc-200" />
                <DropdownMenuItem
                  data-testid="logout-btn"
                  onClick={handleLogout}
                  className="text-[#7380b6] focus:text-[#7380b6] focus:bg-[#7380b6]/10"
                >
                  <LogOut className="w-4 h-4 mr-2" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </aside>

        {/* Mobile Sidebar */}
        <aside
          className={`
            lg:hidden fixed ${impersonating ? 'top-10' : 'top-0'} left-0 h-full z-50 glass
            w-64 transform transition-transform duration-300 ease-in-out
            ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
          `}
        >
          <div className="p-6 pt-4 h-full flex flex-col">
            {/* Mobile: Close button area */}
            <div className="flex justify-between items-center mb-6">
              <div className="flex items-center gap-2">
                {brandingData.logo_type === 'image' && brandingData.logo_url ? (
                  <img src={brandingData.logo_url.startsWith('/') ? `${process.env.REACT_APP_BACKEND_URL}${brandingData.logo_url}` : brandingData.logo_url} alt={brandName} className="h-7 object-contain" />
                ) : (
                  <>
                    <div className="p-2 bg-[#7380b6] rounded-full">
                      <span className="text-zinc-700 font-black text-sm">C</span>
                    </div>
                    <BrandLogo className="text-lg font-bold text-zinc-900" />
                  </>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={closeSidebar}
                className="text-zinc-400 hover:text-zinc-700"
              >
                <X className="w-5 h-5" />
              </Button>
            </div>
            
            {/* Team Name */}
            {user?.team_name && (
              <div className="mb-6 px-1">
                <p className="text-xs text-zinc-500">Team</p>
                <p className="text-sm text-zinc-600 font-medium truncate">{user.team_name}</p>
              </div>
            )}

            {/* Mobile Navigation */}
            <div className="flex-1 overflow-y-auto">
              {useGroupedMenu ? (
                // Grouped Mobile Navigation
                <div className="space-y-4">
                  {filteredGroups.map((group) => {
                    const GroupIcon = group.icon;
                    return (
                      <div key={group.id}>
                        <div className="flex items-center gap-2 px-2 py-1 text-zinc-500 text-xs">
                          <GroupIcon className="w-3 h-3" />
                          {group.label}
                        </div>
                        <nav className="space-y-1 mt-1">
                          {group.items.map((item) => {
                            const Icon = item.icon;
                            const badgeCount = getBadgeCount(item.to);
                            const isHighlight = ['/chat', '/approvals'].includes(item.to);
                            return (
                              <NavLink
                                key={item.to}
                                to={item.to}
                                data-testid={`mobile-nav-${item.to.slice(1)}-link`}
                                onClick={closeSidebar}
                                className={({ isActive }) =>
                                  `flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 ${
                                    isActive
                                      ? 'bg-[#7380b6]/20 text-[#7380b6]'
                                      : 'text-zinc-400 hover:text-zinc-700 hover:bg-white/5'
                                  }`
                                }
                              >
                                {({ isActive }) => (
                                  <>
                                    <Icon className="w-5 h-5" />
                                    <span className="font-medium">{item.label}</span>
                                    <Badge count={badgeCount} isActive={isActive} highlight={isHighlight && badgeCount > 0} />
                                  </>
                                )}
                              </NavLink>
                            );
                          })}
                        </nav>
                      </div>
                    );
                  })}
                </div>
              ) : (
                // Flat Mobile Navigation
                <nav className="space-y-1">
                  {filteredFlatItems.map((item) => {
                    const Icon = item.icon;
                    const badgeCount = getBadgeCount(item.to);
                    const isHighlight = ['/chat', '/approvals'].includes(item.to);
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        data-testid={`mobile-nav-${item.to.slice(1)}-link`}
                        onClick={closeSidebar}
                        className={({ isActive }) =>
                          `flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 ${
                            isActive
                              ? 'bg-[#7380b6]/20 text-[#7380b6]'
                              : 'text-zinc-400 hover:text-zinc-700 hover:bg-white/5'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <Icon className="w-5 h-5" />
                            <span className="font-medium">{item.label}</span>
                            <Badge count={badgeCount} isActive={isActive} highlight={isHighlight && badgeCount > 0} />
                          </>
                        )}
                      </NavLink>
                    );
                  })}
                </nav>
              )}
            </div>

            {/* User section at bottom */}
            <div className="pt-4 border-t border-white/10 mt-4">
              <div className="flex items-center gap-3 p-3">
                {getAvatarUrl(user) ? (
                  <img 
                    src={getAvatarUrl(user)}
                    alt={user?.name}
                    className="w-10 h-10 rounded-full object-cover"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#7380b6] to-amber-600 flex items-center justify-center text-white font-semibold">
                    {user?.name?.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-zinc-900 truncate">{user?.name}</p>
                  <p className="text-xs text-zinc-500 truncate">{user?.email}</p>
                </div>
              </div>
              <Button
                variant="ghost"
                onClick={handleLogout}
                className="w-full justify-start gap-2 text-[#7380b6] hover:text-[#7380b6] hover:bg-[#7380b6]/10 mt-2"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </Button>
            </div>
          </div>
        </aside>

        {/* Main content */}
        <main className={`${useGroupedMenu ? 'lg:ml-56' : 'lg:ml-[72px]'} min-h-screen ${impersonating ? 'pt-26 lg:pt-10' : 'pt-16 lg:pt-0'} transition-all duration-300`}>
          {/* Page Header */}
          <div className="hidden lg:block bg-transparent sticky top-0 z-30">
            <div className="px-8 py-4">
              <div className="flex items-center justify-between">
                <div>
                  {isInSiteContext && currentSite ? (
                    <p className="text-sm font-medium text-zinc-900">{currentSite.name}</p>
                  ) : user?.team_name && (
                    <p className="text-sm font-medium text-zinc-900">{user.team_name}</p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-sm font-medium text-zinc-900">{user?.name}</p>
                  <p className="text-xs text-zinc-500 flex items-center gap-1 justify-end">
                    <RoleIcon className="w-3 h-3" />
                    {displayRoleName}
                  </p>
                </div>
              </div>
            </div>
          </div>
          
          <div className="p-4 sm:p-6 lg:p-8">
            {isInSiteContext && currentSite ? (
              <Suspense fallback={<LoadingSkeleton variant="page" />}><Outlet context={{ siteTab, setSiteTab, currentSite, fetchCurrentSite }} /></Suspense>
            ) : (
              <Suspense fallback={<LoadingSkeleton variant="page" />}><Outlet /></Suspense>
            )}
          </div>
        </main>
      </div>
    </TooltipProvider>
  );
};

export default DashboardLayout;
