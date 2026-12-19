import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  Headphones,
  Loader2,
  MessageSquareText,
  Mic,
  RotateCcw,
  Send,
  Square,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AssistantChatResponse,
  AssistantMessage,
  AssistantSource,
  LiveSiteResult,
  YouTubeChannelVideoMatch,
} from '../types';
import { useVoiceCapture } from '../hooks/useVoiceCapture';

interface ScholarAssistantDrawerProps {
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  hasAudioDock: boolean;
  onOpenSegment: (mediaId: string, segmentId: string, mode: 'video' | 'audio') => void;
  onPlayYouTubeVideo: (video: YouTubeChannelVideoMatch, mode: 'video' | 'audio') => void;
  onPlayLiveItem: (item: LiveSiteResult, mode: 'video' | 'audio') => void;
}

const SESSION_STORAGE_KEY = 'aladwy_assistant_messages_v1';

const STARTER_QUESTIONS = [
  'ما حكم المسح على الجوربين ومدة المسح؟',
  'ما شروط قصر الصلاة والجمع في السفر؟',
  'أريد دروس تفسير سورة البقرة والكهف',
  'ما أبرز مؤلفات الشيخ في فقه الأسرة والعبادات؟',
];

function createWelcomeMessage(): AssistantMessage {
  return {
    id: 'welcome',
    role: 'assistant',
    text: 'السلام عليكم ورحمة الله وبركاته. أنا المساعد العلمي التفاعلي لأرشيف فضيلة الشيخ مصطفى العدوي. يمكنك سؤالي بالكتابة أو بالصوت وسأرشدك بإذن الله إلى الفتاوى والدروس والمقاطع الزمنية والكتب الموثقة من الأرشيف.',
    timestamp: Date.now(),
  };
}

