/* eslint-disable */
import { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation, useParams } from 'react-router-dom';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import {
  Plus,
  Search,
  FileText,
  Link,
  BookOpen,
  ChevronRight,
  Check,
  CalendarDays,
  Trash2,
  AlertTriangle,
  Pin,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../context/PermissionsContext';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import CreateContentDialog from '../components/CreateContentDialog';
import { defaultAvatar } from '../utils/avatar';

// Photos stored as /api/uploads/... live on the backend.
const photo = (u) => (u && u.startsWith('/') ? `${process.env.REACT_APP_BACKEND_URL || ''}${u}` : u);
import ShareToSocialDialog from '../components/social/ShareToSocialDialog';
import StockPhotoPicker from '../components/stock/StockPhotoPicker';
import { confirmAction, promptText } from '../lib/dialogs';
import { PageHeader, HeaderButton, PageTabs } from '../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const typeIcons = {
  text: FileText,
  link: Link,
  reference: BookOpen,
};

const typeLabels = {
  text: 'Text',
  link: 'Link',
  reference: 'Reference',
};

const statusColors = {
  draft: 'bg-zinc-500/15 text-zinc-500',
  ready: 'bg-[#7380b6]/15 text-[#5f6ca3]',
  published: 'bg-emerald-500/15 text-emerald-600',
};
const statusDots = { draft: 'bg-zinc-400', ready: 'bg-[#7380b6]', published: 'bg-emerald-500' };

