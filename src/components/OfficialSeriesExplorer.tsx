import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FolderOpen,
  Headphones,
  LayoutGrid,
  Loader2,
  Mic,
  Play,
  Search,
  Square,
  Video,
  X,
  Youtube,
} from 'lucide-react';
import type {
  LiveSiteResult,
  OfficialSeriesCategory,
  SeriesItemsResponse,
  VideoSectionCategory,
  YouTubeChannelKey,
  YouTubeChannelVideoMatch,
  YouTubeChannelVideosResponse,
  YouTubePlaylistSummary,
  YouTubePlaylistVideo,
} from '../types';
import { matchesArabicSearch, normalizeArabic } from '../utils/arabicSearch';
import { useVoiceCapture } from '../hooks/useVoiceCapture';

interface OfficialSeriesExplorerProps {
  mode: 'video' | 'fatwa';
  resolvingItemId: number | null;
  fallbackLinks: Record<number, string>;
  onPlayLiveItem: (item: LiveSiteResult, preferredMode?: 'video' | 'audio') => void;
  onPlayYouTubePlaylist: (
    playlist: YouTubePlaylistSummary,
    videos: YouTubePlaylistVideo[],
    preferredMode: 'video' | 'audio',
    startVideoId?: string
  ) => void;
  onPlayYouTubeVideo: (video: YouTubeChannelVideoMatch, mode: 'video' | 'audio') => void;
}

type ExplorerSource =
  | 'youtube-sections'
  | 'youtube-main'
  | 'youtube-fatwa'
  | 'youtube-rawae'
  | 'youtube-eladawy'
  | 'site-video'
  | 'site-fatwa';

type DisciplineTab =
  | 'all'
  | 'tafsir'
  | 'hadith'
  | 'fiqh'
  | 'aqidah'
  | 'programs';

const VIDEO_SECTIONS_ORDER: VideoSectionCategory[] = [
  'التفسير والقرآن',
  'الحديث والصحيحين',
  'فقه العبادات والمعاملات',
  'الفتاوى والأحوال الشخصية',
  'العقيدة والسيرة والآداب',
  'التلاوات والمقاطع المختارة',
];

const CHANNEL_URLS: Record<Exclude<YouTubeChannelKey, 'all'>, { handle: string; label: string; url: string }> = {
  main: {
    handle: '@mostafaaladwy',
    label: 'القناة الرئيسية (@mostafaaladwy)',
    url: 'https://www.youtube.com/@mostafaaladwy/featured',
  },
  fatwa: {
    handle: '@ftawamostafaaladwy',
    label: 'قناة الفتاوى (@ftawamostafaaladwy)',
    url: 'https://www.youtube.com/@ftawamostafaaladwy/featured',
  },
  rawae: {
    handle: '@روائع-الشيخ.مصطفي.العدوي1',
    label: 'روائع الشيخ مصطفى العدوي',
    url: 'https://www.youtube.com/@%D8%B1%D9%88%D8%A7%D8%A6%D8%B9-%D8%A7%D9%84%D8%B4%D9%8A%D8%AE.%D9%85%D8%B5%D8%B7%D9%81%D9%8A.%D8%A7%D9%84%D8%B9%D8%AF%D9%88%D9%8A1/featured',
  },
  eladawy: {
    handle: '@Mostafa_ElAdawy',
    label: 'فتاوى إسلامية وتلاوات (@Mostafa_ElAdawy)',
    url: 'https://www.youtube.com/@Mostafa_ElAdawy/featured',
  },
};

const DISCIPLINE_TABS: Array<{ id: DisciplineTab; label: string; keywords: string[] }> = [
  { id: 'all', label: 'جميع السلاسل', keywords: [] },
  {
    id: 'tafsir',
    label: 'سلاسل التفسير والقرآن',
    keywords: [
      'تفسير',
      'قران',
      'قرآن',
      'سوره',
      'سورة',
      'ايات',
      'آيات',
      'اصول التفسير',
      'التنزيل',
    ],
  },
  {
    id: 'hadith',
    label: 'الحديث والصحيحين',
    keywords: [
      'بخاري',
      'مسلم',
      'حديث',
      'رياض الصالحين',
      'ابحاث',
      'موقوف',
      'شمائل',
      'السنه',
      'سنة',
    ],
  },
  {
    id: 'fiqh',
    label: 'الفقه والأحكام',
    keywords: [
      'فقه',
      'صلاه',
      'صلاة',
      'زكاه',
      'زكاة',
      'صيام',
      'حج',
      'عمره',
      'عمرة',
      'طلاق',
      'نكاح',
      'اضاح',
      'اقناع',
      'بدايه المجتهد',
      'معاملات',
      'بيوع',
      'ماليات',
      'مواريث',
      'جنائز',
      'طهاره',
      'طهارة',
      'ايمان',
      'أيمان',
      'نذور',
      'حدود',
      'مراه',
      'مرأة',
      'نساء',
      'امامه',
      'إمامة',
    ],
  },
  {
    id: 'aqidah',
    label: 'العقيدة والسيرة والآداب',
    keywords: [
      'عقيده',
      'عقيدة',
      'اسماء',
      'صفات',
      'سيره',
      'سيرة',
      'قصص',
      'امهات المؤمنين',
      'صحابه',
      'رقاق',
      'رقائق',
      'زهد',
      'اداب',
      'آداب',
      'اخلاق',
      'أخلاق',
      'دعاء',
      'ادعيه',
      'أدعية',
      'اذكار',
      'توحيد',
      'فتن',
      'جهاد',
    ],
  },
  {
    id: 'programs',
    label: 'الفتاوى والبرامج المرئية',
    keywords: [
      'فتاو',
      'الو العلم',
      'الرحمه',
      'الخليجيه',
      'صفا',
      'بودكاست',
      'سؤال وجواب',
      'لقاء',
      'تناصح',
      'متنوعه',
      'متنوعة',
    ],
  },
];

