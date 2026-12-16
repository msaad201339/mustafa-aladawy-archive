import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Clock,
  BookOpen,
  ExternalLink,
  Volume2,
  Loader2,
  X,
  Bookmark,
  Video,
  Headphones,
  FileSearch,
  Youtube,
} from 'lucide-react';
import type { ArchiveMediaItem } from '../data/archiveCatalog';
import type {
  BookContentMatch,
  BookContentSearchResponse,
  FatwaAskResponse,
  LiveSiteResult,
  YouTubeChannelVideoMatch,
} from '../types';

interface FatwaResultPanelProps {
  result: FatwaAskResponse | null;
  isLoading: boolean;
  error: string | null;
  resolvingItemId?: number | null;
  fallbackLinks?: Record<number, string>;
  onOpenSegment: (media: ArchiveMediaItem, segmentId: string, mode?: 'video' | 'audio') => void;
  onPlayLiveSiteItem: (item: LiveSiteResult, mode?: 'video' | 'audio') => void;
  onPlayYouTubeVideo: (video: YouTubeChannelVideoMatch, mode: 'video' | 'audio') => void;
  onSelectKeyword: (keyword: string) => void;
  isBookmarked: (segmentId: string) => boolean;
  onToggleBookmark: (segmentId: string) => void;
  onDismiss: () => void;
}

