/* eslint-disable */
import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { format, parseISO } from 'date-fns';
import {
  FileText,
  Link,
  BookOpen,
  RefreshCw,
  Loader2,
  Search,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../context/PermissionsContext';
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
import { PageHeader, HeaderButton } from '../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const typeIcons = {
  text: FileText,
  link: Link,
  reference: BookOpen,
};

// Helper to get featured image URL (S3 or local)
const getFeaturedImageUrl = (featuredImage) => {
  if (!featuredImage) return null;
  if (featuredImage.s3_url) return featuredImage.s3_url;
  if (featuredImage.url) return featuredImage.url;
  return featuredImage.file_storage_key ? `${API}/uploads/featured_images/${featuredImage.file_storage_key}` : null;
};

const TrashPage = () => {
  const { isAdmin } = useAuth();
  const { canView, loading: permissionsLoading } = usePermissions();
  const { mainSiteSlug } = useParams();
  const navigate = useNavigate();
  const [deletedContent, setDeletedContent] = useState([]);
  const [filteredContent, setFilteredContent] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [restoring, setRestoring] = useState(null);
  const [permanentDeleteItem, setPermanentDeleteItem] = useState(null);
  const [permanentDeleting, setPermanentDeleting] = useState(false);
  
  // Helper for context-aware navigation - uses URL param directly
  const navTo = (path) => mainSiteSlug ? `/${mainSiteSlug}${path}` : path;

  useEffect(() => {
    if (permissionsLoading) return;
    if (!isAdmin && !canView('trash')) {
      navigate(navTo('/'));
      return;
    }
    fetchDeletedContent();
  }, [isAdmin, navigate, mainSiteSlug, permissionsLoading]);

  const fetchDeletedContent = async () => {
    setLoading(true);
    try {
      const response = await axios.get(`${API}/content/admin/deleted`);
      setDeletedContent(response.data);
    } catch (error) {
      toast.error('Failed to load deleted content');
    } finally {
      setLoading(false);
    }
  };

  // Client-side search filter
  useEffect(() => {
    let result = deletedContent;

    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      result = result.filter(item =>
        item.title?.toLowerCase().includes(query) ||
        item.created_by_name?.toLowerCase().includes(query) ||
        item.deleted_by_name?.toLowerCase().includes(query)
      );
    }

    setFilteredContent(result);
  }, [deletedContent, searchQuery]);

  const handleRestore = async (item) => {
    setRestoring(item.id);
    try {
      await axios.post(`${API}/content/${item.id}/restore`);
      toast.success(`"${item.title}" has been restored`);
      setDeletedContent(prev => prev.filter(c => c.id !== item.id));
    } catch (error) {
      toast.error('Failed to restore content');
    } finally {
      setRestoring(null);
    }
  };

  const handlePermanentDelete = async () => {
    if (!permanentDeleteItem) return;
    
    setPermanentDeleting(true);
    try {
      await axios.delete(`${API}/content/${permanentDeleteItem.id}/permanent`);
      toast.success(`"${permanentDeleteItem.title}" permanently deleted`);
      setDeletedContent(prev => prev.filter(c => c.id !== permanentDeleteItem.id));
      setPermanentDeleteItem(null);
    } catch (error) {
      toast.error('Failed to permanently delete content');
    } finally {
      setPermanentDeleting(false);
    }
  };

  if (!isAdmin && !canView('trash')) {
    return null;
  }

  return (
    <div data-testid="trash-page">
      {/* Header */}
      <PageHeader
        title="Trash"
        subtitle={`Deleted articles wait here until you restore them or remove them for good${deletedContent.length > 0 ? ` · ${deletedContent.length} item${deletedContent.length !== 1 ? 's' : ''}` : ''}`}
        actions={<HeaderButton icon={RefreshCw} onClick={fetchDeletedContent}>Refresh</HeaderButton>}
      />

      {/* Search */}
      {deletedContent.length > 0 && (
        <div className="mb-6">
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search deleted content..."
              className="pl-10 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400"
            />
          </div>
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
            {deletedContent.length === 0 ? 'Trash is empty' : 'No matching content'}
          </h3>
          <p className="text-zinc-400">
            {deletedContent.length === 0
              ? 'Deleted content will appear here for restoration'
              : 'Try adjusting your search'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredContent.map((item) => {
            const TypeIcon = typeIcons[item.type] || FileText;
            const isRestoring = restoring === item.id;

            return (
              <div
                key={item.id}
                className="bg-zinc-100 border border-[#7380b6]/20 rounded-xl p-4 sm:p-5 hover:border-[#7380b6]/40 transition-colors"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-4 flex-1 min-w-0">
                    {/* Featured Image or Type Icon */}
                    {item.featured_image || item.external_featured_image ? (
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-zinc-200 flex-shrink-0 opacity-60">
                        <img
                          src={
                            item.external_featured_image ||
                            getFeaturedImageUrl(item.featured_image)
                          }
                          alt=""
                          className="w-full h-full object-cover grayscale"
                        />
                      </div>
                    ) : (
                      <div className="p-3 bg-zinc-50 rounded-lg opacity-60">
                        <TypeIcon className="w-6 h-6 text-zinc-400" />
                      </div>
                    )}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="text-zinc-900 font-semibold truncate">{item.title}</h3>
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-[#7380b6]/20 text-[#7380b6]">
                          Deleted
                        </span>
                      </div>

                      {item.excerpt && (
                        <p className="text-zinc-500 text-sm line-clamp-1 mb-2">
                          {item.excerpt}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                        {item.category && (
                          <span className="flex items-center gap-1 text-[#7380b6]/70">
                            {item.category.name}
                          </span>
                        )}
                        
                        {item.created_by_name && (
                          <span className="flex items-center gap-1">
                            Created by {item.created_by_name}
                          </span>
                        )}

                        {item.source && (
                          <span className="flex items-center gap-1 text-blue-400/70">
                            {item.source}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 mt-2 text-xs text-[#7380b6]">
                        <span>
                          Deleted {item.deleted_at && format(parseISO(item.deleted_at), 'MMM d, yyyy HH:mm')}
                          {item.deleted_by_name && ` by ${item.deleted_by_name}`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate(navTo(`/content/${item.id}`))}
                      className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 gap-1"
                    >
                      View
                    </Button>

                    <Button
                      size="sm"
                      onClick={() => handleRestore(item)}
                      disabled={isRestoring}
                      className="bg-green-600 hover:bg-green-700 !text-white [&_svg]:!text-white gap-1"
                    >
                      {isRestoring ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        null
                      )}
                      Restore
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPermanentDeleteItem(item)}
                      className="bg-transparent border-[#7380b6]/50 text-[#7380b6] hover:bg-[#7380b6]/10 gap-1"
                    >
                      Delete Forever
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Permanent Delete Confirmation Dialog */}
      <AlertDialog open={!!permanentDeleteItem} onOpenChange={() => setPermanentDeleteItem(null)}>
        <AlertDialogContent className="bg-white border-zinc-200">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-zinc-900 flex items-center gap-2">
              Permanently Delete Content
            </AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              <p className="mb-3">
                Are you sure you want to permanently delete &quot;{permanentDeleteItem?.title}&quot;?
              </p>
              <div className="p-3 bg-[#7380b6]/10 border border-[#7380b6]/30 rounded-lg">
                <p className="text-sm text-[#7380b6]">
                  <strong>Warning:</strong> This action cannot be undone. The content will be permanently removed from the database.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handlePermanentDelete}
              disabled={permanentDeleting}
              className="bg-[#7380b6] hover:bg-[#5f6ca3] text-white"
            >
              {permanentDeleting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete Forever'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default TrashPage;
