/* eslint-disable */
import { useState, useEffect, useMemo } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import PresenterComposite from '../components/PresenterComposite';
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
  parseISO,
  isValid,
  isToday,
} from 'date-fns';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/button';
import { toast } from 'sonner';
import CreateShowDialog from '../components/CreateShowDialog';
import { PageHeader, HeaderButton } from '../components/shell/PageHeader';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const statusColors = {
  draft: 'bg-zinc-500',
  scheduled: 'bg-violet-500',
  completed: 'bg-green-500',
};

const statusLabels = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  completed: 'Completed',
};

// A day cell on a wide screen has room for this many lines
const MAX_LINES = 5;

const parseParam = (value) => {
  const date = value ? parseISO(value) : null;
  return date && isValid(date) ? date : null;
};

const CalendarPage = () => {
  // Month and day live in the address, so coming back from a show (or a
  // reload) lands on the same spot in the schedule.
  const [searchParams, setSearchParams] = useSearchParams();
  const [currentMonth, setCurrentMonth] = useState(() => parseParam(searchParams.get('month')) || new Date());
  const [selectedDate, setSelectedDate] = useState(() => parseParam(searchParams.get('day')));
  const viewQuery = `month=${format(currentMonth, 'yyyy-MM')}${selectedDate ? `&day=${format(selectedDate, 'yyyy-MM-dd')}` : ''}`;
  useEffect(() => {
    setSearchParams(viewQuery, { replace: true });
  }, [viewQuery]);
  const [shows, setShows] = useState([]);
  const [stations, setStations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { mainSiteSlug } = useParams();
  
  // Helper for context-aware navigation - uses URL param directly
  const navTo = (path) => mainSiteSlug ? `/${mainSiteSlug}${path}` : path;

  // The show page uses `from` to bring the user back here
  const openShow = (id) => navigate(navTo(`/shows/${id}`), {
    state: { from: `${location.pathname}?${viewQuery}` },
  });

  // Dynamic station lookup: station code → { label, color, bgCls, textCls }
  const stationLookup = useMemo(() => {
    const map = {};
    (stations || []).forEach((s) => {
      const code = (s.code || s.name || '').toLowerCase();
      if (!code) return;
      map[code] = {
        label: (s.name || code).toUpperCase(),
        color: s.color || '#7380b6',
      };
    });
    return map;
  }, [stations]);

  // Dot colour: the station when there is one, otherwise the status
  const getMarker = (show) => {
    const code = (show.rds_station || '').toLowerCase();
    const cfg = stationLookup[code];
    if (cfg) return { className: '', style: { backgroundColor: cfg.color } };
    if (code === 'both') return { className: 'bg-violet-400' };
    if (!code || code === 'none') return { className: statusColors[show.status] || 'bg-zinc-400' };
    return { className: 'bg-zinc-400' };
  };

  const renderStationBadge = (station) => {
    if (!station || station === 'none') return null;
    const code = station.toLowerCase();
    const cfg = stationLookup[code];
    if (cfg) {
      return (
        <span
          className="text-[9px] font-bold px-1.5 py-0.5 rounded border leading-none"
          style={{
            backgroundColor: `${cfg.color}22`,
            color: cfg.color,
            borderColor: `${cfg.color}55`,
          }}
        >
          {cfg.label}
        </span>
      );
    }
    if (code === 'both') {
      return (
        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border leading-none bg-violet-500/20 text-violet-500 border-violet-500/30">
          BOTH
        </span>
      );
    }
    return (
      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border leading-none bg-zinc-500/20 text-zinc-500 border-zinc-500/30">
        {code.toUpperCase()}
      </span>
    );
  };

  // Fetch shows on mount and when window regains focus
  useEffect(() => {
    fetchShows();
    fetchStations();
    
    // Refetch when window regains focus (user returns to page)
    const handleFocus = () => {
      fetchShows();
    };
    
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainSiteSlug]);

  const fetchShows = async () => {
    try {
      const response = await axios.get(`${API}/shows`);
      setShows(response.data);
    } catch (error) {
      toast.error('Failed to load shows');
    } finally {
      setLoading(false);
    }
  };

  const fetchStations = async () => {
    if (!mainSiteSlug) {
      setStations([]);
      return;
    }
    try {
      const r = await axios.get(`${API}/rds-stations/by-slug/${mainSiteSlug}`);
      setStations(r.data?.stations || []);
    } catch (e) {
      // Non-RDS site types won't have stations — just hide the legend.
      setStations([]);
    }
  };

  // Get all days for the calendar grid (including days from prev/next months)
  const calendarDays = useMemo(() => {
    const monthStart = startOfMonth(currentMonth);
    const monthEnd = endOfMonth(currentMonth);
    const calendarStart = startOfWeek(monthStart, { weekStartsOn: 1 }); // Monday start
    const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
    
    return eachDayOfInterval({ start: calendarStart, end: calendarEnd });
  }, [currentMonth]);

  // Group shows by date
  const showsByDate = useMemo(() => {
    const grouped = {};
    shows.forEach((show) => {
      const dateKey = show.date;
      if (!grouped[dateKey]) {
        grouped[dateKey] = [];
      }
      grouped[dateKey].push(show);
    });
    // Sort shows within each day by start time
    Object.keys(grouped).forEach((date) => {
      grouped[date].sort((a, b) => a.start_time.localeCompare(b.start_time));
    });
    return grouped;
  }, [shows]);

  const getShowsForDate = (date) => {
    const dateKey = format(date, 'yyyy-MM-dd');
    return showsByDate[dateKey] || [];
  };

  const handlePrevMonth = () => {
    setCurrentMonth((month) => subMonths(month, 1));
  };

  const handleNextMonth = () => {
    setCurrentMonth((month) => addMonths(month, 1));
  };

  const handleToday = () => {
    setCurrentMonth(new Date());
    setSelectedDate(new Date());
  };

  const handleDateClick = (date) => {
    setSelectedDate(date);
  };

  const handleShowCreated = (newShow) => {
    // Refresh all shows to include any recurring occurrences
    fetchShows();
    setIsCreateOpen(false);
  };

  const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const selectedDateShows = selectedDate ? getShowsForDate(selectedDate) : [];

  return (
    <div data-testid="calendar-page" className="flex flex-col lg:flex-row gap-6 lg:gap-8">
      {/* Calendar Grid */}
      <div className="flex-1 min-w-0">
        <PageHeader
          title="Schedule"
          subtitle="When every show is on air, week by week"
          actions={<HeaderButton primary icon={Plus} onClick={() => setIsCreateOpen(true)} data-testid="create-show-calendar-btn">New show</HeaderButton>}
        />

        {/* Calendar Header */}
        <div className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4 sm:mb-6">
            <div className="flex items-center gap-2 sm:gap-4">
              <h2 className="text-lg sm:text-xl font-bold text-zinc-900">
                {format(currentMonth, 'MMMM yyyy')}
              </h2>
              <Button
                variant="outline"
                size="sm"
                onClick={handleToday}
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
                onClick={handlePrevMonth}
                className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                data-testid="next-month-btn"
                onClick={handleNextMonth}
                className="bg-transparent border-zinc-300 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Week Day Headers */}
          <div className="grid grid-cols-7 mb-2">
            {weekDays.map((day) => (
              <div
                key={day}
                className="text-center text-xs font-medium text-zinc-500 py-2"
              >
                {day}
              </div>
            ))}
          </div>

          {/* Calendar Grid */}
          {loading ? (
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: 35 }).map((_, i) => (
                <div
                  key={i}
                  className="aspect-square sm:aspect-auto sm:h-20 xl:h-[154px] bg-zinc-100/70 rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-1">
              {calendarDays.map((day, index) => {
                const dayShows = getShowsForDate(day);
                const visibleShows = dayShows.length > MAX_LINES ? dayShows.slice(0, MAX_LINES - 1) : dayShows;
                const isCurrentMonth = isSameMonth(day, currentMonth);
                const isSelected = selectedDate && isSameDay(day, selectedDate);
                const dayIsToday = isToday(day);

                return (
                  <div
                    key={index}
                    className={`
                      aspect-square sm:aspect-auto sm:h-20 xl:h-[154px] min-w-0 p-1 xl:p-2 rounded-lg transition-colors duration-200 relative
                      flex flex-col items-center justify-center xl:items-stretch xl:justify-start
                      ${isCurrentMonth ? 'bg-zinc-100' : 'bg-zinc-50'}
                      ${isSelected ? 'ring-2 ring-[#7380b6] bg-[#7380b6]/10' : ''}
                      ${dayIsToday && !isSelected ? 'ring-2 ring-violet-500' : ''}
                      hover:bg-zinc-200
                    `}
                  >
                    {/* The whole cell selects the day; shows sit on top of it */}
                    <button
                      type="button"
                      data-testid={`calendar-day-${format(day, 'yyyy-MM-dd')}`}
                      aria-label={`${format(day, 'EEEE d MMMM')}, ${dayShows.length} show${dayShows.length !== 1 ? 's' : ''}`}
                      aria-pressed={!!isSelected}
                      onClick={() => handleDateClick(day)}
                      className="absolute inset-0 rounded-lg"
                    />
                    <span
                      className={`
                        text-sm xl:text-xs font-mono block mb-1 xl:px-1 relative pointer-events-none
                        ${isCurrentMonth ? 'text-zinc-600' : 'text-zinc-400'}
                        ${dayIsToday ? 'text-violet-400 font-bold' : ''}
                        ${isSelected ? 'text-[#7380b6]' : ''}
                      `}
                    >
                      {format(day, 'd')}
                    </span>

                    {/* Small screens: dots */}
                    {dayShows.length > 0 && (
                      <div className="flex flex-wrap gap-0.5 justify-center relative pointer-events-none xl:hidden">
                        {dayShows.slice(0, 3).map((show) => {
                          const marker = getMarker(show);
                          return (
                            <div
                              key={show.id}
                              className={`w-1.5 h-1.5 rounded-full ${marker.className}`}
                              style={marker.style}
                            />
                          );
                        })}
                        {dayShows.length > 3 && (
                          <span className="text-[10px] text-zinc-500">
                            +{dayShows.length - 3}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Wide screens: the shows themselves */}
                    {dayShows.length > 0 && (
                      <div className={`hidden xl:block relative pointer-events-none ${isCurrentMonth ? '' : 'opacity-60'}`}>
                        {visibleShows.map((show) => {
                          const marker = getMarker(show);
                          return (
                            <button
                              key={show.id}
                              type="button"
                              data-testid={`calendar-show-${show.id}`}
                              onClick={() => openShow(show.id)}
                              title={`${show.start_time} - ${show.end_time} ${show.title}`}
                              className="pointer-events-auto w-full h-[22px] px-1 flex items-center gap-1.5 rounded text-left text-xs hover:bg-zinc-300/60 transition-colors"
                            >
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${marker.className}`} style={marker.style} />
                              <span className="font-mono text-[11px] text-zinc-500 shrink-0">{show.start_time}</span>
                              <span className="truncate text-zinc-800">{show.title}</span>
                            </button>
                          );
                        })}
                        {dayShows.length > visibleShows.length && (
                          <span className="block h-[22px] leading-[22px] px-1 text-[11px] text-zinc-500">
                            +{dayShows.length - visibleShows.length} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-6 mt-4 sm:mt-6 pt-4 border-t border-zinc-200">
            <span className="text-xs text-zinc-500">Status:</span>
            {Object.entries(statusColors).map(([status, color]) => (
              <div key={status} className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full ${color}`} />
                <span className="text-xs text-zinc-400 capitalize">{statusLabels[status]}</span>
              </div>
            ))}
            {stations && stations.length > 0 && (
              <>
                <span className="text-xs text-zinc-600 mx-1">|</span>
                <span className="text-xs text-zinc-500">Station:</span>
                {stations.map((s) => {
                  const code = (s.code || s.name || '').toLowerCase();
                  const color = s.color || '#7380b6';
                  return (
                    <div key={code} className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                      <span className="text-xs text-zinc-400">{(s.name || code).toUpperCase()}</span>
                    </div>
                  );
                })}
                {stations.length > 1 && (
                  <div className="flex items-center gap-2">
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
                {selectedDate ? format(selectedDate, 'MMMM d, yyyy') : 'Click on a day to see shows'}
              </p>
            </div>
          </div>

          {selectedDate && (
            <>
              <div className="border-t border-zinc-200 pt-4">
                {selectedDateShows.length === 0 ? (
                  <div className="text-center py-8">
                    <p className="text-zinc-500 mb-4">No shows scheduled</p>
                    <Button
                      size="sm"
                      onClick={() => setIsCreateOpen(true)}
                      className="bg-[#7380b6] hover:bg-[#5f6ca3] !text-white [&_svg]:!text-white"
                    >
                      Add Show
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-zinc-500 mb-3">
                      {selectedDateShows.length} show{selectedDateShows.length !== 1 ? 's' : ''}
                    </p>
                    {selectedDateShows.map((show) => (
                      <button
                        key={show.id}
                        data-testid={`sidebar-show-${show.id}`}
                        onClick={() => openShow(show.id)}
                        className="w-full text-left p-3 bg-zinc-50 rounded-lg hover:bg-zinc-200 transition-colors group"
                      >
                        <div className="flex gap-3">
                          {/* Show image if uploaded; otherwise overlapping presenter avatars */}
                          <PresenterComposite
                            presenters={show.presenters}
                            fallbackSrc={show.image ? (show.image.s3_url || `${API}/uploads/show_title_images/${show.image.file_key}`) : null}
                            size={48}
                            overlap={0.35}
                            alt={show.title}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between mb-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <h4 className="text-zinc-900 font-medium group-hover:text-[#5f6ca3] transition-colors line-clamp-1">
                                  {show.title}
                                </h4>
                                {renderStationBadge(show.rds_station)}
                              </div>
                              <span
                                className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${statusColors[show.status]}`}
                              />
                            </div>
                            <div className="flex items-center gap-1 text-zinc-500 text-sm">
                              <span className="font-mono">
                                {show.start_time} - {show.end_time}
                              </span>
                            </div>
                            {/* Presenters */}
                            {show.presenters && show.presenters.length > 0 && (
                              <div className="flex items-center gap-1 text-violet-400 text-xs mt-1">
                                <span className="truncate">
                                  {show.presenters.map(p => p.name).join(', ')}
                                </span>
                              </div>
                            )}
                            {show.description && (
                              <p className="text-zinc-500 text-xs mt-2 line-clamp-2">
                                {show.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <CreateShowDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onShowCreated={handleShowCreated}
        defaultDate={selectedDate}
      />
    </div>
  );
};

export default CalendarPage;
