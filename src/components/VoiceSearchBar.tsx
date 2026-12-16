import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Search, Loader2, Sparkles, X } from 'lucide-react';
import type { MediaTypeFilter } from '../types';
import { useVoiceCapture } from '../hooks/useVoiceCapture';

interface VoiceSearchBarProps {
  query: string;
  onQueryChange: (value: string) => void;
  onSubmitFatwa: (questionText: string) => void;
  isSearching: boolean;
  mediaTypeFilter: MediaTypeFilter;
  onMediaTypeFilterChange: (filter: MediaTypeFilter) => void;
  externalVoiceTrigger: number;
}

type VoiceFocusHint = 'all' | 'video-title' | 'video-content';

const SAMPLE_QUESTIONS = [
  'ما حكم فوائد البنوك وشهادات الاستثمار؟',
  'متى أقصر الصلاة في السفر؟',
  'هل يقع الطلاق الثلاث بلفظ واحد؟',
  'تفسير سورة المائدة وأوفوا بالعقود',
  'هل تجب الزكاة في الذهب الملبوس؟',
];

const MEDIA_FILTERS: MediaTypeFilter[] = ['الكل', 'فيديو', 'محاضرة', 'مقطع'];

const FOCUS_HINTS: Array<{ id: VoiceFocusHint; label: string; placeholder: string }> = [
  {
    id: 'all',
    label: 'بحث شامل (فتاوى + فيديوهات + كتب)',
    placeholder:
      'اسأل أو انطق صوتياً: مثال فوائد البنوك، تفسير سورة المائدة، أو اسم فيديو معين...',
  },
  {
    id: 'video-title',
    label: 'بحث بالصوت عن اسم الفيديو',
    placeholder:
      'انطق أو اكتب اسم الفيديو أو السلسلة للبحث في القنوات الأربع وموقع الشيخ...',
  },
  {
    id: 'video-content',
    label: 'بحث بالصوت في محتوى الفيديو',
    placeholder:
      'انطق أو اكتب مسألة أو كلمة وردت داخل محتوى الفيديو أو الشرح للوصول إليها...',
  },
];

export function VoiceSearchBar({
  query,
  onQueryChange,
  onSubmitFatwa,
  isSearching,
  mediaTypeFilter,
  onMediaTypeFilterChange,
  externalVoiceTrigger,
}: VoiceSearchBarProps) {
  const [focusHint, setFocusHint] = useState<VoiceFocusHint>('all');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const voice = useVoiceCapture((spoken) => {
    onQueryChange(spoken);
    onSubmitFatwa(spoken);
  });

  useEffect(() => {
    if (externalVoiceTrigger > 0) {
      inputRef.current?.focus();
      if (voice.isRecording) {
        voice.stopRecording();
      } else if (!voice.isTranscribing) {
        void voice.startRecording();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalVoiceTrigger]);

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim() || isSearching) return;
    onSubmitFatwa(query.trim());
  }

  const activeHint = FOCUS_HINTS.find((f) => f.id === focusHint) || FOCUS_HINTS[0];

  return (
    <div className="bg-white border border-[#E5DFD3] rounded-lg p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2.5">
        <span className="text-xs font-medium text-[#57534E]">
          البحث النصي والصوتي المباشر — لاسم الفيديو أو محتوى الفيديو والفتاوى والكتب
        </span>

        <div
          className="flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-md"
          role="group"
          aria-label="تصفية نوع المادة"
        >
          {MEDIA_FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onMediaTypeFilterChange(item)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mediaTypeFilter === item
                  ? 'bg-white text-[#1C1917] shadow-xs'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {/* Voice / Search Target Selector */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-2.5 mb-2.5 border-b border-[#F0ECE1]">
        {FOCUS_HINTS.map((hint) => {
          const isSelected = focusHint === hint.id;
          return (
            <button
              key={hint.id}
              type="button"
              onClick={() => {
                setFocusHint(hint.id);
                onMediaTypeFilterChange('الكل');
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-[#14532D] text-white'
                  : 'bg-[#FBF9F5] text-[#57534E] border border-[#E5DFD3] hover:text-[#1C1917]'
              }`}
            >
              {hint.label}
            </button>
          );
        })}
      </div>

      <form onSubmit={handleFormSubmit} className="flex flex-col sm:flex-row items-stretch gap-2.5">
        <div className="relative flex-1 flex items-center">
          <Search
            className="w-4 h-4 text-[#78716C] absolute right-3.5 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={activeHint.placeholder}
            className="w-full h-11 pr-10 pl-9 text-sm bg-[#FBF9F5] border border-[#D6CEBE] rounded-md text-[#1C1917] placeholder:text-[#78716C] focus:outline-none focus:border-[#14532D] focus:ring-1 focus:ring-[#14532D]"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="مسح البحث"
              className="absolute left-2.5 p-1 text-[#78716C] hover:text-[#1C1917] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          {!voice.isRecording ? (
            <button
              type="button"
              onClick={() => void voice.startRecording()}
              disabled={voice.isTranscribing || isSearching}
              aria-label="بدء البحث بالصوت لاسم الفيديو أو محتواه"
              className="min-h-[44px] px-3.5 sm:px-4 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {voice.isTranscribing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>جارٍ التفريغ...</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" aria-hidden="true" />
                  <span>بحث بالصوت</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={voice.stopRecording}
              className="min-h-[44px] px-3.5 sm:px-4 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-medium text-white bg-[#9A3412] hover:bg-[#7C2D12] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              <span>إيقاف ({voice.recordingSeconds}ث)</span>
            </button>
          )}

          <button
            type="submit"
            disabled={!query.trim() || isSearching || voice.isRecording || voice.isTranscribing}
            className="min-h-[44px] px-4 sm:px-5 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {isSearching ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>جارٍ الاستخراج...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                <span>اطلب الفتوى</span>
              </>
            )}
          </button>
        </div>
      </form>

      {voice.isRecording && (
        <div className="mt-3 pt-3 border-t border-[#E5DFD3] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-[#9A3412]">
              استمع الآن... انطق سؤالك أو اسم الفيديو أو الموضوع بداخله ثم اضغط إيقاف
            </span>
          </div>
          <div className="flex items-end gap-1 h-6" aria-hidden="true">
            {voice.audioLevels.map((lvl, idx) => (
              <span
                key={idx}
                style={{ height: `${lvl}%` }}
                className="w-1 bg-[#9A3412] rounded-xs transition-transform duration-75"
              />
            ))}
          </div>
        </div>
      )}

      {voice.voiceError && (
        <p className="mt-3 text-xs text-[#9A3412] bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2">
          {voice.voiceError}
        </p>
      )}

      <div className="mt-3 pt-3 border-t border-[#F0ECE1] flex items-center gap-x-3 gap-y-1.5 overflow-x-auto sm:flex-wrap pb-1 sm:pb-0 text-xs text-[#57534E]">
        <span className="font-medium text-[#1C1917] whitespace-nowrap shrink-0">أسئلة شائعة:</span>
        {SAMPLE_QUESTIONS.map((sample, index) => (
          <span key={sample} className="inline-flex items-center gap-3 whitespace-nowrap shrink-0">
            <button
              type="button"
              onClick={() => {
                onQueryChange(sample);
                onSubmitFatwa(sample);
              }}
              className="text-right hover:text-[#14532D] hover:underline underline-offset-4 transition-colors cursor-pointer py-1"
            >
              {sample}
            </button>
            {index < SAMPLE_QUESTIONS.length - 1 && (
              <span className="text-[#D6CEBE]" aria-hidden="true">·</span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