/** Status as a Clara pill: a dot and the word, no tick marks. */
function StatusPill({ status }) {
  if (!statusLabels[status]) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[11px] font-semibold flex-shrink-0 ${statusColors[status] || statusColors.draft}`}
      data-testid={`status-pill-${status}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${statusDots[status] || statusDots.draft}`} />
      {statusLabels[status]}
    </span>
  );
}

/**
 * Round selection marker on the article image. Hidden until you hover the
 * row, always visible once something is selected; selected = filled
 * periwinkle with a white tick, like the active pill in the rail.
 */
function SelectMarker({ selected, selecting, onToggle, testId }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={selected ? 'Deselect article' : 'Select article'}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      data-testid={testId}
      className={`absolute -top-2 -left-2 w-6 h-6 rounded-full flex items-center justify-center ring-[3px] ring-white shadow-[0_4px_12px_rgba(15,23,42,0.18)] transition-all duration-200 ${
        selected
          ? 'bg-[#7380b6] text-white scale-100 opacity-100'
          : `bg-white/95 text-transparent hover:text-[#7380b6] border border-zinc-300 ${selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`
      }`}
    >
      <Check className="w-3.5 h-3.5" strokeWidth={3} />
    </button>
  );
}

const statusLabels = {
  draft: 'Draft',
  ready: 'Ready',
  published: 'Published',
};

// Helper to get featured image URL (S3 or local)
const getFeaturedImageUrl = (featuredImage) => {
  if (!featuredImage) return null;
  // Use S3 URL if available, otherwise use local API endpoint
  if (featuredImage.s3_url) {
    return featuredImage.s3_url;
  }
  if (featuredImage.url) return featuredImage.url;
  return featuredImage.file_storage_key ? `${API}/uploads/featured_images/${featuredImage.file_storage_key}` : null;
};

// Helper to get the best available featured image for a content item
// Priority: 1) content-level featured_image, 2) site-specific from publish_statuses, 3) external_featured_image
const getBestFeaturedImage = (item) => {
  // 1. Content-level featured image (direct upload)
  if (item.featured_image) {
    return getFeaturedImageUrl(item.featured_image);
  }
  
  // 2. Site-specific featured image from publish_statuses
  if (item.publish_statuses && item.publish_statuses.length > 0) {
    for (const ps of item.publish_statuses) {
      if (ps.featured_image) {
        // Use S3 URL if available
        if (ps.featured_image.s3_url) {
          return ps.featured_image.s3_url;
        }
        // Fallback to local endpoint
        if (ps.featured_image.file_storage_key) {
          return `${API}/uploads/featured_images/${ps.featured_image.file_storage_key}`;
        }
      }
    }
  }
  
  // 3. External featured image (WordPress import)
  if (item.external_featured_image) {
    return item.external_featured_image;
  }
  
  return null;
};

const ContentLibraryPage = () => {
  const { isEditor: legacyIsEditor, isAdmin: legacyIsAdmin, user } = useAuth();
  const { canCreate, canEdit } = usePermissions();
  const isEditor = canCreate('content_library') || canEdit('content_library') || legacyIsEditor;
  const isAdmin = legacyIsAdmin || user?.role === 'system_admin' || user?.is_network_admin === true;
  const navigate = useNavigate();
  const location = useLocation();
  const { mainSiteSlug } = useParams();
  const [allContent, setAllContent] = useState([]);
  const [filteredContent, setFilteredContent] = useState([]);
  const [categories, setCategories] = useState([]);
  const [rdsStations, setRdsStations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [shareId, setShareId] = useState(null);
  const [stockFor, setStockFor] = useState(null);

  // /content?new=1 (from the dashboard) opens the new-article dialog straight away
  useEffect(() => {
    if (new URLSearchParams(location.search).get('new') === '1' && isEditor) {
      setIsCreateOpen(true);
      navigate(location.pathname, { replace: true });
    }
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bulk-select state for "Publish to News API"
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkPublishing, setBulkPublishing] = useState(false);
  const [mainSite, setMainSite] = useState(null);
  // Always show bulk select. Backend gates the actual publish call —
  // sites without `clara_publish` get a clear 403 with instructions.
  const claraPublishEnabled = true;

  const toggleSelect = (id) => {
    setSelectedIds((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAllVisible = () => {
    setSelectedIds((cur) => {
      const visibleIds = filteredContent.map((c) => c.id);
      const allSelected = visibleIds.every((id) => cur.has(id));
      if (allSelected) {
        const next = new Set(cur);
        visibleIds.forEach((id) => next.delete(id));
        return next;
      }
      const next = new Set(cur);
      visibleIds.forEach((id) => next.add(id));
      return next;
    });
  };
  const clearSelection = () => setSelectedIds(new Set());

  // Admin-only: nuke every published News API article on this site.
  // Optionally also deletes the WordPress posts in the same call.
  const unpublishAllNews = async () => {
    const confirm1 = await confirmAction(
      'Delete ALL articles for this main site?\n\n' +
      'Every article (draft, ready and published) will be moved to Trash and ' +
      'the public API will go empty. Recoverable from the admin Trash view.'
    );
    if (!confirm1) return;
    const alsoWp = await confirmAction({
      title: 'Also delete the matching WordPress posts?',
      description: 'They move to the WordPress Trash. Choose "Keep WordPress" to only clear the Content Library.',
      confirmLabel: 'Delete in WordPress too',
      cancelLabel: 'Keep WordPress',
      tone: 'danger',
    });
    if (alsoWp === null) return;
    const confirm2 = await promptText({
      title: 'Type DELETE to confirm',
      description: 'This empties /api/news/* and the Content Library' + (alsoWp ? ', and the connected WordPress site(s).' : '.'),
      match: 'DELETE',
      confirmLabel: 'Delete everything',
      tone: 'danger',
    });
    if (confirm2 !== 'DELETE') return;
    try {
      const r = await axios.post(
        `${API}/content/unpublish-all-news?scope=all&soft_delete=true&include_wordpress=${alsoWp}`
      );
      const wp = r.data.wordpress;
      const wpSuffix = wp
        ? ` · WP deleted ${wp.deleted}${wp.failed ? ` (failed ${wp.failed})` : ''}`
        : '';
      toast.success(
        `Deleted ${r.data.unpublished} article${r.data.unpublished === 1 ? '' : 's'}${wpSuffix}`
      );
      fetchContent();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not delete');
    }
  };

  const bulkApprove = async () => {
    if (selectedIds.size === 0) return;
    setBulkPublishing(true);
    try {
      const ids = Array.from(selectedIds);
      // Walk one-by-one — each request goes through the existing approval audit log
      const results = await Promise.allSettled(
        ids.map((id) => axios.put(`${API}/content/${id}/approval`, { approval_status: 'approved' }))
      );
      const ok = results.filter((r) => r.status === 'fulfilled').length;
      const fail = results.length - ok;
      toast.success(`Approved ${ok}${fail ? ` — ${fail} failed` : ''}`);
      fetchContent();
    } catch (err) {
      toast.error('Bulk approve failed');
    } finally {
      setBulkPublishing(false);
    }
  };

  const bulkDelete = async () => {
    if (selectedIds.size === 0) return;
    const ok = await confirmAction(
      `Delete ${selectedIds.size} article${selectedIds.size === 1 ? '' : 's'}?\n\n` +
      'They will be moved to the Trash (soft delete) and disappear from the API immediately.'
    );
    if (!ok) return;
    setBulkPublishing(true);
    try {
      const r = await axios.post(`${API}/content/bulk-delete`, {
        content_ids: Array.from(selectedIds),
      });
      toast.success(
        `Deleted ${r.data.deleted}${r.data.skipped ? ` · ${r.data.skipped} skipped` : ''}`
      );
      clearSelection();
      fetchContent();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Bulk delete failed');
    } finally {
      setBulkPublishing(false);
    }
  };

  const bulkPublishToApi = async () => {
    if (selectedIds.size === 0) return;
    // Pre-check: warn about items that aren't approved yet.
    const notApproved = filteredContent.filter(
      (c) => selectedIds.has(c.id) && c.approval_status !== 'approved'
    );
    if (notApproved.length > 0) {
      toast.error(
        `${notApproved.length} item${notApproved.length === 1 ? ' is' : 's are'} not approved yet — approve first.`,
        { duration: 5000 }
      );
      return;
    }
    setBulkPublishing(true);
    try {
      const r = await axios.post(`${API}/content/bulk-publish-clara`, {
        content_ids: Array.from(selectedIds),
      });
      const skipped = r.data.skipped || 0;
      const published = r.data.published || 0;
      const noImg = (r.data.results || []).filter((x) => x.reason === 'missing_featured_image').length;
      if (skipped > 0) {
        const reasonText = noImg > 0 ? ` (${noImg} missing featured image)` : '';
        toast.message(`Published ${published} · skipped ${skipped}${reasonText}`);
      } else {
        toast.success(`Published ${published} article${published === 1 ? '' : 's'} to API`);
      }
      clearSelection();
      fetchContent();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Bulk publish failed');
    } finally {
      setBulkPublishing(false);
    }
  };

  // Helper to build paths with main site slug
  const buildPath = (path) => mainSiteSlug ? `/${mainSiteSlug}${path}` : path;

  const fetchContent = useCallback(async () => {
    try {
      const [contentRes, categoriesRes] = await Promise.all([
        axios.get(`${API}/content`),
        axios.get(`${API}/content/categories`)
      ]);
      setAllContent(contentRes.data);
      setCategories(categoriesRes.data);

      // Fetch RDS stations for current main site → drives the source filter.
      // This makes the dropdown dynamic instead of hardcoded MFY/GRK.
      if (mainSiteSlug) {
        try {
          const [stationsRes, siteRes] = await Promise.all([
            axios.get(`${API}/rds-stations/by-slug/${mainSiteSlug}`),
            axios.get(`${API}/main-sites/by-slug/${mainSiteSlug}`).catch(() => ({ data: null })),
          ]);
          setRdsStations(stationsRes.data?.stations || []);
          setMainSite(siteRes.data || null);
        } catch {
          setRdsStations([]);
          setMainSite(null);
        }
      } else {
        setRdsStations([]);
        setMainSite(null);
      }
    } catch (error) {
      toast.error('Failed to load content');
    } finally {
      setLoading(false);
    }
  }, [mainSiteSlug]);

  // Refetch content when navigating back to this page
  useEffect(() => {
    fetchContent();
  }, [fetchContent, location.key]);

  // Client-side instant filtering
  useEffect(() => {
    let result = allContent;
    
    // Search filter (instant, case-insensitive)
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      result = result.filter(item => 
        item.title?.toLowerCase().includes(query) ||
        item.excerpt?.toLowerCase().includes(query) ||
        item.body?.toLowerCase().includes(query) ||
        item.created_by_name?.toLowerCase().includes(query)
      );
    }
    
    // Type filter
    if (typeFilter) {
      result = result.filter(item => item.type === typeFilter);
    }
    
    // Status filter
    if (statusFilter) {
      result = result.filter(item => item.status === statusFilter);
    }
    
    // Source filter — case-insensitive match against either the station code
    // or the human-readable station name (legacy data may store "GRK" while
    // a station is named "GRK 90.7" with code "grk").
    if (sourceFilter) {
      const needle = sourceFilter.toLowerCase();
      result = result.filter((item) => (item.source || '').toLowerCase() === needle);
    }
    
    // Category filter — the pinned article goes first, as it does on the site.
    if (categoryFilter) {
      result = result.filter(item => item.category_id === categoryFilter);
      result = [...result].sort((a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0));
    }
    
    setFilteredContent(result);
  }, [allContent, searchQuery, typeFilter, statusFilter, sourceFilter, categoryFilter]);

  const handleContentCreated = (newContent) => {
    setAllContent([newContent, ...allContent]);
    setIsCreateOpen(false);
    toast.success('Content created');
  };

  // Quick inline category creation — used by the "+ New category" entry in the
  // filter dropdown. Prompts for a name, posts to the backend, refreshes the
  // list and immediately filters by the new category so the user sees what
  // they just created.
  const createCategoryInline = async () => {
    const name = (await promptText({ title: 'New category', placeholder: 'Category name', confirmLabel: 'Create' }))?.trim();
    if (!name) return;
    try {
      const r = await axios.post(`${API}/content/categories`, { name });
      const newCat = r.data;
      setCategories((cur) => [...cur, newCat].sort((a, b) => a.name.localeCompare(b.name)));
      setCategoryFilter(newCat.id);
      toast.success(`Category "${newCat.name}" created`);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not create category');
    }
  };

  const deleteCategoryInline = async (cat) => {
    if (!await confirmAction(`Delete category "${cat.name}"?\n\nArticles in this category will be kept but un-categorised.`)) return;
    try {
      await axios.delete(`${API}/content/categories/${cat.id}`);
      setCategories((cur) => cur.filter((c) => c.id !== cat.id));
      if (categoryFilter === cat.id) setCategoryFilter('');
      toast.success(`Category "${cat.name}" removed`);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not delete category');
    }
  };

  // Pin an article at the top of its category (one per category), or unpin it.
  const togglePin = async (item) => {
    const pinned = !item.is_pinned;
    try {
      await axios.put(`${API}/content/${item.id}/pin`, { pinned });
      setAllContent((cur) => cur.map((x) => {
        if (x.id === item.id) return { ...x, is_pinned: pinned };
        if (pinned && x.is_pinned && x.category_id === item.category_id) return { ...x, is_pinned: false };
        return x;
      }));
      const cat = categories.find((c) => c.id === item.category_id);
      toast.success(pinned ? `Pinned at the top of ${cat?.name || 'its category'}` : 'Unpinned');
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not change the pin');
    }
  };

  // Source options = UNION of (RDS station names) + (sources currently
  // present on content items). This way legacy "MFY"/"GRK" tags remain
  // filterable even after a site reconfiguration, while new stations
  // appear automatically as soon as they are added in RDS Settings.
  const availableSources = (() => {
    const fromStations = rdsStations
      .map((s) => s?.name || (s?.code ? s.code.toUpperCase() : null))
      .filter(Boolean);
    const fromContent = allContent
      .map((item) => item?.source)
      .filter(Boolean);
    const merged = new Set([...fromStations, ...fromContent]);
    return Array.from(merged);
  })();

  // Calculate publish summary for an item
  const getPublishSummary = (item) => {
    if (!item.publish_statuses || item.publish_statuses.length === 0) {
      return null;
    }
    
    const synced = item.publish_statuses.filter(ps => ps.sync_status === 'synced').length;
    const failed = item.publish_statuses.filter(ps => ps.sync_status === 'failed').length;
    const total = item.publish_statuses.length;
    
    return { synced, failed, total };
  };

  return (
    <div data-testid="content-library-page">
      <PageHeader
        title="Content library"
        subtitle={<span data-testid="panel-content-count">Everything your team writes, in one place{loading ? '' : filteredContent.length === allContent.length ? ` · ${allContent.length} article${allContent.length === 1 ? '' : 's'}` : ` · ${filteredContent.length} of ${allContent.length} articles`}</span>}
        tabs={[{ id: 'list', label: 'List' }, { id: 'calendar', label: 'Calendar', icon: CalendarDays, testId: 'content-calendar-btn' }]}
        tab="list"
        onTab={(id) => id === 'calendar' && navigate(buildPath('/content/calendar'))}
        actions={(
          <>
            {user?.is_support_staff && (
              <HeaderButton icon={Trash2} onClick={unpublishAllNews} data-testid="unpublish-all-news-btn" title="Koodh Support only: unpublish every API article on this site">Unpublish all news</HeaderButton>
            )}
            {isEditor && <HeaderButton primary icon={Plus} onClick={() => setIsCreateOpen(true)} data-testid="create-content-btn">New article</HeaderButton>}
          </>
        )}
      />

      {/* Search and Filters */}
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
          <Input
            data-testid="content-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search content..."
            className="pl-10 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400"
          />
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              data-testid="type-filter-btn"
              className="bg-zinc-100 border-zinc-200 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 gap-2"
            >
              {typeFilter ? typeLabels[typeFilter] : 'All Types'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="bg-white border-zinc-200">
            <DropdownMenuItem
              onClick={() => setTypeFilter('')}
              className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
            >
              All Types
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setTypeFilter('text')}
              className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
            >
              Text
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setTypeFilter('link')}
              className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
            >
              Link
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setTypeFilter('reference')}
              className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
            >
              Reference
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              data-testid="status-filter-btn"
              className="bg-zinc-100 border-zinc-200 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 gap-2"
            >
              {statusFilter ? statusLabels[statusFilter] : 'All Status'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="bg-white border-zinc-200">
            <DropdownMenuItem
              onClick={() => setStatusFilter('')}
              className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
            >
              All Status
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setStatusFilter('draft')}
              className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
            >
              Draft
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setStatusFilter('ready')}
              className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
            >
              Ready
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Source Filter */}
        {availableSources.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                data-testid="source-filter-btn"
                className="bg-zinc-100 border-zinc-200 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 gap-2"
              >
                {sourceFilter || 'All Sources'}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="bg-white border-zinc-200">
              <DropdownMenuItem
                onClick={() => setSourceFilter('')}
                className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
              >
                All Sources
              </DropdownMenuItem>
              {availableSources.map(source => (
                <DropdownMenuItem
                  key={source}
                  onClick={() => setSourceFilter(source)}
                  className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
                >
                  {source}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Category Filter — always shown so users can create the first
            category if none exist yet. */}
        {isEditor || categories.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                data-testid="category-filter-btn"
                className="bg-zinc-100 border-zinc-200 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 gap-2"
              >
                {categoryFilter ? categories.find(c => c.id === categoryFilter)?.name : 'All Categories'}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="bg-white border-zinc-200 min-w-[220px]">
              <DropdownMenuItem
                onClick={() => setCategoryFilter('')}
                className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100"
              >
                All Categories
              </DropdownMenuItem>
              {categories.map(cat => (
                <DropdownMenuItem
                  key={cat.id}
                  onSelect={(e) => { e.preventDefault(); setCategoryFilter(cat.id); }}
                  data-testid={`category-option-${cat.slug}`}
                  className="text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100 flex items-center justify-between"
                >
                  <span>{cat.name}</span>
                  {isEditor && (
                    <button
                      type="button"
                      data-testid={`delete-category-${cat.slug}`}
                      onClick={(e) => { e.stopPropagation(); deleteCategoryInline(cat); }}
                      className="ml-3 w-5 h-5 rounded text-zinc-400 hover:text-[#7380b6] hover:bg-[#7380b6]/10 flex items-center justify-center"
                      aria-label={`Delete category ${cat.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </DropdownMenuItem>
              ))}
              {isEditor && (
                <DropdownMenuItem
                  data-testid="create-category-btn"
                  onSelect={(e) => { e.preventDefault(); createCategoryInline(); }}
                  className="text-[#5f6ca3] focus:text-[#4a5583] focus:bg-[#7380b6]/10 border-t border-zinc-100 mt-1 pt-2"
                >
                  New category
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}

        {(typeFilter || statusFilter || sourceFilter || categoryFilter) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setTypeFilter('');
              setStatusFilter('');
              setSourceFilter('');
              setCategoryFilter('');
            }}
            className="text-zinc-400 hover:text-zinc-700"
          >
            Clear filters
          </Button>
        )}
      </div>

      {/* Bulk Publish Bar — only visible when items selected AND clara_publish enabled */}
      {selectedIds.size > 0 && claraPublishEnabled && (
        <div
          data-testid="bulk-publish-bar"
          className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-zinc-900 text-white px-4 py-3 shadow-[0_10px_40px_rgba(0,0,0,0.18)]"
        >
          <div className="flex items-center gap-3">
            <div>
              <div className="text-sm font-semibold">
                {selectedIds.size} article{selectedIds.size === 1 ? '' : 's'} selected
              </div>
              <div className="text-xs text-white/60">
                Push directly to <code className="bg-white/10 px-1.5 rounded">/api/news/{mainSiteSlug}</code> — no WordPress needed
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={clearSelection}
              data-testid="bulk-clear-btn"
              className="text-white/70 hover:text-white hover:bg-white/10"
            >
              Clear
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={bulkPublishing}
              onClick={bulkApprove}
              data-testid="bulk-approve-btn"
              className="text-white border border-white/20 hover:bg-white/10 gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              Approve all
            </Button>
            {isEditor && (
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkPublishing}
                onClick={bulkDelete}
                data-testid="bulk-delete-btn"
                className="text-[#7380b6] border border-[#7380b6]/16 hover:bg-[#7380b6]/20 gap-1.5"
                title="Soft-delete the selected articles"
              >
                Delete
              </Button>
            )}
            <Button
              size="sm"
              disabled={bulkPublishing}
              onClick={bulkPublishToApi}
              data-testid="bulk-publish-clara-btn"
              className="bg-white text-zinc-900 hover:bg-zinc-100 gap-1.5"
            >
              {bulkPublishing ? 'Publishing…' : 'Publish to API'}
            </Button>
          </div>
        </div>
      )}

      {/* Select-all chip (only shown if bulk publish feature is enabled) */}
      {claraPublishEnabled && filteredContent.length > 0 && (
        <div className="flex items-center gap-2 mb-3 text-xs text-zinc-500">
          <button
            type="button"
            onClick={toggleSelectAllVisible}
            data-testid="select-all-visible-btn"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-100 hover:bg-zinc-200 transition-colors text-zinc-600"
          >
            {filteredContent.every((c) => selectedIds.has(c.id)) ? 'Deselect all' : `Select all (${filteredContent.length})`}
          </button>
          <span className="text-zinc-400">Bulk push to API instead of WordPress</span>
        </div>
      )}

      {/* Content List */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white border border-zinc-200 rounded-xl p-6 animate-pulse"
            >
              <div className="h-6 bg-zinc-100 rounded w-1/3 mb-3" />
              <div className="h-4 bg-zinc-100 rounded w-2/3" />
            </div>
          ))}
        </div>
      ) : filteredContent.length === 0 ? (
        <div className="clara-card text-center py-16 px-6">
          <h3 className="text-lg font-semibold text-zinc-900 mb-2">
            {allContent.length === 0 ? 'No content yet' : 'No matching content'}
          </h3>
          <p className="text-zinc-400 mb-6">
            {allContent.length === 0 ? 'Start building your content library' : 'Try adjusting your filters'}
          </p>
          {allContent.length === 0 && isEditor && (
            <Button
              onClick={() => setIsCreateOpen(true)}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
            >
              Create Content
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredContent.map((item, index) => {
            const TypeIcon = typeIcons[item.type] || FileText;
            const publishSummary = getPublishSummary(item);
            const featuredImageUrl = getBestFeaturedImage(item);

            return (
              <div
                key={item.id}
                data-testid={`content-item-${index}`}
                onClick={() => navigate(buildPath(`/content/${item.id}`))}
                className={`border rounded-[22px] p-5 cursor-pointer transition-all duration-200 group ${
                  selectedIds.has(item.id)
                    ? 'bg-[#7380b6]/[0.07] border-[#7380b6]/40 ring-2 ring-[#7380b6]/20'
                    : 'bg-white border-zinc-200 hover:bg-white/70 hover:border-white/80'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-start gap-4">
                    {/* Featured image; with bulk publish on, it also carries the selection marker */}
                    <div className="relative flex-shrink-0">
                    {featuredImageUrl ? (
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-transparent flex-shrink-0">
                        <img
                          src={featuredImageUrl}
                          alt=""
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.target.src = '/show-placeholder.png';
                            e.target.classList.remove('object-cover');
                            e.target.classList.add('object-contain');
                          }}
                        />
                      </div>
                    ) : isEditor ? (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setStockFor(item); }}
                        className="group/stock relative w-16 h-16 rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center"
                        title="Find a stock photo for this article"
                        data-testid={`stock-add-${item.id}`}
                      >
                        <img src="/show-placeholder.png" alt="" className="w-full h-full object-contain group-hover/stock:opacity-0 transition-opacity" />
                        <span className="absolute inset-0 rounded-lg border border-dashed border-[#7380b6]/50 bg-[#7380b6]/10 text-[#5f6ca3] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium opacity-0 group-hover/stock:opacity-100 transition-opacity">
                          Photo
                        </span>
                      </button>
                    ) : (
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-transparent flex-shrink-0 flex items-center justify-center">
                        <img src="/show-placeholder.png" alt="" className="w-full h-full object-contain" />
                      </div>
                    )}
                    {claraPublishEnabled && (
                      <SelectMarker
                        selected={selectedIds.has(item.id)}
                        selecting={selectedIds.size > 0}
                        onToggle={() => toggleSelect(item.id)}
                        testId={`select-item-${item.id}`}
                      />
                    )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="text-lg font-semibold text-zinc-900 group-hover:text-[#7380b6] transition-colors">
                          {item.title}
                        </h3>
                        {item.is_pinned && (
                          <span
                            data-testid={`pinned-badge-${item.id}`}
                            title="Pinned: always first in its category"
                            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[#7380b6]/15 text-[#5f6ca3] border border-[#7380b6]/30 font-bold"
                          >
                            <Pin className="w-3 h-3" strokeWidth={2.5} />
                            PINNED
                          </span>
                        )}
                        {item.is_liveblog && (
                          <span
                            data-testid={`liveblog-live-${item.id}`}
                            title="This article is a live liveblog"
                            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[#7380b6]/15 text-[#5f6ca3] border border-[#7380b6]/30 font-bold"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#7380b6] animate-pulse" />
                            LIVE
                            {item.liveblog_entry_count > 0 && (
                              <span className="font-normal opacity-70">· {item.liveblog_entry_count}</span>
                            )}
                          </span>
                        )}
                        {!item.is_liveblog && item.liveblog_ended_at && (item.liveblog_entry_count > 0) && (
                          <span
                            data-testid={`liveblog-ended-${item.id}`}
                            title={`Liveblog ended at ${item.liveblog_ended_at}`}
                            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 border border-zinc-200"
                          >
                            Liveblog ended
                            <span className="font-normal opacity-70">· {item.liveblog_entry_count}</span>
                          </span>
                        )}
                        {item.missing_image_attributions && (
                          <span
                            data-testid={`missing-rights-${item.id}`}
                            title="One or more images are missing rights — open the article to fill them in"
                            className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-100 border border-amber-300 text-amber-700"
                          >
                            <AlertTriangle className="w-3 h-3" strokeWidth={2.5} />
                          </span>
                        )}
                        <StatusPill status={item.status} />
                      </div>
                      
                      {(item.excerpt || item.body) && (
                        <p className="text-zinc-500 text-sm line-clamp-2 mb-2">
                          {(item.excerpt || item.body || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim().slice(0, 240)}
                          {(item.excerpt || item.body || '').replace(/<[^>]*>/g, '').length > 240 ? '…' : ''}
                        </p>
                      )}
                      
                      <div className="flex items-center gap-3 text-xs text-zinc-500 flex-wrap">
                        <span className="flex items-center gap-1">
                          {typeLabels[item.type]}
                        </span>
                        
                        {(() => {
                          // Every article shows its category; none set is shown too, so it's easy to spot.
                          const cat = item.category || categories.find((c) => c.id === item.category_id);
                          return cat ? (
                            <button
                              type="button"
                              data-testid={`category-pill-${item.id}`}
                              title={`Show only ${cat.name}`}
                              onClick={(e) => { e.stopPropagation(); setCategoryFilter(cat.id); }}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#7380b6]/10 text-[#5f6ca3] border border-[#7380b6]/25 text-[11px] font-medium hover:bg-[#7380b6]/15 clara-trans"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-[#7380b6]" aria-hidden="true" />
                              {cat.name}
                            </button>
                          ) : (
                            <span
                              data-testid={`category-pill-${item.id}`}
                              className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-dashed border-zinc-300 text-zinc-400 text-[11px]"
                            >
                              No category
                            </span>
                          );
                        })()}

                        {(item.image_animation || item.featured_video?.url) && (
                          <span data-testid="badge-animated" className="inline-flex items-center px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-medium">
                            {item.image_animation?.kind === 'countdown' ? 'Countdown' : item.featured_video?.url ? 'Video' : 'Animated image'}
                          </span>
                        )}
                        {/* Distribution channel badges — News API and/or WordPress */}
                        {item.status === 'published' && (
                          <span
                            data-testid="badge-news-api"
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-medium"
                          >
                            <img src="/clara-chevron.png" alt="" aria-hidden="true" className="w-3.5 h-3.5 object-contain" /> API
                          </span>
                        )}
                        {(item.publish_statuses || []).some((ps) => ps.sync_status === 'synced') && (
                          <span
                            data-testid="badge-wordpress"
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-medium"
                          >
                            <img src="/wordpress-logo.webp" alt="" aria-hidden="true" className="w-3 h-3 object-contain" /> WordPress
                          </span>
                        )}

                        {item.source && (
                          <span className="flex items-center gap-1 text-zinc-500">
                            {item.source}
                          </span>
                        )}

                        <span
                          className="flex items-center gap-1.5"
                          title={`Created by ${item.created_by_name || 'Unknown'} on ${format(parseISO(item.created_at), 'MMM d, yyyy — HH:mm')}`}
                        >
                          <img
                            src={photo(item.created_by_avatar) || defaultAvatar(item.created_by_name, item.created_by)}
                            alt={item.created_by_name || 'Unknown'}
                            className="w-4 h-4 rounded-full object-cover border border-zinc-200"
                          />
                          Created {format(parseISO(item.created_at), 'MMM d, yyyy')}
                        </span>

                        <span
                          className="flex items-center gap-1.5"
                          title={`Last updated by ${item.last_edited_by_name || item.created_by_name || 'Unknown'} on ${format(parseISO(item.updated_at), 'MMM d, yyyy — HH:mm')}`}
                        >
                          <img
                            src={item.last_edited_by
                              ? (photo(item.last_edited_by_avatar) || defaultAvatar(item.last_edited_by_name, item.last_edited_by))
                              : (photo(item.created_by_avatar) || defaultAvatar(item.created_by_name, item.created_by))}
                            alt={item.last_edited_by_name || item.created_by_name || 'Unknown'}
                            className="w-4 h-4 rounded-full object-cover border border-zinc-200"
                          />
                          Updated {format(parseISO(item.updated_at), 'MMM d, yyyy')}
                        </span>

                        {/* Published destinations — inline next to Updated */}
                        {item.publish_statuses && item.publish_statuses.length > 0 && (
                          <span className="flex items-center gap-1 flex-wrap" title="Published destinations">
                            {item.publish_statuses
                              .filter(ps => ps.wordpress_site_name && ps.wordpress_site_name !== 'Unknown')
                              .map((ps, i) => {
                                const synced = ps.sync_status === 'synced' || ps.sync_status === 'ok';
                                const failed = ps.sync_status === 'failed' || ps.sync_status === 'error';
                                return (
                                  <span
                                    key={i}
                                    className={`inline-flex items-center text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                                      synced ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      : failed ? 'bg-[#7380b6]/10 border-[#7380b6]/30 text-[#5f6ca3]'
                                      : 'bg-zinc-50 border-zinc-200 text-zinc-600'
                                    }`}
                                  >
                                    {ps.wordpress_site_name}
                                  </span>
                                );
                              })}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-3">
                    {isEditor && item.category_id && (
                      <button
                        type="button"
                        data-testid={`pin-toggle-${item.id}`}
                        onClick={(e) => { e.stopPropagation(); togglePin(item); }}
                        className={`inline-flex items-center justify-center w-8 h-8 rounded-full border transition-colors ${
                          item.is_pinned
                            ? 'bg-[#7380b6] border-[#7380b6] text-white hover:bg-[#5f6ca3]'
                            : 'border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50'
                        }`}
                        title={item.is_pinned ? 'Unpin from the top of this category' : 'Pin at the top of this category'}
                        aria-label={item.is_pinned ? 'Unpin article' : 'Pin article'}
                        aria-pressed={!!item.is_pinned}
                      >
                        <Pin className="w-4 h-4" />
                      </button>
                    )}
                    {isEditor && (item.status === 'published' || item.status === 'ready') && (
                      <button
                        type="button"
                        data-testid={`share-social-${item.id}`}
                        onClick={(e) => { e.stopPropagation(); setShareId(item.id); }}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-zinc-200 text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 transition-colors"
                        title="Share to Facebook, Instagram or LinkedIn"
                      >
                        Share
                      </button>
                    )}
                    <ChevronRight className="w-5 h-5 text-zinc-600 group-hover:text-[#7380b6] transition-colors" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ShareToSocialDialog
        open={!!shareId}
        onOpenChange={(o) => !o && setShareId(null)}
        contentId={shareId}
      />

      <StockPhotoPicker
        open={!!stockFor}
        onOpenChange={(o) => !o && setStockFor(null)}
        title={stockFor?.title || ''}
        excerpt={stockFor?.excerpt || ''}
        contentId={stockFor?.id}
        target="featured"
        onPicked={(data) => {
          const id = stockFor?.id;
          setAllContent((cur) => cur.map((x) => (x.id === id ? { ...x, featured_image: data.featured_image } : x)));
          toast.success('Cover image added');
        }}
      />

      <CreateContentDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onContentCreated={handleContentCreated}
      />
    </div>
  );
};

export default ContentLibraryPage;
