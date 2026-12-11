/* eslint-disable */
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Editor } from '@tinymce/tinymce-react';
import axios from 'axios';
import { Loader2 } from 'lucide-react';
import { uploadLargeVideo, needsServerCompression } from '../utils/videoUpload';
import { QrCodeDialog } from './QrCodeDialog';
import StockPhotoPicker from './stock/StockPhotoPicker';
import { MediaEditorDialog } from './editor/MediaEditorDialog';
import { toast } from 'sonner';
import { useIsDark, tinyTheme, tinyScrollbarCss } from '../lib/useIsDark';

const QR_ICON = '<svg width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm8-2h2v2h-2v-2zm2 2h2v2h-2v-2zm2-2h2v2h-2v-2zm2 2h2v2h-2v-2zm-6 2h2v2h-2v-2zm4 0h2v2h-2v-2zm-2 2h2v2h-2v-2zm4 0h2v2h-2v-2z"/></svg>';
const STOCK_ICON = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="14" rx="2.5"/><path d="m3 16 4-4 3 3 2-2 5 5"/><circle cx="8.5" cy="9.5" r="1.3"/><path d="M19.5 2.5v4M17.5 4.5h4"/></svg>';
const EDIT_MEDIA_ICON = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8 7.5 20 17M8 16.5 20 7"/></svg>';
// The media plugin shows video/audio as a preview span; plain tags can appear too.
const mediaNodeOf = (node) => {
  if (!node) return null;
  const el = node.closest ? node.closest('[data-mce-object="video"],[data-mce-object="audio"],video,audio') : null;
  return el;
};
const mediaSrcOf = (el) => {
  if (!el) return '';
  const attr = el.getAttribute('data-mce-p-src') || el.getAttribute('src');
  if (attr) return attr;
  const inner = el.querySelector('video,audio');
  const src = inner?.getAttribute('src') || inner?.querySelector('source')?.getAttribute('src') || el.querySelector('source')?.getAttribute('src');
  return src || '';
};
const isQrNode = (node) => node && node.nodeName === 'IMG' && node.classList.contains('clara-qr');
const readQrConfig = (node) => { try { return JSON.parse(node.getAttribute('data-qr') || '{}'); } catch { return {}; } };

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

/**
 * Rich Text Editor component using TinyMCE (self-hosted)
 * Full toolbar with file uploads and link insertion
 */
