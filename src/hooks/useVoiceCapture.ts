import { useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results?: {
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function useVoiceCapture(onTranscript: (text: string) => void) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>([
    18, 28, 42, 22, 36, 48, 24, 30, 40, 20,
  ]);

  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      cleanupAudioResources();
    };
  }, []);

  function cleanupAudioResources() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {
        // Ignore close errors
      });
      audioCtxRef.current = null;
    }
  }

  function tryBrowserSpeechFallback(): boolean {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const RecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!RecognitionCtor) return false;

    try {
      const rec = new RecognitionCtor();
      rec.lang = 'ar-EG';
      rec.interimResults = false;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        const spoken = event.results?.[0]?.[0]?.transcript?.trim();
        cleanupAudioResources();
        setIsRecording(false);
        if (spoken) {
          onTranscriptRef.current(spoken);
        } else {
          setVoiceError('لم يُلتقط كلام واضح، يرجى المحاولة مرة أخرى أو الكتابة.');
        }
      };
      rec.onerror = () => {
        cleanupAudioResources();
        setIsRecording(false);
        setVoiceError('يرجى السماح بالوصول إلى الميكروفون لاستخدام البحث الصوتي.');
      };
      rec.onend = () => {
        cleanupAudioResources();
        setIsRecording(false);
      };

      speechRecRef.current = rec;
      rec.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
      return true;
    } catch {
      return false;
    }
  }

  async function transcribeBlob(blob: Blob, mimeType: string) {
    setIsTranscribing(true);
    setVoiceError(null);
    try {
      const arrayBuffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const audioBase64 = btoa(binary);

      const response = await fetch('/api/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType }),
      });

      const data = (await response.json()) as { transcript?: string; error?: string };
      if (!response.ok || !data.transcript) {
        throw new Error(data.error || 'تعذر تحويل الصوت إلى نص.');
      }

      onTranscriptRef.current(data.transcript);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ في خدمة التفريغ الصوتي.';
      setVoiceError(msg);
    } finally {
      setIsTranscribing(false);
    }
  }

  async function startRecording() {
    setVoiceError(null);

    if (
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      if (tryBrowserSpeechFallback()) return;
      setVoiceError('المتصفح الحالي لا يدعم التسجيل الصوتي المباشر. يمكنك الكتابة في حقل البحث.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          audioCtxRef.current = audioCtx;
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          analyserRef.current = analyser;

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const updateBars = () => {
            if (!analyserRef.current) return;
            analyserRef.current.getByteFrequencyData(dataArray);
            const bars = Array.from({ length: 10 }, (_, idx) => {
              const val = dataArray[idx * 2] ?? 0;
              return Math.max(14, Math.min(100, Math.round((val / 255) * 100)));
            });
            setAudioLevels(bars);
            rafRef.current = requestAnimationFrame(updateBars);
          };
          updateBars();
        }
      } catch {
        // Ignore visualizer failure
      }

      const candidateMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : MediaRecorder.isTypeSupported('audio/mp4')
                ? 'audio/mp4'
                : undefined
          : undefined;

      const recorder = candidateMime
        ? new MediaRecorder(stream, { mimeType: candidateMime })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      const effectiveMime = candidateMime || recorder.mimeType || 'audio/webm';

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        cleanupAudioResources();
        setIsRecording(false);

        const blob = new Blob(audioChunksRef.current, { type: effectiveMime });
        if (blob.size < 350) {
          setVoiceError('التسجيل قصير جداً، يرجى التحدث بوضوح ثم إيقاف التسجيل.');
          return;
        }

        await transcribeBlob(blob, effectiveMime);
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);

      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch {
      cleanupAudioResources();
      setIsRecording(false);
      if (tryBrowserSpeechFallback()) return;
      setVoiceError(
        'يرجى السماح بالوصول إلى الميكروفون من إعدادات المتصفح لاستخدام البحث الصوتي.'
      );
    }
  }

  function stopRecording() {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecRef.current = null;
      cleanupAudioResources();
      setIsRecording(false);
      return;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  return {
    isRecording,
    isTranscribing,
    voiceError,
    setVoiceError,
    recordingSeconds,
    audioLevels,
    startRecording,
    stopRecording,
  };
}