export function OfficialSeriesExplorer({
  mode,
  resolvingItemId,
  fallbackLinks,
  onPlayLiveItem,
  onPlayYouTubePlaylist,
  onPlayYouTubeVideo,
}: OfficialSeriesExplorerProps) {
  const [isOpen, setIsOpen] = useState(true);
  const [sourceTab, setSourceTab] = useState<ExplorerSource>(
    mode === 'video' ? 'youtube-sections' : 'site-fatwa'
  );

  // Official site series cache
  const [seriesByKind, setSeriesByKind] = useState<
    Partial<Record<'video' | 'fatwa', OfficialSeriesCategory[]>>
  >({});
  const [isLoadingSeries, setIsLoadingSeries] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);

  // All 4 YouTube channels playlists cache
  const [ytPlaylists, setYtPlaylists] = useState<YouTubePlaylistSummary[] | null>(null);
  const [ytCounts, setYtCounts] = useState<{
    main: number;
    fatwa: number;
    rawae: number;
    eladawy: number;
    total: number;
  }>({
    main: 276,
    fatwa: 45,
    rawae: 6,
    eladawy: 1,
    total: 328,
  });
  const [isLoadingYtPlaylists, setIsLoadingYtPlaylists] = useState(false);
  const [ytPlaylistsError, setYtPlaylistsError] = useState<string | null>(null);

  // All 4 YouTube channels distributed videos cache
  const [channelVideosData, setChannelVideosData] =
    useState<YouTubeChannelVideosResponse | null>(null);
  const [isLoadingChannelVideos, setIsLoadingChannelVideos] = useState(false);
  const [channelVideosError, setChannelVideosError] = useState<string | null>(null);
  const [selectedVideoSection, setSelectedVideoSection] = useState<
    'الكل' | VideoSectionCategory
  >('الكل');
  const [sectionChannelFilter, setSectionChannelFilter] =
    useState<YouTubeChannelKey>('all');

  // Filters & Live search inside YouTube channels' videos
  const [seriesSearch, setSeriesSearch] = useState('');
  const [disciplineTab, setDisciplineTab] = useState<DisciplineTab>('all');
  const [ytVideoResults, setYtVideoResults] = useState<YouTubeChannelVideoMatch[]>([]);
  const [isSearchingYtVideos, setIsSearchingYtVideos] = useState(false);
  const [ytVideoSearchError, setYtVideoSearchError] = useState<string | null>(null);
  const [hasSearchedYtVideos, setHasSearchedYtVideos] = useState(false);

  // Selected official site series items
  const [selectedSeries, setSelectedSeries] = useState<OfficialSeriesCategory | null>(null);
  const [seriesItems, setSeriesItems] = useState<LiveSiteResult[]>([]);
  const [itemsPage, setItemsPage] = useState(1);
  const [itemsTotal, setItemsTotal] = useState(0);
  const [itemsTotalPages, setItemsTotalPages] = useState(1);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);

  // Selected YouTube playlist items
  const [selectedYtPlaylist, setSelectedYtPlaylist] =
    useState<YouTubePlaylistSummary | null>(null);
  const [ytVideos, setYtVideos] = useState<YouTubePlaylistVideo[]>([]);
  const [isLoadingYtVideos, setIsLoadingYtVideos] = useState(false);
  const [ytVideosError, setYtVideosError] = useState<string | null>(null);

  const explorerVoice = useVoiceCapture((spoken) => {
    setSeriesSearch(spoken);
    if (isYoutubeAnyTab) {
      void searchInsideYouTubeChannelVideos(spoken);
    }
  });

  useEffect(() => {
    setSourceTab(mode === 'video' ? 'youtube-sections' : 'site-fatwa');
  }, [mode]);

  useEffect(() => {
    setSelectedSeries(null);
    setSelectedYtPlaylist(null);
    setSeriesItems([]);
    setYtVideos([]);
    setSeriesSearch('');
    setDisciplineTab('all');
    setYtVideoResults([]);
    setHasSearchedYtVideos(false);
    setYtVideoSearchError(null);
  }, [sourceTab]);

  const isYoutubePlaylistTab =
    sourceTab === 'youtube-main' ||
    sourceTab === 'youtube-fatwa' ||
    sourceTab === 'youtube-rawae' ||
    sourceTab === 'youtube-eladawy';

  const isYoutubeAnyTab = sourceTab === 'youtube-sections' || isYoutubePlaylistTab;

  useEffect(() => {
    if (!isOpen) return;

    if (isYoutubeAnyTab) {
      if (ytPlaylists === null && !isLoadingYtPlaylists) {
        void loadYouTubePlaylists();
      }
      if (channelVideosData === null && !isLoadingChannelVideos) {
        void loadYouTubeChannelVideos();
      }
    } else if (sourceTab === 'site-video' && !seriesByKind.video && !isLoadingSeries) {
      void loadSeriesList('video');
    } else if (sourceTab === 'site-fatwa' && !seriesByKind.fatwa && !isLoadingSeries) {
      void loadSeriesList('fatwa');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, sourceTab]);

  async function loadYouTubePlaylists() {
    setIsLoadingYtPlaylists(true);
    setYtPlaylistsError(null);
    try {
      const res = await fetch('/api/archive/youtube-playlists?channel=all');
      const data = (await res.json()) as {
        counts?: {
          main: number;
          fatwa: number;
          rawae: number;
          eladawy: number;
          total: number;
        };
        playlists?: YouTubePlaylistSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر جلب قوائم قنوات اليوتيوب.');
      }
      if (data.counts) setYtCounts(data.counts);
      setYtPlaylists(data.playlists || []);
    } catch (err: unknown) {
      setYtPlaylistsError(
        err instanceof Error ? err.message : 'تعذر الاتصال بقنوات اليوتيوب.'
      );
    } finally {
      setIsLoadingYtPlaylists(false);
    }
  }

  async function loadYouTubeChannelVideos() {
    setIsLoadingChannelVideos(true);
    setChannelVideosError(null);
    try {
      const res = await fetch('/api/archive/youtube-channel-videos?channel=all');
      const data = (await res.json()) as YouTubeChannelVideosResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر توزيع فيديوهات القنوات حسب الأقسام.');
      }
      setChannelVideosData(data);
    } catch (err: unknown) {
      setChannelVideosError(
        err instanceof Error ? err.message : 'تعذر تحميل الفيديوهات الموزعة من القنوات.'
      );
    } finally {
      setIsLoadingChannelVideos(false);
    }
  }

  function getActiveChannelKey(): YouTubeChannelKey {
    if (sourceTab === 'youtube-main') return 'main';
    if (sourceTab === 'youtube-fatwa') return 'fatwa';
    if (sourceTab === 'youtube-rawae') return 'rawae';
    if (sourceTab === 'youtube-eladawy') return 'eladawy';
    return sectionChannelFilter;
  }

  async function searchInsideYouTubeChannelVideos(overrideQuery?: string) {
    const q = (overrideQuery ?? seriesSearch).trim();
    if (!q) return;

    setIsSearchingYtVideos(true);
    setYtVideoSearchError(null);
    setHasSearchedYtVideos(true);
    try {
      const channelFilter = getActiveChannelKey();
      const res = await fetch(
        `/api/archive/youtube-search?q=${encodeURIComponent(q)}&channel=${channelFilter}`
      );
      const data = (await res.json()) as {
        videos?: YouTubeChannelVideoMatch[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر البحث داخل فيديوهات اليوتيوب.');
      }
      setYtVideoResults(data.videos || []);
    } catch (err: unknown) {
      setYtVideoSearchError(
        err instanceof Error ? err.message : 'تعذر البحث في فيديوهات القنوات.'
      );
    } finally {
      setIsSearchingYtVideos(false);
    }
  }

  async function loadYouTubePlaylistVideos(playlist: YouTubePlaylistSummary) {
    setSelectedYtPlaylist(playlist);
    setIsLoadingYtVideos(true);
    setYtVideosError(null);
    try {
      const res = await fetch(
        `/api/archive/youtube-playlist-items?playlistId=${encodeURIComponent(playlist.id)}`
      );
      const data = (await res.json()) as {
        videos?: YouTubePlaylistVideo[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر جلب فيديوهات قائمة التشغيل.');
      }
      setYtVideos(data.videos || []);
    } catch (err: unknown) {
      setYtVideosError(
        err instanceof Error ? err.message : 'تعذر تحميل مقاطع قائمة التشغيل.'
      );
    } finally {
      setIsLoadingYtVideos(false);
    }
  }

  async function loadSeriesList(kind: 'video' | 'fatwa') {
    setIsLoadingSeries(true);
    setSeriesError(null);
    try {
      const res = await fetch(`/api/archive/official-series?kind=${kind}`);
      const data = (await res.json()) as {
        categories?: OfficialSeriesCategory[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر جلب فهرس السلاسل الرسمية.');
      }
      setSeriesByKind((prev) => ({ ...prev, [kind]: data.categories || [] }));
    } catch (err: unknown) {
      setSeriesError(err instanceof Error ? err.message : 'تعذر الاتصال بأرشيف السلاسل.');
    } finally {
      setIsLoadingSeries(false);
    }
  }

  async function loadSeriesItems(cat: OfficialSeriesCategory, page: number) {
    setSelectedSeries(cat);
    setItemsPage(page);
    setIsLoadingItems(true);
    setItemsError(null);
    try {
      const res = await fetch(
        `/api/archive/series-items?kind=${cat.kind}&categoryId=${cat.id}&page=${page}`
      );
      const data = (await res.json()) as SeriesItemsResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر جلب مواد السلسلة المختارة.');
      }
      setSeriesItems(data.items || []);
      setItemsTotal(data.total || 0);
      setItemsTotalPages(data.totalPages || 1);
    } catch (err: unknown) {
      setItemsError(err instanceof Error ? err.message : 'تعذر تحميل دروس السلسلة.');
    } finally {
      setIsLoadingItems(false);
    }
  }

  const activeSiteKind: 'video' | 'fatwa' = sourceTab === 'site-fatwa' ? 'fatwa' : 'video';
  const allSiteSeries = seriesByKind[activeSiteKind] || [];

  function matchesDiscipline(text: string): boolean {
    const activeTab = DISCIPLINE_TABS.find((t) => t.id === disciplineTab);
    if (!activeTab || activeTab.keywords.length === 0) return true;
    const normName = normalizeArabic(text);
    return activeTab.keywords.some((kw) => normName.includes(normalizeArabic(kw)));
  }

  const filteredSiteSeries = useMemo(() => {
    return allSiteSeries.filter((s) => {
      if (!matchesDiscipline(s.name)) return false;
      if (!seriesSearch.trim()) return true;
      return matchesArabicSearch([s.name], seriesSearch);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allSiteSeries, seriesSearch, disciplineTab]);

  const activeChannelKey = getActiveChannelKey();

  const channelYtPlaylists = useMemo(() => {
    if (!isYoutubePlaylistTab || activeChannelKey === 'all') return [];
    return (ytPlaylists || []).filter(
      (p) =>
        p.channelKey === activeChannelKey ||
        p.channelHandle === CHANNEL_URLS[activeChannelKey]?.handle
    );
  }, [ytPlaylists, isYoutubePlaylistTab, activeChannelKey]);

  const filteredYtPlaylists = useMemo(() => {
    return channelYtPlaylists.filter((p) => {
      if (!matchesDiscipline(p.title)) return false;
      if (!seriesSearch.trim()) return true;
      return matchesArabicSearch([p.title], seriesSearch);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelYtPlaylists, seriesSearch, disciplineTab]);

  const distributedVideosFiltered = useMemo(() => {
    const all = channelVideosData?.videos || [];
    return all.filter((v) => {
      if (isYoutubePlaylistTab && activeChannelKey !== 'all') {
        if (v.channelKey !== activeChannelKey) return false;
      } else if (sectionChannelFilter !== 'all') {
        if (v.channelKey !== sectionChannelFilter) return false;
      }
      if (selectedVideoSection !== 'الكل' && v.sectionCategory !== selectedVideoSection) {
        return false;
      }
      if (seriesSearch.trim()) {
        return matchesArabicSearch(
          [v.title, v.channelName, v.sectionCategory || ''],
          seriesSearch
        );
      }
      return true;
    });
  }, [
    channelVideosData,
    isYoutubePlaylistTab,
    activeChannelKey,
    sectionChannelFilter,
    selectedVideoSection,
    seriesSearch,
  ]);

  const sectionCountsForActiveFilter = useMemo(() => {
    const all = channelVideosData?.videos || [];
    const counts: Record<VideoSectionCategory, number> = {
      'التفسير والقرآن': 0,
      'الحديث والصحيحين': 0,
      'فقه العبادات والمعاملات': 0,
      'الفتاوى والأحوال الشخصية': 0,
      'العقيدة والسيرة والآداب': 0,
      'التلاوات والمقاطع المختارة': 0,
    };
    for (const v of all) {
      if (sectionChannelFilter !== 'all' && v.channelKey !== sectionChannelFilter) {
        continue;
      }
      const sec = v.sectionCategory || 'التلاوات والمقاطع المختارة';
      counts[sec] = (counts[sec] || 0) + 1;
    }
    return counts;
  }, [channelVideosData, sectionChannelFilter]);

  const displayedTotal =
    sourceTab === 'youtube-sections'
      ? (channelVideosData?.videos.length || 0)
      : isYoutubePlaylistTab
        ? channelYtPlaylists.length
        : allSiteSeries.length;
  const displayedFiltered =
    sourceTab === 'youtube-sections'
      ? distributedVideosFiltered.length
      : isYoutubePlaylistTab
        ? filteredYtPlaylists.length
        : filteredSiteSeries.length;

  return (
    <div className="pt-3 border-t border-[#E5DFD3]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#14532D] hover:underline underline-offset-4 cursor-pointer"
        >
          <FolderOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            فهرس القنوات الأربع على يوتيوب والموقع الرسمي — مع توزيع الفيديوهات حسب الأقسام
          </span>
          {isOpen ? (
            <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
        </button>

        {isOpen && displayedTotal > 0 && (
          <span className="font-mono-num text-xs text-[#57534E]">
            المعروض: {displayedFiltered} من أصل {displayedTotal}
          </span>
        )}
      </div>

      {isOpen && (
        <div className="mt-3 space-y-3">
          {/* Source Selector: Section-distributed videos + 4 YouTube channels + Official Site */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-md overflow-x-auto max-w-full"
              role="tablist"
              aria-label="مصدر الفيديوهات وقوائم التشغيل"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'youtube-sections'}
                onClick={() => setSourceTab('youtube-sections')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTab === 'youtube-sections'
                    ? 'bg-white text-[#14532D] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
                <span>توزيع الفيديوهات حسب الأقسام (٤ قنوات)</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'youtube-main'}
                onClick={() => setSourceTab('youtube-main')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTab === 'youtube-main'
                    ? 'bg-white text-[#14532D] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                <Youtube className="w-3.5 h-3.5 text-[#92400E]" aria-hidden="true" />
                <span>@mostafaaladwy ({ytCounts.main})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'youtube-fatwa'}
                onClick={() => setSourceTab('youtube-fatwa')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTab === 'youtube-fatwa'
                    ? 'bg-white text-[#14532D] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                <Youtube className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
                <span>@ftawamostafaaladwy ({ytCounts.fatwa})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'youtube-rawae'}
                onClick={() => setSourceTab('youtube-rawae')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTab === 'youtube-rawae'
                    ? 'bg-white text-[#14532D] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                <Youtube className="w-3.5 h-3.5 text-[#92400E]" aria-hidden="true" />
                <span>روائع الشيخ ({ytCounts.rawae})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'youtube-eladawy'}
                onClick={() => setSourceTab('youtube-eladawy')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTab === 'youtube-eladawy'
                    ? 'bg-white text-[#14532D] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                <Youtube className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
                <span>@Mostafa_ElAdawy ({ytCounts.eladawy})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'site-video'}
                onClick={() => setSourceTab('site-video')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTab === 'site-video'
                    ? 'bg-white text-[#1C1917] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                الموقع الرسمي ({seriesByKind.video ? seriesByKind.video.length : 288})
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'site-fatwa'}
                onClick={() => setSourceTab('site-fatwa')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTab === 'site-fatwa'
                    ? 'bg-white text-[#1C1917] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                أبواب الفتاوى ({seriesByKind.fatwa ? seriesByKind.fatwa.length : 499})
              </button>
            </div>

            {isYoutubePlaylistTab && activeChannelKey !== 'all' && (
              <a
                href={CHANNEL_URLS[activeChannelKey].url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] hover:underline underline-offset-4 whitespace-nowrap"
              >
                <span>فتح {CHANNEL_URLS[activeChannelKey].label}</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
          </div>

          {/* Section / Discipline Filter Tabs */}
          {sourceTab === 'youtube-sections' ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedVideoSection('الكل')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    selectedVideoSection === 'الكل'
                      ? 'bg-[#14532D] text-white'
                      : 'bg-[#FBF9F5] text-[#57534E] border border-[#E5DFD3] hover:text-[#1C1917]'
                  }`}
                >
                  جميع الأقسام ({Object.values(sectionCountsForActiveFilter).reduce((a, b) => a + b, 0)})
                </button>
                {VIDEO_SECTIONS_ORDER.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setSelectedVideoSection(sec)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      selectedVideoSection === sec
                        ? 'bg-[#14532D] text-white'
                        : 'bg-[#FBF9F5] text-[#57534E] border border-[#E5DFD3] hover:text-[#1C1917]'
                    }`}
                  >
                    {sec} ({sectionCountsForActiveFilter[sec] || 0})
                  </button>
                ))}
              </div>

              {/* Per-Channel Filter Strip inside Section View */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[#57534E] font-medium ml-1">تصفية حسب القناة:</span>
                {(
                  [
                    { key: 'all', label: 'جميع القنوات الـ ٤' },
                    { key: 'main', label: '@mostafaaladwy' },
                    { key: 'fatwa', label: '@ftawamostafaaladwy' },
                    { key: 'rawae', label: 'روائع الشيخ مصطفى العدوي' },
                    { key: 'eladawy', label: '@Mostafa_ElAdawy' },
                  ] as Array<{ key: YouTubeChannelKey; label: string }>
                ).map((ch) => (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => setSectionChannelFilter(ch.key)}
                    className={`px-2.5 py-1 rounded border cursor-pointer transition-colors ${
                      sectionChannelFilter === ch.key
                        ? 'bg-[#1C1917] text-white border-[#1C1917]'
                        : 'bg-white text-[#57534E] border-[#E5DFD3] hover:text-[#1C1917]'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {DISCIPLINE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDisciplineTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    disciplineTab === tab.id
                      ? 'bg-[#14532D] text-white'
                      : 'bg-[#FBF9F5] text-[#57534E] border border-[#E5DFD3] hover:text-[#1C1917]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {/* Filter + Voice Search + Live Video Search Inside YouTube Channels */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (isYoutubeAnyTab) {
                void searchInsideYouTubeChannelVideos();
              }
            }}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <div className="relative flex-1 flex items-center">
              <Search
                className="w-4 h-4 text-[#78716C] absolute right-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={seriesSearch}
                onChange={(e) => setSeriesSearch(e.target.value)}
                placeholder={
                  isYoutubeAnyTab
                    ? 'ابحث كتابةً أو بالصوت باسم الفيديو أو محتواه عبر القنوات الأربع...'
                    : sourceTab === 'site-video'
                      ? 'ابحث في قوائم الموقع الرسمي (مثال: تفسير الربانيين، البخاري، مسلم)...'
                      : 'ابحث في تصنيفات الفتاوى الكاملة (مثال: التفسير، الصلاة، الزكاة، الطلاق)...'
                }
                className="w-full h-9 pr-9 pl-8 text-xs sm:text-sm bg-[#FBF9F5] border border-[#D6CEBE] rounded-md text-[#1C1917] focus:outline-none focus:border-[#14532D]"
              />
              {seriesSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setSeriesSearch('');
                    setYtVideoResults([]);
                    setHasSearchedYtVideos(false);
                  }}
                  aria-label="مسح بحث السلاسل"
                  className="absolute left-2.5 p-1 text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {isYoutubeAnyTab && (
              <div className="flex items-center gap-2 shrink-0">
                {!explorerVoice.isRecording ? (
                  <button
                    type="button"
                    onClick={() => void explorerVoice.startRecording()}
                    disabled={explorerVoice.isTranscribing || isSearchingYtVideos}
                    aria-label="بحث بالصوت عن اسم الفيديو أو موضوعه"
                    className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {explorerVoice.isTranscribing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        <span>تفريغ...</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>بحث بالصوت</span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={explorerVoice.stopRecording}
                    className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-white bg-[#9A3412] hover:bg-[#7C2D12] rounded-md whitespace-nowrap cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    <span>إيقاف ({explorerVoice.recordingSeconds}ث)</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={!seriesSearch.trim() || isSearchingYtVideos}
                  className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {isSearchingYtVideos ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      <span>جارٍ البحث في القنوات...</span>
                    </>
                  ) : (
                    <>
                      <Video className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>بحث في فيديوهات القنوات</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </form>

          {explorerVoice.voiceError && (
            <p className="text-xs text-[#9A3412] bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2">
              {explorerVoice.voiceError}
            </p>
          )}

          {/* Direct Video Search Results Across YouTube Channels */}
          {isYoutubeAnyTab && hasSearchedYtVideos && (
            <div className="bg-[#FBF9F5] border border-[#D6CEBE] rounded-md p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-[#E5DFD3] pb-2">
                <span className="text-xs font-semibold text-[#14532D]">
                  نتائج البحث المباشر في الفيديوهات ({ytVideoResults.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setHasSearchedYtVideos(false);
                    setYtVideoResults([]);
                  }}
                  className="p-1 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {ytVideoSearchError ? (
                <p className="text-xs text-[#9A3412]">{ytVideoSearchError}</p>
              ) : ytVideoResults.length === 0 && !isSearchingYtVideos ? (
                <p className="text-xs text-[#57534E] py-3 text-center">
                  لم يُعثر على فيديوهات مطابقة لهذه العبارة، جرّب كلمات أخرى.
                </p>
              ) : (
                <div className="divide-y divide-[#E5DFD3] max-h-72 overflow-y-auto pl-1">
                  {ytVideoResults.map((vid) => (
                    <div
                      key={vid.videoId}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono-num text-[#78716C]">
                          {vid.channelName}{' '}
                          {vid.sectionCategory ? `· ${vid.sectionCategory}` : ''}{' '}
                          {vid.lengthText ? `· ${vid.lengthText}` : ''}
                        </div>
                        <div className="text-xs sm:text-sm font-medium text-[#1C1917]">
                          {vid.title}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onPlayYouTubeVideo(vid, 'video')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap cursor-pointer"
                        >
                          <Video className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>فيديو</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onPlayYouTubeVideo(vid, 'audio')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded whitespace-nowrap cursor-pointer"
                        >
                          <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>صوت</span>
                        </button>

                        <a
                          href={`https://www.youtube.com/watch?v=${vid.videoId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`فتح ${vid.title} على يوتيوب`}
                          className="p-1.5 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SOURCE VIEW A: SECTION-DISTRIBUTED VIDEOS ACROSS ALL 4 YOUTUBE CHANNELS */}
          {sourceTab === 'youtube-sections' && (
            <>
              {isLoadingChannelVideos && (
                <div className="py-6 flex items-center justify-center gap-2 text-xs sm:text-sm text-[#57534E]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#14532D]" aria-hidden="true" />
                  <span>جارٍ جلب وتوزيع فيديوهات القنوات الأربع حسب الأقسام...</span>
                </div>
              )}

              {channelVideosError && (
                <div className="bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#9A3412]">{channelVideosError}</p>
                  <button
                    type="button"
                    onClick={() => void loadYouTubeChannelVideos()}
                    className="px-2.5 py-1 text-xs font-medium text-white bg-[#14532D] rounded cursor-pointer"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              )}

              {!isLoadingChannelVideos && distributedVideosFiltered.length > 0 && (
                <div className="divide-y divide-[#E5DFD3] max-h-96 overflow-y-auto pl-1 border border-[#E5DFD3] rounded-md bg-[#FBF9F5] px-3">
                  {distributedVideosFiltered.slice(0, 80).map((vid) => (
                    <div
                      key={vid.videoId}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono-num text-[#78716C] flex flex-wrap items-center gap-1.5">
                          <span className="text-[#14532D] font-semibold">
                            {vid.sectionCategory || 'التلاوات والمقاطع المختارة'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{vid.channelName}</span>
                          {vid.lengthText && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{vid.lengthText}</span>
                            </>
                          )}
                        </div>
                        <div className="text-xs sm:text-sm font-medium text-[#1C1917] mt-0.5">
                          {vid.title}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onPlayYouTubeVideo(vid, 'video')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap cursor-pointer"
                        >
                          <Video className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>فيديو</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onPlayYouTubeVideo(vid, 'audio')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded whitespace-nowrap cursor-pointer"
                        >
                          <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>صوت</span>
                        </button>

                        <a
                          href={`https://www.youtube.com/watch?v=${vid.videoId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`فتح ${vid.title} على يوتيوب`}
                          className="p-1.5 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* SOURCE VIEW B: PER-CHANNEL PLAYLISTS + CHANNEL VIDEOS */}
          {isYoutubePlaylistTab && (
            <>
              {isLoadingYtPlaylists && (
                <div className="py-6 flex items-center justify-center gap-2 text-xs sm:text-sm text-[#57534E]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#14532D]" aria-hidden="true" />
                  <span>جارٍ فهرسة قوائم التشغيل من قنوات الشيخ على يوتيوب...</span>
                </div>
              )}

              {ytPlaylistsError && (
                <div className="bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#9A3412]">{ytPlaylistsError}</p>
                  <button
                    type="button"
                    onClick={() => void loadYouTubePlaylists()}
                    className="px-2.5 py-1 text-xs font-medium text-white bg-[#14532D] rounded cursor-pointer"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              )}

              {!isLoadingYtPlaylists && filteredYtPlaylists.length > 0 && (
                <div className="max-h-72 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pl-1">
                  {filteredYtPlaylists.map((pl) => {
                    const isSelected = selectedYtPlaylist?.id === pl.id;
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => void loadYouTubePlaylistVideos(pl)}
                        className={`text-right px-3 py-2.5 rounded-md border text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#14532D] text-white border-[#14532D]'
                            : 'bg-[#FBF9F5] text-[#1C1917] border-[#E5DFD3] hover:bg-[#F3EFE6]'
                        }`}
                      >
                        <span className="truncate font-medium">{pl.title}</span>
                        <span
                          className={`font-mono-num text-[11px] shrink-0 ${
                            isSelected ? 'text-white/90' : 'text-[#92400E]'
                          }`}
                        >
                          {pl.countText || 'قائمة'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Also show individual channel videos below playlists for channels with fewer playlists */}
              {distributedVideosFiltered.length > 0 && (
                <div className="pt-2 space-y-2">
                  <div className="text-xs font-semibold text-[#1C1917]">
                    أحدث فيديوهات القناة مصنفة حسب الأقسام ({distributedVideosFiltered.length})
                  </div>
                  <div className="divide-y divide-[#E5DFD3] max-h-64 overflow-y-auto pl-1 border border-[#E5DFD3] rounded-md bg-[#FBF9F5] px-3">
                    {distributedVideosFiltered.slice(0, 40).map((vid) => (
                      <div
                        key={vid.videoId}
                        className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono-num text-[#78716C]">
                            {vid.sectionCategory || 'مختارات'} {vid.lengthText ? `· ${vid.lengthText}` : ''}
                          </div>
                          <div className="text-xs font-medium text-[#1C1917] truncate">
                            {vid.title}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onPlayYouTubeVideo(vid, 'video')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded cursor-pointer"
                          >
                            <Video className="w-3 h-3" aria-hidden="true" />
                            <span>فيديو</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onPlayYouTubeVideo(vid, 'audio')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#14532D] bg-white border border-[#D6CEBE] rounded cursor-pointer"
                          >
                            <Headphones className="w-3 h-3" aria-hidden="true" />
                            <span>صوت</span>
                          </button>
                          <a
                            href={`https://www.youtube.com/watch?v=${vid.videoId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`فتح ${vid.title} على يوتيوب`}
                            className="p-1 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedYtPlaylist && (
                <div className="bg-[#FBF9F5] border border-[#D6CEBE] rounded-md p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5DFD3] pb-3">
                    <div>
                      <span className="text-[11px] font-medium text-[#92400E]">
                        {selectedYtPlaylist.channelName} · {selectedYtPlaylist.countText}
                      </span>
                      <h4 className="font-editorial text-lg font-bold text-[#1C1917]">
                        {selectedYtPlaylist.title}
                      </h4>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!isLoadingYtVideos && ytVideos.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onPlayYouTubePlaylist(selectedYtPlaylist, ytVideos, 'video')
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded cursor-pointer whitespace-nowrap"
                          >
                            <Video className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>تشغيل القائمة كاملة بالفيديو</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onPlayYouTubePlaylist(selectedYtPlaylist, ytVideos, 'audio')
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded cursor-pointer whitespace-nowrap"
                          >
                            <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>تشغيل صوت (وضع السكون)</span>
                          </button>
                        </>
                      )}

                      <a
                        href={`https://www.youtube.com/playlist?list=${selectedYtPlaylist.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="فتح القائمة على يوتيوب"
                        className="p-1.5 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedYtPlaylist(null);
                          setYtVideos([]);
                        }}
                        aria-label="إغلاق قائمة اليوتيوب"
                        className="p-1.5 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isLoadingYtVideos ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#57534E]">
                      <Loader2
                        className="w-4 h-4 animate-spin text-[#14532D]"
                        aria-hidden="true"
                      />
                      <span>جارٍ تحميل مقاطع قائمة التشغيل من يوتيوب...</span>
                    </div>
                  ) : ytVideosError ? (
                    <p className="text-xs text-[#9A3412]">{ytVideosError}</p>
                  ) : ytVideos.length === 0 ? (
                    <p className="text-xs text-[#57534E] py-4 text-center">
                      تعذر العثور على مقاطع منشورة في هذه القائمة.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5DFD3] max-h-96 overflow-y-auto pl-1">
                      {ytVideos.map((vid, idx) => (
                        <div
                          key={vid.videoId}
                          className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-mono-num text-[#78716C]">
                              {String(idx + 1).padStart(2, '0')} · {vid.published || 'يوتيوب'}
                            </div>
                            <div className="text-xs sm:text-sm font-medium text-[#1C1917]">
                              {vid.title}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onPlayYouTubePlaylist(
                                  selectedYtPlaylist,
                                  ytVideos,
                                  'video',
                                  vid.videoId
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap cursor-pointer"
                            >
                              <Video className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>فيديو</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onPlayYouTubePlaylist(
                                  selectedYtPlaylist,
                                  ytVideos,
                                  'audio',
                                  vid.videoId
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded whitespace-nowrap cursor-pointer"
                            >
                              <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>صوت</span>
                            </button>

                            <a
                              href={`https://www.youtube.com/watch?v=${vid.videoId}&list=${selectedYtPlaylist.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`فتح ${vid.title} على يوتيوب`}
                              className="p-1.5 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* SOURCE VIEW C: OFFICIAL WEBSITE PLAYLISTS & FATWA CATEGORIES */}
          {!isYoutubeAnyTab && (
            <>
              {isLoadingSeries && (
                <div className="py-6 flex items-center justify-center gap-2 text-xs sm:text-sm text-[#57534E]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#14532D]" aria-hidden="true" />
                  <span>جارٍ فهرسة قوائم التشغيل الرسمية من mostafaaladwy.com...</span>
                </div>
              )}

              {seriesError && (
                <div className="bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#9A3412]">{seriesError}</p>
                  <button
                    type="button"
                    onClick={() => void loadSeriesList(activeSiteKind)}
                    className="px-2.5 py-1 text-xs font-medium text-white bg-[#14532D] rounded cursor-pointer"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              )}

              {!isLoadingSeries && filteredSiteSeries.length > 0 && (
                <div className="max-h-72 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pl-1">
                  {filteredSiteSeries.map((cat) => {
                    const isSelected = selectedSeries?.id === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => void loadSeriesItems(cat, 1)}
                        className={`text-right px-3 py-2 rounded-md border text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#14532D] text-white border-[#14532D]'
                            : 'bg-[#FBF9F5] text-[#1C1917] border-[#E5DFD3] hover:bg-[#F3EFE6]'
                        }`}
                      >
                        <span className="truncate font-medium">{cat.name}</span>
                        <span
                          className={`font-mono-num shrink-0 ${
                            isSelected ? 'text-white/90' : 'text-[#92400E]'
                          }`}
                        >
                          {cat.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedSeries && (
                <div className="bg-[#FBF9F5] border border-[#D6CEBE] rounded-md p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DFD3] pb-2.5">
                    <div>
                      <span className="text-[11px] font-medium text-[#92400E]">
                        دروس ومواد السلسلة ({itemsTotal})
                      </span>
                      <h4 className="font-editorial text-lg font-bold text-[#1C1917]">
                        {selectedSeries.name}
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSeries(null);
                        setSeriesItems([]);
                      }}
                      aria-label="إغلاق قائمة السلسلة"
                      className="p-1.5 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {isLoadingItems ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#57534E]">
                      <Loader2
                        className="w-4 h-4 animate-spin text-[#14532D]"
                        aria-hidden="true"
                      />
                      <span>جارٍ جلب الدروس من الموقع الرسمي...</span>
                    </div>
                  ) : itemsError ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FFFBEB] border border-[#E5DFD3] rounded-md px-3 py-2.5 text-xs text-[#9A3412]">
                      <span>{itemsError}</span>
                      <button
                        type="button"
                        onClick={() => void loadSeriesItems(selectedSeries, 1)}
                        className="px-2.5 py-1 rounded bg-[#14532D] text-white font-medium hover:bg-[#166534] cursor-pointer"
                      >
                        إعادة المحاولة
                      </button>
                    </div>
                  ) : seriesItems.length === 0 ? (
                    <p className="text-xs text-[#57534E] py-4 text-center">
                      لا توجد مواد منشورة حالياً في هذا التصنيف.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5DFD3]">
                      {seriesItems.map((item) => {
                        const isResolving = resolvingItemId === item.id;
                        const fallbackHref = fallbackLinks[item.id];
                        return (
                          <div
                            key={item.id}
                            className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-[11px] font-mono-num text-[#78716C]">
                                {item.date}
                              </div>
                              <div className="text-xs sm:text-sm font-medium text-[#1C1917]">
                                {item.title}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {fallbackHref ? (
                                <a
                                  href={fallbackHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap"
                                >
                                  <span>فتح المادة على الموقع</span>
                                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                </a>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onPlayLiveItem(item, 'video')}
                                    disabled={isResolving}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap cursor-pointer disabled:opacity-60"
                                  >
                                    {isResolving ? (
                                      <Loader2
                                        className="w-3.5 h-3.5 animate-spin"
                                        aria-hidden="true"
                                      />
                                    ) : activeSiteKind === 'video' ? (
                                      <Video className="w-3.5 h-3.5" aria-hidden="true" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                                    )}
                                    <span>{isResolving ? 'جارٍ التشغيل...' : 'فيديو'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => onPlayLiveItem(item, 'audio')}
                                    disabled={isResolving}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded whitespace-nowrap cursor-pointer disabled:opacity-60"
                                  >
                                    <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>صوت</span>
                                  </button>
                                </>
                              )}

                              <a
                                href={item.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="فتح الصفحة الرسمية"
                                className="p-1.5 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {itemsTotalPages > 1 && (
                    <div className="pt-2 border-t border-[#E5DFD3] flex items-center justify-between text-xs">
                      <span className="font-mono-num text-[#57534E]">
                        صفحة {itemsPage} من {itemsTotalPages}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={itemsPage <= 1 || isLoadingItems}
                          onClick={() => void loadSeriesItems(selectedSeries, itemsPage - 1)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D6CEBE] bg-white disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>السابق</span>
                        </button>
                        <button
                          type="button"
                          disabled={itemsPage >= itemsTotalPages || isLoadingItems}
                          onClick={() => void loadSeriesItems(selectedSeries, itemsPage + 1)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D6CEBE] bg-white disabled:opacity-40 cursor-pointer"
                        >
                          <span>التالي</span>
                          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
