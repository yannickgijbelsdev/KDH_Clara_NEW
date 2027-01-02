/* eslint-disable */
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { MainSiteProvider, useMainSite } from './context/MainSiteContext';
import { Toaster } from './components/ui/sonner';
import ClaraScanWidget from './components/ClaraScanWidget';
import ClaraIntro from './components/shell/ClaraIntro';
import DevModeLayer from './components/dev/DevModeLayer';
import ThemeSync from './components/shell/ThemeSync';
import DialogHost from './components/shell/DialogHost';
import { ImpersonationBar } from './components/shell/Impersonation';
import { InboxProvider } from './lib/inbox';
import { TeamCallProvider } from './lib/teamCalls';
import TeamCallLayer from './components/calls/TeamCallLayer';
import RecordingReview from './components/calls/RecordingReview';
import FocusSetup from './components/shell/FocusSetup';
import { InboxLayer } from './components/inbox/NotificationCenter';
import { SupportLayer, SupportRoute } from './components/support/SupportCenter';
import Announcements from './components/shell/Announcements';
import SupportQueueBar from './components/support/SupportQueueBar';
import SeasonalTheme from './components/themes/SeasonalTheme';
import ClaraGuideOverlay from './components/ClaraGuideOverlay';
import { TopLoaderProvider } from './components/TopLoader';
import SessionWarningModal from './components/SessionWarningModal';
import TwoFactorEnforcement from './components/TwoFactorEnforcement';
import LoginPage from './pages/LoginPage';
import DashboardLayout from './components/DashboardLayout';
import MainSiteDashboardLayout from './components/MainSiteDashboardLayout';
import { fetchSubdomainConfig, buildLoginRedirectUrl } from './services/subdomainAuth';
import { JourneyProvider } from './context/JourneyContext';
import { CallProvider } from './context/CallContext';
import CallWidget from './components/Call/CallWidget';
import ForcePasswordChangeModal from './components/Auth/ForcePasswordChangeModal';
import { useSubdomainRouter } from './hooks/useSubdomainRouter';
import './App.css';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { AppLoadingScreen } from './components/AppLoadingScreen';
import { ShellSkeleton } from './components/shell/LoadingSkeleton';

