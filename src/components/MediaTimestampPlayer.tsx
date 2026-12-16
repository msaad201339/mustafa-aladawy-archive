import { useEffect, useState } from 'react';
import {
  X,
  Volume2,
  Bookmark,
  ExternalLink,
  Clock,
  Loader2,
  BookOpen,
  Video,
  Headphones,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Sun,
  Search,
  Sparkles,
  Mic,
  Square,
} from 'lucide-react';
import type { ArchiveMediaItem, IndexedSegment } from '../data/archiveCatalog';
import type { VideoInsideSearchResponse } from '../types';
import { matchesArabicSearch } from '../utils/arabicSearch';
import { useVoiceCapture } from '../hooks/useVoiceCapture';

export type PlayerMode = 'video' | 'audio';

interface MediaTimestampPlayerProps {
  media: ArchiveMediaItem;
  initialSegmentId?: string;
  initialMode?: PlayerMode;
  isBookmarked: (segmentId: string) => boolean;
  onToggleBookmark: (segmentId: string) => void;
  onClose: () => void;
  // Background audio engine controls
  audioActiveSegmentId?: string;
  isAudioPlaying: boolean;
  isAudioLoading: boolean;
  audioError: string | null;
  audioCurrentTime: number;
  audioDuration: number;
  autoAdvance: boolean;
  wakeLockEnabled: boolean;
  wakeLockSupported: boolean;
  onStartBackgroundAudio: (media: ArchiveMediaItem, segmentId: string) => void;
  onToggleAudioPlayPause: () => void;
  onNextAudioTrack: () => void;
  onPrevAudioTrack: () => void;
  onSeekAudio: (sec: number) => void;
  onToggleAutoAdvance: (val: boolean) => void;
  onToggleWakeLock: () => void;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function MediaTimestampPlayer({
  media,
  initialSegmentId,
  initialMode = 'video',
  isBookmarked,
  onToggleBookmark,
  onClose,
  audioActiveSegmentId,
  isAudioPlaying,
  isAudioLoading,
  audioError,
  audioCurrentTime,
  audioDuration,
  autoAdvance,
  wakeLockEnabled,
  wakeLockSupported,
  onStartBackgroundAudio,
  onToggleAudioPlayPause,
  onNextAudioTrack,
  onPrevAudioTrack,
  onSeekAudio,
  onToggleAutoAdvance,
  onToggleWakeLock,
}: MediaTimestampPlayerProps) {
  const initialSeg =
    media.segments.find((s) => s.id === initialSegmentId) || media.segments[0];

  const [activeSegment, setActiveSegment] = useState<IndexedSegment>(initialSeg);
  const [playerMode, setPlayerMode] = useState<PlayerMode>(initialMode);
  const [usePlaylistEmbed, setUsePlaylistEmbed] = useState<boolean>(
    Boolean(media.youtubePlaylistId && !initialSegmentId)
  );
  const [embedStartSeconds, setEmbedStartSeconds] = useState<number>(
    initialSeg?.youtubeStartSeconds ?? initialSeg?.startSeconds ?? 0
  );
  const [seekNonce, setSeekNonce] = useState<number>(0);

  // Inside-video search state
  const [insideVideoQuery, setInsideVideoQuery] = useState('');
  const [isSearchingVideo, setIsSearchingVideo] = useState(false);
  const [videoSearchError, setVideoSearchError] = useState<string | null>(null);
  const [videoSearchResult, setVideoSearchResult] = useState<VideoInsideSearchResponse | null>(null);

  async function runInsideVideoSearch(qText: string) {
    const q = qText.trim();
    if (!q) return;
    setIsSearchingVideo(true);
    setVideoSearchError(null);
    try {
      const res = await fetch('/api/archive/search-inside-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: activeSegment?.topic || media.title,
          youtubeId: activeYoutubeId,
          sourceUrl: media.sourceUrl,
          query: q,
        }),
      });
      const data = (await res.json()) as VideoInsideSearchResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر البحث داخل الفيديو.');
      }
      setVideoSearchResult(data);
    } catch (err: unknown) {
      setVideoSearchError(
        err instanceof Error ? err.message : 'تعذر تحليل الفيديو.'
      );
    } finally {
      setIsSearchingVideo(false);
    }
  }

  const insideVoice = useVoiceCapture((spoken) => {
    setInsideVideoQuery(spoken);
    void runInsideVideoSearch(spoken);
  });

  useEffect(() => {
    const targetSeg =
      media.segments.find((s) => s.id === initialSegmentId) || media.segments[0];
    if (targetSeg) {
      setActiveSegment(targetSeg);
      setEmbedStartSeconds(targetSeg.youtubeStartSeconds ?? targetSeg.startSeconds ?? 0);
      setSeekNonce((n) => n + 1);
    }
    setUsePlaylistEmbed(Boolean(media.youtubePlaylistId && !initialSegmentId));
    setPlayerMode(initialMode);
    setInsideVideoQuery('');
    setVideoSearchResult(null);
    setVideoSearchError(null);
  }, [media, initialSegmentId, initialMode]);

  // Keep active segment synced if background audio auto-advances while modal is open
  useEffect(() => {
    if (playerMode === 'audio' && audioActiveSegmentId) {
      const matched = media.segments.find((s) => s.id === audioActiveSegmentId);
      if (matched) {
        setActiveSegment(matched);
      }
    }
  }, [playerMode, audioActiveSegmentId, media.segments]);

  const activeYoutubeId = activeSegment?.youtubeId || media.youtubeId;
  const isPlaylistModeActive = Boolean(usePlaylistEmbed && media.youtubePlaylistId);
  const youtubeEmbedUrl = isPlaylistModeActive
    ? `https://www.youtube.com/embed/videoseries?list=${media.youtubePlaylistId}&autoplay=1&mute=0&playsinline=1&rel=0&hl=ar&modestbranding=1`
    : `https://www.youtube.com/embed/${activeYoutubeId}?start=${embedStartSeconds}&autoplay=1&mute=0&playsinline=1&rel=0&hl=ar&modestbranding=1`;
  const youtubeWatchUrl = isPlaylistModeActive
    ? `https://www.youtube.com/playlist?list=${media.youtubePlaylistId}`
    : `https://www.youtube.com/watch?v=${activeYoutubeId}${
        embedStartSeconds > 0 ? `&t=${embedStartSeconds}s` : ''
      }`;

  const isCurrentSegmentAudioActive = audioActiveSegmentId === activeSegment.id;

  function jumpToSegment(seg: IndexedSegment) {
    setActiveSegment(seg);
    setUsePlaylistEmbed(false);
    setEmbedStartSeconds(seg.youtubeStartSeconds ?? seg.startSeconds ?? 0);
    setSeekNonce((n) => n + 1);
    if (playerMode === 'audio') {
      onStartBackgroundAudio(media, seg.id);
    }
  }

  function switchToAudioMode() {
    setPlayerMode('audio');
    if (!isCurrentSegmentAudioActive || !isAudioPlaying) {
      onStartBackgroundAudio(media, activeSegment.id);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1917]/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="player-modal-title"
    >
      <div className="bg-[#FBF9F5] border-t sm:border border-[#D6CEBE] rounded-t-xl sm:rounded-lg max-w-6xl w-full max-h-[95vh] sm:max-h-[94vh] overflow-y-auto">
        {/* Modal Header */}
        <div className="sticky top-0 z-10 bg-[#FBF9F5] border-b border-[#E5DFD3] px-5 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] mb-1">
              <span className="font-mono-num text-[#92400E]">{media.accessionCode}</span>
              <span aria-hidden="true">·</span>
              <span>{media.mediaType}</span>
              <span aria-hidden="true">·</span>
              <span>{media.series}</span>
              <span aria-hidden="true">·</span>
              <span>{media.dateHijri}</span>
            </div>
            <h2
              id="player-modal-title"
              className="font-editorial text-xl sm:text-2xl font-bold text-[#1C1917]"
            >
              {media.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق المشغل"
            className="p-2 text-[#57534E] hover:text-[#1C1917] hover:bg-[#F3EFE6] rounded-md transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Video OR Background Sleep-Safe Audio Stage + Fatwa Dossier */}
          <div className="lg:col-span-7 space-y-4">
            {/* Explicit Video / Audio Mode Switcher + Wake Lock & External Links */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-md"
                role="tablist"
                aria-label="اختيار وضع التشغيل: فيديو أو صوت"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={playerMode === 'video'}
                  onClick={() => setPlayerMode('video')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    playerMode === 'video'
                      ? 'bg-white text-[#1C1917] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  <Video className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
                  <span>تشغيل فيديو</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={playerMode === 'audio'}
                  onClick={switchToAudioMode}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    playerMode === 'audio'
                      ? 'bg-white text-[#14532D] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  <Headphones className="w-3.5 h-3.5 text-[#92400E]" aria-hidden="true" />
                  <span>تشغيل صوت (يعمل في وضع السكون)</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                {wakeLockSupported && (
                  <button
                    type="button"
                    onClick={onToggleWakeLock}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      wakeLockEnabled
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-white text-[#57534E] border-[#D6CEBE] hover:text-[#1C1917]'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{wakeLockEnabled ? 'منع سكون الشاشة مفعّل' : 'إبقاء الشاشة مضاءة'}</span>
                  </button>
                )}

                <a
                  href={youtubeWatchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#14532D] hover:underline underline-offset-4 whitespace-nowrap"
                >
                  <span>فتح على يوتيوب</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
                <span className="text-[#D6CEBE]" aria-hidden="true">|</span>
                <a
                  href={media.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#57534E] hover:text-[#1C1917] hover:underline underline-offset-4 whitespace-nowrap"
                >
                  <span>
                    {media.sourceUrl.includes('youtube.com')
                      ? 'قناة الشيخ على يوتيوب'
                      : 'mostafaaladwy.com'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>

            {/* Stage */}
            {playerMode === 'video' ? (
              <div className="space-y-2">
                {media.youtubePlaylistId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#F3EFE6] border border-[#E5DFD3] rounded px-3 py-2">
                    <span className="text-[#57534E]">
                      {isPlaylistModeActive
                        ? 'وضع قائمة التشغيل الكاملة مفعل على يوتيوب'
                        : 'تشاهد الآن مقطعاً محدداً من القائمة'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setUsePlaylistEmbed((prev) => !prev)}
                      className="font-medium text-[#14532D] hover:underline underline-offset-4 cursor-pointer"
                    >
                      {isPlaylistModeActive
                        ? 'تشغيل المقطع المختار منفرداً'
                        : 'تشغيل القائمة كاملة على يوتيوب'}
                    </button>
                  </div>
                )}

                <div className="relative aspect-video rounded-md overflow-hidden border border-[#D6CEBE] bg-[#1C1917]">
                  <iframe
                    key={`${isPlaylistModeActive ? media.youtubePlaylistId : activeYoutubeId}-${embedStartSeconds}-${seekNonce}`}
                    src={youtubeEmbedUrl}
                    title={isPlaylistModeActive ? media.title : activeSegment.topic}
                    className="w-full h-full border-0"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                </div>
                <p className="text-xs text-[#57534E]">
                  للاستماع عند قفل شاشة الجوال أو في وضع السكون، اختر تبويب «تشغيل صوت» أعلاه ليستمر الصوت في الخلفية عبر مشغل النظام.
                </p>
              </div>
            ) : (
              <div className="relative rounded-md overflow-hidden border border-[#D6CEBE] bg-[#1C1917] text-white p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/80">
                  <span className="inline-flex items-center gap-1.5 text-[#86EFAC] font-medium">
                    <Headphones className="w-4 h-4" aria-hidden="true" />
                    <span>بث صوتي مستمر (يدعم قفل الشاشة والسكون)</span>
                  </span>
                  <span className="font-mono-num">
                    {activeSegment.startTime} — {activeSegment.endTime}
                  </span>
                </div>

                <div className="space-y-2">
                  <h3 className="font-editorial text-xl sm:text-2xl font-bold leading-snug">
                    {activeSegment.topic}
                  </h3>
                  <p className="text-xs sm:text-sm text-white/85 leading-relaxed line-clamp-3">
                    «{activeSegment.transcriptSnippet}»
                  </p>
                </div>

                {/* Progress Bar & Audio Controls */}
                <div className="space-y-3 pt-2 border-t border-white/15">
                  <div className="flex items-center gap-2 text-xs font-mono-num text-white/80">
                    <span>{formatSec(isCurrentSegmentAudioActive ? audioCurrentTime : 0)}</span>
                    <input
                      type="range"
                      min={0}
                      max={isCurrentSegmentAudioActive && audioDuration > 0 ? audioDuration : 100}
                      value={isCurrentSegmentAudioActive && audioDuration > 0 ? audioCurrentTime : 0}
                      onChange={(e) => onSeekAudio(Number(e.target.value))}
                      aria-label="شريط تقديم وتأخير الصوت"
                      className="flex-1 h-1.5 accent-[#22C55E] cursor-pointer"
                    />
                    <span>{formatSec(isCurrentSegmentAudioActive ? audioDuration : 0)}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={onPrevAudioTrack}
                        aria-label="المقطع السابق"
                        className="p-2 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      >
                        <SkipForward className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (!isCurrentSegmentAudioActive) {
                            onStartBackgroundAudio(media, activeSegment.id);
                          } else {
                            onToggleAudioPlayPause();
                          }
                        }}
                        disabled={isAudioLoading}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium bg-[#14532D] hover:bg-[#166534] text-white rounded-md transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {isAudioLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            <span>جارٍ تجهيز الصوت...</span>
                          </>
                        ) : isCurrentSegmentAudioActive && isAudioPlaying ? (
                          <>
                            <Pause className="w-4 h-4" aria-hidden="true" />
                            <span>إيقاف مؤقت</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                            <span>تشغيل الصوت الآن</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={onNextAudioTrack}
                        aria-label="المقطع التالي"
                        className="p-2 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      >
                        <SkipBack className="w-4 h-4" />
                      </button>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs text-white/85 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoAdvance}
                        onChange={(e) => onToggleAutoAdvance(e.target.checked)}
                        className="accent-[#22C55E]"
                      />
                      <span>تشغيل متواصل لمقاطع السلسلة</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {audioError && (
              <p className="text-xs text-[#9A3412] bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2">
                {audioError}
              </p>
            )}

            {/* Extracted Fatwa & Transcript Dossier */}
            <div className="bg-white border border-[#E5DFD3] rounded-md p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-[#F0ECE1] pb-3">
                <div>
                  <span className="text-xs font-medium text-[#92400E] block mb-1">
                    المسألة المستخرجة ({activeSegment.startTime} — {activeSegment.endTime})
                  </span>
                  <h4 className="font-editorial text-lg font-bold text-[#1C1917]">
                    {activeSegment.fatwaQuestion}
                  </h4>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={switchToAudioMode}
                    disabled={isAudioLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#F3EFE6] hover:bg-[#EAE3D5] text-[#1C1917] border border-[#D6CEBE] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    {isAudioLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
                    )}
                    <span>استماع صوتي</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleBookmark(activeSegment.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      isBookmarked(activeSegment.id)
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-[#FBF9F5] text-[#1C1917] border-[#D6CEBE] hover:bg-[#F3EFE6]'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isBookmarked(activeSegment.id) ? 'محفوظة' : 'حفظ'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 text-sm leading-relaxed text-[#1C1917]">
                <div>
                  <span className="text-xs font-semibold text-[#57534E] block mb-1">
                    خلاصة الحكم والفتوى:
                  </span>
                  <p>{activeSegment.fatwaAnswer}</p>
                </div>

                {activeSegment.evidence && (
                  <div className="bg-[#F3EFE6]/70 border border-[#E5DFD3] rounded p-3.5">
                    <span className="text-xs font-semibold text-[#14532D] flex items-center gap-1.5 mb-1">
                      <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      الدليل والمرجع الشرعي:
                    </span>
                    <p className="text-xs sm:text-sm text-[#1C1917]">{activeSegment.evidence}</p>
                  </div>
                )}

                {activeSegment.transcriptSnippet && (
                  <div>
                    <span className="text-xs font-semibold text-[#57534E] block mb-1">
                      من نص كلام الشيخ في التسجيل:
                    </span>
                    <blockquote className="font-editorial text-base italic text-[#292524] py-2 border-y border-[#E5DFD3]">
                      «{activeSegment.transcriptSnippet}»
                    </blockquote>
                  </div>
                )}
              </div>

              {activeSegment.tags.length > 0 && (
                <div className="pt-1 text-xs text-[#57534E]">
                  الكلمات المفتاحية: {activeSegment.tags.join(' · ')}
                </div>
              )}
            </div>
          </div>

          {/* Inner Video Search & Playlist Segments Index */}
          <aside className="lg:col-span-5 bg-white border border-[#E5DFD3] rounded-md p-4 sm:p-5 space-y-4">
            <div className="border-b border-[#E5DFD3] pb-3 space-y-2.5">
              <div>
                <h3 className="font-editorial text-lg font-bold text-[#1C1917]">
                  فهرس المقاطع والبحث داخل الفيديو ({media.segments.length})
                </h3>
                <p className="text-xs text-[#57534E] mt-0.5">
                  ابحث كتابةً أو بالصوت داخل مقاطع السلسلة ومحتوى الفيديو
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runInsideVideoSearch(insideVideoQuery);
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative flex-1 flex items-center">
                  <Search
                    className="w-3.5 h-3.5 text-[#78716C] absolute right-2.5 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={insideVideoQuery}
                    onChange={(e) => setInsideVideoQuery(e.target.value)}
                    placeholder="ابحث داخل محتوى الفيديو أو السلسلة..."
                    className="w-full h-8 pr-8 pl-2.5 text-xs bg-[#FBF9F5] border border-[#D6CEBE] rounded text-[#1C1917] focus:outline-none focus:border-[#14532D]"
                  />
                </div>

                {!insideVoice.isRecording ? (
                  <button
                    type="button"
                    onClick={() => void insideVoice.startRecording()}
                    disabled={insideVoice.isTranscribing || isSearchingVideo}
                    aria-label="بحث صوتي داخل محتوى الفيديو"
                    title="بحث بالصوت داخل محتوى الفيديو"
                    className="h-8 px-2 inline-flex items-center gap-1 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {insideVoice.isTranscribing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">صوت</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={insideVoice.stopRecording}
                    className="h-8 px-2 inline-flex items-center gap-1 text-xs font-medium text-white bg-[#9A3412] hover:bg-[#7C2D12] rounded whitespace-nowrap cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    <span>{insideVoice.recordingSeconds}ث</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={!insideVideoQuery.trim() || isSearchingVideo}
                  className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {isSearchingVideo ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>استخراج</span>
                </button>
              </form>

              {(videoSearchError || insideVoice.voiceError) && (
                <p className="text-xs text-[#9A3412]">
                  {videoSearchError || insideVoice.voiceError}
                </p>
              )}

              {videoSearchResult && (
                <div className="bg-[#FBF9F5] border border-[#D6CEBE] rounded p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#14532D]">نتيجة البحث داخل الفيديو</span>
                    <button
                      type="button"
                      onClick={() => setVideoSearchResult(null)}
                      className="text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[#1C1917] leading-relaxed">{videoSearchResult.summary}</p>
                  {videoSearchResult.highlights.map((h, i) => (
                    <div key={i} className="pt-1.5 border-t border-[#E5DFD3]">
                      <div className="font-semibold text-[#92400E]">
                        {h.topic} {h.timeHint ? `(${h.timeHint})` : ''}
                      </div>
                      <p className="text-[#292524]">{h.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="divide-y divide-[#F0ECE1] max-h-96 overflow-y-auto pl-1">
              {media.segments
                .filter((seg) => {
                  if (!insideVideoQuery.trim()) return true;
                  return matchesArabicSearch(
                    [seg.topic, seg.fatwaQuestion, seg.fatwaAnswer, seg.transcriptSnippet],
                    insideVideoQuery
                  );
                })
                .map((seg, index) => {
                  const isActive = seg.id === activeSegment.id;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => jumpToSegment(seg)}
                      className={`w-full text-right py-3.5 px-3 rounded transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                        isActive ? 'bg-[#F3EFE6]' : 'hover:bg-[#FBF9F5]'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs text-[#57534E]">
                          <span className="font-mono-num font-medium text-[#92400E]">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            {seg.startTime} — {seg.endTime}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[#1C1917] leading-snug">
                          {seg.topic}
                        </p>
                      </div>
                      <span className="text-xs font-medium text-[#14532D] whitespace-nowrap shrink-0 mt-1">
                        {isActive ? 'قيد التشغيل' : 'تشغيل'}
                      </span>
                    </button>
                  );
                })}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
