/* eslint-disable */
import { useState, useEffect, useRef } from 'react';
import LoadingSkeleton from '../components/shell/LoadingSkeleton';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../context/PermissionsContext';
import ImageResizeDialog from '../components/ImageResizeDialog';
import { isImageFile, isOversized } from '../utils/imageResize';
import PresenterComposite from '../components/PresenterComposite';
import {
  Radio,
  Building2,
  Edit2,
  Trash2,
  Loader2,
  Image,
  X,
  User,
  Users,
  Check,
  ChevronLeft,
  Zap,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../components/ui/popover';
import { toast } from 'sonner';
import { getAvatarUrl } from '../utils/avatar';
import WizardStepIndicator from '../components/workspace/WizardStepIndicator';
import { PageHeader, HeaderButton, PageTabs } from '../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const ShowManagementPage = () => {
  const { isAdmin } = useAuth();
  const { canView, loading: permissionsLoading } = usePermissions();
  const { mainSiteSlug } = useParams();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('titles');
  const [loading, setLoading] = useState(true);
  
  // Helper for context-aware navigation - uses URL param directly
  const navTo = (path) => mainSiteSlug ? `/${mainSiteSlug}${path}` : path;
  
  // Team users for presenter selection
  const [teamUsers, setTeamUsers] = useState([]);
  
  // Show Titles state
  const [showTitles, setShowTitles] = useState([]);
  const [titleDialogOpen, setTitleDialogOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(null);
  const [deleteTitleDialogOpen, setDeleteTitleDialogOpen] = useState(false);
  const [selectedTitle, setSelectedTitle] = useState(null);
  const [titleFormData, setTitleFormData] = useState({
    name: '',
    description: '',
    default_start_time: '09:00',
    default_end_time: '10:00',
    rds_station: 'none',
    default_presenter_ids: [],
  });
  const [savingTitle, setSavingTitle] = useState(false);
  const [presenterPopoverOpen, setPresenterPopoverOpen] = useState(false);
  
  // Image upload state
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageTargetTitleId, setImageTargetTitleId] = useState(null);
  const imageInputRef = useRef(null);
  const [resizeFile, setResizeFile] = useState(null);
  
  // Studios state
  const [studios, setStudios] = useState([]);
  const [studioDialogOpen, setStudioDialogOpen] = useState(false);
  const [editingStudio, setEditingStudio] = useState(null);
  const [deleteStudioDialogOpen, setDeleteStudioDialogOpen] = useState(false);
  const [selectedStudio, setSelectedStudio] = useState(null);
  const [studioFormData, setStudioFormData] = useState({
    name: '',
    description: '',
  });
  const [savingStudio, setSavingStudio] = useState(false);

  // RDS stations for current main site (dynamic — replaces hardcoded MFY/GRK)
  const [rdsStations, setRdsStations] = useState([]);

  useEffect(() => {
    if (permissionsLoading) return;
    if (!isAdmin && !canView('show_management')) {
      navigate(navTo('/shows'));
      return;
    }
    fetchData();
  }, [isAdmin, mainSiteSlug, permissionsLoading]);

  const fetchData = async () => {
    try {
      const [titlesRes, studiosRes, usersRes] = await Promise.all([
        axios.get(`${API}/shows/titles`),
        axios.get(`${API}/shows/studios`),
        axios.get(`${API}/shows/team-members`),
      ]);
      setShowTitles(titlesRes.data);
      setStudios(studiosRes.data);
      setTeamUsers(usersRes.data);

      // Resolve the current main site → fetch its RDS stations.
      // We rely on the X-Main-Site-ID header axios already sends globally to
      // avoid plumbing through context. Falls back to slug lookup if available.
      try {
        if (mainSiteSlug) {
          const r = await axios.get(`${API}/rds-stations/by-slug/${mainSiteSlug}`);
          setRdsStations(r.data?.stations || []);
        } else {
          setRdsStations([]);
        }
      } catch {
        setRdsStations([]);
      }
    } catch (error) {
      toast.error('Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  // ========== SHOW TITLES HANDLERS ==========
  const openCreateTitleDialog = () => {
    setEditingTitle(null);
    setTitleFormData({
      name: '',
      description: '',
      default_start_time: '09:00',
      default_end_time: '10:00',
      rds_station: 'none',
      default_presenter_ids: [],
    });
    setTitleDialogOpen(true);
  };

  const openEditTitleDialog = (title) => {
    setEditingTitle(title);
    setTitleFormData({
      name: title.name,
      description: title.description || '',
      default_start_time: title.default_start_time || '09:00',
      default_end_time: title.default_end_time || '10:00',
      rds_station: title.rds_station || 'none',
      default_presenter_ids: title.default_presenter_ids || [],
    });
    setTitleDialogOpen(true);
  };

  const togglePresenter = (userId) => {
    setTitleFormData(prev => {
      const current = prev.default_presenter_ids || [];
      if (current.includes(userId)) {
        return { ...prev, default_presenter_ids: current.filter(id => id !== userId) };
      } else {
        return { ...prev, default_presenter_ids: [...current, userId] };
      }
    });
  };

  const getImageUrl = (image) => {
    if (!image) return null;
    if (image.s3_url) return image.s3_url;
    const key = image.file_storage_key || image.file_key;
    if (key) return `${API}/uploads/show_title_images/${key}`;
    return null;
  };

  const handleSaveTitle = async (e) => {
    e.preventDefault();
    setSavingTitle(true);
    
    try {
      if (editingTitle) {
        const response = await axios.put(`${API}/shows/titles/${editingTitle.id}`, titleFormData);
        setShowTitles(showTitles.map(t => t.id === editingTitle.id ? response.data : t));
        
        // Check if presenters were updated
        const oldPresenterIds = editingTitle.default_presenter_ids || [];
        const newPresenterIds = titleFormData.default_presenter_ids || [];
        const presentersChanged = JSON.stringify(oldPresenterIds.sort()) !== JSON.stringify(newPresenterIds.sort());
        
        if (presentersChanged) {
          toast.success('Show title and all shows updated with new presenters');
        } else {
          toast.success('Show title updated');
        }
      } else {
        const response = await axios.post(`${API}/shows/titles`, titleFormData);
        setShowTitles([...showTitles, response.data]);
        toast.success('Show title created');
      }
      setTitleDialogOpen(false);
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to save show title');
    } finally {
      setSavingTitle(false);
    }
  };

  const handleDeleteTitle = async () => {
    if (!selectedTitle) return;
    
    try {
      await axios.delete(`${API}/shows/titles/${selectedTitle.id}`);
      setShowTitles(showTitles.filter(t => t.id !== selectedTitle.id));
      setDeleteTitleDialogOpen(false);
      setSelectedTitle(null);
      toast.success('Show title deleted');
    } catch (error) {
      toast.error('Failed to delete show title');
    }
  };

  const handleImageUpload = async (file, titleId) => {
    if (!file) return;
    
    // Check if image needs resizing
    if (isImageFile(file) && isOversized(file)) {
      setImageTargetTitleId(titleId);
      setResizeFile(file);
      return;
    }
    
    await doImageUpload(file, titleId);
  };

  const doImageUpload = async (file, titleId) => {
    setUploadingImage(true);
    
    try {
      const formData = new FormData();
      formData.append('file', file);
      
      const response = await axios.post(`${API}/shows/titles/${titleId}/image`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      
      setShowTitles(showTitles.map(t => t.id === titleId ? { ...t, image: response.data.image } : t));
      toast.success('Image uploaded successfully');
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to upload image');
    } finally {
      setUploadingImage(false);
      setImageTargetTitleId(null);
      if (imageInputRef.current) {
        imageInputRef.current.value = '';
      }
    }
  };

  const handleResized = (resizedFile) => {
    const titleId = imageTargetTitleId;
    setResizeFile(null);
    doImageUpload(resizedFile, titleId);
  };

  const handleRemoveImage = async (titleId) => {
    try {
      await axios.delete(`${API}/shows/titles/${titleId}/image`);
      setShowTitles(showTitles.map(t => t.id === titleId ? { ...t, image: null } : t));
      toast.success('Image removed');
    } catch (error) {
      toast.error('Failed to remove image');
    }
  };

  // ========== STUDIOS HANDLERS ==========
  const openCreateStudioDialog = () => {
    setEditingStudio(null);
    setStudioFormData({
      name: '',
      description: '',
    });
    setStudioDialogOpen(true);
  };

  const openEditStudioDialog = (studio) => {
    setEditingStudio(studio);
    setStudioFormData({
      name: studio.name,
      description: studio.description || '',
    });
    setStudioDialogOpen(true);
  };

  const handleSaveStudio = async (e) => {
    e.preventDefault();
    setSavingStudio(true);
    
    try {
      if (editingStudio) {
        const response = await axios.put(`${API}/shows/studios/${editingStudio.id}`, studioFormData);
        setStudios(studios.map(s => s.id === editingStudio.id ? response.data : s));
        toast.success('Studio updated');
      } else {
        const response = await axios.post(`${API}/shows/studios`, studioFormData);
        setStudios([...studios, response.data]);
        toast.success('Studio created');
      }
      setStudioDialogOpen(false);
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to save studio');
    } finally {
      setSavingStudio(false);
    }
  };

  const handleDeleteStudio = async () => {
    if (!selectedStudio) return;
    
    try {
      await axios.delete(`${API}/shows/studios/${selectedStudio.id}`);
      setStudios(studios.filter(s => s.id !== selectedStudio.id));
      setDeleteStudioDialogOpen(false);
      setSelectedStudio(null);
      toast.success('Studio deleted');
    } catch (error) {
      toast.error('Failed to delete studio');
    }
  };

  if (loading) {
    return (
      <div className="w-full py-2"><LoadingSkeleton /></div>
    );
  }

  return (
    <div data-testid="show-management-page">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <PageHeader
          className="!mb-0"
          title="Show management"
          subtitle="The show titles and studios your team picks from"
          tabs={[
            { id: 'titles', label: 'Show titles', icon: Radio, count: showTitles.length },
            { id: 'studios', label: 'Studios', icon: Building2, count: studios.length },
          ]}
          tab={activeTab}
          onTab={setActiveTab}
        />

        {/* Show Titles Tab */}
        <TabsContent value="titles">
          <div className="bg-white border border-zinc-200 rounded-xl p-6">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-lg font-semibold text-zinc-900">Show Titles</h2>
                <p className="text-sm text-zinc-500">DJs can only select from these titles when creating shows</p>
              </div>
              <Button
                data-testid="add-title-btn"
                onClick={openCreateTitleDialog}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
              >
                Add Title
              </Button>
            </div>

            {showTitles.length === 0 ? (
              <div className="text-center py-12 text-zinc-500">
                <p className="text-lg">No show titles yet</p>
                <p className="text-sm mb-4">Add titles that DJs can select when creating shows</p>
                <Button onClick={openCreateTitleDialog} className="bg-[#7380b6] hover:bg-[#5f6ca3]">
                  Add First Title
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {showTitles.map((title) => (
                  <div
                    key={title.id}
                    className="flex items-center justify-between p-4 bg-zinc-50 rounded-lg hover:bg-white/60 transition-all duration-200"
                  >
                    <div className="flex items-center gap-4">
                      {/* Title image if uploaded, otherwise overlapping
                          presenter avatars (same composite as the RDS
                          presenter-image endpoint). */}
                      <PresenterComposite
                        presenters={title.default_presenters}
                        fallbackSrc={title.image ? getImageUrl(title.image) : null}
                        size={64}
                        overlap={0.35}
                        alt={title.name}
                      />
                      <div>
                        <p className="text-zinc-900 font-medium text-lg">{title.name}</p>
                        <div className="flex flex-wrap items-center gap-4 text-sm text-zinc-500">
                          {title.description && (
                            <span className="truncate max-w-[300px]">{title.description}</span>
                          )}
                          {title.default_start_time && title.default_end_time && (
                            <span className="flex items-center gap-1 text-[#7380b6]">
                              {title.default_start_time} - {title.default_end_time}
                            </span>
                          )}
                          {/* Default Presenters */}
                          {title.default_presenters && title.default_presenters.length > 0 && (
                            <span className="flex items-center gap-1 text-violet-400">
                              {title.default_presenters.map(p => p.name).join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {/* Image Upload Dropdown */}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-zinc-400 hover:text-[#7380b6] hover:bg-[#7380b6]/10"
                          >
                            <Image className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="bg-white border-zinc-200">
                          <DropdownMenuItem
                            onClick={() => {
                              setImageTargetTitleId(title.id);
                              setTimeout(() => imageInputRef.current?.click(), 100);
                            }}
                            className="text-zinc-600"
                          >
                            {title.image ? 'Change Image' : 'Upload Image'}
                          </DropdownMenuItem>
                          {title.image && (
                            <DropdownMenuItem
                              onClick={() => handleRemoveImage(title.id)}
                              className="text-[#7380b6]"
                            >
                              <X className="w-4 h-4 mr-2" />
                              Remove Image
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => openEditTitleDialog(title)}
                        className="text-zinc-400 hover:text-[#7380b6] hover:bg-[#7380b6]/10"
                      >
                        <Edit2 className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setSelectedTitle(title);
                          setDeleteTitleDialogOpen(true);
                        }}
                        className="text-zinc-400 hover:text-[#7380b6] hover:bg-[#7380b6]/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        {/* Studios Tab */}
        <TabsContent value="studios">
          <div className="bg-white border border-zinc-200 rounded-xl p-6">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-lg font-semibold text-zinc-900">Studios / Rooms</h2>
                <p className="text-sm text-zinc-500">Manage broadcast locations for your shows</p>
              </div>
              <Button
                data-testid="add-studio-btn"
                onClick={openCreateStudioDialog}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] text-white"
              >
                Add Studio
              </Button>
            </div>

            {studios.length === 0 ? (
              <div className="text-center py-12 text-zinc-500">
                <p className="text-lg">No studios yet</p>
                <p className="text-sm mb-4">Add studios/rooms where shows are broadcast from</p>
                <Button onClick={openCreateStudioDialog} className="bg-[#7380b6] hover:bg-[#5f6ca3]">
                  Add First Studio
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {studios.map((studio) => (
                  <div
                    key={studio.id}
                    className="flex items-center justify-between p-4 bg-zinc-50 rounded-lg hover:bg-white/60 transition-all duration-200"
                  >
                    <div className="flex items-center gap-4">
                      <div>
                        <p className="text-zinc-900 font-medium text-lg">{studio.name}</p>
                        {studio.description && (
                          <p className="text-sm text-zinc-500">{studio.description}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => openEditStudioDialog(studio)}
                        className="text-zinc-400 hover:text-violet-500 hover:bg-violet-500/10"
                      >
                        <Edit2 className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setSelectedStudio(studio);
                          setDeleteStudioDialogOpen(true);
                        }}
                        className="text-zinc-400 hover:text-[#7380b6] hover:bg-[#7380b6]/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Show Title Dialog */}
      <Dialog open={titleDialogOpen} onOpenChange={setTitleDialogOpen}>
        <DialogContent hideClose className="bg-white border-zinc-200 max-w-xl max-h-[92vh] overflow-hidden p-0 rounded-[24px] flex flex-col shadow-[0_8px_40px_rgba(0,0,0,0.1)]" data-testid="show-title-wizard">
          <div className="flex items-center justify-between px-8 pt-6 pb-0 flex-shrink-0">
            <WizardStepIndicator currentStep={0} steps={['Title Details']} />
            <button onClick={() => setTitleDialogOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-zinc-100 transition-colors">
              <X className="w-4 h-4 text-zinc-400" />
            </button>
          </div>

          <form onSubmit={handleSaveTitle} className="flex flex-col flex-1 min-h-0">
            <div className="px-8 pt-4 pb-2 overflow-y-auto flex-1">
              <h2 className="text-2xl font-bold text-zinc-900 mb-1">
                {editingTitle ? 'Edit show title' : 'New show title'}
              </h2>
              <p className="text-sm text-zinc-500 mb-6">
                {editingTitle ? 'Update the show title details.' : 'Create a new show title that DJs can select when scheduling shows.'}
              </p>

              <div className="space-y-5">
                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Title Name</Label>
                  <Input data-testid="title-name-input" value={titleFormData.name}
                    onChange={(e) => setTitleFormData({ ...titleFormData, name: e.target.value })}
                    placeholder="Morning Drive Show" required
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl" />
                </div>

                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Description (optional)</Label>
                  <Input value={titleFormData.description}
                    onChange={(e) => setTitleFormData({ ...titleFormData, description: e.target.value })}
                    placeholder="Brief description..."
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl" />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-zinc-700 font-medium">Default Start Time</Label>
                    <Input type="time" value={titleFormData.default_start_time}
                      onChange={(e) => setTitleFormData({ ...titleFormData, default_start_time: e.target.value })}
                      className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 font-mono rounded-xl" />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-zinc-700 font-medium">Default End Time</Label>
                    <Input type="time" value={titleFormData.default_end_time}
                      onChange={(e) => setTitleFormData({ ...titleFormData, default_end_time: e.target.value })}
                      className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 font-mono rounded-xl" />
                  </div>
                </div>

                {/* RDS Station Selection — dynamic per main site */}
                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">RDS Station</Label>
                  <p className="text-xs text-zinc-400 mb-2">
                    {rdsStations.length === 0
                      ? 'No RDS stations configured for this site — set them up in RDS Settings to enable per-station scheduling.'
                      : 'Choose on which radio station(s) this show should be displayed in RDS'}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: 'none', label: 'None' },
                      ...rdsStations
                        .filter((s) => s?.code)
                        .map((s) => ({ value: s.code, label: s.name || s.code.toUpperCase() })),
                      ...(rdsStations.length > 1 ? [{ value: 'all', label: 'All stations' }] : []),
                    ].map((option) => (
                      <button key={option.value} type="button"
                        data-testid={`rds-station-option-${option.value}`}
                        onClick={() => setTitleFormData({ ...titleFormData, rds_station: option.value })}
                        className={`px-4 py-3 rounded-xl border-2 text-sm font-medium transition-all ${
                          titleFormData.rds_station === option.value ||
                          (option.value === 'all' && titleFormData.rds_station === 'both')
                            ? 'border-zinc-900 bg-zinc-50 text-zinc-900'
                            : 'border-zinc-200 text-zinc-500 hover:border-zinc-300'
                        }`}>
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Default Presenters */}
                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Default Presenters</Label>
                  <p className="text-xs text-zinc-400 mb-2">Select the default presenters for this show</p>
                  <Popover open={presenterPopoverOpen} onOpenChange={setPresenterPopoverOpen}>
                    <PopoverTrigger asChild>
                      <Button type="button" variant="outline"
                        className="w-full justify-start text-left h-12 bg-zinc-50 border-zinc-200 text-zinc-900 hover:bg-zinc-100 rounded-xl">
                        <Users className="w-4 h-4 mr-2 text-zinc-400" />
                        {titleFormData.default_presenter_ids?.length > 0 ? (
                          <span className="truncate">
                            {titleFormData.default_presenter_ids.map(id => teamUsers.find(u => u.id === id)?.name || 'Unknown').join(', ')}
                          </span>
                        ) : (
                          <span className="text-zinc-500">Select presenters...</span>
                        )}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-72 p-0 bg-white border-zinc-200" align="start">
                      <div className="p-2 border-b border-zinc-100">
                        <p className="text-sm text-zinc-500 font-medium">Team Members</p>
                      </div>
                      <div className="max-h-60 overflow-y-auto p-2 space-y-1">
                        {teamUsers.map((user) => (
                          <button key={user.id} type="button" onClick={() => togglePresenter(user.id)}
                            className={`w-full flex items-center gap-3 p-2 rounded-lg transition-colors ${
                              titleFormData.default_presenter_ids?.includes(user.id)
                                ? 'bg-zinc-100 text-zinc-900'
                                : 'hover:bg-zinc-50 text-zinc-600'
                            }`}>
                            <div className="w-8 h-8 rounded-full bg-zinc-200 flex items-center justify-center overflow-hidden">
                              {getAvatarUrl(user) ? (
                                <img src={getAvatarUrl(user)} alt={user.name} className="w-full h-full object-cover" />
                              ) : (
                                <User className="w-4 h-4 text-zinc-400" />
                              )}
                            </div>
                            <div className="flex-1 text-left">
                              <p className="text-sm font-medium">{user.name}</p>
                              <p className="text-xs text-zinc-400">{user.role}</p>
                            </div>
                            {titleFormData.default_presenter_ids?.includes(user.id) && (
                              <Check className="w-4 h-4 text-emerald-500" />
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
              </div>
            </div>

            <div className="flex items-center justify-between px-8 py-4 border-t border-zinc-100 flex-shrink-0">
              <Button type="button" variant="ghost" onClick={() => setTitleDialogOpen(false)} className="gap-2 text-zinc-500">
                <ChevronLeft className="w-4 h-4" /> Cancel
              </Button>
              <Button type="submit" disabled={savingTitle}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white px-6 rounded-full">
                {savingTitle ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</> : <><Zap className="w-4 h-4" /> {editingTitle ? 'Update Title' : 'Add Title'}</>}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Studio Dialog */}
      <Dialog open={studioDialogOpen} onOpenChange={setStudioDialogOpen}>
        <DialogContent hideClose className="bg-white border-zinc-200 max-w-xl max-h-[92vh] overflow-hidden p-0 rounded-[24px] flex flex-col shadow-[0_8px_40px_rgba(0,0,0,0.1)]" data-testid="studio-wizard">
          <div className="flex items-center justify-between px-8 pt-6 pb-0 flex-shrink-0">
            <WizardStepIndicator currentStep={0} steps={['Studio Details']} />
            <button onClick={() => setStudioDialogOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-zinc-100 transition-colors">
              <X className="w-4 h-4 text-zinc-400" />
            </button>
          </div>

          <form onSubmit={handleSaveStudio} className="flex flex-col flex-1 min-h-0">
            <div className="px-8 pt-4 pb-2 overflow-y-auto flex-1">
              <h2 className="text-2xl font-bold text-zinc-900 mb-1">
                {editingStudio ? 'Edit studio' : 'New studio'}
              </h2>
              <p className="text-sm text-zinc-500 mb-6">
                {editingStudio ? 'Update the studio details.' : 'Add a new studio or room where shows are broadcast from.'}
              </p>

              <div className="space-y-5">
                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Studio Name</Label>
                  <Input data-testid="studio-name-input" value={studioFormData.name}
                    onChange={(e) => setStudioFormData({ ...studioFormData, name: e.target.value })}
                    placeholder="Studio A" required
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl" />
                </div>

                <div className="space-y-2">
                  <Label className="text-zinc-700 font-medium">Description (optional)</Label>
                  <Input value={studioFormData.description}
                    onChange={(e) => setStudioFormData({ ...studioFormData, description: e.target.value })}
                    placeholder="Main broadcast studio..."
                    className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl" />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between px-8 py-4 border-t border-zinc-100 flex-shrink-0">
              <Button type="button" variant="ghost" onClick={() => setStudioDialogOpen(false)} className="gap-2 text-zinc-500">
                <ChevronLeft className="w-4 h-4" /> Cancel
              </Button>
              <Button type="submit" disabled={savingStudio}
                className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white px-6 rounded-full">
                {savingStudio ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</> : <><Zap className="w-4 h-4" /> {editingStudio ? 'Update Studio' : 'Add Studio'}</>}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Title Confirmation */}
      <AlertDialog open={deleteTitleDialogOpen} onOpenChange={setDeleteTitleDialogOpen}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900">Delete Show Title</AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              Are you sure you want to delete "{selectedTitle?.name}"? 
              This won't affect existing shows, but DJs won't be able to select this title for new shows.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteTitle}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Studio Confirmation */}
      <AlertDialog open={deleteStudioDialogOpen} onOpenChange={setDeleteStudioDialogOpen}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900">Delete Studio</AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              Are you sure you want to delete "{selectedStudio?.name}"? 
              This won't affect existing shows assigned to this studio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteStudio}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Hidden Image File Input */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.[0] && imageTargetTitleId) {
            handleImageUpload(e.target.files[0], imageTargetTitleId);
          }
        }}
      />

      {/* Image Resize Dialog */}
      <ImageResizeDialog
        file={resizeFile}
        open={!!resizeFile}
        onClose={() => setResizeFile(null)}
        onResized={handleResized}
      />
    </div>
  );
};

export default ShowManagementPage;
