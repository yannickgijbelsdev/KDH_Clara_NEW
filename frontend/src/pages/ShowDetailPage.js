/* eslint-disable */
import { useState, useEffect, useCallback, useRef } from 'react';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import PresenterComposite from '../components/PresenterComposite';
import {
  ArrowLeft,
  X,
  Wifi,
  WifiOff,
  Image,
  Loader2,
  FileText,
  Music,
  ChevronRight,
  Users,
  User,
  Video,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { Label } from '../components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Check } from 'lucide-react';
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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { Calendar as CalendarPicker } from '../components/ui/calendar';
import { toast } from 'sonner';
import { useMainSite } from '../context/MainSiteContext';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../context/PermissionsContext';
import RundownEditor from '../components/RundownEditor';
import { cn } from '../lib/utils';
import { getAvatarUrl } from '../utils/avatar';
import { promptText } from '../lib/dialogs';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const WS_BASE_URL = process.env.REACT_APP_BACKEND_URL?.replace('https://', 'wss://').replace('http://', 'ws://');

const statusColors = {
  draft: 'status-draft',
  scheduled: 'status-scheduled',
  completed: 'status-completed',
};

const statusLabels = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  completed: 'Completed',
};

const recurrenceIntervalLabels = {
  1: 'Every week',
  2: 'Every 2 weeks',
  3: 'Every 3 weeks',
  4: 'Every 4 weeks',
};

