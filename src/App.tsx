import { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Clock,
  Bookmark,
  ExternalLink,
  Search,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Loader2,
  Video,
  FileText,
  Layers,
  Headphones,
  X,
} from 'lucide-react';
import {
  ARCHIVE_MEDIA,
  ALL_SEGMENTS,
  HERO_IMAGE_PATH,
  SCHOLARLY_CATEGORIES,
  type ArchiveMediaItem,
  type ScholarlyCategory,
} from './data/archiveCatalog';
import type {
  FatwaAskResponse,
  LiveSiteResult,
  MediaTypeFilter,
  YouTubeChannelVideoMatch,
  YouTubePlaylistSummary,
  YouTubePlaylistVideo,
} from './types';
import { matchesArabicSearch } from './utils/arabicSearch';
import { useBackgroundAudio } from './hooks/useBackgroundAudio';
import { ArchiveHeader, type NavSection } from './components/ArchiveHeader';
import { VoiceSearchBar } from './components/VoiceSearchBar';
import { FatwaResultPanel } from './components/FatwaResultPanel';
import { MediaTimestampPlayer, type PlayerMode } from './components/MediaTimestampPlayer';
import {
  BooksCatalogSection,
  type IndexedSeriesGroup,
} from './components/BooksCatalogSection';
import { OfficialSeriesExplorer } from './components/OfficialSeriesExplorer';
import { PersistentAudioDock } from './components/PersistentAudioDock';
import { ScholarAssistantDrawer } from './components/ScholarAssistantDrawer';

type IndexViewMode = 'segments' | 'media' | 'live';
type CategoryFilter = 'الكل' | ScholarlyCategory;
type LiveTypeFilter = 'all' | 'fatwa' | 'video' | 'book';

const BOOKMARKS_STORAGE_KEY = 'aladwy_saved_segments_v1';

const MOBILE_SECTIONS: Array<{ id: NavSection; label: string }> = [
  { id: 'fatwa', label: 'طلب فتوى' },
  { id: 'segments', label: 'الفهرس العلمي' },
  { id: 'media', label: 'المقاطع المرئية' },
  { id: 'books', label: 'السلاسل والكتب' },
];

