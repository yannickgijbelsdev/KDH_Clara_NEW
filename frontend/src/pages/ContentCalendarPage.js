/* eslint-disable */
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameMonth,
  isSameDay,
  addMonths,
  subMonths,
  startOfWeek,
  endOfWeek,
  isToday,
  parseISO,
} from 'date-fns';
import {
  ChevronLeft,
  ChevronRight,
  List,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { toast } from 'sonner';
import { PageHeader, HeaderButton, PageTabs } from '../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Try to derive a station code from a free-text site name. Used as a
// best-effort heuristic before we have the dynamic RDS station list.
const inferStationCode = (siteName, stations) => {
  if (!siteName) return null;
  const lower = siteName.toLowerCase().trim();
  // Exact code/name match wins
  for (const s of stations) {
    if (s.code === lower || s.name.toLowerCase() === lower) return s.code;
  }
  // Then a contains match — "Mijn FM Yzer" still maps to mfy
  for (const s of stations) {
    const code = s.code.toLowerCase();
    if (lower === code || lower.includes(code) || code.includes(lower)) return s.code;
  }
  return null;
};

const stationBadge = (stationCode, stations) => {
  if (!stationCode) return null;
  if (stationCode === 'both') {
    return (
      <span
        className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-violet-500/20 text-violet-400 border-violet-500/30 leading-none"
        data-testid="station-badge-both"
      >
        BOTH
      </span>
    );
  }
  const station = stations.find((s) => s.code === stationCode);
  // Each station has an explicit color in RDS settings — use it as the
  // pill background. Falls back to a neutral zinc tint if missing.
  const color = station?.color || '#71717a';
  const label = (station?.code || stationCode).toUpperCase();
  return (
    <span
      data-testid={`station-badge-${stationCode}`}
      className="text-[9px] font-bold px-1.5 py-0.5 rounded border leading-none"
      style={{
        backgroundColor: `${color}22`, // ~13% alpha hex tail
        color: color,
        borderColor: `${color}55`,
      }}
    >
      {label}
    </span>
  );
};

const statusColors = {
  published: 'bg-green-500',
  scheduled: 'bg-[#7380b6]',
  draft: 'bg-zinc-500',
};

const statusLabels = {
  published: 'Published',
  scheduled: 'Scheduled',
  draft: 'Draft',
};

const getFeaturedImageUrl = (featuredImage) => {
  if (!featuredImage) return null;
  if (featuredImage.s3_url) return featuredImage.s3_url;
  if (featuredImage.url) return featuredImage.url;
  return featuredImage.file_storage_key ? `${API}/uploads/featured_images/${featuredImage.file_storage_key}` : null;
};

const getBestFeaturedImage = (item) => {
  if (item.featured_image) return getFeaturedImageUrl(item.featured_image);
  if (item.publish_statuses?.length > 0) {
    for (const ps of item.publish_statuses) {
      if (ps.featured_image) return getFeaturedImageUrl(ps.featured_image);
    }
  }
  if (item.external_featured_image) return item.external_featured_image;
  return null;
};

const ContentCalendarPage = () => {
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [contentItems, setContentItems] = useState([]);
  const [stations, setStations] = useState([]); // RDS stations for the active main site
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState(null);
  const navigate = useNavigate();
  const { mainSiteSlug } = useParams();

  const navTo = (path) => mainSiteSlug ? `/${mainSiteSlug}${path}` : path;

  useEffect(() => {
    fetchContent();
    fetchStations();
    const handleFocus = () => fetchContent();
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainSiteSlug]);

  const fetchContent = async () => {
    try {
      const response = await axios.get(`${API}/content`);
      setContentItems(response.data);
    } catch (error) {
      toast.error('Failed to load content');
    } finally {
      setLoading(false);
    }
  };

  // Fetch the RDS stations the user has configured for THIS main site.
  // We use the slug variant so the page doesn't need to know the main_site_id
  // — the axios interceptor sets X-Main-Site-ID anyway, but the public slug
  // route works even without it.
  const fetchStations = async () => {
    if (!mainSiteSlug) {
      setStations([]);
      return;
    }
    try {
      const r = await axios.get(`${API}/rds-stations/by-slug/${mainSiteSlug}`);
      setStations(r.data?.stations || []);
    } catch (e) {
      // Custom main sites without RDS — just hide the station legend.
      setStations([]);
    }
  };

  // Build calendar entries from content items
  const calendarEntries = useMemo(() => {
    const entries = [];

    contentItems.forEach(item => {
      // Determine station for the whole content item (based on all publish targets)
      const allStations = new Set();
      (item.publish_statuses || []).forEach(ps => {
        const st = inferStationCode(ps.wordpress_site_name, stations);
        if (st) allStations.add(st);
      });
      const itemStation = allStations.size > 1 ? 'both'
        : allStations.size === 1 ? [...allStations][0]
        : inferStationCode(item.source, stations) || null;

      if (item.publish_statuses?.length > 0) {
        item.publish_statuses.forEach(ps => {
          const isPublished = ps.sync_status === 'synced' || ps.wp_status === 'publish';
          const isScheduled = ps.sync_status === 'scheduled' || ps.wp_status === 'future';

          if (isPublished || isScheduled) {
            // Determine the date to display
            const dateStr = isScheduled
              ? (ps.wp_scheduled_date || ps.last_synced_at || ps.created_at)
              : (ps.last_synced_at || ps.created_at);

            if (!dateStr) return;

            let parsedDate;
            try { parsedDate = parseISO(dateStr); } catch { return; }

            entries.push({
              id: `${item.id}-${ps.wordpress_site_id || ps.id}`,
              contentId: item.id,
              title: item.title,
              date: format(parsedDate, 'yyyy-MM-dd'),
              time: format(parsedDate, 'HH:mm'),
              status: isScheduled ? 'scheduled' : 'published',
              siteName: ps.wordpress_site_name || 'WordPress',
              siteId: ps.wordpress_site_id,
              station: inferStationCode(ps.wordpress_site_name, stations) || itemStation,
              wpUrl: ps.wp_permalink,
              imageUrl: getBestFeaturedImage(item),
              excerpt: item.excerpt || '',
              category: item.category_name || item.category?.name || '',
              item,
            });
          }
        });
      }

      // Items with original_date from WP import but no publish_statuses yet
      if (item.original_date && (!item.publish_statuses || item.publish_statuses.length === 0)) {
        let parsedDate;
        try { parsedDate = parseISO(item.original_date); } catch { return; }

        entries.push({
          id: `${item.id}-imported`,
          contentId: item.id,
          title: item.title,
          date: format(parsedDate, 'yyyy-MM-dd'),
          time: format(parsedDate, 'HH:mm'),
          status: 'published',
          siteName: item.source || 'WordPress',
          siteId: null,
          station: inferStationCode(item.source, stations) || itemStation,
          wpUrl: item.source_url,
          imageUrl: getBestFeaturedImage(item),
          excerpt: item.excerpt || '',
          category: item.category_name || '',
          item,
        });
      }

      // Draft/pending items — show on their updated_at or created_at date
      // so the calendar is never empty and editors can see what's in progress.
      if (
        (!item.publish_statuses || item.publish_statuses.length === 0) &&
        !item.original_date &&
        (item.updated_at || item.created_at)
      ) {
        const dateStr = item.updated_at || item.created_at;
        let parsedDate;
        try { parsedDate = parseISO(dateStr); } catch { return; }

        entries.push({
          id: `${item.id}-draft`,
          contentId: item.id,
          title: item.title,
          date: format(parsedDate, 'yyyy-MM-dd'),
          time: format(parsedDate, 'HH:mm'),
          status: item.status === 'ready' ? 'ready' : 'draft',
          siteName: item.source || '—',
          siteId: null,
          station: itemStation,
          wpUrl: null,
          imageUrl: getBestFeaturedImage(item),
          excerpt: item.excerpt || '',
          category: item.category_name || item.category?.name || '',
          item,
        });
      }
    });

    return entries;
  }, [contentItems, stations]);

  // Auto-jump to the most recent month that has entries, so the calendar is
  // never empty when the user lands on it.
  useEffect(() => {
    if (!calendarEntries.length) return;
    const latest = calendarEntries
      .map((e) => e.date)
      .sort()
      .reverse()[0];
    if (!latest) return;
    try {
      const d = parseISO(latest);
      // Only jump if the current month has zero entries — don't fight manual nav.
      const currentMonthHasEntries = calendarEntries.some((e) => {
        const ed = parseISO(e.date);
        return ed.getMonth() === currentMonth.getMonth() && ed.getFullYear() === currentMonth.getFullYear();
      });
      if (!currentMonthHasEntries) {
        setCurrentMonth(d);
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendarEntries.length]);

  // Calendar days grid
  const calendarDays = useMemo(() => {
    const monthStart = startOfMonth(currentMonth);
    const monthEnd = endOfMonth(currentMonth);
    const calendarStart = startOfWeek(monthStart, { weekStartsOn: 1 });
    const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
    return eachDayOfInterval({ start: calendarStart, end: calendarEnd });
  }, [currentMonth]);

  // Group entries by date
  const entriesByDate = useMemo(() => {
    const grouped = {};
    calendarEntries.forEach(entry => {
      if (!grouped[entry.date]) grouped[entry.date] = [];
      grouped[entry.date].push(entry);
    });
    // Sort by time within each day
    Object.values(grouped).forEach(dayEntries => {
      dayEntries.sort((a, b) => a.time.localeCompare(b.time));
    });
    return grouped;
  }, [calendarEntries]);

  const getEntriesForDate = (date) => {
    return entriesByDate[format(date, 'yyyy-MM-dd')] || [];
  };

  const selectedDateEntries = selectedDate ? getEntriesForDate(selectedDate) : [];
  const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  return (
    <div data-testid="content-calendar-page" className="flex flex-col lg:flex-row gap-6 lg:gap-8">
      {/* Calendar Grid */}
      <div className="flex-1 min-w-0">
        <PageHeader
          title="Content library"
          subtitle="Published and scheduled articles"
          tabs={[{ id: 'list', label: 'List', icon: List }, { id: 'calendar', label: 'Calendar' }]}
          tab="calendar"
          onTab={(id) => id === 'list' && navigate(navTo('/content'))}
        />

        <div className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-6">
          {/* Calendar Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4 sm:mb-6">
            <div className="flex items-center gap-2 sm:gap-4">
              <h2 className="text-lg sm:text-xl font-bold text-zinc-900">
                {format(currentMonth, 'MMMM yyyy')}
              </h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setCurrentMonth(new Date()); setSelectedDate(new Date()); }}
                className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              >
                Today
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                data-testid="prev-month-btn"
                onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}
                className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                data-testid="next-month-btn"
                onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}
                className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Week Day Headers */}
          <div className="grid grid-cols-7 mb-2">
            {weekDays.map((day) => (
              <div key={day} className="text-center text-xs font-medium text-zinc-500 py-2">
                {day}
              </div>
            ))}
          </div>

          {/* Calendar Grid */}
          {loading ? (
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: 35 }).map((_, i) => (
                <div key={i} className="aspect-square bg-zinc-100/70 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-1">
              {calendarDays.map((day, index) => {
                const dayEntries = getEntriesForDate(day);
                const isCurrentMonth = isSameMonth(day, currentMonth);
                const isSelected = selectedDate && isSameDay(day, selectedDate);
                const dayIsToday = isToday(day);
                const publishedCount = dayEntries.filter(e => e.status === 'published').length;
                const scheduledCount = dayEntries.filter(e => e.status === 'scheduled').length;

                return (
                  <button
                    key={index}
                    data-testid={`calendar-day-${format(day, 'yyyy-MM-dd')}`}
                    onClick={() => setSelectedDate(day)}
                    className={`
                      aspect-square p-1 rounded-lg transition-all duration-200 relative
                      ${isCurrentMonth ? 'bg-zinc-100' : 'bg-zinc-50'}
                      ${isSelected ? 'ring-2 ring-[#7380b6] bg-[#7380b6]/10' : ''}
                      ${dayIsToday && !isSelected ? 'ring-2 ring-violet-500' : ''}
                      hover:bg-zinc-200
                    `}
                  >
                    <span className={`
                      text-sm font-mono block mb-1
                      ${isCurrentMonth ? 'text-zinc-600' : 'text-zinc-600'}
                      ${dayIsToday ? 'text-violet-400 font-bold' : ''}
                      ${isSelected ? 'text-[#7380b6]' : ''}
                    `}>
                      {format(day, 'd')}
                    </span>

                    {dayEntries.length > 0 && (
                      <div className="flex flex-wrap gap-0.5 justify-center">
                        {dayEntries.slice(0, 4).map((entry) => {
                          // Pick the station-specific colour first, fall back
                          // to status colour if the entry isn't bound to one.
                          let stColor = statusColors[entry.status];
                          let inlineStyle;
                          if (entry.station === 'both') {
                            stColor = 'bg-violet-400';
                          } else if (entry.station) {
                            const cfg = stations.find((s) => s.code === entry.station);
                            if (cfg?.color) {
                              stColor = '';
                              inlineStyle = { backgroundColor: cfg.color };
                            }
                          }
                          return (
                            <div
                              key={entry.id}
                              className={`w-1.5 h-1.5 rounded-full ${stColor}`}
                              style={inlineStyle}
                              title={`${entry.title} (${entry.siteName}${entry.station ? ` - ${entry.station.toUpperCase()}` : ''})`}
                            />
                          );
                        })}
                        {dayEntries.length > 4 && (
                          <span className="text-[10px] text-zinc-500">+{dayEntries.length - 4}</span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-6 mt-4 sm:mt-6 pt-4 border-t border-zinc-200">
            <span className="text-xs text-zinc-500">Status:</span>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-green-500" />
              <span className="text-xs text-zinc-400">Published</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-[#7380b6]" />
              <span className="text-xs text-zinc-400">Scheduled</span>
            </div>
            {stations.length > 0 && (
              <>
                <span className="text-xs text-zinc-600 mx-1">|</span>
                <span className="text-xs text-zinc-500">Station:</span>
                {stations.map((s) => (
                  <div key={s.id || s.code} className="flex items-center gap-2" data-testid={`station-legend-${s.code}`}>
                    <div
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: s.color || '#71717a' }}
                    />
                    <span className="text-xs text-zinc-400">{s.code.toUpperCase()}</span>
                  </div>
                ))}
                {stations.length > 1 && (
                  <div className="flex items-center gap-2" data-testid="station-legend-both">
                    <div className="w-2 h-2 rounded-full bg-violet-400" />
                    <span className="text-xs text-zinc-400">Both</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Sidebar - Selected Date Details */}
      <div className="w-full lg:w-80 lg:shrink-0">
        <div className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-6 lg:sticky lg:top-8">
          <div className="flex items-center gap-3 mb-4">
            <div>
              <h3 className="text-lg font-semibold text-zinc-900">
                {selectedDate ? format(selectedDate, 'EEEE') : 'Select a date'}
              </h3>
              <p className="text-sm text-zinc-500">
                {selectedDate ? format(selectedDate, 'MMMM d, yyyy') : 'Click on a day to see articles'}
              </p>
            </div>
          </div>

          {selectedDate && (
            <div className="border-t border-zinc-200 pt-4">
              {selectedDateEntries.length === 0 ? (
                <div className="text-center py-8">
                  <p className="text-zinc-500">No articles on this day</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-zinc-500 mb-3">
                    {selectedDateEntries.length} article{selectedDateEntries.length !== 1 ? 's' : ''}
                  </p>
                  {selectedDateEntries.map((entry) => (
                    <button
                      key={entry.id}
                      data-testid={`sidebar-content-${entry.id}`}
                      onClick={() => navigate(navTo(`/content/${entry.contentId}`))}
                      className="w-full text-left p-3 bg-zinc-50 rounded-lg hover:bg-zinc-200 transition-colors group"
                    >
                      <div className="flex gap-3">
                        {/* Featured Image */}
                        {entry.imageUrl && (
                          <div className="w-12 h-12 rounded-lg overflow-hidden flex-shrink-0 bg-zinc-200">
                            <img
                              src={entry.imageUrl}
                              alt=""
                              className="w-full h-full object-cover"
                              onError={(e) => e.target.style.display = 'none'}
                            />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between mb-1">
                            <div className="flex items-center gap-1.5">
                              <h4 className="text-zinc-900 font-medium group-hover:text-[#7380b6] transition-colors line-clamp-1 text-sm">
                                {entry.title}
                              </h4>
                              {stationBadge(entry.station, stations)}
                            </div>
                            <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${statusColors[entry.status]}`} />
                          </div>
                          <div className="flex items-center gap-1 text-zinc-500 text-xs">
                            <span>{entry.time}</span>
                            <span className="mx-1 text-zinc-700">|</span>
                            <span className="truncate">{entry.siteName}</span>
                          </div>
                          {entry.category && (
                            <span className="inline-block text-[10px] text-violet-400 bg-violet-500/10 px-1.5 py-0.5 rounded mt-1">
                              {entry.category}
                            </span>
                          )}
                          {entry.excerpt && (
                            <p className="text-zinc-500 text-xs mt-1 line-clamp-2">
                              {entry.excerpt.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()}
                            </p>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ContentCalendarPage;