// Presence Avatar Component
const PresenceAvatars = ({ users, maxDisplay = 5 }) => {
  if (!users || users.length === 0) return null;
  
  const displayUsers = users.slice(0, maxDisplay);
  const overflowCount = users.length - maxDisplay;
  
  const getInitials = (name) => {
    if (!name) return '?';
    const parts = name.split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name[0].toUpperCase();
  };
  
  return (
    <TooltipProvider>
      <div className="flex items-center gap-2">
        <span className="text-xs text-zinc-500">Viewing:</span>
        <div className="flex -space-x-2">
          {displayUsers.map((user, idx) => (
            <Tooltip key={user.id || idx}>
              <TooltipTrigger asChild>
                <div
                  className="w-7 h-7 rounded-full bg-[#7380b6]/20 border-2 border-[#18181b] flex items-center justify-center cursor-default"
                  style={{ zIndex: maxDisplay - idx }}
                >
                  {getAvatarUrl(user) ? (
                    <img 
                      src={getAvatarUrl(user)} 
                      alt={user.name} 
                      className="w-full h-full rounded-full object-cover"
                    />
                  ) : (
                    <span className="text-xs font-semibold text-[#7380b6]">
                      {user.initials || getInitials(user.name)}
                    </span>
                  )}
                </div>
              </TooltipTrigger>
              <TooltipContent>
                <p>{user.name}</p>
              </TooltipContent>
            </Tooltip>
          ))}
          {overflowCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="w-7 h-7 rounded-full bg-zinc-200 border-2 border-[#18181b] flex items-center justify-center cursor-default">
                  <span className="text-xs font-semibold text-zinc-900">+{overflowCount}</span>
                </div>
              </TooltipTrigger>
              <TooltipContent>
                <p>{overflowCount} more viewer{overflowCount > 1 ? 's' : ''}</p>
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
};

const ShowDetailPage = () => {
  const { showId, mainSiteSlug } = useParams();
  const navigate = useNavigate();
  const { isEditor: legacyIsEditor, token } = useAuth();
  const { canEdit, canDelete, canCreate } = usePermissions();
  const isEditor = canEdit('shows') || canCreate('shows') || legacyIsEditor;
  const [show, setShow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [recurringEditDialogOpen, setRecurringEditDialogOpen] = useState(false);
  const [recurringDeleteDialogOpen, setRecurringDeleteDialogOpen] = useState(false);
  const [editData, setEditData] = useState({});
  const [saving, setSaving] = useState(false);
  
  // Helper for context-aware navigation - uses URL param directly
  const navTo = (path) => mainSiteSlug ? `/${mainSiteSlug}${path}` : path;
  
  // Team users for presenter selection
  const [teamUsers, setTeamUsers] = useState([]);
  const [presenterPopoverOpen, setPresenterPopoverOpen] = useState(false);
  // Studios (rooms) for the studio picker inside the edit view.
  const [studios, setStudios] = useState([]);
  
  // Image upload state
  const [uploadingImage, setUploadingImage] = useState(false);
  const imageInputRef = useRef(null);
  
  // WebSocket state
  const [isConnected, setIsConnected] = useState(false);
  const [presence, setPresence] = useState([]);
  const [wsRef, setWsRef] = useState(null);
  
  // Recurrence settings state
  const [isEditingRecurrence, setIsEditingRecurrence] = useState(false);
  const [recurrenceData, setRecurrenceData] = useState({});
  const [savingRecurrence, setSavingRecurrence] = useState(false);
  const [stopRecurrenceDialogOpen, setStopRecurrenceDialogOpen] = useState(false);
  const [enableRecurrenceDialogOpen, setEnableRecurrenceDialogOpen] = useState(false);
  const [enableRecurrenceData, setEnableRecurrenceData] = useState({ interval: 1, endDate: null });
  
  // Linked folders state
  const [linkedFolders, setLinkedFolders] = useState([]);
  const [expandedFolders, setExpandedFolders] = useState(new Set());
  const [folderAssets, setFolderAssets] = useState({});

  // Collapsible panel visibility (buttons in header toggle these)
  const [showDetailsOpen, setShowDetailsOpen] = useState(false);
  const [recurrenceOpen, setRecurrenceOpen] = useState(false);

  useEffect(() => {
    fetchShow();
    fetchLinkedFolders();
    fetchTeamUsers();
    fetchStudios();
    
    // Refetch when window regains focus (user returns from editing show management)
    const handleFocus = () => {
      fetchShow();
    };
    
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [showId]);

  const fetchTeamUsers = async () => {
    try {
      const response = await axios.get(`${API}/users`);
      setTeamUsers(response.data);
    } catch (error) {
      console.error('Failed to fetch team users:', error);
    }
  };

  const fetchStudios = async () => {
    try {
      const response = await axios.get(`${API}/shows/studios`);
      setStudios(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      // Soft-fail: studio picker just stays empty
    }
  };

  const togglePresenter = (userId) => {
    setEditData(prev => {
      const current = prev.presenter_ids || [];
      if (current.includes(userId)) {
        return { ...prev, presenter_ids: current.filter(id => id !== userId) };
      } else {
        if (current.length >= 3) {
          // Public image APIs (`/presenter-image/{1|2|3}.png` and the composite)
          // only expose the first 3 presenters. Warn the operator so they
          // know the 4th+ presenter won't appear on grk.fm / player hero.
          toast.warning(
            'Maximum of 3 presenters per show for the external photo API. A fourth presenter will not be shown on grk.fm/player.',
            { duration: 6000 }
          );
        }
        return { ...prev, presenter_ids: [...current, userId] };
      }
    });
  };

  // WebSocket connection
  useEffect(() => {
    if (!showId || !token) return;

    const wsUrl = `${WS_BASE_URL}/ws/show/${showId}?token=${token}`;
    let ws = null;
    let pingInterval = null;
    let reconnectTimeout = null;

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl);
        
        ws.onopen = () => {
          setIsConnected(true);
          pingInterval = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 30000);
        };

        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'presence') {
              setPresence(data.users || []);
            }
            // Note: rundown item updates are handled in RundownEditor
          } catch (e) {
            console.error('Failed to parse WebSocket message:', e);
          }
        };

        ws.onclose = (event) => {
          setIsConnected(false);
          setPresence([]);
          if (pingInterval) clearInterval(pingInterval);
          
          // Reconnect if not intentionally closed
          if (event.code !== 1000) {
            reconnectTimeout = setTimeout(connect, 3000);
          }
        };

        ws.onerror = (error) => {
          console.error('WebSocket error:', error);
        };

        setWsRef(ws);
      } catch (error) {
        console.error('Failed to create WebSocket:', error);
      }
    };

    connect();

    return () => {
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      if (pingInterval) clearInterval(pingInterval);
      if (ws) {
        ws.close(1000, 'User navigated away');
      }
      setIsConnected(false);
      setPresence([]);
    };
  }, [showId, token]);

  const fetchShow = async () => {
    try {
      const response = await axios.get(`${API}/shows/${showId}`);
      setShow(response.data);
      setEditData(response.data);
    } catch (error) {
      toast.error('Failed to load show');
      navigate(navTo('/shows'));
    } finally {
      setLoading(false);
    }
  };

  const fetchLinkedFolders = async () => {
    try {
      const response = await axios.get(`${API}/media/folders/show/${showId}`);
      setLinkedFolders(response.data);
    } catch (error) {
      console.error('Failed to load linked folders');
    }
  };

  const toggleFolder = async (folderId) => {
    const newExpanded = new Set(expandedFolders);
    if (newExpanded.has(folderId)) {
      newExpanded.delete(folderId);
    } else {
      newExpanded.add(folderId);
      // Fetch folder assets if not already loaded
      if (!folderAssets[folderId]) {
        try {
          const response = await axios.get(`${API}/media?folder_id=${folderId}`);
          setFolderAssets(prev => ({ ...prev, [folderId]: response.data }));
        } catch (error) {
          console.error('Failed to load folder assets');
        }
      }
    }
    setExpandedFolders(newExpanded);
  };

  const getFileIcon = (kind, mimeType) => {
    if (kind === 'audio' || mimeType?.startsWith('audio/')) return Music;
    if (kind === 'image' || mimeType?.startsWith('image/')) return Image;
    return FileText;
  };

  const handleSave = async (updateAll = false) => {
    setSaving(true);
    try {
      const response = await axios.put(`${API}/shows/${showId}?update_all=${updateAll}`, {
        title: editData.title,
        description: editData.description,
        date: editData.date,
        start_time: editData.start_time,
        end_time: editData.end_time,
        status: editData.status,
        presenter_ids: editData.presenter_ids || [],
        studio_id: editData.studio_id || null,
        blocks_room: editData.blocks_room !== false,
      });
      setShow(response.data);
      setIsEditing(false);
      setRecurringEditDialogOpen(false);
      toast.success(updateAll ? 'All occurrences updated' : 'Show updated');
    } catch (error) {
      const detail = error.response?.data?.detail;
      if (typeof detail === 'object' && detail?.message) {
        toast.error(detail.message);
      } else {
        toast.error(typeof detail === 'string' ? detail : 'Failed to update show');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (show?.is_recurring) {
      setRecurringEditDialogOpen(true);
    } else {
      handleSave(false);
    }
  };

  const handleDelete = async (deleteAll = false) => {
    try {
      await axios.delete(`${API}/shows/${showId}?delete_all=${deleteAll}`);
      toast.success(deleteAll ? 'All occurrences deleted' : 'Show deleted');
      navigate(navTo('/shows'));
    } catch (error) {
      toast.error('Failed to delete show');
    }
  };

  const handleDeleteClick = () => {
    if (show?.is_recurring) {
      setRecurringDeleteDialogOpen(true);
    } else {
      setDeleteDialogOpen(true);
    }
  };

  const handlePrintView = () => {
    // Use production URL for print/export
    window.open(`https://clr.koodh.com/api/shows/${showId}/rundown/print?token=${token}`, '_blank');
  };

  const handleExportPDF = () => {
    // Open the same rundown HTML view with auto-print flag so the user lands on the
    // browser's "Save as PDF" dialog immediately — no extra click required.
    window.open(`https://clr.koodh.com/api/shows/${showId}/rundown/print?token=${token}&pdf=1`, '_blank');
  };

  const handleShareLink = async () => {
    try {
      // Idempotent — if a token exists we get it back, otherwise one is created.
      const res = await axios.post(`${API}/shows/${showId}/rundown-share`);
      const url = res.data?.public_url;
      if (!url) throw new Error('No share URL returned');
      try {
        await navigator.clipboard.writeText(url);
        toast.success('Share link copied to clipboard', { description: url });
      } catch (_) {
        // Clipboard blocked (http origin, iframe, etc.) — fall back to a prompt.
        await promptText({ title: 'Public rundown link', description: 'Copy it from the field below.', defaultValue: url, readOnly: true, confirmLabel: 'Done', cancelLabel: false });
      }
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to create share link');
    }
  };

  const handleRevokeShare = async () => {
    try {
      await axios.delete(`${API}/shows/${showId}/rundown-share`);
      toast.success('Public share link revoked');
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to revoke link');
    }
  };

  // Image upload handlers
  const handleImageUpload = async (file) => {
    if (!file) return;
    
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      toast.error('Invalid file type. Use JPEG, PNG, GIF, or WebP.');
      return;
    }
    
    if (file.size > 5 * 1024 * 1024) {
      toast.error('File too large. Maximum size is 5MB.');
      return;
    }
    
    setUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      
      const response = await axios.post(
        `${API}/shows/${showId}/image`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      
      setShow(prev => ({ ...prev, image: response.data.image }));
      toast.success('Show image uploaded');
    } catch (error) {
      toast.error('Failed to upload image');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = async () => {
    try {
      await axios.delete(`${API}/shows/${showId}/image`);
      setShow(prev => ({ ...prev, image: null }));
      toast.success('Show image removed');
    } catch (error) {
      toast.error('Failed to remove image');
    }
  };

  if (loading) {
    return (
      <div className="animate-pulse">
        <div className="h-8 bg-zinc-100 rounded w-48 mb-8" />
        <div className="h-64 bg-zinc-100 rounded-xl" />
      </div>
    );
  }

  if (!show) return null;

  return (
    <div data-testid="show-detail-page">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-4 mb-8">
        <div className="flex items-center gap-4 flex-1 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            data-testid="back-btn"
            onClick={() => navigate(navTo('/shows'))}
            className="text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 rounded-full flex-shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </Button>

          {/* Show image if uploaded; otherwise overlapping presenter avatars */}
          <PresenterComposite
            presenters={show.presenters || show.default_presenters}
            fallbackSrc={show.image ? (show.image.s3_url || `${API}/uploads/show_title_images/${show.image.file_key}`) : null}
            size={56}
            overlap={0.35}
            alt={show.title}
          />

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-bold text-zinc-900 truncate">{show.title}</h1>
              {show.is_recurring && (
                <span className="flex items-center gap-1 px-2 py-0.5 bg-[#7380b6]/10 text-[#5f6ca3] rounded-full text-xs font-medium">
                  Recurring
                </span>
              )}
              {isConnected ? (
                <span className="flex items-center gap-1 text-xs text-green-600" title="Live connection">
                  <Wifi className="w-3.5 h-3.5" />
                </span>
              ) : (
                <span className="flex items-center gap-1 text-xs text-zinc-400" title="Offline">
                  <WifiOff className="w-3.5 h-3.5" />
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 mt-1 text-sm text-zinc-500 flex-wrap">
              <span className="flex items-center gap-1">
                <span className="font-mono text-xs">{format(parseISO(show.date), 'MMM d, yyyy')}</span>
              </span>
              <span className="flex items-center gap-1">
                <span className="font-mono text-xs">{show.start_time} – {show.end_time}</span>
              </span>
              {presence.length > 0 && <PresenceAvatars users={presence} />}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap lg:flex-nowrap lg:justify-end">
          {/* Show Details toggle */}
          <Button
            data-testid="toggle-show-details-btn"
            onClick={() => setShowDetailsOpen((v) => !v)}
            variant="outline"
            size="sm"
            className={`gap-2 h-9 px-4 rounded-full border-zinc-200 ${
              showDetailsOpen ? 'bg-[#7380b6] text-white [&_svg]:text-white hover:bg-[#5f6ca3] border-transparent' : 'bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            Details
          </Button>
          {/* Recurrence toggle — only when show is recurring or user can enable it */}
          {(show.is_recurring || (!show.parent_show_id && isEditor)) && (
            <Button
              data-testid="toggle-recurrence-btn"
              onClick={() => setRecurrenceOpen((v) => !v)}
              variant="outline"
              size="sm"
              className={`gap-2 h-9 px-4 rounded-full border-zinc-200 ${
                recurrenceOpen ? 'bg-[#7380b6] text-white [&_svg]:text-white hover:bg-[#5f6ca3] border-transparent' : 'bg-white text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              Recurrence
            </Button>
          )}
          {/* Export (HTML overview) — modern pill */}
          <Button
            data-testid="print-rundown-btn"
            onClick={handlePrintView}
            variant="outline"
            size="sm"
            className="gap-2 h-9 px-4 rounded-full border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
          >
            Export
          </Button>
          {/* Export PDF — opens same view with auto-print for Save-as-PDF */}
          <Button
            data-testid="export-pdf-rundown-btn"
            onClick={handleExportPDF}
            variant="outline"
            size="sm"
            className="gap-2 h-9 px-4 rounded-full border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
          >
            PDF
          </Button>
          {/* Share — public rundown link for guests (no login needed) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                data-testid="share-rundown-btn"
                variant="outline"
                size="sm"
                className="gap-2 h-9 px-4 rounded-full border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              >
                Share
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 bg-white border border-slate-200 shadow-lg rounded-2xl">
              <DropdownMenuItem
                data-testid="share-copy-link-item"
                onClick={handleShareLink}
                className="text-zinc-700 focus:text-zinc-900 focus:bg-black/5 cursor-pointer"
              >
                Copy public link
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-black/[0.06]" />
              <DropdownMenuItem
                data-testid="share-revoke-item"
                onClick={handleRevokeShare}
                className="text-rose-600 focus:text-rose-700 focus:bg-rose-50 cursor-pointer"
              >
                <X className="w-4 h-4 mr-2" />
                Revoke public link
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <VideoEndpointInline show={show} setShow={setShow} isEditor={isEditor} />
          {/* Modern status pill with dot */}
          <span className={`inline-flex items-center gap-2 h-9 px-4 rounded-full text-sm font-medium ${
            show.status === 'scheduled'
              ? 'bg-[#7380b6]/10 text-[#5f6ca3] border border-[#7380b6]/20'
              : show.status === 'completed'
              ? 'bg-green-500/10 text-green-700 border border-green-500/20'
              : 'bg-zinc-100 text-zinc-600 border border-zinc-200'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${
              show.status === 'scheduled' ? 'bg-[#7380b6]'
              : show.status === 'completed' ? 'bg-green-500'
              : 'bg-zinc-400'
            }`} />
            {statusLabels[show.status]}
          </span>
        </div>
      </div>

      {/* Show Details Section — toggled by "Details" button in header */}
      {showDetailsOpen && (
      <div className="bg-white border border-zinc-200 rounded-xl p-6 mb-8">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-zinc-900">Show Details</h2>
          {!isEditing ? (
            isEditor && (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="edit-show-btn"
                  onClick={() => {
                    setEditData({
                      ...show,
                      presenter_ids: show.presenter_ids || (show.presenters ? show.presenters.map(p => p.id) : [])
                    });
                    setIsEditing(true);
                  }}
                  className="gap-2 bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                >
                  Edit
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="delete-show-btn"
                  onClick={handleDeleteClick}
                  className="gap-2 bg-transparent border-zinc-300 text-[#7380b6] hover:bg-[#7380b6]/10 hover:text-[#7380b6] hover:border-[#7380b6]/50"
                >
                  Delete
                </Button>
              </div>
            )
          ) : (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setIsEditing(false);
                  setEditData(show);
                }}
                className="gap-2 bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
                Cancel
              </Button>
              <Button
                size="sm"
                data-testid="save-show-btn"
                onClick={handleSaveClick}
                disabled={saving}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
              >
                {saving ? 'Saving...' : 'Save'}
              </Button>
            </div>
          )}
        </div>

        {isEditing ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label className="text-zinc-600">Title</Label>
                <Input
                  data-testid="edit-title-input"
                  value={editData.title}
                  onChange={(e) => setEditData({ ...editData, title: e.target.value })}
                  className="bg-zinc-100 border-zinc-300 text-zinc-900"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-zinc-600">Description</Label>
                <Textarea
                  data-testid="edit-description-input"
                  value={editData.description || ''}
                  onChange={(e) => setEditData({ ...editData, description: e.target.value })}
                  className="bg-zinc-100 border-zinc-300 text-zinc-900 resize-none"
                  rows={3}
                />
              </div>
            </div>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label className="text-zinc-600">Date</Label>
                <Input
                  type="date"
                  data-testid="edit-date-input"
                  value={editData.date}
                  onChange={(e) => setEditData({ ...editData, date: e.target.value })}
                  className="bg-zinc-100 border-zinc-300 text-zinc-900 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-zinc-600">Start Time</Label>
                  <Input
                    type="time"
                    data-testid="edit-start-time-input"
                    value={editData.start_time}
                    onChange={(e) => setEditData({ ...editData, start_time: e.target.value })}
                    className="bg-zinc-100 border-zinc-300 text-zinc-900 font-mono"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-zinc-600">End Time</Label>
                  <Input
                    type="time"
                    data-testid="edit-end-time-input"
                    value={editData.end_time}
                    onChange={(e) => setEditData({ ...editData, end_time: e.target.value })}
                    className="bg-zinc-100 border-zinc-300 text-zinc-900 font-mono"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label className="text-zinc-600">Status</Label>
                <Select
                  value={editData.status}
                  onValueChange={(value) => setEditData({ ...editData, status: value })}
                >
                  <SelectTrigger
                    data-testid="edit-status-select"
                    className="bg-zinc-100 border-zinc-300 text-zinc-900"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white border-zinc-200">
                    <SelectItem value="draft" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Draft</SelectItem>
                    <SelectItem value="scheduled" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Scheduled</SelectItem>
                    <SelectItem value="completed" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Completed</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {/* Presenters Selection */}
              <div className="space-y-2">
                <Label className="text-zinc-600">Presenters</Label>
                <Popover open={presenterPopoverOpen} onOpenChange={setPresenterPopoverOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      data-testid="edit-presenters-select"
                      className="w-full justify-start text-left bg-zinc-100 border-zinc-300 text-zinc-900 hover:bg-zinc-200"
                    >
                      <Users className="w-4 h-4 mr-2 text-violet-400" />
                      {editData.presenter_ids?.length > 0 ? (
                        <span className="truncate">
                          {editData.presenter_ids.map(id => 
                            teamUsers.find(u => u.id === id)?.name || 'Unknown'
                          ).join(', ')}
                        </span>
                      ) : (
                        <span className="text-zinc-500">Select presenters...</span>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-72 p-0 bg-zinc-100 border-zinc-200" align="start">
                    <div className="p-2 border-b border-zinc-200">
                      <p className="text-sm text-zinc-400 font-medium">Team Members</p>
                    </div>
                    <div className="max-h-60 overflow-y-auto p-2 space-y-1">
                      {teamUsers.map((user) => (
                        <button
                          key={user.id}
                          type="button"
                          onClick={() => togglePresenter(user.id)}
                          className={`w-full flex items-center gap-3 p-2 rounded-lg transition-colors ${
                            editData.presenter_ids?.includes(user.id)
                              ? 'bg-violet-500/20 text-violet-400'
                              : 'hover:bg-zinc-100 text-zinc-600'
                          }`}
                        >
                          <div className="w-8 h-8 rounded-full bg-zinc-200 flex items-center justify-center overflow-hidden">
                            {getAvatarUrl(user) ? (
                              <img src={getAvatarUrl(user)} alt={user.name} className="w-full h-full object-cover" />
                            ) : (
                              <User className="w-4 h-4 text-zinc-400" />
                            )}
                          </div>
                          <div className="flex-1 text-left">
                            <p className="text-sm font-medium">{user.name}</p>
                            <p className="text-xs text-zinc-500">{user.role}</p>
                          </div>
                          {editData.presenter_ids?.includes(user.id) && (
                            <Check className="w-4 h-4 text-violet-400" />
                          )}
                        </button>
                      ))}
                      {teamUsers.length === 0 && (
                        <p className="text-sm text-zinc-500 text-center py-4">No team members found</p>
                      )}
                    </div>
                  </PopoverContent>
                </Popover>
              </div>

              {/* Studio / Room + blocks_room toggle */}
              <div className="space-y-2">
                <Label className="text-zinc-600">Studio / Room</Label>
                <Select
                  value={editData.studio_id || 'none'}
                  onValueChange={(value) => setEditData({ ...editData, studio_id: !(value === 'none') && value })}
                >
                  <SelectTrigger
                    data-testid="edit-studio-select"
                    className="bg-zinc-100 border-zinc-300 text-zinc-900"
                  >
                    <SelectValue placeholder="No studio" />
                  </SelectTrigger>
                  <SelectContent className="bg-white border-zinc-200">
                    <SelectItem value="none" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">— None —</SelectItem>
                    {studios.map((s) => (
                      <SelectItem key={s.id} value={s.id} className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {editData.studio_id && (
                  <label className="flex items-start gap-2 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={editData.blocks_room !== false}
                      onChange={(e) => setEditData({ ...editData, blocks_room: e.target.checked })}
                      className="mt-1 accent-[#7380b6]"
                      data-testid="edit-blocks-room-checkbox"
                    />
                    <div className="text-xs">
                      <div className="font-medium text-zinc-700">Block the room</div>
                      <div className="text-zinc-500">
                        Turn off for pre-recorded shows — the room then stays free for other bookings.
                      </div>
                    </div>
                  </label>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div>
            {/* Presenters */}
            {show.presenters && show.presenters.length > 0 && (
              <div className="flex items-center gap-3 mb-4 pb-4 border-b border-zinc-200">
                <div className="flex items-center gap-2 text-violet-400">
                  <span className="text-sm font-medium">Presenters:</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {show.presenters.map((presenter) => (
                    <div
                      key={presenter.id}
                      className="flex items-center gap-2 px-2 py-1 bg-violet-500/10 border border-violet-500/30 rounded-full"
                    >
                      <div className="w-5 h-5 rounded-full bg-zinc-200 flex items-center justify-center overflow-hidden">
                        {getAvatarUrl(presenter) ? (
                          <img src={getAvatarUrl(presenter)} alt={presenter.name} className="w-full h-full object-cover" />
                        ) : (
                          <User className="w-3 h-3 text-zinc-400" />
                        )}
                      </div>
                      <span className="text-sm text-violet-300">{presenter.name}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {show.description ? (
              <p className="text-zinc-400">{show.description}</p>
            ) : (
              <p className="text-zinc-600 italic">No description</p>
            )}
          </div>
        )}
      </div>
      )}

      {/* Show Settings Section - Recurrence Only — toggled by "Recurrence" button */}
      {recurrenceOpen && !show.is_recurring && !show.parent_show_id && isEditor && (
        <div className="bg-white border border-zinc-200 rounded-xl p-6 mb-8">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-zinc-900">Show Settings</h2>
            </div>
          </div>
          
          <div>
            <h3 className="text-sm font-medium text-zinc-600 mb-3">Recurrence</h3>
            <p className="text-zinc-500 text-sm mb-3">Make this a recurring show to automatically schedule future episodes.</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEnableRecurrenceData({ interval: 1, endDate: null });
                setEnableRecurrenceDialogOpen(true);
              }}
              className="gap-2 bg-transparent border-zinc-300 text-violet-400 hover:bg-violet-500/10 hover:border-violet-500/50"
            >
              Make Recurring
            </Button>
          </div>
        </div>
      )}

      {/* Recurrence Settings Section - Only for recurring shows — toggled by "Recurrence" button */}
      {recurrenceOpen && show.is_recurring && (
        <div className="bg-white border border-zinc-200 rounded-xl p-6 mb-8">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-zinc-900">Recurrence Settings</h2>
            </div>
            {!isEditingRecurrence ? (
              isEditor && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setRecurrenceData({
                        interval: show.recurrence_interval || 1,
                        endDate: show.recurrence_end_date ? parseISO(show.recurrence_end_date) : null,
                      });
                      setIsEditingRecurrence(true);
                    }}
                    className="gap-2 bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    Configure
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setStopRecurrenceDialogOpen(true)}
                    className="gap-2 bg-transparent border-zinc-300 text-[#7380b6] hover:bg-[#7380b6]/10 hover:text-[#7380b6] hover:border-[#7380b6]/50"
                  >
                    Stop Recurring
                  </Button>
                </div>
              )
            ) : (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEditingRecurrence(false)}
                  className="gap-2 bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                >
                  <X className="w-4 h-4" />
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    setSavingRecurrence(true);
                    try {
                      const params = new URLSearchParams();
                      if (recurrenceData.interval) {
                        params.append('recurrence_interval', recurrenceData.interval);
                      }
                      if (recurrenceData.endDate) {
                        params.append('recurrence_end_date', format(recurrenceData.endDate, 'yyyy-MM-dd'));
                      } else {
                        params.append('recurrence_end_date', 'none');
                      }
                      const response = await axios.put(`${API}/shows/${showId}/recurrence?${params.toString()}`);
                      setShow(response.data);
                      setIsEditingRecurrence(false);
                      toast.success('Recurrence settings updated for all occurrences');
                    } catch (error) {
                      toast.error('Failed to update recurrence settings');
                    } finally {
                      setSavingRecurrence(false);
                    }
                  }}
                  disabled={savingRecurrence}
                  className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] text-white"
                >
                  {savingRecurrence ? 'Saving...' : 'Save'}
                </Button>
              </div>
            )}
          </div>

          {isEditingRecurrence ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-zinc-400">Repeat Frequency</Label>
                <Select
                  value={String(recurrenceData.interval)}
                  onValueChange={(value) => setRecurrenceData({ ...recurrenceData, interval: parseInt(value) })}
                >
                  <SelectTrigger className="bg-zinc-50 border-zinc-200 text-zinc-900">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white border-zinc-200">
                    <SelectItem value="1" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every week</SelectItem>
                    <SelectItem value="2" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every 2 weeks</SelectItem>
                    <SelectItem value="3" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every 3 weeks</SelectItem>
                    <SelectItem value="4" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every 4 weeks</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-zinc-400">End Date</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn(
                        'w-full justify-start text-left font-normal bg-zinc-100 border-zinc-300 hover:bg-zinc-200',
                        !recurrenceData.endDate && 'text-zinc-500'
                      )}
                    >
                      {recurrenceData.endDate ? format(recurrenceData.endDate, 'PPP') : 'No end date'}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 bg-zinc-100 border-zinc-200" align="start">
                    <div className="p-2 border-b border-zinc-200">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setRecurrenceData({ ...recurrenceData, endDate: null })}
                        className="w-full text-zinc-400 hover:text-zinc-700"
                      >
                        Clear end date
                      </Button>
                    </div>
                    <CalendarPicker
                      mode="single"
                      selected={recurrenceData.endDate}
                      onSelect={(date) => setRecurrenceData({ ...recurrenceData, endDate: date })}
                      initialFocus
                      className="bg-zinc-100"
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-zinc-500 mb-1">Frequency</p>
                <p className="text-zinc-700 font-medium">
                  {recurrenceIntervalLabels[show.recurrence_interval] || 'Every week'}
                </p>
              </div>
              <div>
                <p className="text-zinc-500 mb-1">End Date</p>
                <p className="text-zinc-700 font-medium">
                  {show.recurrence_end_date 
                    ? format(parseISO(show.recurrence_end_date), 'PPP')
                    : 'No end date (repeats indefinitely)'}
                </p>
              </div>
            </div>
          )}
          
          <p className="text-xs text-zinc-500 mt-4">
            Changes to recurrence settings apply to all occurrences of this show.
          </p>
        </div>
      )}

      {/* Linked Folders Section */}
      {linkedFolders.length > 0 && (
        <div className="bg-white/5 rounded-xl p-4 sm:p-6 border border-white/10 mb-6">
          <h3 className="text-lg font-semibold text-zinc-900 mb-4 flex items-center gap-2">
            Linked Media Folders
          </h3>
          <div className="space-y-2">
            {linkedFolders.map(folder => (
              <div key={folder.id} className="bg-white/5 rounded-lg overflow-hidden">
                <button
                  onClick={() => toggleFolder(folder.id)}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/5 transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-zinc-700 font-medium">{folder.name}</span>
                    <span className="text-xs text-zinc-500 bg-zinc-200 px-2 py-0.5 rounded">
                      {folder.asset_count} file{folder.asset_count !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <ChevronRight className={cn(
                    "w-4 h-4 text-zinc-500 transition-transform",
                    expandedFolders.has(folder.id) && "rotate-90"
                  )} />
                </button>
                
                {expandedFolders.has(folder.id) && (
                  <div className="px-4 pb-4">
                    {folderAssets[folder.id] ? (
                      folderAssets[folder.id].length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {folderAssets[folder.id].map(asset => {
                            const FileIcon = getFileIcon(asset.kind, asset.mime_type);
                            return (
                              <a
                                key={asset.id}
                                href={`${API}/uploads/media/${asset.file_storage_key}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-3 p-3 bg-zinc-100/70 rounded-lg hover:bg-zinc-100 transition-colors group"
                              >
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm text-zinc-600 truncate">{asset.title}</p>
                                  <p className="text-xs text-zinc-500">{asset.kind}</p>
                                </div>
                              </a>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-sm text-zinc-500 text-center py-4">This folder is empty</p>
                      )
                    ) : (
                      <div className="w-full py-2"><LoadingSkeleton /></div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Rundown Section */}
      <RundownEditor 
        key={`rundown-${showId}-${show?.presenters?.map(p => p.id).join('-') || 'no-presenters'}`}
        showId={showId} 
        canEdit={isEditor} 
        showStartTime={show?.start_time} 
        presenters={show?.presenters || []}
      />

      {/* Delete Confirmation Dialog (Non-recurring) */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900">Delete Show</AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              Are you sure you want to delete &ldquo;{show.title}&rdquo;? This action cannot be undone and will also delete all rundown items.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="confirm-delete-btn"
              onClick={() => handleDelete(false)}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Recurring Show - Edit Dialog */}
      <AlertDialog open={recurringEditDialogOpen} onOpenChange={setRecurringEditDialogOpen}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900 flex items-center gap-2">
              Update Recurring Show
            </AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              This is a recurring show. Would you like to update only this occurrence or all occurrences?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-row gap-2">
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
              Cancel
            </AlertDialogCancel>
            <Button
              variant="outline"
              onClick={() => handleSave(false)}
              disabled={saving}
              className="border-zinc-300 text-zinc-600 hover:bg-zinc-100"
            >
              {saving ? 'Saving...' : 'Only This One'}
            </Button>
            <Button
              onClick={() => handleSave(true)}
              disabled={saving}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] text-white"
            >
              {saving ? 'Saving...' : 'All Occurrences'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Recurring Show - Delete Dialog */}
      <AlertDialog open={recurringDeleteDialogOpen} onOpenChange={setRecurringDeleteDialogOpen}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900 flex items-center gap-2">
              Delete Recurring Show
            </AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              This is a recurring show. Would you like to delete only this occurrence or all occurrences?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-row gap-2">
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
              Cancel
            </AlertDialogCancel>
            <Button
              variant="outline"
              onClick={() => handleDelete(false)}
              className="border-[#7380b6]/50 text-[#7380b6] hover:bg-[#7380b6]/10"
            >
              Only This One
            </Button>
            <Button
              onClick={() => handleDelete(true)}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
            >
              All Occurrences
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Stop Recurrence Dialog */}
      <AlertDialog open={stopRecurrenceDialogOpen} onOpenChange={setStopRecurrenceDialogOpen}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900 flex items-center gap-2">
              Stop Recurring Show
            </AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              This will stop the show from repeating. What would you like to do with future scheduled occurrences?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-row gap-2">
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
              Cancel
            </AlertDialogCancel>
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  const response = await axios.post(`${API}/shows/${showId}/stop-recurrence?delete_future=false`);
                  if (response.data.deleted) {
                    toast.success('Recurrence stopped.');
                    navigate(navTo('/calendar'));
                  } else {
                    setShow(response.data);
                    setStopRecurrenceDialogOpen(false);
                    toast.success('Recurrence stopped. Future shows kept as one-time shows.');
                  }
                } catch (error) {
                  toast.error('Failed to stop recurrence');
                }
              }}
              className="border-zinc-300 text-zinc-600 hover:bg-zinc-100"
            >
              Keep Future Shows
            </Button>
            <Button
              onClick={async () => {
                try {
                  const response = await axios.post(`${API}/shows/${showId}/stop-recurrence?delete_future=true`);
                  if (response.data.deleted) {
                    toast.success('Recurrence stopped and this show was deleted (it was a future occurrence).');
                    navigate(navTo('/calendar'));
                  } else {
                    setShow(response.data);
                    setStopRecurrenceDialogOpen(false);
                    toast.success('Recurrence stopped and future shows deleted.');
                  }
                } catch (error) {
                  toast.error('Failed to stop recurrence');
                }
              }}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
            >
              Delete Future Shows
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Enable Recurrence Dialog */}
      <AlertDialog open={enableRecurrenceDialogOpen} onOpenChange={setEnableRecurrenceDialogOpen}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900 flex items-center gap-2">
              Enable Recurrence
            </AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              Make this show repeat on a regular schedule. Future occurrences will be generated automatically.
            </AlertDialogDescription>
          </AlertDialogHeader>
          
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label className="text-zinc-400">Repeat Frequency</Label>
              <Select
                value={String(enableRecurrenceData.interval)}
                onValueChange={(value) => setEnableRecurrenceData({ ...enableRecurrenceData, interval: parseInt(value) })}
              >
                <SelectTrigger className="bg-zinc-50 border-zinc-200 text-zinc-900">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-white border-zinc-200">
                  <SelectItem value="1" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every week</SelectItem>
                  <SelectItem value="2" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every 2 weeks</SelectItem>
                  <SelectItem value="3" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every 3 weeks</SelectItem>
                  <SelectItem value="4" className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100">Every 4 weeks</SelectItem>
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <Label className="text-zinc-400">End Date (Optional)</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn(
                      'w-full justify-start text-left font-normal bg-zinc-100 border-zinc-300 hover:bg-zinc-100',
                      !enableRecurrenceData.endDate && 'text-zinc-500'
                    )}
                  >
                    {enableRecurrenceData.endDate ? format(enableRecurrenceData.endDate, 'PPP') : 'No end date (1 year default)'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0 bg-zinc-100 border-zinc-200" align="start">
                  {enableRecurrenceData.endDate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setEnableRecurrenceData({ ...enableRecurrenceData, endDate: null })}
                      className="w-full text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
                    >
                      Clear end date
                    </Button>
                  )}
                  <CalendarPicker
                    mode="single"
                    selected={enableRecurrenceData.endDate}
                    onSelect={(date) => setEnableRecurrenceData({ ...enableRecurrenceData, endDate: date })}
                    disabled={(date) => date < new Date()}
                    initialFocus
                    className="bg-zinc-100"
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
              Cancel
            </AlertDialogCancel>
            <Button
              onClick={async () => {
                setSavingRecurrence(true);
                try {
                  const params = new URLSearchParams();
                  params.append('recurrence_interval', enableRecurrenceData.interval);
                  if (enableRecurrenceData.endDate) {
                    params.append('recurrence_end_date', format(enableRecurrenceData.endDate, 'yyyy-MM-dd'));
                  }
                  const response = await axios.post(`${API}/shows/${showId}/enable-recurrence?${params.toString()}`);
                  setShow(response.data);
                  setEnableRecurrenceDialogOpen(false);
                  toast.success('Show is now recurring! Future occurrences have been created.');
                } catch (error) {
                  toast.error(error.response?.data?.detail || 'Failed to enable recurrence');
                } finally {
                  setSavingRecurrence(false);
                }
              }}
              disabled={savingRecurrence}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] text-white"
              data-testid="confirm-enable-recurrence-btn"
            >
              {savingRecurrence ? 'Enabling...' : 'Enable Recurrence'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};


/**
 * VideoEndpointInline
 * -------------------
 * Compact "Send to Video Endpoint" control rendered next to the Scheduled
 * status badge in the show header. Auto-saves on toggle / dropdown change.
 *
 * Visual states:
 *   - Idle off          : tiny outlined chip with camera icon + label
 *   - Toggled on        : rose pill with inline endpoint name + dropdown affordance
 *   - Endpoint picker   : popover with all endpoints + "no endpoint" option
 *   - Saving            : spinner replaces caret while PUT is in-flight
 */
const VideoEndpointInline = ({ show, setShow, isEditor }) => {
  const showId = show?.id;
  const { mainSite } = useMainSite();
  const mainSiteId = mainSite?.id || '';
  const [open, setOpen] = useState(false);
  const [endpoints, setEndpoints] = useState([]);
  const [saving, setSaving] = useState(false);
  const popoverRef = useRef(null);

  const hasVideo = !!show?.has_video;
  const veId = show?.video_endpoint_id || '';
  // Prefer the endpoint from the fetched list, but fall back to a placeholder
  // that carries at least the id — this prevents the button label from
  // reverting to the neutral "Send to Video Endpoint" state when the list
  // hasn't loaded yet or the endpoint was fetched from a different scope.
  const currentEndpoint = endpoints.find((e) => e.id === veId)
    || (veId ? { id: veId, name: show?.video_endpoint_name || '' } : null);

  // Fetch endpoint library lazily — only when the popover is opened the
  // first time. Cached afterwards.
  const fetchedRef = useRef(false);
  useEffect(() => {
    if (!open || fetchedRef.current || !mainSiteId) return;
    fetchedRef.current = true;
    axios
      .get(`${API}/videos`, { headers: { 'X-Main-Site-ID': mainSiteId } })
      .then((r) => setEndpoints(Array.isArray(r.data) ? r.data : []))
      .catch(() => setEndpoints([]));
  }, [open, mainSiteId]);

  // Close popover on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const save = async (next, optimistic) => {
    // Optimistic UI: reflect the change instantly so the button label
    // updates before the network round-trip completes. Roll back on error.
    let prevSnapshot = null;
    if (optimistic) {
      setShow((prev) => {
        prevSnapshot = prev;
        return { ...prev, ...optimistic };
      });
    }
    setSaving(true);
    try {
      const res = await axios.put(`${API}/shows/${showId}`, next, {
        headers: { 'X-Main-Site-ID': mainSiteId },
      });
      // Server-confirmed state wins — spread the response but explicitly
      // preserve the fields the user just toggled so nullable defaults in
      // ShowResponse can't silently reset them.
      setShow((prev) => ({
        ...prev,
        ...res.data,
        ...(optimistic || {}),
      }));
    } catch (err) {
      if (prevSnapshot) setShow(prevSnapshot);
      toast.error(err.response?.data?.detail || 'Could not save video setting');
    } finally {
      setSaving(false);
    }
  };

  const toggle = (checked) => {
    const nextEndpoint = checked ? veId || null : null;
    save(
      { has_video: checked, video_endpoint_id: nextEndpoint },
      { has_video: checked, video_endpoint_id: nextEndpoint },
    );
    if (!checked) setOpen(false);
  };
  const pick = (endpointId) => {
    const nextEndpoint = endpointId || null;
    save(
      { has_video: true, video_endpoint_id: nextEndpoint },
      { has_video: true, video_endpoint_id: nextEndpoint },
    );
    setOpen(false);
  };

  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={!isEditor}
        data-testid="send-to-video-endpoint-btn"
        className={`inline-flex items-center gap-2 h-9 px-4 rounded-full text-sm font-medium transition ${
          hasVideo
            ? 'bg-[#7380b6] text-white [&_svg]:text-white hover:bg-[#5f6ca3] border border-transparent'
            : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-50'
        } disabled:opacity-60 disabled:cursor-not-allowed`}
        title="Send to Video Endpoint"
      >
        <span className="truncate max-w-[180px]">
          {hasVideo ? (currentEndpoint?.name || 'Send to Video') : 'Send to Video'}
        </span>
        {saving ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <ChevronRight className={`w-3.5 h-3.5 transition ${open ? 'rotate-90' : ''}`} />
        )}
      </button>

      {open && (
        <div
          className="absolute right-0 mt-2 w-80 bg-white border border-zinc-200 rounded-xl shadow-lg p-3 z-50"
          data-testid="video-endpoint-popover"
        >
          <label className="flex items-center gap-2 cursor-pointer select-none mb-3 pb-3 border-b border-zinc-100">
            <input
              type="checkbox"
              checked={hasVideo}
              disabled={!isEditor}
              onChange={(e) => toggle(e.target.checked)}
              className="w-4 h-4 rounded border-zinc-300 text-[#7380b6] focus:ring-[#7380b6]"
              data-testid="send-to-video-endpoint-checkbox"
            />
            <span className="text-sm font-medium text-zinc-800">Send to Video Endpoint</span>
          </label>

          {hasVideo ? (
            <>
              <div className="text-[11px] text-zinc-400 mb-2">Pick endpoint</div>
              <div className="max-h-64 overflow-y-auto -mx-1 px-1 space-y-1" data-testid="video-endpoint-list">
                <button
                  onClick={() => pick('')}
                  data-testid="pick-endpoint-none"
                  className={`w-full text-left px-2 py-1.5 rounded-md text-sm transition ${
                    !veId ? 'bg-[#7380b6]/10 text-[#5f6ca3]' : 'hover:bg-zinc-50 text-zinc-600'
                  }`}
                >
                  — No endpoint linked —
                </button>
                {endpoints.length === 0 && (
                  <p className="text-xs text-amber-600 px-2 py-1">
                    No endpoints yet. Create one under <em>Video Endpoints</em>.
                  </p>
                )}
                {endpoints.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => pick(v.id)}
                    data-testid={`pick-endpoint-${v.id}`}
                    className={`w-full text-left px-2 py-1.5 rounded-md text-sm transition flex items-center gap-2 ${
                      veId === v.id ? 'bg-[#7380b6]/10 text-[#5f6ca3]' : 'hover:bg-zinc-50 text-zinc-700'
                    }`}
                  >
                    {v.thumbnail_url ? (
                      <img src={v.thumbnail_url} alt="" className="w-8 h-8 rounded object-cover flex-shrink-0" />
                    ) : (
                      <div className="w-8 h-8 rounded bg-zinc-100 flex items-center justify-center flex-shrink-0">
                        <Video className="w-4 h-4 text-zinc-300" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{v.name}</div>
                      <div className="text-[10px] text-zinc-400">
                        {v.platform || 'iframe'} · {v.type}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-zinc-400">
              Toggle this on to expose the show via the public Video API
              (<code className="text-[10px] bg-zinc-100 px-1 rounded">/api/videos/public/show/{showId}</code>).
            </p>
          )}
        </div>
      )}
    </div>
  );
};


export default ShowDetailPage;