export default function App() {
  const [query, setQuery] = useState('');
  const [mediaTypeFilter, setMediaTypeFilter] = useState<MediaTypeFilter>('الكل');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('الكل');
  const [seriesFilter, setSeriesFilter] = useState<string>('الكل');
  const [indexViewMode, setIndexViewMode] = useState<IndexViewMode>('segments');
  const [activeNavSection, setActiveNavSection] = useState<NavSection>('fatwa');
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  const [showAllBooksCatalog, setShowAllBooksCatalog] = useState(false);
  const [isCuratedSeriesOpen, setIsCuratedSeriesOpen] = useState(true);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);

  const [voiceTriggerCount, setVoiceTriggerCount] = useState(0);

  // Fatwa request state
  const [fatwaResult, setFatwaResult] = useState<FatwaAskResponse | null>(null);
  const [isFatwaLoading, setIsFatwaLoading] = useState(false);
  const [fatwaError, setFatwaError] = useState<string | null>(null);

  // Live official mostafaaladwy.com explorer state
  const [liveQuery, setLiveQuery] = useState('');
  const [liveTypeFilter, setLiveTypeFilter] = useState<LiveTypeFilter>('all');
  const [liveItems, setLiveItems] = useState<LiveSiteResult[]>([]);
  const [isLiveLoading, setIsLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [resolvingItemId, setResolvingItemId] = useState<number | null>(null);
  const [liveFallbackLinks, setLiveFallbackLinks] = useState<Record<number, string>>({});
  const [hasLoadedLiveOnce, setHasLoadedLiveOnce] = useState(false);

  // Persistent Background Audio Engine (continues on screen lock / sleep)
  const bgAudio = useBackgroundAudio();

  // Active Media Player modal state
  const [activePlayer, setActivePlayer] = useState<{
    media: ArchiveMediaItem;
    segmentId?: string;
    mode?: PlayerMode;
  } | null>(null);

  // Reader modal for text-only fatwas / articles without embedded YouTube video
  const [activeTextFatwa, setActiveTextFatwa] = useState<{
    item: LiveSiteResult;
    textExcerpt: string;
    pdfUrl: string | null;
  } | null>(null);

  // Saved bookmarks in localStorage
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(BOOKMARKS_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarkedIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [bookmarkedIds]);

  // Lazy-load live items from mostafaaladwy.com only when user opens the live tab
  useEffect(() => {
    if (indexViewMode === 'live' && !hasLoadedLiveOnce) {
      setHasLoadedLiveOnce(true);
      void fetchLiveSiteArchive('', 'all');
    }
  }, [indexViewMode, hasLoadedLiveOnce]);

  // Group all ARCHIVE_MEDIA into indexed scholarly series
  const indexedSeriesList = useMemo<IndexedSeriesGroup[]>(() => {
    const map = new Map<string, IndexedSeriesGroup>();

    for (const item of ARCHIVE_MEDIA) {
      const existing = map.get(item.series);
      if (existing) {
        existing.mediaItems.push(item);
        existing.totalSegments += item.segments.length;
      } else {
        map.set(item.series, {
          series: item.series,
          category: item.category,
          mediaItems: [item],
          totalSegments: item.segments.length,
        });
      }
    }

    return Array.from(map.values());
  }, []);

  function scrollToElement(id: string) {
    setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
    }, 40);
  }

  function handleSelectNavSection(section: NavSection) {
    setActiveNavSection(section);

    if (section === 'fatwa') {
      scrollToElement('fatwa-workbench');
      return;
    }

    if (section === 'segments') {
      setIndexViewMode('segments');
      setShowSavedOnly(false);
      scrollToElement('scholarly-index');
      return;
    }

    if (section === 'media') {
      setIndexViewMode('media');
      setShowSavedOnly(false);
      setCategoryFilter('الكل');
      setMediaTypeFilter('الكل');
      setSeriesFilter('الكل');
      setTimeout(() => {
        const el =
          document.getElementById('media-catalog') ||
          document.getElementById('scholarly-index');
        el?.scrollIntoView({ behavior: 'smooth' });
      }, 40);
      return;
    }

    if (section === 'books') {
      scrollToElement('books-series');
    }
  }

  async function fetchLiveSiteArchive(q: string, type: LiveTypeFilter) {
    setIsLiveLoading(true);
    setLiveError(null);
    try {
      const res = await fetch(
        `/api/archive/live-search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(type)}`
      );
      const data = (await res.json()) as { items?: LiveSiteResult[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر جلب المواد من الموقع الرسمي.');
      }
      setLiveItems(data.items || []);
    } catch (err: unknown) {
      setLiveError(err instanceof Error ? err.message : 'تعذر الاتصال بأرشيف الموقع.');
    } finally {
      setIsLiveLoading(false);
    }
  }

  function buildDynamicMedia(
    item: LiveSiteResult,
    ytId: string,
    audioUrl?: string | null
  ): ArchiveMediaItem {
    return {
      id: `live-${item.kind}-${item.id}`,
      accessionCode: `WEB-${item.id}`,
      youtubeId: ytId,
      title: item.title,
      series: 'الموقع الرسمي للشيخ مصطفى العدوي',
      category: 'فقه العبادات',
      mediaType: item.kind === 'fatwa' ? 'مقطع' : 'فيديو',
      duration: 'فيديو مسجل',
      durationSeconds: 600,
      dateHijri: item.date || '١٤٤٧ هـ',
      sourceUrl: item.link,
      coverImage: HERO_IMAGE_PATH,
      summary: item.title,
      segments: [
        {
          id: `live-seg-${item.id}`,
          mediaId: `live-${item.kind}-${item.id}`,
          youtubeId: ytId,
          youtubeStartSeconds: 0,
          audioUrl: audioUrl || undefined,
          startTime: '00:00',
          endTime: 'النهاية',
          startSeconds: 0,
          endSeconds: 600,
          topic: item.title,
          fatwaQuestion: item.title,
          fatwaAnswer:
            'مادة علمية مستخرجة من أرشيف الموقع الرسمي لفضيلة الشيخ مصطفى العدوي (mostafaaladwy.com). يمكنك مشاهدتها بالفيديو أو الاستماع إليها صوتياً حتى في وضع السكون.',
          evidence: 'المصدر الرسمي الموثق: mostafaaladwy.com',
          transcriptSnippet: item.title,
          tags: ['أرشيف الموقع الرسمي'],
        },
      ],
    };
  }

  function handlePlayAudioDirect(media: ArchiveMediaItem, segmentId?: string) {
    const segId = segmentId || media.segments[0]?.id;
    if (!segId) return;
    void bgAudio.startAudioTrack(media, segId);
  }

  function handlePlayYouTubePlaylist(
    playlist: YouTubePlaylistSummary,
    videos: YouTubePlaylistVideo[],
    preferredMode: PlayerMode,
    startVideoId?: string
  ) {
    if (videos.length === 0) return;

    const firstVideo = startVideoId
      ? videos.find((v) => v.videoId === startVideoId) || videos[0]
      : videos[0];

    const channelLabel =
      playlist.channelName || 'قناة الشيخ على يوتيوب (@ftawamostafaaladwy)';
    const channelHandle = playlist.channelHandle || '@ftawamostafaaladwy';

    const mediaId = `yt-pl-${playlist.id}`;
    const dynamicPlaylistMedia: ArchiveMediaItem = {
      id: mediaId,
      accessionCode: `YT-${playlist.id.slice(0, 8)}`,
      youtubeId: firstVideo.videoId,
      youtubePlaylistId: playlist.id,
      title: playlist.title,
      series: channelLabel,
      category: 'فقه العبادات',
      mediaType: 'فيديو',
      duration: playlist.countText || `${videos.length} مقطع`,
      durationSeconds: 600,
      dateHijri: firstVideo.published || '١٤٤٧ هـ',
      sourceUrl: `https://www.youtube.com/playlist?list=${playlist.id}`,
      coverImage: HERO_IMAGE_PATH,
      summary: `قائمة تشغيل كاملة من ${channelLabel} (${playlist.title}).`,
      segments: videos.map((v, index) => ({
        id: `yt-vid-${v.videoId}`,
        mediaId,
        youtubeId: v.videoId,
        youtubeStartSeconds: 0,
        startTime: `${String(index + 1).padStart(2, '0')}`,
        endTime: v.published || 'مقطع',
        startSeconds: 0,
        endSeconds: 600,
        topic: v.title,
        fatwaQuestion: v.title,
        fatwaAnswer: `مادة من قائمة «${playlist.title}» على ${channelLabel}.`,
        evidence: `المصدر الرسمي الموثق: youtube.com/${channelHandle}`,
        transcriptSnippet: v.title,
        tags: [playlist.title, channelLabel],
      })),
    };

    const targetSegmentId = startVideoId
      ? `yt-vid-${startVideoId}`
      : preferredMode === 'audio'
        ? dynamicPlaylistMedia.segments[0]?.id
        : undefined;

    if (preferredMode === 'audio') {
      handlePlayAudioDirect(
        dynamicPlaylistMedia,
        targetSegmentId || dynamicPlaylistMedia.segments[0]?.id
      );
      return;
    }

    setActivePlayer({
      media: dynamicPlaylistMedia,
      segmentId: targetSegmentId,
      mode: 'video',
    });
  }

  function handlePlayYouTubeVideo(
    video: YouTubeChannelVideoMatch,
    preferredMode: PlayerMode
  ) {
    const mediaId = `yt-video-${video.videoId}`;
    const segmentId = `yt-seg-${video.videoId}`;
    const dynamicMedia: ArchiveMediaItem = {
      id: mediaId,
      accessionCode: `YT-${video.videoId.slice(0, 6)}`,
      youtubeId: video.videoId,
      title: video.title,
      series: video.channelName,
      category: 'فقه العبادات',
      mediaType: 'فيديو',
      duration: video.lengthText || 'فيديو مسجل',
      durationSeconds: 600,
      dateHijri: '١٤٤٧ هـ',
      sourceUrl: `https://www.youtube.com/watch?v=${video.videoId}`,
      coverImage: HERO_IMAGE_PATH,
      summary: video.snippet || video.title,
      segments: [
        {
          id: segmentId,
          mediaId,
          youtubeId: video.videoId,
          youtubeStartSeconds: 0,
          startTime: '00:00',
          endTime: video.lengthText || 'النهاية',
          startSeconds: 0,
          endSeconds: 600,
          topic: video.title,
          fatwaQuestion: video.title,
          fatwaAnswer:
            video.snippet ||
            `مادة مرئية موثقة من ${video.channelName} (${video.channelHandle}).`,
          evidence: `المصدر الرسمي الموثق: youtube.com/${video.channelHandle}`,
          transcriptSnippet: video.snippet || video.title,
          tags: [video.channelName, video.channelHandle],
        },
      ],
    };

    if (preferredMode === 'audio') {
      handlePlayAudioDirect(dynamicMedia, segmentId);
      return;
    }

    setActivePlayer({
      media: dynamicMedia,
      segmentId,
      mode: 'video',
    });
  }

  async function handleResolveAndPlayLiveItem(
    item: LiveSiteResult,
    preferredMode: PlayerMode = 'video'
  ) {
    if (item.youtubeId) {
      const dynamicMedia = buildDynamicMedia(item, item.youtubeId);
      if (preferredMode === 'audio') {
        handlePlayAudioDirect(dynamicMedia, `live-seg-${item.id}`);
      } else {
        setActivePlayer({
          media: dynamicMedia,
          segmentId: `live-seg-${item.id}`,
          mode: 'video',
        });
      }
      return;
    }

    setResolvingItemId(item.id);
    try {
      const res = await fetch(
        `/api/archive/resolve-media?url=${encodeURIComponent(item.link)}`
      );
      const data = (await res.json()) as {
        youtubeId?: string | null;
        audioUrl?: string | null;
        pdfUrl?: string | null;
        textExcerpt?: string | null;
      };

      if (preferredMode === 'audio') {
        const dynamicAudioMedia = buildDynamicMedia(
          item,
          data.youtubeId || '6NO7g2OUfIY',
          data.audioUrl
        );
        if (data.textExcerpt) {
          dynamicAudioMedia.segments[0].fatwaAnswer = data.textExcerpt;
          dynamicAudioMedia.segments[0].transcriptSnippet = data.textExcerpt.slice(0, 260);
        }
        handlePlayAudioDirect(dynamicAudioMedia, `live-seg-${item.id}`);
        return;
      }

      if (data.youtubeId) {
        const dynamicMedia = buildDynamicMedia(item, data.youtubeId, data.audioUrl);
        setActivePlayer({
          media: dynamicMedia,
          segmentId: `live-seg-${item.id}`,
          mode: 'video',
        });
      } else {
        setLiveFallbackLinks((prev) => ({
          ...prev,
          [item.id]: data.pdfUrl || item.link,
        }));
        setActiveTextFatwa({
          item,
          textExcerpt:
            data.textExcerpt ||
            'هذه المادة متاحة بصيغة نصية أو ملف مرفق على الموقع الرسمي للشيخ مصطفى العدوي (mostafaaladwy.com).',
          pdfUrl: data.pdfUrl || null,
        });
      }
    } catch {
      if (preferredMode === 'audio') {
        const fallbackAudioMedia = buildDynamicMedia(item, '6NO7g2OUfIY');
        handlePlayAudioDirect(fallbackAudioMedia, `live-seg-${item.id}`);
      } else {
        setLiveFallbackLinks((prev) => ({
          ...prev,
          [item.id]: item.link,
        }));
      }
    } finally {
      setResolvingItemId(null);
    }
  }

  function isBookmarked(segmentId: string): boolean {
    return bookmarkedIds.includes(segmentId);
  }

  function toggleBookmark(segmentId: string) {
    setBookmarkedIds((prev) =>
      prev.includes(segmentId)
        ? prev.filter((id) => id !== segmentId)
        : [...prev, segmentId]
    );
  }

  function handleTriggerVoiceSearch() {
    setActiveNavSection('fatwa');
    const workbench = document.getElementById('fatwa-workbench');
    if (workbench) {
      workbench.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setVoiceTriggerCount((c) => c + 1);
  }

  async function handleSubmitFatwa(questionText: string) {
    const trimmed = questionText.trim();
    if (!trimmed) return;

    setIsFatwaLoading(true);
    setFatwaError(null);

    try {
      const response = await fetch('/api/fatwa/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          mediaTypeFilter,
        }),
      });

      const data = (await response.json()) as FatwaAskResponse & { error?: string };
      if (!response.ok) {
        throw new Error(data.error || 'تعذر معالجة طلب الفتوى.');
      }

      setFatwaResult(data);
    } catch (err: unknown) {
      setFatwaError(
        err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بخدمة الفتاوى.'
      );
    } finally {
      setIsFatwaLoading(false);
    }
  }

  const filteredMedia = useMemo(() => {
    return ARCHIVE_MEDIA.filter((media) => {
      if (mediaTypeFilter !== 'الكل' && media.mediaType !== mediaTypeFilter) {
        return false;
      }
      if (categoryFilter !== 'الكل' && media.category !== categoryFilter) {
        return false;
      }
      if (seriesFilter !== 'الكل' && media.series !== seriesFilter) {
        return false;
      }
      if (showSavedOnly) {
        const hasSavedSeg = media.segments.some((s) => bookmarkedIds.includes(s.id));
        if (!hasSavedSeg) return false;
      }
      if (!query.trim()) return true;

      const mediaMatches = matchesArabicSearch(
        [media.title, media.series, media.summary, media.category],
        query
      );

      const segMatches = media.segments.some((seg) =>
        matchesArabicSearch(
          [seg.topic, seg.fatwaQuestion, seg.fatwaAnswer, seg.tags.join(' ')],
          query
        )
      );

      return mediaMatches || segMatches;
    });
  }, [
    mediaTypeFilter,
    categoryFilter,
    seriesFilter,
    showSavedOnly,
    bookmarkedIds,
    query,
  ]);

  const filteredSegments = useMemo(() => {
    return ARCHIVE_MEDIA.flatMap((media) =>
      media.segments.map((segment) => ({ media, segment }))
    ).filter(({ media, segment }) => {
      if (mediaTypeFilter !== 'الكل' && media.mediaType !== mediaTypeFilter) {
        return false;
      }
      if (categoryFilter !== 'الكل' && media.category !== categoryFilter) {
        return false;
      }
      if (seriesFilter !== 'الكل' && media.series !== seriesFilter) {
        return false;
      }
      if (showSavedOnly && !bookmarkedIds.includes(segment.id)) {
        return false;
      }
      if (!query.trim()) return true;

      return matchesArabicSearch(
        [
          segment.topic,
          segment.fatwaQuestion,
          segment.fatwaAnswer,
          segment.transcriptSnippet,
          segment.tags.join(' '),
          media.title,
          media.series,
        ],
        query
      );
    });
  }, [
    mediaTypeFilter,
    categoryFilter,
    seriesFilter,
    showSavedOnly,
    bookmarkedIds,
    query,
  ]);

  const visibleSeriesForCategory = useMemo(() => {
    if (categoryFilter === 'الكل') return indexedSeriesList;
    return indexedSeriesList.filter((s) => s.category === categoryFilter);
  }, [indexedSeriesList, categoryFilter]);

  const selectedSeriesGroup = useMemo(() => {
    if (seriesFilter === 'الكل') return null;
    return indexedSeriesList.find((g) => g.series === seriesFilter) || null;
  }, [indexedSeriesList, seriesFilter]);

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917]">
      {/* Persistent background audio element so playback continues even if screen locks/sleeps */}
      <audio
        ref={bgAudio.audioRef}
        playsInline
        preload="auto"
        {...bgAudio.audioElementHandlers}
        className="hidden"
      />

      <ArchiveHeader
        activeSection={activeNavSection}
        onSelectSection={handleSelectNavSection}
        onTriggerVoiceSearch={handleTriggerVoiceSearch}
        onOpenAssistant={() => setIsAssistantOpen(true)}
      />

      {/* Mobile Quick Section Bar (non-sticky so mobile sticky height stays minimal) */}
      <nav
        aria-label="أقسام التطبيق"
        className="md:hidden bg-[#F3EFE6]/80 border-b border-[#E5DFD3] px-4 py-2 flex items-center gap-2 overflow-x-auto"
      >
        {MOBILE_SECTIONS.map((item) => {
          const isActive = activeNavSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectNavSection(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#14532D] text-white'
                  : 'bg-white text-[#1C1917] border border-[#D6CEBE]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      <main className="flex-1">
        {/* Institutional Hero & Fatwa Workbench */}
        <section
          id="fatwa-workbench"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-12 pb-6 sm:pb-8"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-between gap-5 sm:gap-6">
              <div className="space-y-3 sm:space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                  <a
                    href="https://mostafaaladwy.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#14532D] hover:underline underline-offset-4 inline-flex items-center gap-1"
                  >
                    <span>mostafaaladwy.com</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                  <span aria-hidden="true">·</span>
                  <a
                    href="https://www.youtube.com/@mostafaaladwy/featured"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#92400E] hover:underline underline-offset-4 inline-flex items-center gap-1"
                  >
                    <span>@mostafaaladwy</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                  <span aria-hidden="true">·</span>
                  <a
                    href="https://www.youtube.com/@ftawamostafaaladwy/featured"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#92400E] hover:underline underline-offset-4 inline-flex items-center gap-1"
                  >
                    <span>@ftawamostafaaladwy</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                  <span aria-hidden="true">·</span>
                  <a
                    href="https://www.youtube.com/@%D8%B1%D9%88%D8%A7%D8%A6%D8%B9-%D8%A7%D9%84%D8%B4%D9%8A%D8%AE.%D9%85%D8%B5%D8%B7%D9%81%D9%8A.%D8%A7%D9%84%D8%B9%D8%AF%D9%88%D9%8A1/featured"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#92400E] hover:underline underline-offset-4 inline-flex items-center gap-1"
                  >
                    <span>روائع الشيخ</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                  <span aria-hidden="true">·</span>
                  <a
                    href="https://www.youtube.com/@Mostafa_ElAdawy/featured"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#92400E] hover:underline underline-offset-4 inline-flex items-center gap-1"
                  >
                    <span>@Mostafa_ElAdawy</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>

                <h1 className="font-editorial text-2xl sm:text-5xl font-bold text-[#1C1917] leading-tight">
                  الفهرس العلمي وفتاوى فضيلة الشيخ مصطفى بن العدوي
                </h1>

                {/* Compact Mobile-First Visual Banner */}
                <figure className="lg:hidden">
                  <div className="relative aspect-[16/9] rounded-lg overflow-hidden border border-[#E5DFD3] bg-[#F3EFE6]">
                    <img
                      src={HERO_IMAGE_PATH}
                      alt="مكتبة علمية تراثية تضم أمهات كتب التفسير والحديث والفقه"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover object-center"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-3 text-white">
                      <p className="font-editorial text-sm font-bold">
                        أرشيف الدروس والفتاوى المرئية والصوتية الموثقة
                      </p>
                      <p className="text-[11px] text-white/85 mt-0.5">
                        تفسير الربانيين · الصحيحين · الفقه · ٣١٦ كتاباً
                      </p>
                    </div>
                  </div>
                </figure>

                <p className="text-sm sm:text-base text-[#57534E] leading-relaxed max-w-2xl">
                  منصة شاملة مفهرسة لكامل محتوى الموقع الرسمي وقوائم التشغيل؛ اطلب فتواك نصاً أو صوتاً، واختر التشغيل المرئي أو الصوتي المستمر حتى أثناء قفل شاشة الجوال أو الحاسوب.
                </p>
              </div>

              <VoiceSearchBar
                query={query}
                onQueryChange={setQuery}
                onSubmitFatwa={handleSubmitFatwa}
                isSearching={isFatwaLoading}
                mediaTypeFilter={mediaTypeFilter}
                onMediaTypeFilterChange={setMediaTypeFilter}
                externalVoiceTrigger={voiceTriggerCount}
              />
            </div>

            <figure className="hidden lg:flex lg:col-span-5 flex-col">
              <div className="relative flex-1 min-h-full rounded-lg overflow-hidden border border-[#E5DFD3] bg-[#F3EFE6]">
                <img
                  src={HERO_IMAGE_PATH}
                  alt="مكتبة علمية تراثية تضم أمهات كتب التفسير والحديث والفقه"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-4 text-white">
                  <p className="font-editorial text-lg font-bold">
                    أرشيف الدروس والفتاوى المرئية والصوتية الموثقة
                  </p>
                  <p className="text-xs text-white/80 mt-0.5">
                    تفسير الربانيين · التفسير الميسر · شرح الصحيحين · فقه العبادات والمعاملات
                  </p>
                </div>
              </div>
              <figcaption className="text-xs text-[#57534E] mt-2 font-editorial italic">
                لوحة ١ — أرشيف المراجع العلمية وقوائم التشغيل الصوتية والمرئية
              </figcaption>
            </figure>
          </div>

          {/* 4-Column Operational Index Strip */}
          <div className="mt-8 pt-6 border-t border-[#E5DFD3] grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
            <button
              type="button"
              onClick={() => {
                setActiveNavSection('media');
                setIndexViewMode('media');
                setCategoryFilter('الكل');
                setSeriesFilter('الكل');
                scrollToElement('scholarly-index');
              }}
              className="text-right group rounded-md p-2 -m-2 hover:bg-[#F3EFE6]/70 transition-colors cursor-pointer"
            >
              <div className="font-mono-num text-2xl sm:text-3xl font-semibold text-[#1C1917] group-hover:text-[#14532D] transition-colors">
                616+
              </div>
              <div className="text-xs sm:text-sm text-[#57534E] mt-1 group-hover:text-[#1C1917]">
                قائمة تشغيل وسلسلة (الموقع وقنوات اليوتيوب الـ ٤)
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveNavSection('segments');
                setIndexViewMode('segments');
                setCategoryFilter('الكل');
                setSeriesFilter('الكل');
                setShowSavedOnly(false);
                scrollToElement('scholarly-index');
              }}
              className="text-right group rounded-md p-2 -m-2 hover:bg-[#F3EFE6]/70 transition-colors cursor-pointer"
            >
              <div className="font-mono-num text-2xl sm:text-3xl font-semibold text-[#14532D]">
                11,766+
              </div>
              <div className="text-xs sm:text-sm text-[#57534E] mt-1 group-hover:text-[#1C1917]">
                فيديو ودرس مرئي وصوتي مفهرس
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveNavSection('segments');
                setIndexViewMode('live');
                setLiveTypeFilter('fatwa');
                setHasLoadedLiveOnce(true);
                void fetchLiveSiteArchive('', 'fatwa');
                scrollToElement('scholarly-index');
              }}
              className="text-right group rounded-md p-2 -m-2 hover:bg-[#F3EFE6]/70 transition-colors cursor-pointer"
            >
              <div className="font-mono-num text-2xl sm:text-3xl font-semibold text-[#1C1917] group-hover:text-[#14532D] transition-colors">
                129,317+
              </div>
              <div className="text-xs sm:text-sm text-[#57534E] mt-1 group-hover:text-[#1C1917]">
                فتوى متصلة بأرشيف mostafaaladwy.com
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveNavSection('books');
                setShowAllBooksCatalog(true);
                scrollToElement('scholarly-books-catalog');
              }}
              className="text-right group rounded-md p-2 -m-2 hover:bg-[#F3EFE6]/70 transition-colors cursor-pointer"
            >
              <div className="font-mono-num text-2xl sm:text-3xl font-semibold text-[#92400E] group-hover:text-[#14532D] transition-colors">
                316
              </div>
              <div className="text-xs sm:text-sm text-[#57534E] mt-1 group-hover:text-[#1C1917]">
                كتاباً ومؤلفاً كاملاً بصيغة PDF
              </div>
            </button>
          </div>
        </section>

        {/* Extracted Fatwa Results Panel */}
        <FatwaResultPanel
          result={fatwaResult}
          isLoading={isFatwaLoading}
          error={fatwaError}
          resolvingItemId={resolvingItemId}
          fallbackLinks={liveFallbackLinks}
          onOpenSegment={(media, segmentId, mode) => {
            if (mode === 'audio') {
              handlePlayAudioDirect(media, segmentId);
              return;
            }
            setActivePlayer({ media, segmentId, mode: 'video' });
          }}
          onPlayLiveSiteItem={(item, mode) =>
            void handleResolveAndPlayLiveItem(item, mode || 'video')
          }
          onPlayYouTubeVideo={handlePlayYouTubeVideo}
          onSelectKeyword={(kw) => {
            setQuery(kw);
            setIndexViewMode('segments');
            setCategoryFilter('الكل');
            setSeriesFilter('الكل');
            setShowSavedOnly(false);
            setActiveNavSection('segments');
            scrollToElement('scholarly-index');
          }}
          isBookmarked={isBookmarked}
          onToggleBookmark={toggleBookmark}
          onDismiss={() => {
            setFatwaResult(null);
            setFatwaError(null);
          }}
        />

        {/* Section: Comprehensive Scholarly Index */}
        <section
          id="scholarly-index"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 border-t border-[#E5DFD3]"
        >
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-6">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#92400E]">
                الفهرسة الكاملة للموقع وقوائم التشغيل (فيديو + صوت في وضع السكون)
              </span>
              <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-[#1C1917]">
                {indexViewMode === 'media'
                  ? 'المقاطع المرئية وقوائم التشغيل الكاملة'
                  : indexViewMode === 'live'
                    ? 'الأرشيف الحي المتصل بموقع mostafaaladwy.com'
                    : 'الفهرس العلمي للفتاوى والتفسير والدروس'}
              </h2>
              <p className="text-sm text-[#57534E]">
                اختر تشغيل أي درس بالفيديو أو الاستماع إليه صوتياً في وضع السكون، أو تصفح قوائم التشغيل الكاملة من الموقع الرسمي.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              {/* View Switcher */}
              <div
                className="flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-md overflow-x-auto max-w-full"
                role="tablist"
                aria-label="طريقة عرض الفهرس"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={indexViewMode === 'segments'}
                  onClick={() => {
                    setIndexViewMode('segments');
                    setActiveNavSection('segments');
                  }}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    indexViewMode === 'segments'
                      ? 'bg-white text-[#1C1917] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  فهرس الفتاوى ({filteredSegments.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={indexViewMode === 'media'}
                  onClick={() => {
                    setIndexViewMode('media');
                    setActiveNavSection('media');
                  }}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    indexViewMode === 'media'
                      ? 'bg-white text-[#1C1917] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  المقاطع وقوائم التشغيل ({filteredMedia.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={indexViewMode === 'live'}
                  onClick={() => {
                    setIndexViewMode('live');
                    setActiveNavSection('segments');
                  }}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    indexViewMode === 'live'
                      ? 'bg-white text-[#14532D] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  البحث المباشر في الموقع
                </button>
              </div>

              {indexViewMode !== 'live' && (
                <button
                  type="button"
                  onClick={() => setShowSavedOnly((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showSavedOnly
                      ? 'bg-[#14532D] text-white border-[#14532D]'
                      : 'bg-white text-[#1C1917] border-[#D6CEBE] hover:bg-[#F3EFE6]'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>المحفوظات ({bookmarkedIds.length})</span>
                </button>
              )}
            </div>
          </div>

          {/* Category Filter Strip + Indexed & Official Series Directories */}
          {indexViewMode !== 'live' && (
            <div className="space-y-3 mb-6">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-[#E5DFD3]">
                {(['الكل', ...SCHOLARLY_CATEGORIES] as CategoryFilter[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCategoryFilter(cat);
                      setSeriesFilter('الكل');
                    }}
                    className={`px-3.5 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-[#1C1917] text-[#FBF9F5]'
                        : 'text-[#57534E] hover:text-[#1C1917] hover:bg-[#F3EFE6]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Curated Series Strip + Immediate Inline Drawer + Full Site Directory */}
              <div className="bg-white border border-[#E5DFD3] rounded-lg p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setIsCuratedSeriesOpen((prev) => !prev)}
                    aria-expanded={isCuratedSeriesOpen}
                    className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#1C1917] hover:text-[#14532D] transition-colors cursor-pointer"
                  >
                    <Layers className="w-4 h-4 text-[#14532D]" aria-hidden="true" />
                    <span>
                      السلاسل العلمية المفهرسة ({visibleSeriesForCategory.length})
                    </span>
                    {isCuratedSeriesOpen ? (
                      <ChevronUp className="w-4 h-4 text-[#57534E]" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#57534E]" aria-hidden="true" />
                    )}
                  </button>

                  <div className="flex flex-wrap items-center gap-3">
                    {seriesFilter !== 'الكل' && (
                      <button
                        type="button"
                        onClick={() => setSeriesFilter('الكل')}
                        className="text-xs font-medium text-[#92400E] hover:underline underline-offset-4 cursor-pointer"
                      >
                        إلغاء تحديد السلسلة
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => scrollToElement('indexed-series-directory')}
                      className="text-xs font-medium text-[#14532D] hover:underline underline-offset-4 cursor-pointer"
                    >
                      عرض دليل السلاسل ومقاطعها ↓
                    </button>
                  </div>
                </div>

                {isCuratedSeriesOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {visibleSeriesForCategory.map((group) => {
                      const isSelected = seriesFilter === group.series;
                      return (
                        <button
                          key={group.series}
                          type="button"
                          onClick={() => {
                            const next = isSelected ? 'الكل' : group.series;
                            setSeriesFilter(next);
                            setShowSavedOnly(false);
                            if (next !== 'الكل') {
                              setQuery('');
                              scrollToElement('selected-series-panel');
                            }
                          }}
                          className={`text-right p-3 rounded-md border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                            isSelected
                              ? 'bg-[#14532D] text-white border-[#14532D]'
                              : 'bg-[#FBF9F5] text-[#1C1917] border-[#E5DFD3] hover:bg-[#F3EFE6]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-semibold truncate">
                              {group.series}
                            </div>
                            <div
                              className={`text-[11px] mt-0.5 ${
                                isSelected ? 'text-white/80' : 'text-[#57534E]'
                              }`}
                            >
                              {group.category} · {group.totalSegments} مقطع مفهرس
                            </div>
                          </div>
                          <span
                            className={`font-mono-num text-xs shrink-0 ${
                              isSelected ? 'text-white' : 'text-[#92400E]'
                            }`}
                          >
                            {group.mediaItems.length} درس
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Immediate Inline Lessons & Segments Drawer when any of the 14 series is clicked */}
                {selectedSeriesGroup && (
                  <div
                    id="selected-series-panel"
                    className="bg-[#FBF9F5] border border-[#14532D]/35 rounded-md p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DFD3] pb-2.5">
                      <div>
                        <span className="text-[11px] font-medium text-[#92400E]">
                          {selectedSeriesGroup.category} · {selectedSeriesGroup.mediaItems.length} درس · {selectedSeriesGroup.totalSegments} مسألة مفهرسة
                        </span>
                        <h3 className="font-editorial text-lg sm:text-xl font-bold text-[#1C1917]">
                          {selectedSeriesGroup.series}
                        </h3>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => scrollToElement('media-catalog')}
                          className="text-xs font-medium text-[#14532D] hover:underline underline-offset-4 cursor-pointer"
                        >
                          عرض في المكتبة ↓
                        </button>
                        <button
                          type="button"
                          onClick={() => setSeriesFilter('الكل')}
                          aria-label="إغلاق تفاصيل السلسلة"
                          className="p-1.5 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {selectedSeriesGroup.mediaItems.map((mediaItem) => (
                        <div
                          key={mediaItem.id}
                          className="bg-white border border-[#E5DFD3] rounded-md p-3.5 space-y-2.5"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] font-mono-num text-[#78716C]">
                                {mediaItem.accessionCode} · {mediaItem.mediaType} · {mediaItem.duration}
                              </div>
                              <h4 className="font-editorial text-base font-bold text-[#1C1917]">
                                {mediaItem.title}
                              </h4>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setActivePlayer({
                                    media: mediaItem,
                                    segmentId: mediaItem.segments[0]?.id,
                                    mode: 'video',
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap cursor-pointer"
                              >
                                <Video className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>تشغيل فيديو</span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  handlePlayAudioDirect(mediaItem, mediaItem.segments[0]?.id)
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded whitespace-nowrap cursor-pointer"
                              >
                                <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>صوت (سكون)</span>
                              </button>

                              <a
                                href={mediaItem.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`فتح ${mediaItem.title} على الموقع الرسمي`}
                                className="p-1.5 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          </div>

                          <div className="divide-y divide-[#F0ECE1] pt-1 border-t border-[#F0ECE1]">
                            {mediaItem.segments.map((seg) => (
                              <div
                                key={seg.id}
                                className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActivePlayer({
                                      media: mediaItem,
                                      segmentId: seg.id,
                                      mode: 'video',
                                    })
                                  }
                                  className="text-right font-medium text-[#1C1917] hover:text-[#14532D] flex items-center gap-2 cursor-pointer"
                                >
                                  <Play className="w-3 h-3 text-[#14532D] shrink-0" aria-hidden="true" />
                                  <span>{seg.topic}</span>
                                </button>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono-num text-[#92400E]">
                                    {seg.startTime} — {seg.endTime}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handlePlayAudioDirect(mediaItem, seg.id)}
                                    className="px-2 py-1 text-[11px] font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] rounded cursor-pointer"
                                  >
                                    استماع
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Full Official Site + Both Official YouTube Channels (@mostafaaladwy & @ftawamostafaaladwy) */}
                <OfficialSeriesExplorer
                  mode={indexViewMode === 'media' ? 'video' : 'fatwa'}
                  resolvingItemId={resolvingItemId}
                  fallbackLinks={liveFallbackLinks}
                  onPlayLiveItem={(item, preferredMode) =>
                    void handleResolveAndPlayLiveItem(item, preferredMode || 'video')
                  }
                  onPlayYouTubePlaylist={handlePlayYouTubePlaylist}
                  onPlayYouTubeVideo={handlePlayYouTubeVideo}
                />
              </div>
            </div>
          )}

          {/* Live Official Archive Explorer View */}
          {indexViewMode === 'live' && (
            <div className="space-y-5">
              <div className="bg-white border border-[#E5DFD3] rounded-lg p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void fetchLiveSiteArchive(liveQuery, liveTypeFilter);
                    }}
                    className="flex-1 flex items-center gap-2"
                  >
                    <div className="relative flex-1 flex items-center">
                      <Search
                        className="w-4 h-4 text-[#78716C] absolute right-3 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={liveQuery}
                        onChange={(e) => setLiveQuery(e.target.value)}
                        placeholder="ابحث مباشرة في فتاوى وفيديوهات وكتب mostafaaladwy.com..."
                        className="w-full h-10 pr-9 pl-3 text-sm bg-[#FBF9F5] border border-[#D6CEBE] rounded-md text-[#1C1917] focus:outline-none focus:border-[#14532D]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isLiveLoading}
                      className="h-10 px-4 text-xs sm:text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      {isLiveLoading ? 'جارٍ البحث...' : 'بحث في الموقع'}
                    </button>
                  </form>

                  <div className="flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-md shrink-0 overflow-x-auto">
                    {(
                      [
                        { id: 'all', label: 'الكل' },
                        { id: 'fatwa', label: 'الفتاوى' },
                        { id: 'video', label: 'المرئيات' },
                        { id: 'book', label: 'الكتب' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setLiveTypeFilter(tab.id);
                          void fetchLiveSiteArchive(liveQuery, tab.id);
                        }}
                        className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                          liveTypeFilter === tab.id
                            ? 'bg-white text-[#1C1917] shadow-xs'
                            : 'text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {liveError && (
                  <p className="text-xs text-[#9A3412] bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2">
                    {liveError}
                  </p>
                )}

                {isLiveLoading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#57534E]">
                    <Loader2 className="w-5 h-5 animate-spin text-[#14532D]" aria-hidden="true" />
                    <span>جارٍ الاتصال بقاعدة بيانات mostafaaladwy.com...</span>
                  </div>
                ) : liveItems.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#57534E]">
                    لم يتم العثور على نتائج مطابقة في الموقع الرسمي، جرّب كلمة بحث أخرى.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F0ECE1]">
                    {liveItems.map((item) => {
                      const isResolving = resolvingItemId === item.id;
                      const fallbackHref = liveFallbackLinks[item.id];
                      const kindLabel =
                        item.kind === 'fatwa'
                          ? 'فتوى'
                          : item.kind === 'video'
                            ? 'فيديو'
                            : 'كتاب';
                      return (
                        <div
                          key={`${item.kind}-${item.id}`}
                          className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 text-xs text-[#57534E]">
                              <span className="font-medium text-[#14532D]">{kindLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num">{item.date}</span>
                            </div>
                            <h3 className="font-editorial text-lg font-bold text-[#1C1917]">
                              {item.title}
                            </h3>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {fallbackHref ? (
                              <a
                                href={fallbackHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap"
                              >
                                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>فتح مباشرة على الموقع</span>
                              </a>
                            ) : item.kind !== 'book' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleResolveAndPlayLiveItem(item, 'video')}
                                  disabled={isResolving}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                                >
                                  {isResolving ? (
                                    <>
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                      <span>جارٍ الفتح...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Video className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>فيديو</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleResolveAndPlayLiveItem(item, 'audio')}
                                  disabled={isResolving}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>صوت</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleResolveAndPlayLiveItem(item, 'video')}
                                disabled={isResolving}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#1C1917] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5 text-[#92400E]" aria-hidden="true" />
                                <span>{isResolving ? 'جارٍ التجهيز...' : 'تجهيز رابط PDF'}</span>
                              </button>
                            )}

                            <a
                              href={item.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="فتح الصفحة الرسمية"
                              className="p-2 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded-md"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Empty State for Local Index */}
          {indexViewMode !== 'live' &&
            (indexViewMode === 'segments'
              ? filteredSegments.length === 0
              : filteredMedia.length === 0) && (
              <div className="bg-white border border-[#E5DFD3] rounded-lg p-10 text-center space-y-3">
                <Search className="w-7 h-7 text-[#78716C] mx-auto" aria-hidden="true" />
                <h3 className="font-editorial text-xl font-bold text-[#1C1917]">
                  لا توجد نتائج مطابقة في الفهرس المختار
                </h3>
                <p className="text-sm text-[#57534E] max-w-md mx-auto">
                  يمكنك البحث مباشرة في أرشيف الموقع الرسمي أو إعادة ضبط الفلاتر لعرض جميع السلاسل والمقاطع.
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  {query.trim() && (
                    <button
                      type="button"
                      onClick={() => handleSubmitFatwa(query)}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md cursor-pointer"
                    >
                      اطلب الفتوى الآن
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIndexViewMode('live');
                      setLiveQuery(query);
                      void fetchLiveSiteArchive(query, 'all');
                    }}
                    className="px-4 py-2 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] rounded-md cursor-pointer"
                  >
                    البحث في أرشيف الموقع المباشر
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setCategoryFilter('الكل');
                      setMediaTypeFilter('الكل');
                      setSeriesFilter('الكل');
                      setShowSavedOnly(false);
                    }}
                    className="px-4 py-2 text-xs font-medium text-[#1C1917] border border-[#D6CEBE] rounded-md cursor-pointer"
                  >
                    إعادة ضبط الفهرس
                  </button>
                </div>
              </div>
            )}

          {/* View 1: Flat Timecoded Fatwa Index with Video OR Sleep-Safe Audio Selection */}
          {indexViewMode === 'segments' && filteredSegments.length > 0 && (
            <div className="bg-white border border-[#E5DFD3] rounded-lg divide-y divide-[#E5DFD3]">
              {filteredSegments.map(({ media, segment }, index) => {
                const saved = isBookmarked(segment.id);
                const isThisAudioPlaying =
                  bgAudio.activeTrack?.segment.id === segment.id && bgAudio.isPlaying;
                return (
                  <article
                    key={segment.id}
                    className="p-4 sm:p-5 hover:bg-[#FBF9F5] transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                        <span className="font-mono-num text-[#78716C]">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[#14532D]">{media.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{media.series}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num text-[#92400E] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {segment.startTime} — {segment.endTime}
                        </span>
                      </div>

                      <h3 className="font-editorial text-lg sm:text-xl font-bold text-[#1C1917]">
                        {segment.topic}
                      </h3>

                      <p className="text-sm text-[#57534E] line-clamp-2 max-w-3xl">
                        {segment.fatwaAnswer}
                      </p>

                      <div className="text-xs text-[#78716C]">
                        المصدر: {media.title}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleBookmark(segment.id)}
                        aria-label={saved ? 'إزالة من المحفوظات' : 'حفظ في المفضلة'}
                        className={`p-2 rounded-md border transition-colors cursor-pointer ${
                          saved
                            ? 'bg-[#14532D] text-white border-[#14532D]'
                            : 'bg-[#FBF9F5] text-[#57534E] border-[#D6CEBE] hover:text-[#1C1917]'
                        }`}
                      >
                        <Bookmark className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handlePlayAudioDirect(media, segment.id)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isThisAudioPlaying
                            ? 'bg-[#1C1917] text-white border-[#1C1917]'
                            : 'bg-[#F3EFE6] text-[#14532D] border-[#D6CEBE] hover:bg-[#EAE3D5]'
                        }`}
                      >
                        <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isThisAudioPlaying ? 'يستمع الآن' : 'صوت (سكون)'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setActivePlayer({ media, segmentId: segment.id, mode: 'video' })
                        }
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>تشغيل فيديو</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* View 2 & Media Anchor: Media Library Cards */}
          {indexViewMode !== 'live' && (
            <div id="media-catalog" className={indexViewMode === 'media' ? '' : 'mt-12'}>
              {indexViewMode === 'segments' && filteredMedia.length > 0 && (
                <div className="flex items-center justify-between gap-4 mb-6">
                  <div>
                    <span className="text-xs font-medium text-[#92400E]">
                      مكتبة التسجيلات الكاملة
                    </span>
                    <h2 className="font-editorial text-2xl font-bold text-[#1C1917] mt-0.5">
                      أرشيف الفيديوهات والمحاضرات والمقاطع
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIndexViewMode('media');
                      setActiveNavSection('media');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] hover:underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>عرض المكتبة كاملة</span>
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              {filteredMedia.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredMedia.map((media) => (
                    <article
                      key={media.id}
                      className="bg-white border border-[#E5DFD3] rounded-lg overflow-hidden flex flex-col justify-between"
                    >
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setActivePlayer({
                              media,
                              segmentId: media.segments[0]?.id,
                              mode: 'video',
                            })
                          }
                          className="w-full relative aspect-[4/3] bg-[#F3EFE6] overflow-hidden border-b border-[#E5DFD3] block text-right group cursor-pointer"
                        >
                          <img
                            src={media.coverImage}
                            alt={media.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex flex-col justify-between p-3.5 text-white text-xs">
                            <div className="flex justify-end">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#14532D]/90 text-white font-medium">
                                <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                                <span>تشغيل</span>
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono-num">{media.accessionCode}</span>
                              <span className="font-mono-num">
                                {media.mediaType} · {media.duration}
                              </span>
                            </div>
                          </div>
                        </button>

                        <div className="p-5 space-y-3">
                          <div className="flex items-center gap-2 text-xs text-[#57534E]">
                            <span className="text-[#14532D] font-medium">{media.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{media.series}</span>
                          </div>

                          <h3 className="font-editorial text-xl font-bold text-[#1C1917] leading-snug">
                            {media.title}
                          </h3>

                          <p className="text-sm text-[#57534E] leading-relaxed line-clamp-2">
                            {media.summary}
                          </p>

                          {/* Inner Timestamp Preview */}
                          <div className="pt-2 border-t border-[#F0ECE1] space-y-1.5">
                            <span className="text-xs font-semibold text-[#57534E] block">
                              فهرس المقاطع الداخلية ({media.segments.length}):
                            </span>
                            {media.segments.map((seg) => (
                              <button
                                key={seg.id}
                                type="button"
                                onClick={() =>
                                  setActivePlayer({ media, segmentId: seg.id, mode: 'video' })
                                }
                                className="w-full text-right text-xs text-[#1C1917] hover:text-[#14532D] flex items-center justify-between gap-2 py-1 cursor-pointer"
                              >
                                <span className="truncate">{seg.topic}</span>
                                <span className="font-mono-num text-[#92400E] shrink-0">
                                  {seg.startTime}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="px-5 pb-5 pt-2 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setActivePlayer({
                              media,
                              segmentId: media.segments[0]?.id,
                              mode: 'video',
                            })
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Video className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>فيديو</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            handlePlayAudioDirect(media, media.segments[0]?.id)
                          }
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>صوت (سكون)</span>
                        </button>

                        <a
                          href={media.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`فتح ${media.title} على الموقع الرسمي`}
                          className="p-2 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded-md transition-colors"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section: Scholarly Series Index & Complete 316-Book PDF Catalog */}
        <BooksCatalogSection
          indexedSeriesList={indexedSeriesList}
          showAllBooksCatalog={showAllBooksCatalog}
          onToggleAllBooksCatalog={setShowAllBooksCatalog}
          onOpenSeries={(seriesName) => {
            setIndexViewMode('media');
            setCategoryFilter('الكل');
            setMediaTypeFilter('الكل');
            setQuery('');
            setShowSavedOnly(false);
            setIsCuratedSeriesOpen(true);
            setSeriesFilter(seriesName);
            setActiveNavSection('media');
            scrollToElement('selected-series-panel');
          }}
          onOpenAllMedia={() => handleSelectNavSection('media')}
          onOpenPlayer={(media, segmentId) =>
            setActivePlayer({ media, segmentId, mode: 'video' })
          }
        />
      </main>

      <footer
        className={`bg-[#FBF9F5] border-t border-[#E5DFD3] py-6 ${
          bgAudio.activeTrack ? 'pb-28 sm:pb-24' : ''
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#57534E]">
          <p>
            أرشيف وفهرس دروس وفتاوى فضيلة الشيخ مصطفى بن العدوي — متصل بمحتوى{' '}
            <a
              href="https://mostafaaladwy.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#14532D] hover:underline underline-offset-4"
            >
              mostafaaladwy.com
            </a>{' '}
            و{' '}
            <a
              href="https://www.youtube.com/@mostafaaladwy/featured"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#92400E] hover:underline underline-offset-4"
            >
              @mostafaaladwy
            </a>{' '}
            و{' '}
            <a
              href="https://www.youtube.com/@ftawamostafaaladwy/featured"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#92400E] hover:underline underline-offset-4"
            >
              @ftawamostafaaladwy
            </a>{' '}
            و{' '}
            <a
              href="https://www.youtube.com/@%D8%B1%D9%88%D8%A7%D8%A6%D8%B9-%D8%A7%D9%84%D8%B4%D9%8A%D8%AE.%D9%85%D8%B5%D8%B7%D9%81%D9%8A.%D8%A7%D9%84%D8%B9%D8%AF%D9%88%D9%8A1/featured"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#92400E] hover:underline underline-offset-4"
            >
              روائع الشيخ
            </a>{' '}
            و{' '}
            <a
              href="https://www.youtube.com/@Mostafa_ElAdawy/featured"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#92400E] hover:underline underline-offset-4"
            >
              @Mostafa_ElAdawy
            </a>
          </p>
          <div className="flex items-center gap-4">
            <span>الفتاوى المحفوظة محلياً: {bookmarkedIds.length}</span>
            <button
              type="button"
              onClick={() => {
                setActiveNavSection('fatwa');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="text-[#1C1917] hover:text-[#14532D] hover:underline underline-offset-4 cursor-pointer"
            >
              العودة للأعلى
            </button>
          </div>
        </div>
      </footer>

      <PersistentAudioDock
        activeTrack={bgAudio.activeTrack}
        isPlaying={bgAudio.isPlaying}
        isLoading={bgAudio.isLoadingAudio}
        error={bgAudio.audioError}
        currentTime={bgAudio.currentTime}
        duration={bgAudio.duration}
        playbackRate={bgAudio.playbackRate}
        onTogglePlayPause={() => void bgAudio.togglePlayPause()}
        onNext={() => void bgAudio.playNextTrack()}
        onPrevious={() => void bgAudio.playPreviousTrack()}
        onSeek={bgAudio.seekTo}
        onChangeRate={bgAudio.setPlaybackRate}
        onOpenPlayer={(media, segmentId) =>
          setActivePlayer({ media, segmentId, mode: 'audio' })
        }
        onClose={bgAudio.stopAudio}
      />

      <ScholarAssistantDrawer
        isOpen={isAssistantOpen}
        onOpen={() => setIsAssistantOpen(true)}
        onClose={() => setIsAssistantOpen(false)}
        hasAudioDock={Boolean(bgAudio.activeTrack)}
        onOpenSegment={(mediaId, segmentId, mode) => {
          const media = ARCHIVE_MEDIA.find((m) => m.id === mediaId);
          if (!media) return;
          setIsAssistantOpen(false);
          if (mode === 'audio') {
            handlePlayAudioDirect(media, segmentId);
          } else {
            setActivePlayer({ media, segmentId, mode: 'video' });
          }
        }}
        onPlayYouTubeVideo={(video, mode) => {
          setIsAssistantOpen(false);
          handlePlayYouTubeVideo(video, mode);
        }}
        onPlayLiveItem={(item, mode) => {
          setIsAssistantOpen(false);
          void handleResolveAndPlayLiveItem(item, mode);
        }}
      />

      {activeTextFatwa && (
        <div
          className="fixed inset-0 z-50 bg-[#1C1917]/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="text-fatwa-modal-title"
        >
          <div className="bg-[#FBF9F5] border-t sm:border border-[#D6CEBE] rounded-t-xl sm:rounded-lg max-w-2xl w-full p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#E5DFD3] pb-3">
              <div>
                <span className="text-xs font-medium text-[#92400E]">
                  مادة علمية نصية من mostafaaladwy.com · {activeTextFatwa.item.date}
                </span>
                <h3
                  id="text-fatwa-modal-title"
                  className="font-editorial text-xl font-bold text-[#1C1917] mt-1"
                >
                  {activeTextFatwa.item.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveTextFatwa(null)}
                aria-label="إغلاق نافذة الفتوى"
                className="p-1.5 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm sm:text-base leading-loose text-[#1C1917] bg-white border border-[#E5DFD3] rounded-md p-4 max-h-80 overflow-y-auto">
              {activeTextFatwa.textExcerpt}
            </p>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const media = buildDynamicMedia(activeTextFatwa.item, '6NO7g2OUfIY');
                  media.segments[0].fatwaAnswer = activeTextFatwa.textExcerpt;
                  media.segments[0].transcriptSnippet = activeTextFatwa.textExcerpt.slice(0, 260);
                  handlePlayAudioDirect(media, media.segments[0].id);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md cursor-pointer"
              >
                <Headphones className="w-4 h-4" aria-hidden="true" />
                <span>استماع صوتي (وضع السكون)</span>
              </button>

              <div className="flex items-center gap-2">
                {activeTextFatwa.pdfUrl && (
                  <a
                    href={activeTextFatwa.pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#92400E] hover:bg-[#78350F] rounded-md"
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>فتح PDF</span>
                  </a>
                )}

                <a
                  href={activeTextFatwa.item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md"
                >
                  <span>فتح الصفحة الرسمية كاملة</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {activePlayer && (
        <MediaTimestampPlayer
          media={activePlayer.media}
          initialSegmentId={activePlayer.segmentId}
          initialMode={activePlayer.mode || 'video'}
          isBookmarked={isBookmarked}
          onToggleBookmark={toggleBookmark}
          onClose={() => setActivePlayer(null)}
          audioActiveSegmentId={bgAudio.activeTrack?.segment.id}
          isAudioPlaying={bgAudio.isPlaying}
          isAudioLoading={bgAudio.isLoadingAudio}
          audioError={bgAudio.audioError}
          audioCurrentTime={bgAudio.currentTime}
          audioDuration={bgAudio.duration}
          autoAdvance={bgAudio.autoAdvance}
          wakeLockEnabled={bgAudio.wakeLockEnabled}
          wakeLockSupported={bgAudio.wakeLockSupported}
          onStartBackgroundAudio={(media, segId) =>
            void bgAudio.startAudioTrack(media, segId)
          }
          onToggleAudioPlayPause={() => void bgAudio.togglePlayPause()}
          onNextAudioTrack={() => void bgAudio.playNextTrack()}
          onPrevAudioTrack={() => void bgAudio.playPreviousTrack()}
          onSeekAudio={bgAudio.seekTo}
          onToggleAutoAdvance={bgAudio.setAutoAdvance}
          onToggleWakeLock={() => void bgAudio.toggleWakeLock()}
        />
      )}
    </div>
  );
}