// Pages load when they are opened, not all at once with the app.
const DashboardHome = lazy(() => import('./pages/DashboardHome'));
const NetworkDashboard = lazy(() => import('./pages/Network/NetworkDashboard'));
const MainSiteSelector = lazy(() => import('./pages/Network/MainSiteSelector'));
const ApiExplorerPage = lazy(() => import('./pages/Network/ApiExplorerPage'));
const ShowsPage = lazy(() => import('./pages/ShowsPage'));
const ShowDetailPage = lazy(() => import('./pages/ShowDetailPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const TeamSettingsPage = lazy(() => import('./pages/TeamSettingsPage'));
const ContentLibraryPage = lazy(() => import('./pages/ContentLibraryPage'));
const ContentDetailPage = lazy(() => import('./pages/ContentDetailPage'));
const ContentCalendarPage = lazy(() => import('./pages/ContentCalendarPage'));
const SocialChannelsPage = lazy(() => import('./pages/SocialChannelsPage'));
const WordPressSettingsPage = lazy(() => import('./pages/WordPressSettingsPage'));
const ChatPage = lazy(() => import('./pages/ChatPage'));
const MediaLibraryPage = lazy(() => import('./pages/MediaLibraryPage'));
const ShowManagementPage = lazy(() => import('./pages/ShowManagementPage'));
const LogsPage = lazy(() => import('./pages/LogsPage'));
const AdminApprovalPage = lazy(() => import('./pages/AdminApprovalPage'));
const TrashPage = lazy(() => import('./pages/TrashPage'));
const PersonalSettingsPage = lazy(() => import('./pages/PersonalSettingsPage'));
const RDSPage = lazy(() => import('./pages/RDSPage'));
const ClaraFlowsPage = lazy(() => import('./pages/ClaraFlowsPage'));
const VideoEndpointsPage = lazy(() => import('./pages/VideoEndpointsPage'));
const WebviewPage = lazy(() => import('./pages/WebviewPage'));
const RoomBookingsPage = lazy(() => import('./pages/RoomBookingsPage'));
const RDSMonitorPage = lazy(() => import('./pages/RDSMonitorPage'));
const SitesListPage = lazy(() => import('./pages/Sites/SitesListPage'));
const SiteDashboard = lazy(() => import('./pages/Sites/SiteDashboard'));
const PublicSitePage = lazy(() => import('./pages/Sites/PublicSitePage'));
const StatisticsPage = lazy(() => import('./pages/Network/StatisticsPage'));
const BackupManagementPage = lazy(() => import('./pages/Network/BackupManagementPage'));
const NotificationBroadcast = lazy(() => import('./pages/Network/NotificationBroadcast'));
const CallPage = lazy(() => import('./pages/CallPage'));
const PublicCallPage = lazy(() => import('./pages/PublicCallPage'));
const ZeroTierPage = lazy(() => import('./pages/ZeroTierPage'));
const RadioplayerPage = lazy(() => import('./pages/RadioplayerPage'));
const XmlDashboard = lazy(() => import('./pages/Server/XmlDashboard'));
const XmlUpload = lazy(() => import('./pages/Server/XmlUpload'));
const XmlDetails = lazy(() => import('./pages/Server/XmlDetails'));
const ApiKeysPage = lazy(() => import('./pages/Server/ApiKeysPage'));
const WpSecurityPage = lazy(() => import('./pages/Security/WpSecurityPage'));
const TaskBoardsPage = lazy(() => import('./pages/Tasks/TaskBoardsPage'));
const CanvaDirectorPage = lazy(() => import('./pages/CanvaDirectorPage'));
const EnterpriseAssistantPage = lazy(() => import('./pages/EnterpriseAssistantPage'));
const ApiEndpointsPage = lazy(() => import('./pages/ApiEndpointsPage'));

const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();
  const [subdomainConfig, setSubdomainConfig] = useState(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  
  useEffect(() => {
    fetchSubdomainConfig().then(config => {
      setSubdomainConfig(config);
      setConfigLoaded(true);
    });
  }, []);
  
  if (loading || !configLoaded) {
    return <AppLoadingScreen />;
  }
  
  if (!user) {
    // If subdomain routing is enabled and we're on a configured subdomain,
    // redirect to the login subdomain instead of local /login
    if (subdomainConfig?.enabled && subdomainConfig?.login_url) {
      const hostname = window.location.hostname;
      const baseDomain = subdomainConfig.base_domain;
      // Only redirect if we're actually on one of the configured subdomains
      if (baseDomain && hostname.endsWith(`.${baseDomain}`)) {
        const loginRedirectUrl = buildLoginRedirectUrl(subdomainConfig);
        window.location.href = loginRedirectUrl;
        return <div className="min-h-screen bg-[#F0F0F2]" />;
      }
    }
    return <Navigate to="/login" replace />;
  }
  
  return children;
};

const AppRoutes = () => {
  const { user, loading, connectionError, retryConnection } = useAuth();
  const { resolved } = useSubdomainRouter();
  
  if (connectionError && !user) {
    return <AppLoadingScreen unreachable onRetry={retryConnection} />;
  }
  if (loading || !resolved) {
    return <AppLoadingScreen />;
  }
  
  return (
    <Suspense fallback={<ShellSkeleton />}>
    <Routes>
      <Route 
        path="/login" 
        element={user ? <Navigate to="/" replace /> : <LoginPage />} 
      />
      
      {/* Root route - shows site selector or network admin */}
      <Route 
        path="/" 
        element={
          <ProtectedRoute>
            {user?.is_network_admin ? <NetworkDashboard /> : <MainSiteSelector />}
          </ProtectedRoute>
        } 
      />
      
      {/* Network Admin Dashboard */}
      <Route 
        path="/network" 
        element={
          <ProtectedRoute>
            <NetworkDashboard />
          </ProtectedRoute>
        } 
      />
      
      {/* Clara Global / Network Admin */}
      <Route 
        path="/clara-global" 
        element={
          <ProtectedRoute>
            <NetworkDashboard />
          </ProtectedRoute>
        } 
      />
      
      {/* API Explorer - Network Admin only */}
      <Route 
        path="/explorer" 
        element={
          <ProtectedRoute>
            <ApiExplorerPage />
          </ProtectedRoute>
        } 
      />

      {/* Statistics - Network Admin only */}
      <Route
        path="/statistics/:mainSiteId"
        element={
          <ProtectedRoute>
            <StatisticsPage />
          </ProtectedRoute>
        }
      />

      {/* Backups - Network Admin only */}
      <Route
        path="/backups"
        element={
          <ProtectedRoute>
            <BackupManagementPage />
          </ProtectedRoute>
        }
      />

      {/* Notification Broadcast / Preview Composer - System Admin only */}
      <Route
        path="/preview"
        element={
          <ProtectedRoute>
            <NotificationBroadcast />
          </ProtectedRoute>
        }
      />

      
      {/* RDS Monitor - Standalone public-ish page */}
      <Route 
        path="/rds-monitor" 
        element={<RDSMonitorPage />} 
      />
      
      {/* Legacy routes (for backward compatibility) */}
      <Route
        path="/legacy"
        element={
          <ProtectedRoute>
            <DashboardLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/legacy/shows" replace />} />
        <Route path="shows" element={<ShowsPage />} />
        <Route path="shows/:showId" element={<ShowDetailPage />} />
        <Route path="show-management" element={<ShowManagementPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="content" element={<ContentLibraryPage />} />
        <Route path="content/calendar" element={<ContentCalendarPage />} />
        <Route path="content/:contentId" element={<ContentDetailPage />} />
        <Route path="social" element={<SocialChannelsPage />} />
        <Route path="approvals" element={<AdminApprovalPage />} />
        <Route path="trash" element={<TrashPage />} />
        <Route path="settings" element={<PersonalSettingsPage />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="media" element={<MediaLibraryPage />} />
        <Route path="team" element={<TeamSettingsPage />} />
        <Route path="logs" element={<LogsPage />} />
        <Route path="wordpress" element={<WordPressSettingsPage />} />
        <Route path="rds" element={<RDSPage />} />
        <Route path="sites" element={<SitesListPage />} />
        <Route path="sites/:siteId" element={<SiteDashboard />} />
      </Route>
      
      {/* Main Site Routes - /:mainSiteSlug/... */}
      <Route
        path="/:mainSiteSlug"
        element={
          <ProtectedRoute>
            <MainSiteProvider>
              <MainSiteDashboardLayout />
            </MainSiteProvider>
          </ProtectedRoute>
        }
      >
        <Route index element={<MainSiteIndex />} />
        <Route path="dashboard" element={<MainSiteIndex />} />
        <Route path="shows" element={<ShowsPage />} />
        <Route path="shows/:showId" element={<ShowDetailPage />} />
        <Route path="show-management" element={<ShowManagementPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="content" element={<ContentLibraryPage />} />
        <Route path="content/calendar" element={<ContentCalendarPage />} />
        <Route path="content/:contentId" element={<ContentDetailPage />} />
        <Route path="social" element={<SocialChannelsPage />} />
        <Route path="approvals" element={<AdminApprovalPage />} />
        <Route path="trash" element={<TrashPage />} />
        <Route path="settings" element={<PersonalSettingsPage />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="media" element={<MediaLibraryPage />} />
        <Route path="team" element={<TeamSettingsPage />} />
        <Route path="logs" element={<LogsPage />} />
        <Route path="wordpress" element={<WordPressSettingsPage />} />
        <Route path="rds" element={<RDSPage />} />
        <Route path="sites" element={<SitesListPage />} />
        <Route path="sites/:siteId" element={<SiteDashboard />} />
        <Route path="call-studio" element={<CallPage />} />
        <Route path="zerotier" element={<ZeroTierPage />} />
        <Route path="radioplayer" element={<RadioplayerPage />} />
        <Route path="xml-imports" element={<XmlDashboard />} />
        <Route path="xml-upload" element={<XmlUpload />} />
        <Route path="xml-imports/:importId" element={<XmlDetails />} />
        <Route path="api-keys" element={<ApiKeysPage />} />
        <Route path="canva" element={<CanvaDirectorPage />} />
        <Route path="wp-security" element={<WpSecurityPage />} />
        <Route path="wp-waf" element={<WpSecurityPage />} />
        <Route path="wp-blocklist" element={<WpSecurityPage />} />
        <Route path="wp-login-protect" element={<WpSecurityPage />} />
        <Route path="task-boards" element={<TaskBoardsPage />} />
        <Route path="task-boards/:boardId" element={<TaskBoardsPage />} />
        <Route path="enterprise-assistant" element={<EnterpriseAssistantPage />} />
        <Route path="api-endpoints" element={<ApiEndpointsPage />} />
        <Route path="clara-flows" element={<ClaraFlowsPage />} />
        <Route path="video-endpoints" element={<VideoEndpointsPage />} />
        <Route path="room-bookings" element={<RoomBookingsPage />} />
        <Route path="webview" element={<WebviewPage />} />
      </Route>

      <Route path="/support/:ticketId" element={<ProtectedRoute><SupportRoute /></ProtectedRoute>} />

      {/* Public Call Page - /call/:callToken (no auth required) */}
      <Route path="/call/:callToken" element={<PublicCallPage />} />

      {/* Public mini site pages - /:mainSiteSlug/:siteSlug */}
      <Route path="/:mainSiteSlug/:siteSlug" element={<PublicSitePage />} />
      
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
};

// Component that shows DashboardHome for ALL site types
const MainSiteIndex = () => {
  const { mainSite, loading } = useMainSite();
  
  if (loading || !mainSite) {
    return <div className="flex items-center justify-center h-full" />;
  }
  
  return <DashboardHome />;
};

import { BrandingProvider } from './context/BrandingContext';

function ClaraNavigationListener() {
  const navigate = useNavigate();
  useEffect(() => {
    const handler = (e) => {
      if (e.detail?.path) navigate(e.detail.path);
    };
    window.addEventListener('clara-navigate', handler);
    return () => window.removeEventListener('clara-navigate', handler);
  }, [navigate]);
  return null;
}

function App() {
  return (
    <AppErrorBoundary>
    <BrowserRouter>
      <AuthProvider>
        <TopLoaderProvider>
        <BrandingProvider>
          <JourneyProvider>
            <CallProvider>
            <InboxProvider>
            <TeamCallProvider>
              <ClaraNavigationListener />
              <TwoFactorEnforcementWrapper />
              <ForcePasswordChangeModal />
              <AppRoutes />
              <CallWidget />
              <SessionWarningModal />
              <ClaraGuideOverlay />
              <ClaraHealthScanWrapper />
              <Toaster />
              <DialogHost />
              <ImpersonationBar />
              <ClaraIntro />
              <ThemeSync />
              <InboxLayer />
              <FocusSetup />
              <SupportLayer />
              <DevModeLayer />
              <Announcements />
              <SupportQueueBar />
              <SeasonalTheme />
              <TeamCallLayer />
              <RecordingReview />
            </TeamCallProvider>
            </InboxProvider>
            </CallProvider>
          </JourneyProvider>
        </BrandingProvider>
        </TopLoaderProvider>
      </AuthProvider>
    </BrowserRouter>
    </AppErrorBoundary>
  );
}

const TwoFactorEnforcementWrapper = () => {
  const { user, refreshUser, impersonating } = useAuth();
  const [dismissed, setDismissed] = useState(false);

  // Reset dismissed state when user changes (new login)
  useEffect(() => {
    setDismissed(false);
  }, [user?.id]);

  // Admins impersonating someone already passed their own 2FA
  if (impersonating) return null;

  // Only show if: user exists, 2FA not enabled, force_2fa is true, and not dismissed
  if (!user || user.totp_enabled || dismissed || !user.force_2fa) return null;

  return (
    <TwoFactorEnforcement
      user={user}
      onComplete={() => {
        refreshUser();
        setDismissed(true);
      }}
      onSkipped={() => {
        refreshUser();
        setDismissed(true);
      }}
    />
  );
};



const ClaraHealthScanWrapper = () => {
  const { user, token } = useAuth();
  const isAdmin = user?.is_network_admin || user?.is_system_admin;
  if (!user || !token || !isAdmin) return null;
  return <ClaraScanWidget token={token} isAdmin={isAdmin} userPreferences={user?.preferences} />;
};

export default App;
