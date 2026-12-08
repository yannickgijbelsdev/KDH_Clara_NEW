/* eslint-disable */
import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import {
  FileText,
  Mic,
  Loader2,
  ChevronLeft,
  ChevronRight,
  X,
  Zap,
  Trash2,
} from 'lucide-react';
import { Dialog, DialogContent } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { toast } from 'sonner';
import RichTextEditor from './RichTextEditor';
import StockPhotoPicker from './stock/StockPhotoPicker';
import WizardStepIndicator from './workspace/WizardStepIndicator';
import { useAuth } from '../context/AuthContext';
import { confirmAction, promptText } from '../lib/dialogs';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const contentTypes = [
  { value: 'text', label: 'Text', icon: FileText, description: 'Rich text article' },
  { value: 'audio', label: 'Audio', icon: Mic, description: 'Audio content / podcast' },
];

const CONTENT_STEPS = ['Type & Title', 'Content', 'Settings'];

const CreateContentDialog = ({ open, onOpenChange, onContentCreated }) => {
  const [loading, setLoading] = useState(false);
  const [wizardStep, setWizardStep] = useState(0);
  const [categories, setCategories] = useState([]);
  const [tinyMCEDialogOpen, setTinyMCEDialogOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [cover, setCover] = useState(null);
  const credits = useRef({});
  const { user, isAdmin: legacyIsAdmin } = useAuth();
  const isAdmin = legacyIsAdmin || user?.role === 'system_admin' || user?.is_network_admin === true;

  const [formData, setFormData] = useState({
    title: '',
    type: 'text',
    body: '',
    excerpt: '',
    external_url: '',
    category_id: '',
    status: 'draft',
  });

  // Watch for TinyMCE dialogs opening
  useEffect(() => {
    if (!open) return;
    const observer = new MutationObserver(() => {
      const tinyDialog = document.querySelector('.tox-dialog-wrap');
      setTinyMCEDialogOpen(!!tinyDialog);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [open]);

  useEffect(() => {
    const dialogElement = document.querySelector('[role="dialog"][data-state="open"]');
    if (dialogElement && tinyMCEDialogOpen) {
      if (!dialogElement.closest('.tox-dialog-wrap')) {
        dialogElement.setAttribute('inert', '');
      }
    } else if (dialogElement) {
      dialogElement.removeAttribute('inert');
    }
  }, [tinyMCEDialogOpen]);

  useEffect(() => {
    if (open) {
      fetchCategories();
      setWizardStep(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setFormData({ title: '', type: 'text', body: '', excerpt: '', external_url: '', category_id: '', status: 'draft' });
    }
  }, [open]);

  const fetchCategories = async () => {
    try {
      const response = await axios.get(`${API}/content/categories`);
      setCategories(response.data);
    } catch (error) {
      console.error('Failed to fetch categories');
    }
  };

  // Inline category creation — keeps the wizard open and immediately selects
  // the new category so the user doesn't lose flow.
  const createCategoryInline = async () => {
    const name = (await promptText({ title: 'New category', placeholder: 'Category name', confirmLabel: 'Create' }))?.trim();
    if (!name) return;
    try {
      const r = await axios.post(`${API}/content/categories`, { name });
      const newCat = r.data;
      setCategories((cur) => [...cur, newCat].sort((a, b) => a.name.localeCompare(b.name)));
      setFormData((cur) => ({ ...cur, category_id: newCat.id }));
      toast.success(`Category "${newCat.name}" created`);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not create category');
    }
  };

  // Admin-only inline category deletion. Articles in the category keep
  // existing — they just lose their category reference.
  const deleteCategoryInline = async (cat) => {
    if (!await confirmAction(`Delete category "${cat.name}"?\n\nArticles in this category will be kept but un-categorised.`)) return;
    try {
      await axios.delete(`${API}/content/categories/${cat.id}`);
      setCategories((cur) => cur.filter((c) => c.id !== cat.id));
      if (formData.category_id === cat.id) {
        setFormData((cur) => ({ ...cur, category_id: '' }));
      }
      toast.success(`Category "${cat.name}" removed`);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not delete category');
    }
  };

  const handleSubmit = async () => {
    setLoading(true);
    try {
      const submitData = { ...formData, category_id: formData.category_id || null };
      const response = await axios.post(`${API}/content`, submitData);
      let created = response.data;
      // Credits for stock photos placed in the body, only for images still in it
      const bodyCredits = Object.fromEntries(Object.entries(credits.current).filter(([url]) => (formData.body || '').includes(url)));
      if (Object.keys(bodyCredits).length) {
        await axios.put(`${API}/content/${created.id}/image-rights`, { attributions: bodyCredits }).catch(() => {});
      }
      if (cover) {
        try {
          const { data } = await axios.post(`${API}/stock/use`, { provider: cover.provider, photo_id: cover.photo.id, content_id: created.id, target: 'featured' });
          created = { ...created, featured_image: data.featured_image };
        } catch (err) {
          toast.error(err.response?.data?.detail || 'Article saved, but the cover image could not be added');
        }
      }
      onContentCreated(created);
      credits.current = {};
      setCover(null);
      setFormData({ title: '', type: 'text', body: '', excerpt: '', external_url: '', category_id: '', status: 'draft' });
    } catch (error) {
      toast.error('Failed to create content');
    } finally {
      setLoading(false);
    }
  };

  const canNext = () => {
    if (wizardStep === 0) return formData.title.trim().length > 0;
    return true;
  };

  const handleNext = () => {
    if (wizardStep === 2) {
      handleSubmit();
    } else {
      setWizardStep(s => s + 1);
    }
  };

  const handleClose = () => {
    setWizardStep(0);
    onOpenChange(false);
  };

  const preventTinyMCEClose = (e) => {
    const target = e.target;
    if (target.closest('.tox-tinymce-aux') || target.closest('.tox-menu') || target.closest('.tox-dialog') || target.closest('.tox')) {
      e.preventDefault();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent
        hideClose
        className="bg-white border-zinc-200 max-w-3xl max-h-[92vh] overflow-hidden p-0 rounded-[24px] flex flex-col shadow-[0_8px_40px_rgba(0,0,0,0.1)]"
        data-testid="create-content-wizard"
        onInteractOutside={preventTinyMCEClose}
        onPointerDownOutside={preventTinyMCEClose}
        onFocusOutside={preventTinyMCEClose}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-8 pt-6 pb-0 flex-shrink-0">
          <WizardStepIndicator currentStep={wizardStep} steps={CONTENT_STEPS} />
          <button onClick={handleClose} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-zinc-100 transition-colors">
            <X className="w-4 h-4 text-zinc-400" />
          </button>
        </div>

        {/* Content */}
        <div className="px-8 pt-4 pb-2 overflow-y-auto flex-1 min-h-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={wizardStep}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.25 }}
            >
              {/* Step 0: Type & Title */}
              {wizardStep === 0 && (
                <div>
                  <h2 className="text-2xl font-bold text-zinc-900 mb-1">Content type & title</h2>
                  <p className="text-sm text-zinc-500 mb-6">Choose the type of content and give it a name.</p>

                  <div className="space-y-5">
                    {/* Type cards */}
                    <div className="space-y-2">
                      <Label className="text-zinc-700 font-medium">Type</Label>
                      <div className="grid grid-cols-3 gap-3">
                        {contentTypes.map(type => {
                          const Icon = type.icon;
                          const isActive = formData.type === type.value;
                          return (
                            <button key={type.value} type="button"
                              onClick={() => setFormData({ ...formData, type: type.value })}
                              data-testid={`content-type-${type.value}`}
                              className={`p-4 rounded-2xl border-2 text-left transition-all ${
                                isActive ? 'border-zinc-900 bg-zinc-50' : 'border-zinc-200 hover:border-zinc-300'
                              }`}>
                              <span className={`text-sm font-semibold ${isActive ? 'text-zinc-900' : 'text-zinc-600'}`}>{type.label}</span>
                              <p className="text-xs text-zinc-400 mt-0.5">{type.description}</p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Title */}
                    <div className="space-y-2">
                      <Label className="text-zinc-700 font-medium">Title</Label>
                      <Input
                        data-testid="content-title-input"
                        value={formData.title}
                        onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                        placeholder="Content title"
                        className="h-12 bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 rounded-xl"
                        autoFocus
                      />
                    </div>

                    {/* Cover image from a stock library */}
                    <div className="space-y-2">
                      <Label className="text-zinc-700 font-medium">Cover image <span className="text-zinc-400 font-normal">(optional)</span></Label>
                      {cover ? (
                        <div className="flex items-center gap-3 p-2 pr-3 rounded-xl border border-zinc-200 bg-zinc-50" data-testid="create-cover-selected">
                          <img src={cover.photo.thumb} alt="" className="w-16 h-12 rounded-lg object-cover" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm text-zinc-900 truncate">{cover.photo.author}</p>
                            <p className="text-xs text-zinc-500">{cover.photo.provider_name} · {cover.photo.license}</p>
                          </div>
                          <button type="button" onClick={() => setStockOpen(true)} className="text-xs font-medium text-[#5f6ca3] hover:underline">Change</button>
                          <button type="button" onClick={() => setCover(null)} className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-200" aria-label="Remove cover">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setStockOpen(true)}
                          disabled={!formData.title.trim()}
                          className="w-full h-12 rounded-xl border border-dashed border-[#7380b6]/40 bg-[#7380b6]/5 hover:bg-[#7380b6]/10 text-sm text-[#5f6ca3] inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          data-testid="create-cover-stock-btn"
                        >
                          {formData.title.trim() ? 'Find a stock photo for this title' : 'Type a title to get photo ideas'}
                        </button>
                      )}
                    </div>

                    {/* Category */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-zinc-700 font-medium">Category</Label>
                        <button
                          type="button"
                          data-testid="create-category-inline-btn"
                          onClick={createCategoryInline}
                          className="text-xs font-semibold text-[#5f6ca3] hover:text-[#4a5583] flex items-center gap-1 px-2 py-1 rounded-md hover:bg-[#7380b6]/10"
                        >
                          New category
                        </button>
                      </div>
                      <div
                        data-testid="content-category-list"
                        className="rounded-xl border border-zinc-200 bg-zinc-50 divide-y divide-zinc-100 max-h-[260px] overflow-y-auto"
                      >
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, category_id: '' })}
                          className={`w-full flex items-center justify-between px-4 py-3 text-sm transition-colors ${
                            !formData.category_id ? 'bg-white text-zinc-900 font-semibold' : 'text-zinc-500 hover:bg-white/60'
                          }`}
                          data-testid="content-category-option-none"
                        >
                          <span>No category</span>
                          {!formData.category_id && <span className="text-[#7380b6]">✓</span>}
                        </button>
                        {categories.map((cat) => {
                          const active = formData.category_id === cat.id;
                          return (
                            <div
                              key={cat.id}
                              className={`flex items-center gap-2 px-4 py-3 text-sm transition-colors ${
                                active ? 'bg-white' : 'hover:bg-white/60'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => setFormData({ ...formData, category_id: cat.id })}
                                data-testid={`content-category-option-${cat.slug}`}
                                className="flex-1 flex items-center gap-2 text-left"
                              >
                                <span className={active ? 'text-zinc-900 font-semibold' : 'text-zinc-700'}>{cat.name}</span>
                                {active && <span className="ml-auto text-[#7380b6]">✓</span>}
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  data-testid={`delete-category-inline-${cat.slug}`}
                                  onClick={() => deleteCategoryInline(cat)}
                                  className="flex-shrink-0 w-7 h-7 rounded-md text-zinc-300 hover:text-[#7380b6] hover:bg-[#7380b6]/10 flex items-center justify-center"
                                  title={`Delete "${cat.name}"`}
                                  aria-label={`Delete category ${cat.name}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                        {categories.length === 0 && (
                          <div className="px-4 py-6 text-center text-xs text-zinc-400">
                            No categories yet — use <span className="font-semibold text-[#5f6ca3]">+ New category</span> above to add one.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Step 1: Content body */}
              {wizardStep === 1 && (
                <div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <h2 className="text-2xl font-bold text-zinc-900">Content</h2>
                      </div>
                      <p className="text-sm text-zinc-500 mb-6">
                        {formData.type === 'audio' ? 'Add audio details or a URL to the audio file.' : 'Write the content body.'}
                      </p>

                      <div className="space-y-5">
                        {formData.type === 'audio' ? (
                          <div className="space-y-2">
                            <Label className="text-zinc-700 font-medium">Description (optional)</Label>
                            <RichTextEditor
                              id="create-content-body"
                              stockTitle={formData.title}
                              onStockAttribution={(url, attr) => { credits.current[url] = attr; }}
                              value={formData.body}
                              onChange={(content) => setFormData({ ...formData, body: content })}
                              placeholder="Add a description for this audio content..."
                              height={300}
                            />
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <Label className="text-zinc-700 font-medium">Body</Label>
                            <RichTextEditor
                              id="create-content-body"
                              stockTitle={formData.title}
                              onStockAttribution={(url, attr) => { credits.current[url] = attr; }}
                              value={formData.body}
                              onChange={(content) => setFormData({ ...formData, body: content })}
                              placeholder="Write your content here..."
                              height={350}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                </div>
              )}

              {/* Step 2: Settings */}
              {wizardStep === 2 && (
                <div>
                  <h2 className="text-2xl font-bold text-zinc-900 mb-1">Settings</h2>
                  <p className="text-sm text-zinc-500 mb-6">Review and finalize your content settings.</p>

                  <div className="space-y-5">
                    {/* Status */}
                    <div className="space-y-2">
                      <Label className="text-zinc-700 font-medium">Status</Label>
                      <div className="grid grid-cols-2 gap-3">
                        {[
                          { value: 'draft', label: 'Draft', desc: 'Not yet published' },
                          { value: 'ready', label: 'Ready', desc: 'Ready for publishing' },
                        ].map(opt => (
                          <button key={opt.value} type="button"
                            onClick={() => setFormData({ ...formData, status: opt.value })}
                            data-testid={`content-status-${opt.value}`}
                            className={`p-4 rounded-xl border-2 text-left transition-all ${
                              formData.status === opt.value
                                ? 'border-zinc-900 bg-zinc-50'
                                : 'border-zinc-200 hover:border-zinc-300'
                            }`}>
                            <span className="text-sm font-semibold text-zinc-900">{opt.label}</span>
                            <p className="text-xs text-zinc-400 mt-0.5">{opt.desc}</p>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Preview card */}
                    <div className="p-4 rounded-xl border border-zinc-200 bg-zinc-50">
                      <h3 className="text-sm font-semibold text-zinc-700 mb-2">Summary</h3>
                      <div className="space-y-1.5 text-sm">
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Title</span>
                          <span className="text-zinc-900 font-medium">{formData.title || '-'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Type</span>
                          <span className="text-zinc-900 font-medium capitalize">{formData.type}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Category</span>
                          <span className="text-zinc-900 font-medium">
                            {categories.find(c => c.id === formData.category_id)?.name || 'None'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Status</span>
                          <span className="text-zinc-900 font-medium capitalize">{formData.status}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-8 py-4 border-t border-zinc-100 flex-shrink-0">
          <Button variant="ghost" onClick={() => wizardStep === 0 ? handleClose() : setWizardStep(s => s - 1)}
            className="gap-2 text-zinc-500">
            <ChevronLeft className="w-4 h-4" />
            {wizardStep === 0 ? 'Cancel' : 'Back'}
          </Button>
          <Button onClick={handleNext} disabled={!canNext() || loading}
            data-testid="content-wizard-next-btn"
            className="gap-2 bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white px-6 rounded-full">
            {loading ? (
              <><Loader2 className="w-4 h-4 animate-spin" /> Creating...</>
            ) : wizardStep === 2 ? (
              <><Zap className="w-4 h-4" /> Create Content</>
            ) : (
              <>Continue <ChevronRight className="w-4 h-4" /></>
            )}
          </Button>
        </div>
      </DialogContent>
      <StockPhotoPicker
        open={stockOpen}
        onOpenChange={setStockOpen}
        title={formData.title}
        target="featured"
        defer
        onPicked={setCover}
      />
    </Dialog>
  );
};

export default CreateContentDialog;
