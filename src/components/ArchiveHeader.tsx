import { Mic } from 'lucide-react';

export type NavSection = 'fatwa' | 'segments' | 'media' | 'books';

interface ArchiveHeaderProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  onTriggerVoiceSearch: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string }> = [
  { id: 'fatwa', label: 'طلب فتوى' },
  { id: 'segments', label: 'الفهرس العلمي' },
  { id: 'media', label: 'المقاطع المرئية' },
  { id: 'books', label: 'السلاسل والكتب' },
];

export function ArchiveHeader({
  activeSection,
  onSelectSection,
  onTriggerVoiceSearch,
}: ArchiveHeaderProps) {
  return (
    <header className="sticky top-0 z-30 bg-[#FBF9F5]/95 backdrop-blur-sm border-b border-[#E5DFD3]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectSection('fatwa');
          }}
          className="font-editorial text-lg sm:text-2xl font-bold text-[#1C1917] whitespace-nowrap truncate max-w-[205px] sm:max-w-none tracking-tight"
        >
          أرشيف الشيخ مصطفى العدوي
        </a>

        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-[#57534E]"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer underline-offset-8 ${
                  isActive
                    ? 'text-[#14532D] font-semibold underline'
                    : 'hover:text-[#14532D] hover:underline'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onTriggerVoiceSearch}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-[#FBF9F5] bg-[#14532D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532D]"
          >
            <Mic className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
            <span>البحث الصوتي</span>
          </button>
        </div>
      </div>
    </header>
  );
}
