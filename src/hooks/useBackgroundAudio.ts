import { useCallback, useEffect, useRef, useState } from 'react';
import { HERO_IMAGE_PATH, type ArchiveMediaItem, type IndexedSegment } from '../data/archiveCatalog';

interface AudioTrackState {
  media: ArchiveMediaItem;
  segment: IndexedSegment;
}

interface UseBackgroundAudioReturn {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  activeTrack: AudioTrackState | null;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  audioError: string | null;
  currentTime: number;
  duration: number;
  playbackRate: number;
  autoAdvance: boolean;
  wakeLockEnabled: boolean;
  wakeLockSupported: boolean;
  startAudioTrack: (media: ArchiveMediaItem, segmentId?: string) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  playNextTrack: () => Promise<void>;
  playPreviousTrack: () => Promise<void>;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  setAutoAdvance: (enabled: boolean) => void;
  toggleWakeLock: () => Promise<void>;
  stopAudio: () => void;
  audioElementHandlers: {
    onTimeUpdate: (e: React.SyntheticEvent<HTMLAudioElement>) => void;
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLAudioElement>) => void;
    onEnded: () => void;
    onPlay: () => void;
    onPause: () => void;
  };
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const byteChars = atob(base64);
  const byteNums = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i += 1) {
    byteNums[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([byteNums], { type: mimeType });
  return URL.createObjectURL(blob);
}

export function useBackgroundAudio(): UseBackgroundAudioReturn {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlCacheRef = useRef<Map<string, string>>(new Map());
  const wakeLockSentinelRef = useRef<WakeLockSentinel | null>(null);
  const requestIdRef = useRef<number>(0);

  const [activeTrack, setActiveTrack] = useState<AudioTrackState | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [wakeLockEnabled, setWakeLockEnabled] = useState(false);

  const wakeLockSupported =
    typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  const fetchOrGetAudioUrl = useCallback(async (segment: IndexedSegment): Promise<string> => {
    if (segment.audioUrl) return segment.audioUrl;

    const cached = audioUrlCacheRef.current.get(segment.id);
    if (cached) return cached;

    const textParts = [
      segment.topic,
      segment.fatwaAnswer,
      segment.evidence,
      segment.transcriptSnippet,
    ]
      .filter(Boolean)
      .join('. ');

    const response = await fetch('/api/fatwa/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: textParts }),
    });

    const data = (await response.json()) as {
      audioBase64?: string;
      mimeType?: string;
      error?: string;
    };

    if (!response.ok || !data.audioBase64) {
      throw new Error(data.error || 'تعذر تجهيز البث الصوتي لهذا المقطع.');
    }

    const blobUrl = base64ToBlobUrl(data.audioBase64, data.mimeType || 'audio/wav');
    audioUrlCacheRef.current.set(segment.id, blobUrl);
    return blobUrl;
  }, []);

  const prefetchNextSegment = useCallback(
    (media: ArchiveMediaItem, currentSegId: string) => {
      const idx = media.segments.findIndex((s) => s.id === currentSegId);
      if (idx >= 0 && idx + 1 < media.segments.length) {
        const nextSeg = media.segments[idx + 1];
        if (!audioUrlCacheRef.current.has(nextSeg.id)) {
          void fetchOrGetAudioUrl(nextSeg).catch(() => {
            // Ignore background prefetch errors
          });
        }
      }
    },
    [fetchOrGetAudioUrl]
  );

  const usingSpeechFallbackRef = useRef(false);

  const stopSpeechFallback = useCallback(() => {
    usingSpeechFallbackRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const startAudioTrack = useCallback(
    async (media: ArchiveMediaItem, segmentId?: string) => {
      const targetSeg =
        media.segments.find((s) => s.id === segmentId) || media.segments[0];
      if (!targetSeg) return;

      const myRequestId = ++requestIdRef.current;
      stopSpeechFallback();
      setActiveTrack({ media, segment: targetSeg });
      setAudioError(null);
      setIsLoadingAudio(true);

      try {
        const audioUrl = await fetchOrGetAudioUrl(targetSeg);
        if (requestIdRef.current !== myRequestId) return;

        const audio = audioRef.current;
        if (!audio) return;

        audio.src = audioUrl;
        audio.playbackRate = playbackRate;
        await audio.play();
        setIsPlaying(true);

        prefetchNextSegment(media, targetSeg.id);
      } catch (err: unknown) {
        if (requestIdRef.current !== myRequestId) return;
        // Seamless browser Arabic SpeechSynthesis fallback if server TTS is unavailable/rate-limited
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            const textParts = [
              targetSeg.topic,
              targetSeg.fatwaAnswer,
              targetSeg.evidence,
              targetSeg.transcriptSnippet,
            ]
              .filter(Boolean)
              .join('. ')
              .slice(0, 1200);
            const utter = new SpeechSynthesisUtterance(textParts);
            utter.lang = 'ar-EG';
            utter.rate = playbackRate;
            const arVoice = window.speechSynthesis
              .getVoices()
              .find((v) => v.lang.startsWith('ar'));
            if (arVoice) utter.voice = arVoice;
            usingSpeechFallbackRef.current = true;
            utter.onend = () => {
              if (usingSpeechFallbackRef.current) {
                setIsPlaying(false);
                usingSpeechFallbackRef.current = false;
              }
            };
            utter.onerror = () => {
              usingSpeechFallbackRef.current = false;
              setIsPlaying(false);
            };
            window.speechSynthesis.speak(utter);
            setIsPlaying(true);
            return;
          } catch {
            // Fall through to error display
          }
        }
        setIsPlaying(false);
        setAudioError(
          err instanceof Error ? err.message : 'تعذر بدء التشغيل الصوتي.'
        );
      } finally {
        if (requestIdRef.current === myRequestId) {
          setIsLoadingAudio(false);
        }
      }
    },
    [fetchOrGetAudioUrl, playbackRate, prefetchNextSegment, stopSpeechFallback]
  );

  const togglePlayPause = useCallback(async () => {
    if (usingSpeechFallbackRef.current && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      if (isPlaying) {
        window.speechSynthesis.pause();
        setIsPlaying(false);
      } else {
        window.speechSynthesis.resume();
        setIsPlaying(true);
      }
      return;
    }

    const audio = audioRef.current;
    if (!audio || !activeTrack) return;

    if (audio.paused) {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setAudioError('اضغط على زر التشغيل لمتابعة الاستماع.');
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }, [activeTrack, isPlaying]);

  const playNextTrack = useCallback(async () => {
    if (!activeTrack) return;
    const { media, segment } = activeTrack;
    const idx = media.segments.findIndex((s) => s.id === segment.id);
    if (idx >= 0 && idx + 1 < media.segments.length) {
      await startAudioTrack(media, media.segments[idx + 1].id);
    }
  }, [activeTrack, startAudioTrack]);

  const playPreviousTrack = useCallback(async () => {
    if (!activeTrack) return;
    const { media, segment } = activeTrack;
    const idx = media.segments.findIndex((s) => s.id === segment.id);
    if (idx > 0) {
      await startAudioTrack(media, media.segments[idx - 1].id);
    } else if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }
  }, [activeTrack, startAudioTrack]);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(seconds)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration || seconds, seconds));
    setCurrentTime(audio.currentTime);
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    setPlaybackRateState(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  }, []);

  const stopAudio = useCallback(() => {
    requestIdRef.current += 1;
    stopSpeechFallback();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    setActiveTrack(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setAudioError(null);
  }, [stopSpeechFallback]);

  const acquireWakeLock = useCallback(async () => {
    if (!wakeLockSupported) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinelRef.current = sentinel;
      setWakeLockEnabled(true);
      sentinel.addEventListener('release', () => {
        if (wakeLockSentinelRef.current === sentinel) {
          wakeLockSentinelRef.current = null;
          setWakeLockEnabled(false);
        }
      });
    } catch {
      setWakeLockEnabled(false);
    }
  }, [wakeLockSupported]);

  const toggleWakeLock = useCallback(async () => {
    if (wakeLockSentinelRef.current) {
      await wakeLockSentinelRef.current.release();
      wakeLockSentinelRef.current = null;
      setWakeLockEnabled(false);
    } else {
      await acquireWakeLock();
    }
  }, [acquireWakeLock]);

  // Re-acquire wake lock if tab becomes visible again while user opted in
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && wakeLockEnabled && !wakeLockSentinelRef.current) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [wakeLockEnabled, acquireWakeLock]);

  // Sync MediaSession API for Mobile Lock Screen & Desktop Background Controls
  useEffect(() => {
    if (!('mediaSession' in navigator) || !activeTrack) return;

    const { media, segment } = activeTrack;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: segment.topic,
      artist: 'فضيلة الشيخ مصطفى العدوي',
      album: media.series,
      artwork: [
        { src: HERO_IMAGE_PATH, sizes: '512x512', type: 'image/jpeg' },
      ],
    });

    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';

    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported actions
      }
    };

    setHandler('play', () => {
      void togglePlayPause();
    });
    setHandler('pause', () => {
      void togglePlayPause();
    });
    setHandler('previoustrack', () => {
      void playPreviousTrack();
    });
    setHandler('nexttrack', () => {
      void playNextTrack();
    });
    setHandler('seekbackward', (details) => {
      const offset = details.seekOffset || 10;
      seekTo((audioRef.current?.currentTime || 0) - offset);
    });
    setHandler('seekforward', (details) => {
      const offset = details.seekOffset || 10;
      seekTo((audioRef.current?.currentTime || 0) + offset);
    });
  }, [activeTrack, isPlaying, togglePlayPause, playNextTrack, playPreviousTrack, seekTo]);

  const handleAudioEnded = useCallback(() => {
    setIsPlaying(false);
    if (autoAdvance && activeTrack) {
      const idx = activeTrack.media.segments.findIndex(
        (s) => s.id === activeTrack.segment.id
      );
      if (idx >= 0 && idx + 1 < activeTrack.media.segments.length) {
        void startAudioTrack(
          activeTrack.media,
          activeTrack.media.segments[idx + 1].id
        );
      }
    }
  }, [autoAdvance, activeTrack, startAudioTrack]);

  // Cleanup blob URLs on unmount
  useEffect(() => {
    const cache = audioUrlCacheRef.current;
    return () => {
      cache.forEach((url) => URL.revokeObjectURL(url));
      cache.clear();
      if (wakeLockSentinelRef.current) {
        void wakeLockSentinelRef.current.release();
      }
    };
  }, []);

  return {
    audioRef,
    activeTrack,
    isPlaying,
    isLoadingAudio,
    audioError,
    currentTime,
    duration,
    playbackRate,
    autoAdvance,
    wakeLockEnabled,
    wakeLockSupported,
    startAudioTrack,
    togglePlayPause,
    playNextTrack,
    playPreviousTrack,
    seekTo,
    setPlaybackRate,
    setAutoAdvance,
    toggleWakeLock,
    stopAudio,
    audioElementHandlers: {
      onTimeUpdate: (e: React.SyntheticEvent<HTMLAudioElement>) => {
        setCurrentTime(e.currentTarget.currentTime);
      },
      onLoadedMetadata: (e: React.SyntheticEvent<HTMLAudioElement>) => {
        setDuration(e.currentTarget.duration || 0);
      },
      onEnded: handleAudioEnded,
      onPlay: () => setIsPlaying(true),
      onPause: () => setIsPlaying(false),
    },
  };
}