const RichTextEditor = ({ 
  value, 
  onChange, 
  placeholder = 'Start writing...',
  height = 400,
  disabled = false,
  id = 'rich-text-editor',
  contentId = null,
  stockTitle = '',
  onStockInserted,
  onStockAttribution,
}) => {
  const editorRef = useRef(null);
  const dark = useIsDark();
  const tt = tinyTheme(dark);
  const ui = dark
    ? { bg: '#161a22', bar: '#1b2029', field: '#11151c', line: '#2a3140', text: '#c8cfdb', strong: '#f1f4f9', muted: '#8b95a7', hover: 'rgba(255,255,255,0.07)' }
    : { bg: '#ffffff', bar: '#fafafa', field: '#ffffff', line: '#e4e4e7', text: '#3f3f46', strong: '#18181b', muted: '#71717a', hover: '#f4f4f5' };
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadError, setUploadError] = useState(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [uploadPhase, setUploadPhase] = useState('');
  const [qr, setQr] = useState({ open: false, config: null, node: null });

  const [stockOpen, setStockOpen] = useState(false);
  const [editingMedia, setEditingMedia] = useState(null); // { asset, src }

  const openMediaEditor = async (editor) => {
    const src = mediaSrcOf(mediaNodeOf(editor.selection.getNode()));
    if (!src) { toast.error('Select a video or audio file first'); return; }
    try {
      const { data } = await axios.get(`${API}/media-editor/asset-for-url`, { params: { url: src, content_id: contentId || undefined } });
      setEditingMedia({ asset: data, src });
    } catch (err) {
      toast.error(err.response?.data?.detail || 'This file cannot be edited');
    }
  };

  const handleMediaSaved = (job) => {
    const editor = editorRef.current;
    if (!editor || !editingMedia) return;
    if (job?.mode === 'new' && job.url) {
      const html = editor.getContent().split(editingMedia.src).join(job.url);
      editor.setContent(html);
      onChange?.(html);
      toast.success('The edited version is now in the article');
    } else {
      toast.success('The file was updated everywhere it is used');
    }
  };

  const handleStockPicked = (data) => {
    const editor = editorRef.current;
    if (!editor || !data?.url) return;
    const alt = (data.alt || '').replace(/"/g, '&quot;');
    editor.insertContent(`<img src="${data.url}" alt="${alt}" />`);
    if (!contentId) onStockAttribution?.(data.url, data.attribution);
    onStockInserted?.();
  };

  const openQrDialog = (editor) => {
    const node = editor.selection.getNode();
    setQr(isQrNode(node) ? { open: true, config: readQrConfig(node), node } : { open: true, config: null, node: null });
  };

  const handleQrInsert = (url, cfg) => {
    const editor = editorRef.current;
    const height = Math.round(cfg.size * (cfg.captionEnabled && cfg.caption.trim() ? 1.16 : 1));
    const { apiUrl, ...savedCfg } = cfg;
    const attrs = { src: url, class: 'clara-qr', 'data-qr': JSON.stringify(savedCfg), width: cfg.size, height, alt: `QR code: ${cfg.destType === 'article' && cfg.articleTitle ? cfg.articleTitle : cfg.text}` };
    if (qr.node && editor.dom.isChildOf(qr.node, editor.getBody())) {
      editor.undoManager.transact(() => editor.dom.setAttribs(qr.node, attrs));
      editor.nodeChanged();
      onChange(editor.getContent());
    } else {
      editor.insertContent(editor.dom.createHTML('img', attrs));
    }
    setQr({ open: false, config: null, node: null });
  };

  const handleEditorChange = (content) => {
    onChange(content);
  };

  // File upload handler for images
  const handleImageUpload = (blobInfo, progress) => new Promise(async (resolve, reject) => {
    try {
      setIsUploading(true);
      setUploadFileName(blobInfo.filename());
      setUploadProgress(0);
      setUploadError(null);
      
      const formData = new FormData();
      formData.append('file', blobInfo.blob(), blobInfo.filename());
      
      const response = await axios.post(`${API}/uploads/editor-files`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 300000, // 5 minute timeout
          onUploadProgress: (e) => {
            if (e.total) {
              const percent = Math.round((e.loaded / e.total) * 100);
              setUploadProgress(percent);
              progress(percent);
            }
          }
        });
      
      setIsUploading(false);
      setUploadProgress(0);
      
      if (response.data && response.data.url) {
        resolve(response.data.url);
      } else {
        // Fallback to base64 if server upload fails
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject('Failed to read file');
        reader.readAsDataURL(blobInfo.blob());
      }
    } catch (error) {
      setIsUploading(false);
      setUploadProgress(0);
      const errorMsg = error.response?.data?.detail || error.message || 'Upload failed';
      setUploadError(`Image upload failed: ${errorMsg}`);
      setTimeout(() => setUploadError(null), 5000);
      // Fallback to base64 encoding
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject('Failed to read file');
      reader.readAsDataURL(blobInfo.blob());
    }
  });

  // File picker callback for inserting files/images
  const handleFilePicker = (callback, value, meta) => {
    const input = document.createElement('input');
    input.setAttribute('type', 'file');
    
    if (meta.filetype === 'image') {
      // Accept all common image formats
      input.setAttribute('accept', 'image/*,.jpg,.jpeg,.png,.gif,.webp,.heic,.heif,.svg');
    } else if (meta.filetype === 'media') {
      // Accept video and audio
      input.setAttribute('accept', 'video/*,audio/*,.mp4,.mov,.webm,.avi,.m4v,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aif,.aiff,.wma');
    } else {
      input.setAttribute('accept', '*/*');
    }

    input.onchange = async function() {
      const file = this.files[0];
      if (!file) return;

      try {
        setIsUploading(true);
        setUploadFileName(file.name);
        setUploadProgress(0);
        setUploadError(null);
        
        if (needsServerCompression(file)) {
          setUploadPhase('Uploading...');
          const res = await uploadLargeVideo(file, {
            target: 'article',
            onProgress: (p) => {
              const what = p.kind === 'audio' ? 'audio' : 'video';
              setUploadPhase({
                compressing: p.kind === 'audio' ? 'Compressing audio (MP3 192 kbps)...' : 'Compressing video (max 1080p)...',
                queued: 'Queued for compression...',
              }[p.phase] || `Uploading ${what}...`);
              setUploadProgress(p.percent);
            },
          });
          setUploadSuccess(true);
          setTimeout(() => {
            setIsUploading(false);
            setUploadProgress(0);
            setUploadSuccess(false);
            setUploadPhase('');
            callback(res.url, { title: file.name });
          }, 800);
          return;
        }
        
        const formData = new FormData();
        formData.append('file', file);
        
        const response = await axios.post(`${API}/uploads/editor-files`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 300000, // 5 minute timeout
          onUploadProgress: (e) => {
            if (e.total) {
              const percent = Math.round((e.loaded / e.total) * 100);
              setUploadProgress(percent);
            }
          }
        });
        
        if (response.data && response.data.url) {
          // Show brief success before closing overlay
          setUploadSuccess(true);
          setTimeout(() => {
            setIsUploading(false);
            setUploadProgress(0);
            setUploadSuccess(false);
            callback(response.data.url, { title: file.name });
          }, 800);
        } else {
          // No URL in response - show error
          setIsUploading(false);
          setUploadProgress(0);
          setUploadError('Upload completed but no URL was returned. Please try again.');
          setTimeout(() => setUploadError(null), 5000);
        }
      } catch (error) {
        setIsUploading(false);
        setUploadProgress(0);
        setUploadPhase('');
        const errorMsg = error.response?.data?.detail || error.message || 'Upload failed';
        setUploadError(`Upload failed: ${errorMsg}`);
        setTimeout(() => setUploadError(null), 5000);
      }
    };

    input.click();
  };

  return (
    <div className="rich-text-editor-wrapper relative">
      {/* Upload Progress Overlay - Fixed position to appear above TinyMCE dialogs */}
      {isUploading && createPortal(
        <div 
          className="fixed inset-0 bg-black/70 flex items-center justify-center backdrop-blur-sm"
          style={{ zIndex: 1000001 }}
          data-testid="editor-upload-overlay"
        >
          <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-2xl min-w-[320px]">
            <div className="flex items-center gap-3 mb-4">
              {!uploadSuccess && <Loader2 className="w-6 h-6 text-[#7380b6] animate-spin" />}
              <div>
                <p className="text-zinc-900 font-medium" data-testid="editor-upload-phase">
                  {uploadSuccess ? 'Upload complete!' : (uploadPhase || 'Uploading file...')}
                </p>
                <p className="text-zinc-400 text-sm truncate max-w-[220px]">{uploadFileName}</p>
              </div>
            </div>
            <div className="w-full bg-zinc-100 rounded-full h-3 overflow-hidden">
              <div 
                key={uploadPhase}
                className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                  uploadSuccess ? 'bg-gradient-to-r from-green-500 to-green-400' : 'bg-gradient-to-r from-[#7380b6] to-[#7380b6]'
                }`}
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <p className={`text-center text-sm font-medium mt-2 ${uploadSuccess ? 'text-green-400' : 'text-[#7380b6]'}`}>
              {uploadSuccess ? 'Inserting...' : `${uploadProgress}%`}
            </p>
          </div>
        </div>,
        document.body
      )}
      {/* Error notification */}
      {uploadError && (
        <div 
          className="fixed top-4 right-4 bg-red-900/90 border border-[#5f6ca3] rounded-lg p-4 shadow-2xl max-w-[400px] flex items-start gap-3 animate-in slide-in-from-top"
          style={{ zIndex: 100001 }}
          data-testid="editor-upload-error"
        >
          <div>
            <p className="text-[#7380b6] text-sm font-medium">Upload Error</p>
            <p className="text-[#7380b6] text-xs mt-1">{uploadError}</p>
          </div>
          <button onClick={() => setUploadError(null)} className="text-[#7380b6] hover:text-[#7380b6] ml-2">
            &times;
          </button>
        </div>
      )}
      <MediaEditorDialog
        asset={editingMedia?.asset}
        onClose={() => setEditingMedia(null)}
        onSaved={handleMediaSaved}
      />
      <StockPhotoPicker
        open={stockOpen}
        onOpenChange={setStockOpen}
        title={stockTitle}
        contentId={contentId}
        target="inline"
        onPicked={handleStockPicked}
      />
      <QrCodeDialog
        open={qr.open}
        initialConfig={qr.config}
        contentId={contentId}
        onClose={() => setQr({ open: false, config: null, node: null })}
        onInsert={handleQrInsert}
      />
      <Editor
        key={dark ? 'dark' : 'light'}  /* TinyMCE picks its skin at start; remount when the theme changes */
        id={id}
        tinymceScriptSrc="/tinymce/tinymce.min.js"
        onInit={(evt, editor) => editorRef.current = editor}
        value={value}
        onEditorChange={handleEditorChange}
        disabled={disabled}
        init={{
          height,
          menubar: true,
          placeholder,
          license_key: 'gpl',
          plugins: [
            'advlist', 'autolink', 'lists', 'link', 'image', 'charmap', 'preview',
            'anchor', 'searchreplace', 'visualblocks', 'code', 'fullscreen',
            'insertdatetime', 'media', 'table', 'help', 'wordcount',
            'emoticons', 'codesample', 'quickbars', 'directionality'
          ],
          toolbar: 
            'undo redo | blocks fontfamily fontsize | ' +
            'bold italic underline strikethrough | forecolor backcolor | ' +
            'alignleft aligncenter alignright alignjustify | ' +
            'bullist numlist outdent indent | ' +
            'link image stockphoto media qrcode table | ' +
            'blockquote codesample emoticons charmap | ' +
            'removeformat | fullscreen preview code help',
          toolbar_mode: 'sliding',
          
          // Link settings - enable advanced link options
          link_default_target: '_blank',
          link_assume_external_targets: true,
          link_context_toolbar: true,
          link_title: true,
          
          // Image settings - enable upload tab in image dialog
          image_advtab: true,
          image_caption: true,
          image_title: true,
          image_uploadtab: true,
          
          // File picker for uploads (enables browse button)
          file_picker_types: 'image media file',
          file_picker_callback: handleFilePicker,
          
          // Media settings - allow audio and video embeds
          media_live_embeds: true,
          audio_template_callback: (data) => {
            return `<audio controls src="${data.source}"><source src="${data.source}" /></audio>`;
          },
          
          // Quick toolbars
          quickbars_selection_toolbar: 'bold italic | quicklink h2 h3 blockquote',
          quickbars_insert_toolbar: 'quickimage stockphoto quicktable',
          contextmenu: 'link image qrcode table',
          
          // Image upload settings - enables drag/drop and paste
          paste_data_images: true,
          automatic_uploads: true,
          images_upload_handler: handleImageUpload,
          images_reuse_filename: true,
          
          // Content styling
          content_style: `
            ${tinyScrollbarCss(dark)}
            body { 
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
              font-size: 14px;
              ${tt.body}
              padding: 12px;
              line-height: 1.6;
            }
            p { margin: 0 0 1em 0; }
            a { color: ${tt.link}; text-decoration: underline; cursor: pointer; }
            h1, h2, h3, h4, h5, h6 { color: ${tt.heading}; margin-top: 1.5em; margin-bottom: 0.5em; }
            pre { background-color: ${tt.code}; padding: 1em; border-radius: 6px; overflow-x: auto; }
            code { background-color: ${tt.code}; padding: 0.2em 0.4em; border-radius: 3px; font-size: 0.9em; }
            blockquote { border-left: 3px solid #7380b6; margin-left: 0; padding-left: 1em; color: ${tt.muted}; }
            table { border-collapse: collapse; width: 100%; }
            table td, table th { border: 1px solid ${tt.line}; padding: 8px; }
            table th { background-color: ${tt.code}; }
            img { max-width: 100%; height: auto; border-radius: 4px; }
            hr { border: none; border-top: 1px solid ${tt.line}; margin: 1.5em 0; }
          `,
          skin: tt.skin,
          content_css: tt.content_css,
          branding: false,
          promotion: false,
          resize: true,
          statusbar: true,
          elementpath: false,
          
          // Setup callback
          setup: (editor) => {
            editor.ui.registry.addIcon('clara-qr', QR_ICON);
            editor.ui.registry.addIcon('clara-stock', STOCK_ICON);
            editor.ui.registry.addIcon('clara-edit-media', EDIT_MEDIA_ICON);
            editor.ui.registry.addButton('editmedia', {
              icon: 'clara-edit-media',
              text: 'Edit',
              tooltip: 'Cut, trim and mix this file',
              onAction: () => openMediaEditor(editor),
            });
            editor.ui.registry.addContextToolbar('clara-media-toolbar', {
              predicate: (node) => !!mediaNodeOf(node),
              items: 'editmedia media',
              position: 'node',
              scope: 'node',
            });
            editor.on('dblclick', (e) => { if (mediaNodeOf(e.target)) openMediaEditor(editor); });
            editor.ui.registry.addButton('stockphoto', {
              icon: 'clara-stock',
              tooltip: 'Stock photo',
              onAction: () => setStockOpen(true),
            });
            editor.ui.registry.addMenuItem('stockphoto', {
              icon: 'clara-stock',
              text: 'Stock photo…',
              onAction: () => setStockOpen(true),
            });
            editor.ui.registry.addButton('qrcode', {
              icon: 'clara-qr',
              tooltip: 'QR code',
              onAction: () => openQrDialog(editor),
            });
            editor.ui.registry.addMenuItem('qrcode', {
              icon: 'clara-qr',
              text: 'QR code…',
              onAction: () => openQrDialog(editor),
            });
            editor.ui.registry.addContextToolbar('clara-qr-toolbar', {
              predicate: isQrNode,
              items: 'qrcode',
              position: 'node',
              scope: 'node',
            });
            editor.on('dblclick', (e) => { if (isQrNode(e.target)) { editor.selection.select(e.target); openQrDialog(editor); } });
            editor.on('init', () => {
              const container = editor.getContainer();
              if (container) {
                container.style.borderRadius = '8px';
                container.style.border = '1px solid #e4e4e7';
                container.style.overflow = 'hidden';
              }
            });
          }
        }}
      />
      {/* Frame, bars and dialogs follow the light / dark theme (the skin alone
          doesn't: these colours win over it). */}
      <style>{`
        .rich-text-editor-wrapper .tox-tinymce {
          border-radius: 8px !important;
          border: 1px solid ${ui.line} !important;
          background-color: ${ui.bg} !important;
        }
        .rich-text-editor-wrapper .tox .tox-edit-area::before {
          border: none !important;
        }
        .rich-text-editor-wrapper .tox .tox-editor-header,
        .rich-text-editor-wrapper .tox .tox-toolbar-overlord,
        .rich-text-editor-wrapper .tox .tox-toolbar,
        .rich-text-editor-wrapper .tox .tox-toolbar__overflow,
        .rich-text-editor-wrapper .tox .tox-toolbar__primary {
          background: ${ui.bar} !important;
          box-shadow: none !important;
        }
        .rich-text-editor-wrapper .tox .tox-toolbar__primary {
          border-bottom: 1px solid ${ui.line} !important;
        }
        .rich-text-editor-wrapper .tox .tox-menubar {
          background: ${ui.bar} !important;
          border-bottom: 1px solid ${ui.line} !important;
        }
        .rich-text-editor-wrapper .tox .tox-mbtn,
        .rich-text-editor-wrapper .tox .tox-tbtn,
        .rich-text-editor-wrapper .tox .tox-split-button {
          background: transparent !important;
          color: ${ui.text} !important;
        }
        .rich-text-editor-wrapper .tox .tox-tbtn svg,
        .rich-text-editor-wrapper .tox .tox-split-button svg { fill: ${ui.text} !important; }
        .rich-text-editor-wrapper .tox .tox-tbtn--select,
        .rich-text-editor-wrapper .tox .tox-tbtn__select-label { color: ${ui.text} !important; }
        .rich-text-editor-wrapper .tox .tox-mbtn:hover:not(:disabled),
        .rich-text-editor-wrapper .tox .tox-tbtn:hover:not(.tox-tbtn--disabled),
        .rich-text-editor-wrapper .tox .tox-split-button:hover,
        .rich-text-editor-wrapper .tox .tox-mbtn--active,
        .rich-text-editor-wrapper .tox .tox-tbtn--enabled {
          background-color: ${ui.hover} !important;
          color: ${ui.strong} !important;
        }
        .rich-text-editor-wrapper .tox .tox-tbtn--disabled,
        .rich-text-editor-wrapper .tox .tox-mbtn:disabled { opacity: .45 !important; }
        .rich-text-editor-wrapper .tox .tox-toolbar__group { border-color: ${ui.line} !important; }
        .rich-text-editor-wrapper .tox .tox-statusbar {
          background-color: ${ui.bar} !important;
          border-top: 1px solid ${ui.line} !important;
          color: ${ui.muted} !important;
        }
        .rich-text-editor-wrapper .tox .tox-statusbar__text-container,
        .rich-text-editor-wrapper .tox .tox-statusbar a,
        .rich-text-editor-wrapper .tox .tox-statusbar__wordcount { color: ${ui.muted} !important; }
        .rich-text-editor-wrapper .tox .tox-statusbar__resize-handle svg { fill: ${ui.muted} !important; }
        .rich-text-editor-wrapper .tox .tox-edit-area__iframe { background-color: ${ui.bg} !important; }
        /* Dialogs and drop-down menus (rendered outside the wrapper) */
        .tox .tox-dialog {
          background-color: ${ui.bg} !important;
          border: 1px solid ${ui.line} !important;
        }
        .tox .tox-dialog__header {
          background-color: ${ui.bg} !important;
          border-bottom: 1px solid ${ui.line} !important;
          color: ${ui.strong} !important;
        }
        .tox .tox-dialog__title { color: ${ui.strong} !important; }
        .tox .tox-dialog__body, .tox .tox-dialog__body-content {
          background-color: ${ui.bg} !important;
          color: ${ui.text} !important;
        }
        .tox .tox-dialog__footer {
          background-color: ${ui.bar} !important;
          border-top: 1px solid ${ui.line} !important;
        }
        .tox .tox-dialog__body-nav-item { color: ${ui.muted} !important; }
        .tox .tox-dialog__body-nav-item--active { color: ${ui.strong} !important; border-bottom-color: ${ui.strong} !important; }
        .tox .tox-textfield, .tox .tox-listboxfield .tox-listbox--select, .tox .tox-textarea, .tox .tox-selectfield select {
          background-color: ${ui.field} !important;
          border-color: ${ui.line} !important;
          color: ${ui.strong} !important;
        }
        .tox .tox-label, .tox .tox-toolbar-label, .tox .tox-form__group { color: ${ui.text} !important; }
        .tox .tox-button--secondary {
          background-color: ${ui.hover} !important;
          border-color: ${ui.line} !important;
          color: ${ui.text} !important;
        }
        .tox .tox-button--naked, .tox .tox-button--icon {
          background-color: transparent !important;
          border-color: transparent !important;
          color: ${ui.muted} !important;
        }
        .tox .tox-button:not(.tox-button--secondary):not(.tox-button--naked):not(.tox-button--icon) {
          background-color: #7380b6 !important;
          border-color: #7380b6 !important;
          color: white !important;
        }
        .tox .tox-button:not(.tox-button--secondary):not(.tox-button--naked):not(.tox-button--icon):hover {
          background-color: #5f6ca3 !important;
          border-color: #5f6ca3 !important;
        }
        .tox .tox-menu, .tox .tox-collection--list, .tox .tox-collection--grid, .tox .tox-pop__dialog {
          background-color: ${ui.bg} !important;
          border-color: ${ui.line} !important;
        }
        .tox .tox-collection__item { color: ${ui.text} !important; }
        .tox .tox-collection__item--active, .tox .tox-collection__item:hover {
          background-color: ${ui.hover} !important;
          color: ${ui.strong} !important;
        }
        .tox .tox-collection__item-accessory, .tox .tox-collection__group-heading { color: ${ui.muted} !important; }
        .tox .tox-collection__item svg, .tox .tox-collection__item-icon svg, .tox .tox-collection__item-caret svg { fill: currentColor !important; }
      `}</style>
      {/* Global TinyMCE z-index fix for dialogs/dropdowns */}
      <style>{`
        /* Ensure TinyMCE floating elements appear above dialogs */
        .tox.tox-tinymce-aux {
          z-index: 10000 !important;
        }
        .tox .tox-dialog-wrap {
          z-index: 10001 !important;
        }
        .tox .tox-dialog-wrap__backdrop {
          z-index: 10000 !important;
        }
        .tox .tox-menu {
          z-index: 10002 !important;
        }
        .tox .tox-collection__item {
          cursor: pointer !important;
        }
        .tox-tinymce {
          z-index: 1 !important;
        }
        /* Fix for editor iframe clickability */
        .tox .tox-edit-area {
          z-index: 1 !important;
        }
        .tox .tox-edit-area iframe {
          z-index: 1 !important;
        }
        /* Ensure toolbar is clickable */
        .tox .tox-toolbar-overlord,
        .tox .tox-toolbar__primary,
        .tox .tox-toolbar__overflow {
          z-index: 2 !important;
        }
        /* Fix autocompleter dropdown */
        .tox .tox-autocompleter {
          z-index: 10003 !important;
        }
      `}</style>
    </div>
  );
};

export default RichTextEditor;