export function ScholarAssistantDrawer({
  isOpen,
  onOpen,
  onClose,
  hasAudioDock,
  onOpenSegment,
  onPlayYouTubeVideo,
  onPlayLiveItem,
}: ScholarAssistantDrawerProps) {
  const [messages, setMessages] = useState<AssistantMessage[]>(() => {
    try {
      const saved = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as AssistantMessage[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Ignore storage errors
    }
    return [createWelcomeMessage()];
  });

  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingSpeechId, setLoadingSpeechId] = useState<string | null>(null);
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(messages.slice(-24)));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages]);

  useEffect(() => {
    if (isOpen) {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
      window.setTimeout(() => inputRef.current?.focus(), 180);
    } else {
      stopSpeaking();
    }
  }, [isOpen, messages.length, isSending]);

  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  const voice = useVoiceCapture((transcript) => {
    const clean = transcript.trim();
    if (clean) {
      setInput(clean);
      void sendMessage(clean);
    }
  });

  function stopSpeaking() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
    setLoadingSpeechId(null);
  }

  function speakWithBrowser(messageId: string, text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeakingMessageId(null);
      setLoadingSpeechId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ar-EG';
    utterance.rate = 0.98;
    const voices = window.speechSynthesis.getVoices();
    const arabicVoice = voices.find((v) => v.lang.toLowerCase().startsWith('ar'));
    if (arabicVoice) utterance.voice = arabicVoice;
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = () => setSpeakingMessageId(null);
    setLoadingSpeechId(null);
    setSpeakingMessageId(messageId);
    window.speechSynthesis.speak(utterance);
  }

  async function handleToggleSpeak(msg: AssistantMessage) {
    if (speakingMessageId === msg.id || loadingSpeechId === msg.id) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    setLoadingSpeechId(msg.id);

    try {
      const res = await fetch('/api/fatwa/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: msg.text }),
      });

      if (!res.ok) {
        speakWithBrowser(msg.id, msg.text);
        return;
      }

      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      if (!data.audioBase64) {
        speakWithBrowser(msg.id, msg.text);
        return;
      }

      const audio = new Audio(
        `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`
      );
      audioRef.current = audio;
      audio.onended = () => setSpeakingMessageId(null);
      audio.onerror = () => speakWithBrowser(msg.id, msg.text);
      await audio.play();
      setLoadingSpeechId(null);
      setSpeakingMessageId(msg.id);
    } catch {
      speakWithBrowser(msg.id, msg.text);
    }
  }

  async function sendMessage(rawText?: string) {
    const text = (rawText ?? input).trim();
    if (!text || isSending) return;

    const historyPayload = messages
      .filter((m) => m.id !== 'welcome' && !m.error)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    const userMsg: AssistantMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text,
      timestamp: Date.now(),
    };

    setInput('');
    setLastFailedText(null);
    setMessages((prev) => [...prev, userMsg]);
    setIsSending(true);

    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, history: historyPayload }),
      });

      const data = (await res.json()) as Partial<AssistantChatResponse> & {
        error?: string;
        sources?: AssistantSource[];
      };

      if (!res.ok || !data.reply) {
        setLastFailedText(text);
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            text: data.error || 'تعذر الحصول على رد من المساعد الذكي حالياً.',
            sources: Array.isArray(data.sources) ? data.sources : [],
            error: true,
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `asst-${Date.now()}`,
          role: 'assistant',
          text: data.reply || '',
          sources: Array.isArray(data.sources) ? data.sources : [],
          suggestedFollowUps: Array.isArray(data.suggestedFollowUps)
            ? data.suggestedFollowUps
            : [],
          timestamp: Date.now(),
        },
      ]);
    } catch {
      setLastFailedText(text);
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: 'تعذر الاتصال بالخادم حالياً. تحقق من الاتصال وأعد المحاولة.',
          error: true,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  }

  function handleResetConversation() {
    stopSpeaking();
    setLastFailedText(null);
    setMessages([createWelcomeMessage()]);
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function handleSourceAction(source: AssistantSource, mode: 'video' | 'audio') {
    if (source.kind === 'segment' && source.mediaId && source.segmentId) {
      onOpenSegment(source.mediaId, source.segmentId, mode);
      return;
    }
    if (source.kind === 'video' && source.youtubeId) {
      onPlayYouTubeVideo(
        {
          videoId: source.youtubeId,
          title: source.title,
          lengthText: source.lengthText || '',
          snippet: source.subtitle,
          channelHandle: source.channelHandle || '@mostafaaladwy',
          channelName: source.channelName || 'قناة الشيخ مصطفى العدوي',
        },
        mode
      );
      return;
    }
    if (source.kind === 'site' && source.siteItem) {
      onPlayLiveItem(source.siteItem, mode);
    }
  }

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label="فتح المساعد العلمي التفاعلي"
        className={`fixed left-4 sm:left-6 z-40 inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold text-[#FBF9F5] bg-[#14532D] hover:bg-[#166534] border border-[#0F3F22] rounded-lg shadow-lg transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532D] ${
          hasAudioDock ? 'bottom-28 sm:bottom-24' : 'bottom-5 sm:bottom-6'
        }`}
      >
        <MessageSquareText className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>اسأل المساعد الذكي</span>
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1917]/50 backdrop-blur-xs flex items-end sm:items-end justify-start p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scholar-assistant-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full sm:w-[440px] max-w-full h-[88vh] sm:h-[680px] sm:max-h-[calc(100vh-2.5rem)] bg-[#FBF9F5] border-t sm:border border-[#D6CEBE] rounded-t-xl sm:rounded-lg shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#14532D] text-[#FBF9F5] px-4 py-3.5 flex items-center justify-between gap-3 shrink-0 border-b border-[#0F3F22]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-md bg-[#FBF9F5]/12 border border-[#FBF9F5]/20 flex items-center justify-center shrink-0">
              <MessageSquareText className="w-4 h-4 text-[#FBF9F5]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="scholar-assistant-title"
                className="font-editorial text-lg font-bold leading-tight truncate"
              >
                المساعد العلمي التفاعلي
              </h2>
              <p className="text-[11px] text-[#E5DFD3] truncate">
                محادثة موثقة بأرشيف الشيخ وقنواته وكتبه (316 كتاباً)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleResetConversation}
              title="بدء محادثة جديدة"
              aria-label="بدء محادثة جديدة"
              className="p-2 text-[#E5DFD3] hover:text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المساعد الذكي"
              className="p-2 text-[#E5DFD3] hover:text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-[#FBF9F5]"
        >
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const isSpeaking = speakingMessageId === msg.id;
            const isSpeechLoading = loadingSpeechId === msg.id;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-start' : 'items-end'}`}
              >
                <div
                  className={`max-w-[92%] rounded-lg px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? 'bg-[#14532D] text-[#FBF9F5]'
                      : msg.error
                      ? 'bg-[#FFF7ED] text-[#9A3412] border border-[#FED7AA]'
                      : 'bg-white text-[#1C1917] border border-[#E5DFD3]'
                  }`}
                >
                  {msg.text}

                  {!isUser && !msg.error && (
                    <div className="mt-2 pt-2 border-t border-[#F0ECE1] flex items-center justify-between gap-2">
                      <span className="text-[10px] font-medium text-[#78716C]">
                        استناداً إلى أرشيف الشيخ
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleToggleSpeak(msg)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#14532D] hover:underline underline-offset-4 cursor-pointer"
                      >
                        {isSpeechLoading ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : isSpeaking ? (
                          <Square className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{isSpeaking ? 'إيقاف' : 'استماع'}</span>
                      </button>
                    </div>
                  )}

                  {msg.error && lastFailedText && (
                    <button
                      type="button"
                      onClick={() => void sendMessage(lastFailedText)}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[#92400E] hover:underline underline-offset-4 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>إعادة المحاولة</span>
                    </button>
                  )}
                </div>

                {/* Grounded Sources Cards */}
                {msg.sources && msg.sources.length > 0 && (
                  <div className="w-full max-w-[96%] mt-2 space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#92400E] px-1">
                      مصادر موثقة ذات صلة ({msg.sources.length})
                    </div>
                    {msg.sources.map((src) => (
                      <div
                        key={src.id}
                        className="bg-white border border-[#E5DFD3] rounded-md p-2.5 flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#1C1917] leading-snug">
                              {src.title}
                            </div>
                            <div className="text-[11px] text-[#57534E] mt-0.5 truncate">
                              {src.subtitle}
                            </div>
                          </div>
                          {src.kind === 'book' ? (
                            <BookOpen
                              className="w-3.5 h-3.5 text-[#92400E] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                          ) : src.kind === 'video' ? (
                            <Video
                              className="w-3.5 h-3.5 text-[#14532D] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <ExternalLink
                              className="w-3.5 h-3.5 text-[#78716C] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {src.kind === 'book' ? (
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-[#92400E] hover:bg-[#78350F] rounded"
                            >
                              <BookOpen className="w-3 h-3" aria-hidden="true" />
                              <span>فتح الكتاب PDF</span>
                            </a>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSourceAction(src, 'video')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded cursor-pointer"
                              >
                                <Video className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {src.kind === 'segment' && src.startTime
                                    ? `مشاهدة (${src.startTime})`
                                    : 'تشغيل فيديو'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSourceAction(src, 'audio')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded cursor-pointer"
                              >
                                <Headphones className="w-3 h-3" aria-hidden="true" />
                                <span>صوت (سكون)</span>
                              </button>
                              <a
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`فتح المصدر ${src.title}`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Suggested Follow-ups */}
                {msg.suggestedFollowUps && msg.suggestedFollowUps.length > 0 && !isSending && (
                  <div className="w-full max-w-[96%] mt-2 flex flex-wrap gap-1.5 justify-end">
                    {msg.suggestedFollowUps.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void sendMessage(q)}
                        className="text-right px-2.5 py-1.5 text-[11px] font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md transition-colors cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {messages.length === 1 && (
            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-semibold text-[#57534E]">
                أسئلة سريعة للبدء:
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {STARTER_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void sendMessage(q)}
                    className="text-right px-3 py-2 text-xs font-medium text-[#1C1917] bg-white hover:bg-[#F3EFE6] border border-[#E5DFD3] rounded-md transition-colors cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isSending && (
            <div className="flex justify-end">
              <div className="bg-white border border-[#E5DFD3] rounded-lg px-3.5 py-2.5 text-xs text-[#57534E] inline-flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14532D]" aria-hidden="true" />
                <span>جارٍ البحث في الأرشيف وصياغة الإجابة الموثقة...</span>
              </div>
            </div>
          )}
        </div>

        {/* Input Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="bg-white border-t border-[#E5DFD3] p-3 space-y-2 shrink-0"
        >
          {voice.voiceError && (
            <div className="text-[11px] text-[#9A3412] bg-[#FFF7ED] border border-[#FED7AA] rounded px-2.5 py-1.5">
              {voice.voiceError}
            </div>
          )}

          {voice.isRecording && (
            <div className="flex items-center justify-between text-[11px] font-medium text-[#92400E] bg-[#FFFBEB] border border-[#E5DFD3] rounded px-2.5 py-1.5">
              <span>جارٍ الاستماع لسؤالك باللغة العربية... ({voice.recordingSeconds} ث)</span>
              <button
                type="button"
                onClick={voice.stopRecording}
                className="underline font-semibold cursor-pointer"
              >
                إيقاف وإرسال
              </button>
            </div>
          )}

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => {
                if (voice.isRecording) {
                  voice.stopRecording();
                } else {
                  void voice.startRecording();
                }
              }}
              disabled={voice.isTranscribing || isSending}
              aria-label={voice.isRecording ? 'إيقاف التسجيل الصوتي' : 'إرسال سؤال بالصوت'}
              className={`p-2.5 rounded-md border transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                voice.isRecording
                  ? 'bg-[#92400E] text-white border-[#92400E]'
                  : 'bg-[#F3EFE6] text-[#14532D] border-[#D6CEBE] hover:bg-[#EAE3D5]'
              }`}
            >
              {voice.isTranscribing ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : voice.isRecording ? (
                <Square className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Mic className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              rows={2}
              placeholder="اكتب سؤالك الشرعي أو ابحث في الدروس والكتب..."
              disabled={isSending}
              className="flex-1 resize-none text-sm bg-[#FBF9F5] text-[#1C1917] placeholder:text-[#78716C] border border-[#D6CEBE] rounded-md px-3 py-2 focus:outline-none focus:border-[#14532D] disabled:opacity-60"
            />

            <button
              type="submit"
              disabled={!input.trim() || isSending}
              aria-label="إرسال الرسالة"
              className="p-2.5 rounded-md bg-[#14532D] hover:bg-[#166534] text-white transition-colors shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isSending ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="w-4 h-4 rotate-180" aria-hidden="true" />
              )}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
