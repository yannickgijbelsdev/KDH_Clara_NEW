/* eslint-disable */
import { useState, useEffect } from 'react';
import { PageHeader, HeaderButton } from '../../components/shell/PageHeader';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import NetworkHeader from '../../components/NetworkHeader';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '../../components/ui/button';
import { toast } from 'sonner';
import {
  Shield,
  Users,
  Building,
  Calendar,
  FileText,
  Image,
  Radio,
  Settings,
  Globe,
  Globe2,
  MessageCircle,
  Rss,
  Layers,
  Folder,
  List,
  Volume2,
  ExternalLink,
  RefreshCw,
  Database,
  Code,
  Search,
  Copy,
  Check,
  Loader2,
  ArrowLeft,
  HardDrive,
  Network,
  LayoutGrid,
  X,
} from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const iconMap = {
  'shield': Shield, 'users': Users, 'building': Building, 'calendar': Calendar,
  'file-text': FileText, 'image': Image, 'radio': Radio, 'settings': Settings,
  'globe': Globe, 'globe-2': Globe2, 'message-circle': MessageCircle, 'rss': Rss,
  'layers': Layers, 'folder': Folder, 'list': List, 'volume-2': Volume2,
  'external-link': ExternalLink, 'refresh-cw': RefreshCw, 'database': Database, 'code': Code,
  'hard-drive': HardDrive, 'network': Network, 'layout-grid': LayoutGrid,
};

const methodColors = {
  'GET': 'bg-emerald-50 text-emerald-600 border-emerald-200',
  'POST': 'bg-blue-50 text-blue-600 border-blue-200',
  'PUT': 'bg-amber-50 text-amber-600 border-amber-200',
  'PATCH': 'bg-[#7380b6]/10 text-[#5f6ca3] border-[#7380b6]/30',
  'DELETE': 'bg-[#7380b6]/10 text-[#7380b6] border-[#7380b6]/30',
  'WEBSOCKET': 'bg-violet-50 text-violet-600 border-violet-200',
};

const CATEGORY_COLORS = [
  '#7380b6', '#3b82f6', '#10b981', '#8b5cf6', '#06b6d4', '#ef4444',
  '#d946ef', '#7c1ac8', '#14b8a6', '#6366f1', '#ec4899', '#84cc16',
];