export function FatwaResultPanel({
  result,
  isLoading,
  error,
  resolvingItemId,
  fallbackLinks = {},
  onOpenSegment,
  onPlayLiveSiteItem,
  onPlayYouTubeVideo,
  onSelectKeyword,
  isBookmarked,
  onToggleBookmark,
  onDismiss,
}: FatwaResultPanelProps) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Inline inside-book PDF inspect state for matched books
  const [inspectingBookId, setInspectingBookId] = useState<number | null>(null);
  const [bookSearchCache, setBookSearchCache] = useState<Record<number, BookContentSearchResponse>>({});
  const [bookSearchError, setBookSearchError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    setBookSearchCache({});
    setBookSearchError(null);
    setInspectingBookId(null);
  }, [result?.question]);

  function handleDismissPanel() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    onDismiss();
  }

  if (!isLoading && !error && !result) {
    return null;
  }

  function speakViaBrowser(fullText: string): boolean {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(fullText.slice(0, 1200));
      utterance.lang = 'ar-EG';
      const voices = window.speechSynthesis.getVoices();
      const arVoice = voices.find((v) => v.lang.startsWith('ar'));
      if (arVoice) utterance.voice = arVoice;
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => {
        setIsSpeaking(false);
        setTtsError('تعذر تشغيل القراءة الصوتية على هذا المتصفح.');
      };
      window.speechSynthesis.speak(utterance);
      return true;
    } catch {
      return false;
    }
  }

  async function handleSpeakSummary() {
    if (!result) return;
    setTtsError(null);
    if (audioRef.current) {
      audioRef.current.pause();
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const fullText = `${result.scholarlySummary}. ${result.evidenceSummary}`;
    setIsSpeaking(true);
    try {
      const response = await fetch('/api/fatwa/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: fullText }),
      });
      const data = (await response.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!response.ok || !data.audioBase64) {
        if (speakViaBrowser(fullText)) return;
        throw new Error(data.error || 'تعذر تشغيل القراءة الصوتية.');
      }

      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      audio.onended = () => setIsSpeaking(false);
      audio.onerror = () => {
        if (!speakViaBrowser(fullText)) {
          setIsSpeaking(false);
          setTtsError('تعذر تشغيل الملف الصوتي.');
        }
      };
      await audio.play();
    } catch (err: unknown) {
      if (speakViaBrowser(fullText)) return;
      setIsSpeaking(false);
      setTtsError(err instanceof Error ? err.message : 'حدث خطأ أثناء القراءة الصوتية.');
    }
  }

  async function handleInspectBookContent(book: BookContentMatch) {
    if (!result?.question) return;
    if (bookSearchCache[book.bookId]) return;

    setInspectingBookId(book.bookId);
    setBookSearchError(null);
    try {
      const res = await fetch('/api/archive/search-book-content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: book.bookId,
          bookTitle: book.bookTitle,
          bookLink: book.bookUrl,
          query: result.question,
        }),
      });
      const data = (await res.json()) as BookContentSearchResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر البحث داخل صفحات الكتاب.');
      }
      setBookSearchCache((prev) => ({ ...prev, [book.bookId]: data }));
    } catch (err: unknown) {
      setBookSearchError(
        err instanceof Error ? err.message : 'تعذر فحص ملف PDF لهذا الكتاب.'
      );
    } finally {
      setInspectingBookId(null);
    }
  }

  const totalResultsCount = result
    ? result.matches.length +
      (result.liveSiteMatches?.length || 0) +
      (result.youtubeMatches?.length || 0) +
      (result.bookMatches?.length || 0)
    : 0;

  return (
    <section
      aria-live="polite"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-2"
    >
      <div className="bg-white border border-[#D6CEBE] rounded-lg p-5 sm:p-7">
        {isLoading && (
          <div className="py-10 flex flex-col items-center justify-center text-center gap-3">
            <Loader2 className="w-7 h-7 text-[#14532D] animate-spin" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-editorial text-xl font-bold text-[#1C1917]">
                جارٍ البحث في الفيديوهات والكتب وموقع الشيخ وقناتي اليوتيوب...
              </p>
              <p className="text-xs sm:text-sm text-[#57534E]">
                تُستخرج الفتوى ومقاطع الفيديو المطابقة والمراجع من الكتب بالتزامن
              </p>
            </div>
          </div>
        )}

        {!isLoading && error && (
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-editorial text-lg font-bold text-[#9A3412]">
                تعذر إتمام طلب الفتوى
              </h3>
              <p className="text-sm text-[#57534E] mt-1">{error}</p>
            </div>
            <button
              type="button"
              onClick={handleDismissPanel}
              aria-label="إغلاق الرسالة"
              className="p-1.5 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {!isLoading && !error && result && (
          <div className="space-y-6">
            {/* Dossier Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5DFD3] pb-4">
              <div className="space-y-1 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#92400E] font-medium">
                  <span>
                    {result.foundInLocalArchive
                      ? 'تم استخراج الفتوى من الفيديوهات والكتب المفهرسة'
                      : 'نتائج موثقة من الموقع الرسمي وقناتي اليوتيوب والكتب'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num">
                    {totalResultsCount} نتائج مطابقة (مرئية ومقروءة)
                  </span>
                </div>
                <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-[#1C1917]">
                  {result.question}
                </h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSpeakSummary}
                  disabled={isSpeaking}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#F3EFE6] hover:bg-[#EAE3D5] text-[#1C1917] border border-[#D6CEBE] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {isSpeaking ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      <span>جارٍ القراءة...</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
                      <span>استماع للخلاصة</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDismissPanel}
                  aria-label="إغلاق نتيجة الفتوى"
                  className="p-2 text-[#57534E] hover:text-[#1C1917] hover:bg-[#F3EFE6] rounded-md transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {ttsError && (
              <p className="text-xs text-[#9A3412] bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2">
                {ttsError}
              </p>
            )}

            {/* Scholarly Summary & Evidence */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-3">
                <span className="text-xs font-semibold text-[#57534E] block">
                  خلاصة الفتوى المستخرجة
                </span>
                <p className="text-base leading-loose text-[#1C1917] max-w-prose">
                  {result.scholarlySummary}
                </p>
              </div>

              <div className="lg:col-span-5 bg-[#FBF9F5] border border-[#E5DFD3] rounded-md p-4 space-y-2">
                <span className="text-xs font-semibold text-[#14532D] flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  الدليل والتأصيل
                </span>
                <p className="text-sm leading-relaxed text-[#292524]">
                  {result.evidenceSummary}
                </p>
              </div>
            </div>

            {/* 1. Matched Inner-Video / Lecture / Clip Timecoded Segments */}
            {result.matches.length > 0 && (
              <div className="space-y-3 pt-2 border-t border-[#E5DFD3]">
                <h3 className="font-editorial text-xl font-bold text-[#1C1917]">
                  المقاطع المستخرجة من داخل المحاضرات والفيديوهات
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {result.matches.map((match) => {
                    const saved = isBookmarked(match.segment.id);
                    return (
                      <article
                        key={match.segment.id}
                        className="bg-[#FBF9F5] border border-[#E5DFD3] rounded-md p-4 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-xs text-[#57534E]">
                            <span className="font-medium text-[#14532D]">
                              {match.media.mediaType} · {match.media.category}
                            </span>
                            <span className="font-mono-num text-[#92400E] inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" aria-hidden="true" />
                              {match.segment.startTime} — {match.segment.endTime}
                            </span>
                          </div>

                          <h4 className="font-editorial text-lg font-bold text-[#1C1917] leading-snug">
                            {match.segment.topic}
                          </h4>

                          <p className="text-xs text-[#57534E] leading-relaxed">
                            من تسجيل: {match.media.title}
                          </p>

                          <blockquote className="text-xs sm:text-sm text-[#292524] italic py-2 border-y border-[#E5DFD3] leading-relaxed">
                            «{match.quoteFromLecture || match.segment.transcriptSnippet}»
                          </blockquote>

                          <p className="text-xs text-[#57534E]">
                            <span className="font-semibold text-[#1C1917]">وجه الصلة: </span>
                            {match.relevanceReason}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2">
                          <button
                            type="button"
                            onClick={() => onOpenSegment(match.media, match.segment.id, 'video')}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>فيديو</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenSegment(match.media, match.segment.id, 'audio')}
                            className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>صوت</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onToggleBookmark(match.segment.id)}
                            aria-label={saved ? 'إزالة من المحفوظات' : 'حفظ الفتوى'}
                            className={`p-2 rounded border transition-colors cursor-pointer ${
                              saved
                                ? 'bg-[#14532D] text-white border-[#14532D]'
                                : 'bg-white text-[#57534E] border-[#D6CEBE] hover:text-[#1C1917]'
                            }`}
                          >
                            <Bookmark className="w-4 h-4" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2. Live Videos from ALL 4 Indexed YouTube Channels */}
            {result.youtubeMatches && result.youtubeMatches.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-[#E5DFD3]">
                <h3 className="font-editorial text-xl font-bold text-[#1C1917] flex items-center gap-2">
                  <Youtube className="w-5 h-5 text-[#92400E]" aria-hidden="true" />
                  <span>فيديوهات مطابقة من القنوات الأربع على يوتيوب</span>
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {result.youtubeMatches.map((vid) => (
                    <article
                      key={`${vid.channelHandle}-${vid.videoId}`}
                      className="bg-[#FBF9F5] border border-[#E5DFD3] rounded-md p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs text-[#57534E]">
                          <span className="font-medium text-[#14532D] truncate">
                            {vid.channelName}
                            {vid.sectionCategory ? ` · ${vid.sectionCategory}` : ''}
                          </span>
                          {vid.lengthText && (
                            <span className="font-mono-num text-[#92400E] shrink-0">
                              {vid.lengthText}
                            </span>
                          )}
                        </div>
                        <h4 className="font-editorial text-base font-bold text-[#1C1917] leading-snug">
                          {vid.title}
                        </h4>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onPlayYouTubeVideo(vid, 'video')}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Video className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>فيديو</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onPlayYouTubeVideo(vid, 'audio')}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>صوت</span>
                        </button>

                        <a
                          href={`https://www.youtube.com/watch?v=${vid.videoId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="فتح الفيديو على يوتيوب"
                          className="p-2 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}

            {/* 3. Matching Books & Inside-PDF Search */}
            {result.bookMatches && result.bookMatches.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-[#E5DFD3]">
                <h3 className="font-editorial text-xl font-bold text-[#1C1917] flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-[#14532D]" aria-hidden="true" />
                  <span>كتب ومؤلفات مرتبطة بموضوع البحث (قابلة للبحث داخل صفحات PDF)</span>
                </h3>

                {bookSearchError && (
                  <p className="text-xs text-[#9A3412] bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2">
                    {bookSearchError}
                  </p>
                )}

                <div className="space-y-3">
                  {result.bookMatches.map((book) => {
                    const inspected = bookSearchCache[book.bookId];
                    const isInspecting = inspectingBookId === book.bookId;

                    return (
                      <div
                        key={book.bookId}
                        className="bg-[#FBF9F5] border border-[#E5DFD3] rounded-md p-4 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <h4 className="font-editorial text-lg font-bold text-[#1C1917]">
                              {book.bookTitle}
                            </h4>
                            <p className="text-xs text-[#57534E]">{book.excerpt}</p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleInspectBookContent(book)}
                              disabled={isInspecting}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                            >
                              {isInspecting ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  <span>جارٍ البحث داخل الصفحات...</span>
                                </>
                              ) : (
                                <>
                                  <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>بحث داخل هذا الكتاب (PDF)</span>
                                </>
                              )}
                            </button>

                            <a
                              href={
                                book.pdfUrl ||
                                `/api/archive/book-pdf-redirect?url=${encodeURIComponent(
                                  book.bookUrl
                                )}`
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded whitespace-nowrap"
                            >
                              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>فتح PDF</span>
                            </a>
                          </div>
                        </div>

                        {inspected && (
                          <div className="pt-3 border-t border-[#E5DFD3] space-y-2">
                            <p className="text-xs sm:text-sm text-[#1C1917] leading-relaxed">
                              {inspected.summary}
                            </p>
                            {inspected.passages.map((p, idx) => (
                              <div
                                key={`${p.pageNumber}-${idx}`}
                                className="bg-white border border-[#E5DFD3] rounded p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <div className="space-y-1">
                                  <span className="font-mono-num text-xs font-semibold text-[#92400E]">
                                    صفحة {p.pageNumber} · {p.topic}
                                  </span>
                                  <p className="text-xs text-[#292524]">«{p.quote}»</p>
                                </div>
                                {inspected.pdfUrl && (
                                  <a
                                    href={`${inspected.pdfUrl}#page=${p.pageNumber}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#14532D] rounded whitespace-nowrap shrink-0"
                                  >
                                    <span>صفحة {p.pageNumber}</span>
                                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 4. Live Matches Directly from mostafaaladwy.com */}
            {result.liveSiteMatches && result.liveSiteMatches.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-[#E5DFD3]">
                <h3 className="font-editorial text-xl font-bold text-[#1C1917]">
                  نتائج مباشرة من أرشيف mostafaaladwy.com
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {result.liveSiteMatches.map((item) => {
                    const isResolving = resolvingItemId === item.id;
                    const fallbackHref = fallbackLinks[item.id];
                    return (
                      <article
                        key={`${item.kind}-${item.id}`}
                        className="bg-[#FBF9F5] border border-[#E5DFD3] rounded-md p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs text-[#57534E]">
                            <span className="font-medium text-[#92400E]">
                              {item.kind === 'fatwa' ? 'فتوى مرئية' : 'درس مرئي'}
                            </span>
                            <span className="font-mono-num">{item.date}</span>
                          </div>
                          <h4 className="font-editorial text-base font-bold text-[#1C1917] leading-snug">
                            {item.title}
                          </h4>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          {fallbackHref ? (
                            <a
                              href={fallbackHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded transition-colors whitespace-nowrap"
                            >
                              <span>فتح الفتوى على الموقع</span>
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            </a>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => onPlayLiveSiteItem(item, 'video')}
                                disabled={isResolving}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                              >
                                {isResolving ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                    <span>جارٍ التجهيز...</span>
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
                                onClick={() => onPlayLiveSiteItem(item, 'audio')}
                                disabled={isResolving}
                                className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-medium text-[#14532D] bg-white hover:bg-[#F3EFE6] border border-[#D6CEBE] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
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
                            className="p-2 text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded bg-white"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Grounded Web Citations */}
            {result.webCitations.length > 0 && (
              <div className="pt-3 border-t border-[#E5DFD3] space-y-2">
                <span className="text-xs font-semibold text-[#57534E] block">
                  روابط مرجعية من البحث المباشر:
                </span>
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
                  {result.webCitations.map((cite) => (
                    <a
                      key={cite.url}
                      href={cite.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#14532D] hover:underline underline-offset-4"
                    >
                      <span>{cite.title || cite.url}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Suggested Index Keywords */}
            {result.suggestedKeywords.length > 0 && (
              <div className="pt-3 border-t border-[#F0ECE1] flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#57534E]">
                <span className="font-medium text-[#1C1917]">مواضيع ذات صلة في الفهرس:</span>
                {result.suggestedKeywords.map((kw, idx) => (
                  <span key={kw} className="inline-flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectKeyword(kw)}
                      className="hover:text-[#14532D] hover:underline underline-offset-4 cursor-pointer"
                    >
                      {kw}
                    </button>
                    {idx < result.suggestedKeywords.length - 1 && (
                      <span className="text-[#D6CEBE]" aria-hidden="true">·</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
