import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSearch,
  Layers,
  Loader2,
  Play,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { SCHOLARLY_BOOKS, type ArchiveMediaItem, type ScholarlyCategory } from '../data/archiveCatalog';
import type {
  BookContentSearchResponse,
  BooksCatalogResponse,
  BooksGlobalSearchResponse,
  OfficialBookItem,
} from '../types';
import { matchesArabicSearch } from '../utils/arabicSearch';

export interface IndexedSeriesGroup {
  series: string;
  category: ScholarlyCategory;
  mediaItems: ArchiveMediaItem[];
  totalSegments: number;
}

interface BooksCatalogSectionProps {
  indexedSeriesList: IndexedSeriesGroup[];
  showAllBooksCatalog: boolean;
  onToggleAllBooksCatalog: (open: boolean) => void;
  onOpenSeries: (seriesName: string) => void;
  onOpenAllMedia: () => void;
  onOpenPlayer: (media: ArchiveMediaItem, segmentId: string) => void;
}

const PAGE_SIZE = 24;

export function BooksCatalogSection({
  indexedSeriesList,
  showAllBooksCatalog,
  onToggleAllBooksCatalog,
  onOpenSeries,
  onOpenAllMedia,
  onOpenPlayer,
}: BooksCatalogSectionProps) {
  const [booksCatalog, setBooksCatalog] = useState<BooksCatalogResponse | null>(null);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedBookCategoryId, setSelectedBookCategoryId] = useState<number | 'all'>('all');
  const [bookSearchQuery, setBookSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  // Default true so clicking "تصفح جميع الكتب (٣١٦ كتاباً)" shows all 316 books immediately without pagination truncation
  const [showAllInOnePage, setShowAllInOnePage] = useState(true);

  // Deep inside-book PDF search state (per book)
  const [activeBookSearchId, setActiveBookSearchId] = useState<number | null>(null);
  const [insideBookQuery, setInsideBookQuery] = useState('');
  const [isSearchingInsideBook, setIsSearchingInsideBook] = useState(false);
  const [insideBookError, setInsideBookError] = useState<string | null>(null);
  const [insideBookResult, setInsideBookResult] = useState<BookContentSearchResponse | null>(null);

  // Global deep search across all books (PDFs + site books)
  const [isSearchingGlobalBooks, setIsSearchingGlobalBooks] = useState(false);
  const [globalBooksError, setGlobalBooksError] = useState<string | null>(null);
  const [globalBooksResult, setGlobalBooksResult] = useState<BooksGlobalSearchResponse | null>(null);

  useEffect(() => {
    if (showAllBooksCatalog && !booksCatalog && !isLoadingCatalog) {
      void loadCompleteCatalog();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAllBooksCatalog]);

  async function loadCompleteCatalog() {
    setIsLoadingCatalog(true);
    setCatalogError(null);
    try {
      const res = await fetch('/api/archive/books-catalog');
      const data = (await res.json()) as BooksCatalogResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر جلب فهرس الكتب الكامل.');
      }
      setBooksCatalog(data);
    } catch (err: unknown) {
      setCatalogError(err instanceof Error ? err.message : 'تعذر الاتصال بأرشيف الكتب.');
    } finally {
      setIsLoadingCatalog(false);
    }
  }

  const categoryNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const cat of booksCatalog?.categories || []) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [booksCatalog]);

  const filteredBooks = useMemo(() => {
    if (!booksCatalog) return [] as OfficialBookItem[];

    return booksCatalog.books.filter((book) => {
      if (
        selectedBookCategoryId !== 'all' &&
        !book.categoryIds.includes(selectedBookCategoryId)
      ) {
        return false;
      }

      if (!bookSearchQuery.trim()) return true;
      const catNames = book.categoryIds.map((id) => categoryNameById.get(id) || '').join(' ');
      return matchesArabicSearch([book.title, catNames], bookSearchQuery);
    });
  }, [booksCatalog, selectedBookCategoryId, bookSearchQuery, categoryNameById]);

  const totalPages = Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const visibleCatalogBooks = useMemo(() => {
    if (showAllInOnePage) return filteredBooks;
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredBooks.slice(start, start + PAGE_SIZE);
  }, [filteredBooks, safePage, showAllInOnePage]);

  async function handleSearchInsideSpecificBook(book: OfficialBookItem, customQuery?: string) {
    const q = (customQuery ?? insideBookQuery).trim();
    if (!q) return;

    setIsSearchingInsideBook(true);
    setInsideBookError(null);
    setInsideBookResult(null);
    try {
      const res = await fetch('/api/archive/search-book-content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: book.id,
          bookTitle: book.title,
          bookLink: book.link,
          query: q,
        }),
      });
      const data = (await res.json()) as BookContentSearchResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر البحث داخل صفحات الكتاب.');
      }
      setInsideBookResult(data);
    } catch (err: unknown) {
      setInsideBookError(err instanceof Error ? err.message : 'تعذر قراءة ملف الكتاب.');
    } finally {
      setIsSearchingInsideBook(false);
    }
  }

  async function handleSearchGlobalBooksContent() {
    const q = bookSearchQuery.trim();
    if (!q) return;

    setIsSearchingGlobalBooks(true);
    setGlobalBooksError(null);
    setGlobalBooksResult(null);
    try {
      const res = await fetch('/api/archive/search-books-global', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q }),
      });
      const data = (await res.json()) as BooksGlobalSearchResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر البحث داخل نصوص الكتب.');
      }
      setGlobalBooksResult(data);
    } catch (err: unknown) {
      setGlobalBooksError(
        err instanceof Error ? err.message : 'تعذر البحث داخل الكتب حالياً.'
      );
    } finally {
      setIsSearchingGlobalBooks(false);
    }
  }

  function toggleBookInsideSearch(book: OfficialBookItem) {
    if (activeBookSearchId === book.id) {
      setActiveBookSearchId(null);
      setInsideBookResult(null);
      setInsideBookError(null);
      return;
    }
    setActiveBookSearchId(book.id);
    setInsideBookResult(null);
    setInsideBookError(null);
    if (bookSearchQuery.trim() && !insideBookQuery.trim()) {
      setInsideBookQuery(bookSearchQuery.trim());
    }
  }

  return (
    <section
      id="books-series"
      className="bg-[#F3EFE6]/70 border-t border-[#E5DFD3] py-12"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* All Related Series Indexed */}
        <div id="indexed-series-directory">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
            <div>
              <span className="text-xs font-medium text-[#92400E]">
                الفهرس الكامل للسلاسل المرئية والعلمية
              </span>
              <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-[#1C1917] mt-1">
                السلاسل العلمية المفهرسة ({indexedSeriesList.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={onOpenAllMedia}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#14532D] hover:underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>استعراض جميع المقاطع المرئية والسلاسل الرسمية</span>
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {indexedSeriesList.map((group) => (
              <div
                key={group.series}
                className="bg-white border border-[#E5DFD3] rounded-lg p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3 border-b border-[#F0ECE1] pb-3">
                  <div>
                    <div className="text-xs text-[#92400E] font-medium">
                      {group.category} · {group.totalSegments} مسألة مفهرسة
                    </div>
                    <h3 className="font-editorial text-xl font-bold text-[#1C1917] mt-0.5">
                      {group.series}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenSeries(group.series)}
                    className="px-3 py-1.5 text-xs font-medium text-[#14532D] bg-[#F3EFE6] hover:bg-[#EAE3D5] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    عرض السلسلة
                  </button>
                </div>

                <div className="divide-y divide-[#F5F2EB]">
                  {group.mediaItems.flatMap((m) =>
                    m.segments.map((seg) => (
                      <button
                        key={seg.id}
                        type="button"
                        onClick={() => onOpenPlayer(m, seg.id)}
                        className="w-full text-right py-2 flex items-center justify-between gap-3 text-xs sm:text-sm text-[#1C1917] hover:text-[#14532D] cursor-pointer"
                      >
                        <span className="truncate">{seg.topic}</span>
                        <span className="font-mono-num text-xs text-[#92400E] shrink-0 inline-flex items-center gap-1">
                          <Play className="w-3 h-3" aria-hidden="true" />
                          {seg.startTime}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Complete Books & PDF Writings Section (in-place expansion + inside-PDF search) */}
        <div id="scholarly-books-catalog" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <span className="text-xs font-medium text-[#92400E]">
                المكتبة المقروءة والبحث داخل الكتب بصيغة PDF
              </span>
              <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-[#1C1917] mt-1">
                مؤلفات فضيلة الشيخ مصطفى العدوي
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onToggleAllBooksCatalog(!showAllBooksCatalog)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showAllBooksCatalog
                    ? 'bg-[#1C1917] text-white hover:bg-[#292524]'
                    : 'bg-[#14532D] text-white hover:bg-[#166534]'
                }`}
              >
                <Layers className="w-4 h-4" aria-hidden="true" />
                <span>
                  {showAllBooksCatalog
                    ? 'عرض المختارات السريعة (٦ كتب)'
                    : `تصفح والبحث في جميع الكتب (${booksCatalog?.total || 316} كتاباً)`}
                </span>
              </button>

              <a
                href="https://mostafaaladwy.com/%d8%a7%d9%84%d9%83%d8%aa%d8%a8/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#14532D] hover:underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                <span>قسم الكتب على الموقع</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>

          {!showAllBooksCatalog ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {SCHOLARLY_BOOKS.map((book) => (
                <div
                  key={book.id}
                  className="bg-white border border-[#E5DFD3] rounded-lg p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#57534E]">
                      <span className="font-mono-num text-[#92400E]">{book.code}</span>
                      <span>
                        {book.category} · {book.volumes}
                      </span>
                    </div>
                    <h3 className="font-editorial text-xl font-bold text-[#1C1917]">
                      {book.title}
                    </h3>
                    <p className="text-sm text-[#57534E] leading-relaxed">
                      {book.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-[#F0ECE1] flex items-center justify-between gap-3">
                    <a
                      href={book.pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D] hover:underline underline-offset-4"
                    >
                      <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>قراءة / تحميل PDF</span>
                    </a>

                    <a
                      href={book.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-[#57534E] hover:text-[#1C1917] inline-flex items-center gap-1"
                    >
                      <span>صفحة الكتاب</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-white border border-[#D6CEBE] rounded-lg p-4 sm:p-6 space-y-5">
              {/* Complete Books Catalog Toolbar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E5DFD3] pb-4">
                <div>
                  <h3 className="font-editorial text-xl sm:text-2xl font-bold text-[#1C1917]">
                    الفهرس الكامل لجميع مؤلفات وكتب وخطب الشيخ ({booksCatalog?.total || 316})
                  </h3>
                  <p className="text-xs sm:text-sm text-[#57534E] mt-0.5">
                    ابحث في عناوين الكتب أو اضغط «بحث داخل نصوص الكتب» أو «بحث داخل هذا الكتاب» لاستخراج الصفحات والمواضع من ملفات PDF
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAllInOnePage((prev) => !prev)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                      showAllInOnePage
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-[#FBF9F5] text-[#1C1917] border-[#D6CEBE] hover:bg-[#F3EFE6]'
                    }`}
                  >
                    {showAllInOnePage
                      ? 'عرض مقسّم بصفحات (٢٤ كتاباً)'
                      : `عرض القائمة كاملة (${filteredBooks.length})`}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleAllBooksCatalog(false)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded-md cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>طي الفهرس</span>
                  </button>
                </div>
              </div>

              {/* Search within all 316 books + Global Deep PDF Content Search */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSearchGlobalBooksContent();
                }}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
              >
                <div className="relative flex-1 flex items-center">
                  <Search
                    className="w-4 h-4 text-[#78716C] absolute right-3 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={bookSearchQuery}
                    onChange={(e) => {
                      setBookSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="ابحث داخل الكتب أو عناوينها (مثال: أوفوا بالعقود، الطلاق، الربا، سورة المائدة)..."
                    className="w-full h-10 pr-9 pl-9 text-sm bg-[#FBF9F5] border border-[#D6CEBE] rounded-md text-[#1C1917] focus:outline-none focus:border-[#14532D]"
                  />
                  {bookSearchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setBookSearchQuery('');
                        setCurrentPage(1);
                        setGlobalBooksResult(null);
                        setGlobalBooksError(null);
                      }}
                      aria-label="مسح بحث الكتب"
                      className="absolute left-2.5 p-1 text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={!bookSearchQuery.trim() || isSearchingGlobalBooks}
                  className="h-10 px-4 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-md whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {isSearchingGlobalBooks ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>جارٍ البحث داخل الكتب...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" aria-hidden="true" />
                      <span>بحث داخل نصوص الكتب (PDF)</span>
                    </>
                  )}
                </button>

                <span className="font-mono-num text-xs text-[#57534E] shrink-0">
                  الكتب المطابقة: {filteredBooks.length}
                </span>
              </form>

              {globalBooksError && (
                <p className="text-xs text-[#9A3412] bg-[#9A3412]/5 border border-[#9A3412]/20 rounded px-3 py-2">
                  {globalBooksError}
                </p>
              )}

              {globalBooksResult && (
                <div className="bg-[#FBF9F5] border border-[#D6CEBE] rounded-md p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3 border-b border-[#E5DFD3] pb-2">
                    <div>
                      <span className="text-[11px] font-medium text-[#92400E]">
                        نتائج البحث داخل نصوص الكتب عن: «{globalBooksResult.query}»
                      </span>
                      <p className="text-sm text-[#1C1917] leading-relaxed mt-1">
                        {globalBooksResult.summary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGlobalBooksResult(null)}
                      aria-label="إغلاق نتائج البحث داخل الكتب"
                      className="p-1 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {globalBooksResult.passages.length > 0 && (
                    <div className="divide-y divide-[#E5DFD3]">
                      {globalBooksResult.passages.map((p, idx) => (
                        <div
                          key={`${p.bookId}-${idx}`}
                          className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-semibold text-[#14532D]">{p.bookTitle}</span>
                              {p.pageNumber && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-num text-[#92400E] font-medium">
                                    صفحة {p.pageNumber}
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-xs sm:text-sm text-[#292524] leading-relaxed">
                              {p.excerpt}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {p.pdfUrl ? (
                              <a
                                href={
                                  p.pageNumber ? `${p.pdfUrl}#page=${p.pageNumber}` : p.pdfUrl
                                }
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap"
                              >
                                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {p.pageNumber ? `فتح صفحة ${p.pageNumber}` : 'فتح PDF'}
                                </span>
                              </a>
                            ) : (
                              <a
                                href={`/api/archive/book-pdf-redirect?url=${encodeURIComponent(
                                  p.bookUrl
                                )}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap"
                              >
                                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>فتح PDF</span>
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {isLoadingCatalog && (
                <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#57534E]">
                  <Loader2 className="w-5 h-5 animate-spin text-[#14532D]" aria-hidden="true" />
                  <span>جارٍ تحميل فهرس ٣١٦ كتاباً وتصنيفاتها من mostafaaladwy.com...</span>
                </div>
              )}

              {catalogError && (
                <div className="bg-[#9A3412]/5 border border-[#9A3412]/20 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs sm:text-sm text-[#9A3412]">{catalogError}</p>
                  <button
                    type="button"
                    onClick={() => void loadCompleteCatalog()}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] rounded cursor-pointer"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              )}

              {!isLoadingCatalog && booksCatalog && (
                <>
                  {/* All 14 Official Book Classification Tabs */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-[#E5DFD3]">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBookCategoryId('all');
                        setCurrentPage(1);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        selectedBookCategoryId === 'all'
                          ? 'bg-[#14532D] text-white'
                          : 'bg-[#FBF9F5] text-[#57534E] border border-[#E5DFD3] hover:text-[#1C1917]'
                      }`}
                    >
                      جميع الكتب ({booksCatalog.total})
                    </button>

                    {booksCatalog.categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setSelectedBookCategoryId(cat.id);
                          setCurrentPage(1);
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          selectedBookCategoryId === cat.id
                            ? 'bg-[#14532D] text-white'
                            : 'bg-[#FBF9F5] text-[#57534E] border border-[#E5DFD3] hover:text-[#1C1917]'
                        }`}
                      >
                        {cat.name} ({cat.count})
                      </button>
                    ))}
                  </div>

                  {/* Indexed Books List */}
                  {visibleCatalogBooks.length === 0 ? (
                    <p className="py-8 text-center text-sm text-[#57534E]">
                      لا توجد كتب مطابقة لعبارة البحث الحالية في هذا التصنيف.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F0ECE1]">
                      {visibleCatalogBooks.map((book, idx) => {
                        const globalIndex = showAllInOnePage
                          ? idx + 1
                          : (safePage - 1) * PAGE_SIZE + idx + 1;
                        const categoryLabel =
                          book.categoryIds
                            .map((id) => categoryNameById.get(id))
                            .filter(Boolean)
                            .join(' · ') || 'مؤلفات الشيخ';
                        const isSearchPanelOpen = activeBookSearchId === book.id;

                        return (
                          <div key={book.id} className="py-3.5 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                                  <span className="font-mono-num text-[#78716C]">
                                    {String(globalIndex).padStart(3, '0')}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-[#14532D]">
                                    {categoryLabel}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-num">{book.date}</span>
                                </div>
                                <h4 className="font-editorial text-base sm:text-lg font-bold text-[#1C1917]">
                                  {book.title}
                                </h4>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => toggleBookInsideSearch(book)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                                    isSearchPanelOpen
                                      ? 'bg-[#14532D] text-white border-[#14532D]'
                                      : 'bg-[#FBF9F5] text-[#14532D] border-[#D6CEBE] hover:bg-[#F3EFE6]'
                                  }`}
                                >
                                  <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>بحث داخل الكتاب</span>
                                </button>

                                <a
                                  href={`/api/archive/book-pdf-redirect?url=${encodeURIComponent(
                                    book.link
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1C1917] bg-[#F3EFE6] hover:bg-[#EAE3D5] border border-[#D6CEBE] rounded-md transition-colors whitespace-nowrap"
                                >
                                  <BookOpen className="w-3.5 h-3.5 text-[#92400E]" aria-hidden="true" />
                                  <span>فتح PDF</span>
                                </a>

                                <a
                                  href={book.link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#57534E] hover:text-[#1C1917] border border-[#D6CEBE] rounded-md whitespace-nowrap"
                                >
                                  <span>صفحة الكتاب</span>
                                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                </a>
                              </div>
                            </div>

                            {/* Inline Inside-This-Book PDF Content Search Panel */}
                            {isSearchPanelOpen && (
                              <div className="bg-[#FBF9F5] border border-[#D6CEBE] rounded-md p-3.5 space-y-3">
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void handleSearchInsideSpecificBook(book);
                                  }}
                                  className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                                >
                                  <input
                                    type="text"
                                    value={insideBookQuery}
                                    onChange={(e) => setInsideBookQuery(e.target.value)}
                                    placeholder={`ابحث داخل صفحات «${book.title}» (مثال: آية، مسألة فقهية، حديث)...`}
                                    className="flex-1 h-9 px-3 text-xs sm:text-sm bg-white border border-[#D6CEBE] rounded text-[#1C1917] focus:outline-none focus:border-[#14532D]"
                                  />
                                  <button
                                    type="submit"
                                    disabled={!insideBookQuery.trim() || isSearchingInsideBook}
                                    className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap cursor-pointer disabled:opacity-50"
                                  >
                                    {isSearchingInsideBook ? (
                                      <>
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                        <span>جارٍ فحص صفحات PDF...</span>
                                      </>
                                    ) : (
                                      <>
                                        <Search className="w-3.5 h-3.5" aria-hidden="true" />
                                        <span>ابحث في الصفحات</span>
                                      </>
                                    )}
                                  </button>
                                </form>

                                {insideBookError && (
                                  <p className="text-xs text-[#9A3412]">{insideBookError}</p>
                                )}

                                {insideBookResult && insideBookResult.bookId === book.id && (
                                  <div className="space-y-2.5 pt-2 border-t border-[#E5DFD3]">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E]">
                                      <span>
                                        عدد صفحات الكتاب: <strong className="font-mono-num">{insideBookResult.totalPages}</strong> صفحة
                                      </span>
                                      {insideBookResult.pdfUrl && (
                                        <a
                                          href={insideBookResult.pdfUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-[#14532D] font-medium hover:underline underline-offset-4"
                                        >
                                          فتح ملف الكتاب كاملاً
                                        </a>
                                      )}
                                    </div>

                                    <p className="text-xs sm:text-sm text-[#1C1917] leading-relaxed">
                                      {insideBookResult.summary}
                                    </p>

                                    {insideBookResult.passages.length > 0 && (
                                      <div className="space-y-2">
                                        {insideBookResult.passages.map((p, pIdx) => (
                                          <div
                                            key={`${p.pageNumber}-${pIdx}`}
                                            className="bg-white border border-[#E5DFD3] rounded p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                          >
                                            <div className="space-y-1 min-w-0">
                                              <div className="text-xs font-semibold text-[#92400E] font-mono-num">
                                                صفحة {p.pageNumber} · {p.topic}
                                              </div>
                                              <p className="text-xs text-[#292524] leading-relaxed">
                                                «{p.quote}»
                                              </p>
                                            </div>
                                            {insideBookResult.pdfUrl && (
                                              <a
                                                href={`${insideBookResult.pdfUrl}#page=${p.pageNumber}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded whitespace-nowrap shrink-0"
                                              >
                                                <span>فتح صفحة {p.pageNumber}</span>
                                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                              </a>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Pagination Footer */}
                  {!showAllInOnePage && totalPages > 1 && (
                    <div className="pt-4 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-3 text-xs">
                      <span className="font-mono-num text-[#57534E]">
                        صفحة {safePage} من {totalPages} (إجمالي {filteredBooks.length} كتاباً)
                      </span>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safePage <= 1}
                          onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-[#D6CEBE] bg-[#FBF9F5] text-[#1C1917] disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>السابق</span>
                        </button>
                        <button
                          type="button"
                          disabled={safePage >= totalPages}
                          onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-[#D6CEBE] bg-[#FBF9F5] text-[#1C1917] disabled:opacity-40 cursor-pointer"
                        >
                          <span>التالي</span>
                          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