/* One API group in the overview */
const CategoryCard = ({ category, data, isSelected, onClick, color }) => {
  return (
    <button
      type="button"
      data-testid={`endpoint-card-${category}`}
      onClick={onClick}
      className={`clara-card clara-lift w-full text-left p-4 ${isSelected ? 'ring-2 ring-[#7380b6]/50' : ''}`}
    >
      <span className="flex items-start gap-3">
        <span className="w-2.5 h-2.5 mt-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-sm font-medium text-zinc-900 truncate">{category}</span>
            <span className="ml-auto text-[12px] text-zinc-400 tabular-nums">{data.endpoints.length}</span>
          </span>
          <span className="block text-[12px] text-zinc-500 line-clamp-2 mt-0.5">{data.description}</span>
        </span>
      </span>
      <span className="flex flex-wrap gap-1 mt-3">
        {['GET', 'POST', 'PUT', 'DELETE'].map(m => {
          const count = data.endpoints.filter(e => e.method === m).length;
          if (!count) return null;
          return <span key={m} className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${methodColors[m]}`}>{m} {count}</span>;
        })}
      </span>
    </button>
  );
};


/* ═══════════════════════════════════════════════════
   Endpoint Detail Panel (right side)
   ═══════════════════════════════════════════════════ */
const EndpointDetailPanel = ({ category, data, onClose, color }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState('all');
  const [copiedPath, setCopiedPath] = useState(null);

  const IconComponent = iconMap[data?.icon] || Code;

  const filtered = (data?.endpoints || []).filter(endpoint => {
    const matchesSearch = !searchQuery ||
      endpoint.path.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (endpoint.description || '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesMethod = methodFilter === 'all' || endpoint.method === methodFilter;
    return matchesSearch && matchesMethod;
  });

  const copyPath = (path) => {
    navigator.clipboard.writeText(path);
    setCopiedPath(path);
    setTimeout(() => setCopiedPath(null), 2000);
  };

  return (
    <motion.div
      key="endpoint-detail"
      initial={{ opacity: 0, x: 30 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="absolute right-0 top-0 bottom-0 w-[480px] flex items-start pt-2 z-30"
      data-testid="endpoint-detail-panel"
    >
      <div className="bg-white/95 backdrop-blur-2xl rounded-[20px] border border-black/[0.06] shadow-[0_12px_48px_rgba(0,0,0,0.12)] w-full max-h-[96%] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/[0.05] flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ backgroundColor: `${color}12` }}>
              <IconComponent className="w-4.5 h-4.5" style={{ color }} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-zinc-900 truncate">{category}</h3>
              <span className="text-[11px] text-zinc-400">{data.endpoints.length} endpoints &middot; {data.description}</span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-black/[0.05] transition-colors flex-shrink-0"
            data-testid="endpoint-panel-close"
          >
            <X className="w-4 h-4 text-zinc-400" />
          </button>
        </div>

        {/* Filters */}
        <div className="px-4 py-3 flex items-center gap-2 border-b border-black/[0.05] flex-shrink-0 flex-wrap">
          <div className="relative flex-1 min-w-[140px]">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-zinc-300" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search endpoints..."
              className="w-full pl-7 pr-2 py-1.5 text-xs bg-zinc-50 border border-black/[0.06] rounded-lg text-zinc-700 placeholder:text-zinc-300 focus:outline-none focus:ring-1 focus:ring-zinc-900/10"
              data-testid="endpoint-panel-search"
            />
          </div>
          <div className="flex gap-1">
            {['all', 'GET', 'POST', 'PUT', 'DELETE'].map(m => (
              <button
                key={m}
                onClick={() => setMethodFilter(m)}
                className={`px-2 py-1 rounded-md text-[10px] font-medium transition-all ${
                  methodFilter === m
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-50 text-zinc-400 hover:text-zinc-600 border border-black/[0.04]'
                }`}
                data-testid={`panel-filter-${m.toLowerCase()}`}
              >
                {m === 'all' ? 'All' : m}
              </button>
            ))}
          </div>
        </div>

        {/* Endpoint list */}
        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="text-center py-10">
              <p className="text-xs text-zinc-400">No endpoints found</p>
            </div>
          ) : (
            filtered.map((endpoint, idx) => (
              <div
                key={`${endpoint.method}-${endpoint.path}-${idx}`}
                className="px-4 py-2.5 flex items-center gap-3 hover:bg-zinc-50/50 transition-colors border-b border-black/[0.03] last:border-b-0"
                data-testid={`endpoint-row-${endpoint.method}-${idx}`}
              >
                <span className={`px-2 py-0.5 text-[9px] font-bold rounded-md border min-w-[52px] text-center ${methodColors[endpoint.method] || 'bg-zinc-50 text-zinc-500 border-zinc-200'}`}>
                  {endpoint.method}
                </span>
                <div className="flex-1 min-w-0">
                  <code className="font-mono text-xs text-zinc-700 block truncate">{endpoint.path}</code>
                  {endpoint.description && (
                    <span className="text-[10px] text-zinc-400 block truncate">{endpoint.description}</span>
                  )}
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); copyPath(endpoint.path); }}
                  className="p-1.5 rounded-lg hover:bg-zinc-100 transition-colors shrink-0"
                  data-testid={`copy-endpoint-${idx}`}
                >
                  {copiedPath === endpoint.path ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3 text-zinc-300" />
                  )}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </motion.div>
  );
};


/* ═══════════════════════════════════════════════════
   MAIN PAGE
   ═══════════════════════════════════════════════════ */
const ApiExplorerPage = () => {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(null);

  useEffect(() => { fetchEndpoints(); }, []);

  const fetchEndpoints = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API}/main-sites/debug/api-endpoints`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error('Failed to fetch');
      setData(await response.json());
    } catch { toast.error('Failed to load API endpoints'); }
    finally { setLoading(false); }
  };

  const categories = data?.categories || {};
  const categoryEntries = Object.entries(categories);
  const totalEndpoints = Object.values(categories).reduce((sum, cat) => sum + cat.endpoints.length, 0);
  const selectedData = selectedCategory ? categories[selectedCategory] : null;

  if (loading) {
    return (
      <div className="h-screen bg-[#F0F0F2] flex items-center justify-center">
        <div className="flex items-center gap-3 text-zinc-400">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span>Loading API endpoints...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden clara-canvas-bg lg:pl-[104px]" style={{ height: '100dvh' }} data-testid="api-explorer-page">
      <NetworkHeader activePage="explorer" />

      {/* Canvas area */}
      <div className="relative flex-1 overflow-hidden">

        <div className="absolute inset-0 z-10 flex flex-col p-4 sm:p-6 max-w-[1240px] mx-auto w-full">

        <div className="flex items-start gap-3 flex-shrink-0 px-1 pt-2" data-testid="panel-endpoint-header">
          <button onClick={() => navigate('/network')} className="mt-1.5 w-9 h-9 rounded-full bg-white clara-soft flex items-center justify-center text-zinc-500 hover:text-zinc-900 transition-colors" data-testid="endpoint-back-btn" aria-label="Back">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <PageHeader
            className="flex-1 !mb-2"
            title="API Explorer"
            subtitle={`Every endpoint Clara offers, ready to try · ${totalEndpoints} in ${categoryEntries.length} groups`}
            actions={<HeaderButton onClick={fetchEndpoints} data-testid="refresh-endpoints-btn">Refresh</HeaderButton>}
          />
        </div>

        {/* ── Center: Card area ── */}
        <div className="flex-1 flex justify-center relative overflow-y-auto overflow-x-hidden">
          <div className={`w-full grid gap-3 sm:grid-cols-2 xl:grid-cols-3 clara-stagger py-4 content-start transition-all duration-300 ${selectedCategory ? 'mr-[500px]' : ''}`}>
              {categoryEntries.map(([catName, catData], i) => (
                <CategoryCard
                  key={catName}
                  category={catName}
                  data={catData}
                  index={i}
                  color={CATEGORY_COLORS[i % CATEGORY_COLORS.length]}
                  isSelected={selectedCategory === catName}
                  onClick={() => setSelectedCategory(!(selectedCategory === catName) && catName)}
                />
              ))}
          </div>

          {/* Detail panel */}
          <AnimatePresence>
            {selectedCategory && selectedData && (
              <EndpointDetailPanel
                category={selectedCategory}
                data={selectedData}
                color={CATEGORY_COLORS[categoryEntries.findIndex(([k]) => k === selectedCategory) % CATEGORY_COLORS.length]}
                onClose={() => setSelectedCategory(null)}
              />
            )}
          </AnimatePresence>
        </div>

        </div>
      </div>
    </div>
  );
};

export default ApiExplorerPage;
