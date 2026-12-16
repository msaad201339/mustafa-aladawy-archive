import {
  Headphones,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Video,
  X,
} from 'lucide-react';
import type { ArchiveMediaItem, IndexedSegment } from '../data/archiveCatalog';

interface PersistentAudioDockProps {
  activeTrack: { media: ArchiveMediaItem; segment: IndexedSegment } | null;
  isPlaying: boolean;
  isLoading: boolean;
  error: string | null;
  currentTime: number;
  duration: number;
  playbackRate: number;
  onTogglePlayPause: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (seconds: number) => void;
  onChangeRate: (rate: number) => void;
  onOpenPlayer: (media: ArchiveMediaItem, segmentId: string) => void;
  onClose: () => void;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function PersistentAudioDock({
  activeTrack,
  isPlaying,
  isLoading,
  error,
  currentTime,
  duration,
  playbackRate,
  onTogglePlayPause,
  onNext,
  onPrevious,
  onSeek,
  onChangeRate,
  onOpenPlayer,
  onClose,
}: PersistentAudioDockProps) {
  if (!activeTrack) return null;

  const { media, segment } = activeTrack;
  const idx = media.segments.findIndex((s) => s.id === segment.id);
  const hasPrev = idx > 0;
  const hasNext = idx >= 0 && idx + 1 < media.segments.length;

  return (
    <div
      role="region"
      aria-label="مشغل الصوت المستمر في الخلفية"
      className="fixed bottom-0 inset-x-0 z-40 bg-[#1C1917] text-[#FBF9F5] border-t border-[#44403C] shadow-lg"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col gap-2">
        {/* Progress bar */}
        <div className="flex items-center gap-2 text-[11px] font-mono-num text-[#D6CEBE]">
          <span>{formatSec(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            value={duration > 0 ? currentTime : 0}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="شريط تقدم الصوت"
            className="flex-1 h-1.5 accent-[#22C55E] cursor-pointer"
          />
          <span>{formatSec(duration)}</span>
        </div>

        <div className="flex items-center justify-between gap-3">
          {/* Track info */}
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="hidden sm:inline-flex p-2 rounded bg-[#14532D] text-white shrink-0">
              <Headphones className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] text-[#D6CEBE] truncate">
                وضع الاستماع الصوتي (مستمر في وضع السكون) · {media.series}
              </div>
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                {segment.topic}
              </div>
              {error && <div className="text-[11px] text-amber-300">{error}</div>}
            </div>
          </div>

          {/* Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onPrevious}
              disabled={!hasPrev}
              aria-label="المقطع السابق"
              className="p-2 text-white/80 hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onTogglePlayPause}
              disabled={isLoading}
              aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
              className="w-9 h-9 inline-flex items-center justify-center rounded-full bg-[#14532D] hover:bg-[#166534] text-white cursor-pointer disabled:opacity-60"
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              disabled={!hasNext}
              aria-label="المقطع التالي"
              className="p-2 text-white/80 hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                const rates = [1, 1.25, 1.5];
                const nextRate = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
                onChangeRate(nextRate);
              }}
              className="hidden sm:inline-flex px-2 py-1 text-[11px] font-mono-num rounded border border-white/20 text-white/90 hover:bg-white/10 cursor-pointer"
            >
              {playbackRate}x
            </button>

            <button
              type="button"
              onClick={() => onOpenPlayer(media, segment.id)}
              className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border border-white/25 text-white hover:bg-white/10 cursor-pointer"
            >
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
              <span>فتح المشغل</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المشغل الصوتي"
              className="p-1.5 text-white/75 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
