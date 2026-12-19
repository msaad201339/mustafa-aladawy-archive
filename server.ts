import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { extractText } from 'unpdf';
import { PDFDocument } from 'pdf-lib';
import { ARCHIVE_MEDIA, ALL_SEGMENTS } from './src/data/archiveCatalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return key;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Fast timeout & circuit-breaker helpers so slow upstream/429 backoff never stalls user searches
let geminiCooldownUntil = 0;

function isGeminiReady(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim()) && Date.now() >= geminiCooldownUntil;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        return val;
      },
      (err) => {
        if (timer) clearTimeout(timer);
        throw err;
      }
    ),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 3500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function runGeminiInteraction<T>(
  fn: () => Promise<T>,
  timeoutMs = 3200
): Promise<T | null> {
  if (!isGeminiReady()) return null;
  try {
    const safePromise = fn()
      .then((res) => res as T | null)
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (/429|quota|rate|exhausted|resource/i.test(msg)) {
          geminiCooldownUntil = Date.now() + 120_000;
        }
        return null;
      });
    const result = await withTimeout<T | null>(safePromise, timeoutMs, null);
    if (result === null) {
      geminiCooldownUntil = Math.max(geminiCooldownUntil, Date.now() + 60_000);
    }
    return result;
  } catch {
    geminiCooldownUntil = Math.max(geminiCooldownUntil, Date.now() + 60_000);
    return null;
  }
}

// Simple TTL in-memory caches for fast responses
const CACHE_TTL_MS = 10 * 60 * 1000;
const CATALOG_CACHE_TTL_MS = 30 * 60 * 1000;
const liveSearchCache = new Map<string, { items: LiveSearchItem[]; expiresAt: number }>();
const resolveMediaCache = new Map<
  string,
  {
    youtubeId: string | null;
    pdfUrl: string | null;
    audioUrl: string | null;
    textExcerpt: string | null;
    expiresAt: number;
  }
>();
const fatwaAskCache = new Map<string, { payload: unknown; expiresAt: number }>();
const booksGlobalCache = new Map<string, { payload: unknown; expiresAt: number }>();
const speakTtsCache = new Map<string, { audioBase64: string; mimeType: string; expiresAt: number }>();
let booksCatalogCache: {
  payload: {
    total: number;
    categories: Array<{ id: number; name: string; count: number }>;
    books: Array<{ id: number; title: string; link: string; date: string; categoryIds: number[] }>;
  };
  expiresAt: number;
} | null = null;
const officialSeriesCache = new Map<
  'video' | 'fatwa',
  {
    categories: Array<{ id: number; name: string; count: number; kind: 'video' | 'fatwa' }>;
    expiresAt: number;
  }
>();
const seriesItemsCache = new Map<
  string,
  {
    payload: { items: LiveSearchItem[]; total: number; totalPages: number };
    expiresAt: number;
  }
>();

interface LiveSearchItem {
  id: number;
  kind: 'fatwa' | 'video' | 'book';
  title: string;
  link: string;
  date: string;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8216;|&#8217;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

function isAllowedOfficialUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'mostafaaladwy.com' || parsed.hostname === 'www.mostafaaladwy.com')
    );
  } catch {
    return false;
  }
}

async function resolveMediaFromOfficialUrl(
  url: string,
  timeoutMs = 2500
): Promise<{
  youtubeId: string | null;
  pdfUrl: string | null;
  audioUrl: string | null;
  textExcerpt: string | null;
}> {
  if (!isAllowedOfficialUrl(url)) {
    return { youtubeId: null, pdfUrl: null, audioUrl: null, textExcerpt: null };
  }

  const cached = resolveMediaCache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      youtubeId: cached.youtubeId,
      pdfUrl: cached.pdfUrl,
      audioUrl: cached.audioUrl ?? null,
      textExcerpt: cached.textExcerpt ?? null,
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { youtubeId: null, pdfUrl: null, audioUrl: null, textExcerpt: null };
    }
    const html = await res.text();
    const ytMatch =
      html.match(/youtube(?:-nocookie)?\.com\/embed\/([a-zA-Z0-9_-]{11})/) ||
      html.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/) ||
      html.match(/youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})/);
    const pdfMatch = html.match(/https?:\/\/mostafaaladwy\.com\/wp-content\/uploads\/[^"\s<>]+\.pdf/i);
    const audioMatch = html.match(/https?:\/\/[^"\s<>]+\.(?:mp3|m4a|ogg|wav)/i);

    let textExcerpt: string | null = null;
    const contentMatch =
      html.match(/<div[^>]*class="[^"]*(?:entry-content|post-content|fatwa-content)[^"]*"[^>]*>([\s\S]{30,5000}?)<\/div>/i) ||
      html.match(/<article[^>]*>([\s\S]{50,5000}?)<\/article>/i);
    if (contentMatch) {
      const cleaned = decodeHtmlEntities(
        contentMatch[1]
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      );
      if (cleaned.length > 25) {
        textExcerpt = cleaned.slice(0, 900);
      }
    }

    const result = {
      youtubeId: ytMatch ? ytMatch[1] : null,
      pdfUrl: pdfMatch ? pdfMatch[0] : null,
      audioUrl: audioMatch ? audioMatch[0] : null,
      textExcerpt,
    };
    resolveMediaCache.set(url, { ...result, expiresAt: Date.now() + CACHE_TTL_MS });
    return result;
  } catch {
    return { youtubeId: null, pdfUrl: null, audioUrl: null, textExcerpt: null };
  }
}

interface WpPostItem {
  id: number;
  date: string;
  link: string;
  title?: { rendered?: string };
  books?: number[];
}

interface WpTaxonomyItem {
  id: number;
  name: string;
  count: number;
}

async function fetchCompleteBooksCatalog() {
  if (booksCatalogCache && booksCatalogCache.expiresAt > Date.now()) {
    return booksCatalogCache.payload;
  }

  const [catsRes, firstPageRes] = await Promise.all([
    fetch('https://mostafaaladwy.com/wp-json/wp/v2/books?per_page=100&_fields=id,name,count'),
    fetch(
      'https://mostafaaladwy.com/wp-json/wp/v2/books-library?per_page=100&page=1&_fields=id,date,link,title,books'
    ),
  ]);

  if (!catsRes.ok || !firstPageRes.ok) {
    throw new Error('تعذر جلب فهرس الكتب من الموقع الرسمي.');
  }

  const rawCategories = (await catsRes.json()) as WpTaxonomyItem[];
  const totalPages = Math.min(10, Math.max(1, Number(firstPageRes.headers.get('x-wp-totalpages') || '1')));
  const firstPageBooks = (await firstPageRes.json()) as WpPostItem[];

  const remainingPages =
    totalPages > 1
      ? await Promise.all(
          Array.from({ length: totalPages - 1 }, (_, i) => i + 2).map(async (page) => {
            const res = await fetch(
              `https://mostafaaladwy.com/wp-json/wp/v2/books-library?per_page=100&page=${page}&_fields=id,date,link,title,books`
            );
            if (!res.ok) return [] as WpPostItem[];
            return (await res.json()) as WpPostItem[];
          })
        )
      : [];

  const allBooksRaw = [...firstPageBooks, ...remainingPages.flat()];
  const categories = rawCategories
    .filter((c) => c.count > 0)
    .map((c) => ({
      id: c.id,
      name: decodeHtmlEntities(c.name),
      count: c.count,
    }))
    .sort((a, b) => b.count - a.count);

  const books = allBooksRaw.map((b) => ({
    id: b.id,
    title: decodeHtmlEntities(b.title?.rendered || ''),
    link: b.link,
    date: b.date?.slice(0, 10) || '',
    categoryIds: Array.isArray(b.books) ? b.books : [],
  }));

  const payload = {
    total: books.length,
    categories,
    books,
  };

  booksCatalogCache = {
    payload,
    expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
  };

  return payload;
}

async function fetchOfficialSeriesCategories(kind: 'video' | 'fatwa') {
  const cached = officialSeriesCache.get(kind);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.categories;
  }

  const taxonomyPath = kind === 'video' ? 'videos-category' : 'fatwa-category';
  const firstRes = await fetch(
    `https://mostafaaladwy.com/wp-json/wp/v2/${taxonomyPath}?per_page=100&page=1&_fields=id,name,count`
  );
  if (!firstRes.ok) {
    throw new Error('تعذر جلب تصنيفات السلاسل من الموقع الرسمي.');
  }

  const totalPages = Math.min(6, Math.max(1, Number(firstRes.headers.get('x-wp-totalpages') || '1')));
  const firstItems = (await firstRes.json()) as WpTaxonomyItem[];

  const restPages =
    totalPages > 1
      ? await Promise.all(
          Array.from({ length: totalPages - 1 }, (_, i) => i + 2).map(async (page) => {
            const res = await fetch(
              `https://mostafaaladwy.com/wp-json/wp/v2/${taxonomyPath}?per_page=100&page=${page}&_fields=id,name,count`
            );
            if (!res.ok) return [] as WpTaxonomyItem[];
            return (await res.json()) as WpTaxonomyItem[];
          })
        )
      : [];

  const categories = [...firstItems, ...restPages.flat()]
    .filter((c) => c.count > 0 && c.name)
    .map((c) => ({
      id: c.id,
      name: decodeHtmlEntities(c.name),
      count: c.count,
      kind,
    }))
    .sort((a, b) => b.count - a.count);

  officialSeriesCache.set(kind, {
    categories,
    expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
  });

  return categories;
}

async function fetchSeriesItems(
  kind: 'video' | 'fatwa',
  categoryId: number,
  page: number
): Promise<{ items: LiveSearchItem[]; total: number; totalPages: number }> {
  const cacheKey = `${kind}:${categoryId}:${page}`;
  const cached = seriesItemsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const postPath = kind === 'video' ? 'video-library' : 'fatwa-library';
  const taxParam = kind === 'video' ? 'videos-category' : 'fatwa-category';
  const url = `https://mostafaaladwy.com/wp-json/wp/v2/${postPath}?${taxParam}=${categoryId}&per_page=24&page=${page}&_fields=id,date,link,title`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('تعذر جلب دروس السلسلة المختارة من الموقع الرسمي.');
  }

  const total = Number(res.headers.get('x-wp-total') || '0');
  const totalPages = Math.max(1, Number(res.headers.get('x-wp-totalpages') || '1'));
  const data = (await res.json()) as WpPostItem[];
  const items: LiveSearchItem[] = Array.isArray(data)
    ? data.map((item) => ({
        id: item.id,
        kind,
        title: decodeHtmlEntities(item.title?.rendered || ''),
        link: item.link,
        date: item.date?.slice(0, 10) || '',
      }))
    : [];

  const payload = { items, total, totalPages };
  seriesItemsCache.set(cacheKey, {
    payload,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  return payload;
}

async function searchOfficialSite(
  query: string,
  kindFilter: 'all' | 'fatwa' | 'video' | 'book' = 'all',
  limitPerType = 4,
  timeoutMs = 2600
): Promise<LiveSearchItem[]> {
  const cleanQ = query.trim();
  const cacheKey = `${kindFilter}:${limitPerType}:${cleanQ}`;
  const cached = liveSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const endpoints: Array<{ kind: 'fatwa' | 'video' | 'book'; path: string }> = [];
  if (kindFilter === 'all' || kindFilter === 'fatwa') {
    endpoints.push({ kind: 'fatwa', path: 'fatwa-library' });
  }
  if (kindFilter === 'all' || kindFilter === 'video') {
    endpoints.push({ kind: 'video', path: 'video-library' });
  }
  if (kindFilter === 'all' || kindFilter === 'book') {
    endpoints.push({ kind: 'book', path: 'books-library' });
  }

  const results = await Promise.all(
    endpoints.map(async ({ kind, path: wpPath }) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const searchParam = cleanQ ? `search=${encodeURIComponent(cleanQ)}&` : '';
        const url = `https://mostafaaladwy.com/wp-json/wp/v2/${wpPath}?${searchParam}per_page=${limitPerType}&_fields=id,date,link,title`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) return [];
        const data = (await res.json()) as WpPostItem[];
        if (!Array.isArray(data)) return [];
        return data.map((item) => ({
          id: item.id,
          kind,
          title: decodeHtmlEntities(item.title?.rendered || ''),
          link: item.link,
          date: item.date?.slice(0, 10) || '',
        }));
      } catch {
        return [];
      }
    })
  );

  const items = results.flat();
  if (items.length > 0) {
    liveSearchCache.set(cacheKey, { items, expiresAt: Date.now() + CACHE_TTL_MS });
  }
  return items;
}

type YouTubeChannelKey = 'main' | 'fatwa' | 'rawae' | 'eladawy';

type VideoSectionCategory =
  | 'التفسير والقرآن'
  | 'الحديث والصحيحين'
  | 'فقه العبادات والمعاملات'
  | 'الفتاوى والأحوال الشخصية'
  | 'العقيدة والسيرة والآداب'
  | 'التلاوات والمقاطع المختارة';

interface YouTubeChannelConfig {
  key: YouTubeChannelKey;
  handle: string;
  fetchHandle: string;
  name: string;
  featuredUrl: string;
}

interface YouTubePlaylistEntry {
  id: string;
  title: string;
  countText: string;
  channelUrl: string;
  channelHandle: string;
  channelName: string;
  channelKey: YouTubeChannelKey;
  sectionCategory: VideoSectionCategory;
}

interface YouTubePlaylistVideoEntry {
  videoId: string;
  title: string;
  published: string;
  playlistId: string;
  playlistTitle: string;
}

interface YouTubeChannelVideoMatchEntry {
  videoId: string;
  title: string;
  lengthText: string;
  snippet: string;
  channelHandle: string;
  channelName: string;
  channelKey: YouTubeChannelKey;
  sectionCategory: VideoSectionCategory;
}

const YT_CHANNELS: YouTubeChannelConfig[] = [
  {
    key: 'main',
    handle: '@mostafaaladwy',
    fetchHandle: '@mostafaaladwy',
    name: 'القناة الرئيسية (@mostafaaladwy)',
    featuredUrl: 'https://www.youtube.com/@mostafaaladwy/featured',
  },
  {
    key: 'fatwa',
    handle: '@ftawamostafaaladwy',
    fetchHandle: '@ftawamostafaaladwy',
    name: 'قناة الفتاوى (@ftawamostafaaladwy)',
    featuredUrl: 'https://www.youtube.com/@ftawamostafaaladwy/featured',
  },
  {
    key: 'rawae',
    handle: '@روائع-الشيخ.مصطفي.العدوي1',
    fetchHandle:
      '@%D8%B1%D9%88%D8%A7%D8%A6%D8%B9-%D8%A7%D9%84%D8%B4%D9%8A%D8%AE.%D9%85%D8%B5%D8%B7%D9%81%D9%8A.%D8%A7%D9%84%D8%B9%D8%AF%D9%88%D9%8A1',
    name: 'روائع الشيخ مصطفى العدوي',
    featuredUrl:
      'https://www.youtube.com/@%D8%B1%D9%88%D8%A7%D8%A6%D8%B9-%D8%A7%D9%84%D8%B4%D9%8A%D8%AE.%D9%85%D8%B5%D8%B7%D9%81%D9%8A.%D8%A7%D9%84%D8%B9%D8%AF%D9%88%D9%8A1/featured',
  },
  {
    key: 'eladawy',
    handle: '@Mostafa_ElAdawy',
    fetchHandle: '@Mostafa_ElAdawy',
    name: 'فتاوى إسلامية وتلاوات (@Mostafa_ElAdawy)',
    featuredUrl: 'https://www.youtube.com/@Mostafa_ElAdawy/featured',
  },
];

const ytPlaylistsByChannelCache = new Map<
  YouTubeChannelKey,
  { playlists: YouTubePlaylistEntry[]; expiresAt: number }
>();
const ytChannelVideosCache = new Map<
  YouTubeChannelKey,
  { videos: YouTubeChannelVideoMatchEntry[]; expiresAt: number }
>();
const ytPlaylistItemsCache = new Map<
  string,
  { videos: YouTubePlaylistVideoEntry[]; expiresAt: number }
>();
const ytChannelSearchCache = new Map<
  string,
  { videos: YouTubeChannelVideoMatchEntry[]; expiresAt: number }
>();

// Bounded cache for downloaded PDF buffers + extracted raw pages
const pdfBufferCache = new Map<
  string,
  { bytes: Uint8Array; pagesText: string[]; totalPages: number; expiresAt: number }
>();

function normalizeArabicServer(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Legacy Arabic PDF glyph-mapping normalizer (handles WinArabic/Publisher PDF font CMaps)
function normalizeExtractedPdfArabic(raw: string): string {
  const glyphMap: Record<string, string> = {
    'ط': 'ع',
    'ؾ': 'ل',
    'ؿ': 'م',
    'ـ': 'ن',
    'ؼ': 'ق',
    'ق': 'و',
    'ك': 'ى',
    'ف': 'ه',
    'ل': 'ي',
    'ؽ': 'ك',
    '\u0655': 'ا',
    'ڑ': '',
    'گ': '',
    'ک': '',
    'ژ': '',
    'ں': '',
    'ڱ': '',
    'ڳ': '',
    'ﮣ': '',
    'ﮢ': '',
    'ڻ': '',
  };
  let mapped = '';
  for (const ch of raw) {
    mapped += glyphMap[ch] ?? ch;
  }
  return normalizeArabicServer(mapped);
}

const ARABIC_STOPWORDS_SERVER = new Set([
  'ما',
  'هو',
  'هي',
  'هل',
  'من',
  'في',
  'عن',
  'على',
  'الي',
  'الى',
  'حكم',
  'الشيخ',
  'مصطفي',
  'العدوي',
  'مع',
  'او',
  'و',
  'اذا',
  'متي',
  'كيف',
  'لماذا',
  'داخل',
  'كتاب',
  'كتب',
  'فيديو',
]);

function extractSearchTokensServer(query: string): string[] {
  return normalizeArabicServer(query)
    .split(/[^a-z0-9\u0600-\u06FF]+/)
    .map((t) => (t.startsWith('ال') && t.length > 4 ? t.slice(2) : t))
    .filter((t) => t.length >= 2 && !ARABIC_STOPWORDS_SERVER.has(t));
}

const ALL_VIDEO_SECTIONS: VideoSectionCategory[] = [
  'التفسير والقرآن',
  'الحديث والصحيحين',
  'فقه العبادات والمعاملات',
  'الفتاوى والأحوال الشخصية',
  'العقيدة والسيرة والآداب',
  'التلاوات والمقاطع المختارة',
];

function classifyVideoSection(title: string, context = ''): VideoSectionCategory {
  const norm = normalizeArabicServer(`${title} ${context}`);
  if (/(تفسير|سوره|ايه|القران|قران|الربانيين|التنزيل|الميسر|البقره|المائده|ال عمران|النساء|الانعام|الكهف|الاعراف)/.test(norm)) {
    return 'التفسير والقرآن';
  }
  if (/(بخاري|مسلم|صحيح|حديث|سنن|رياض الصالحين|الاربعين|اسناد|روايه|مصطلح|الشمائل)/.test(norm)) {
    return 'الحديث والصحيحين';
  }
  if (/(صلاه|وضوء|غسل|طهاره|زكاه|صيام|رمضان|حج|عمره|فقه|بيع|بيوع|بنك|بنوك|ربا|قرض|قروض|معاملات|تقسيط|اضحيه|اضاح|جنائز|تراويح|مسجد|جمعه|وتر|مواريث)/.test(norm)) {
    return 'فقه العبادات والمعاملات';
  }
  if (/(فتوي|فتاوي|زواج|نكاح|طلاق|خلع|عده|مراه|نساء|حامل|بكر|زنا|اسره|حجاب|نذر|ايمان|سؤال|ما حكم|هل يجوز)/.test(norm)) {
    return 'الفتاوى والأحوال الشخصية';
  }
  if (/(عقيده|توحيد|اسماء الله|صفات|سيره|صحابه|امهات المؤمنين|رقائق|زهد|توبه|قلب|قلب|ادعيه|دعاء|اذكار|اخلاق|اداب|فتن|يوم القيامه|جنه|نار|قبر|شفاعه|امتحان|تفاؤل)/.test(norm)) {
    return 'العقيدة والسيرة والآداب';
  }
  return 'التلاوات والمقاطع المختارة';
}

function collectYtPlaylistsFromObject(
  obj: unknown,
  out: YouTubePlaylistEntry[],
  channel: YouTubeChannelConfig
): void {
  if (!obj || typeof obj !== 'object') return;
  const rec = obj as Record<string, unknown>;

  if (rec.lockupViewModel && typeof rec.lockupViewModel === 'object') {
    const l = rec.lockupViewModel as Record<string, unknown>;
    if (l.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' && typeof l.contentId === 'string') {
      const metadata = l.metadata as
        | { lockupMetadataViewModel?: { title?: { content?: string } } }
        | undefined;
      const contentImage = l.contentImage as
        | {
            collectionThumbnailViewModel?: {
              primaryThumbnail?: {
                thumbnailViewModel?: {
                  overlays?: Array<{
                    thumbnailOverlayBadgeViewModel?: {
                      thumbnailBadges?: Array<{
                        thumbnailBadgeViewModel?: { text?: string };
                      }>;
                    };
                  }>;
                };
              };
            };
          }
        | undefined;

      const rawTitle = metadata?.lockupMetadataViewModel?.title?.content || '';
      const countText =
        contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.overlays?.find(
          (o) => o.thumbnailOverlayBadgeViewModel
        )?.thumbnailOverlayBadgeViewModel?.thumbnailBadges?.[0]?.thumbnailBadgeViewModel?.text ||
        '';

      if (rawTitle) {
        const cleanTitle = decodeHtmlEntities(rawTitle);
        out.push({
          id: l.contentId,
          title: cleanTitle,
          countText: decodeHtmlEntities(countText),
          channelUrl: `https://www.youtube.com/playlist?list=${l.contentId}`,
          channelHandle: channel.handle,
          channelName: channel.name,
          channelKey: channel.key,
          sectionCategory: classifyVideoSection(cleanTitle),
        });
      }
    }
  }

  for (const k of Object.keys(rec)) {
    collectYtPlaylistsFromObject(rec[k], out, channel);
  }
}

function collectYtVideosFromObject(
  obj: unknown,
  out: YouTubeChannelVideoMatchEntry[],
  seen: Set<string>,
  channel: YouTubeChannelConfig,
  limit = 160
): void {
  if (!obj || typeof obj !== 'object' || out.length >= limit) return;
  const rec = obj as Record<string, unknown>;

  // Format 1: videoRenderer (search results & classic feeds)
  const vr = rec.videoRenderer as
    | {
        videoId?: string;
        title?: { runs?: Array<{ text?: string }>; simpleText?: string };
        lengthText?: { simpleText?: string };
        descriptionSnippet?: { runs?: Array<{ text?: string }> };
      }
    | undefined;
  if (vr?.videoId && !seen.has(vr.videoId)) {
    seen.add(vr.videoId);
    const title = decodeHtmlEntities(
      vr.title?.runs?.map((r) => r.text || '').join('') || vr.title?.simpleText || ''
    );
    const snippet = decodeHtmlEntities(
      vr.descriptionSnippet?.runs?.map((r) => r.text || '').join('') || ''
    );
    if (title) {
      out.push({
        videoId: vr.videoId,
        title,
        lengthText: decodeHtmlEntities(vr.lengthText?.simpleText || ''),
        snippet,
        channelHandle: channel.handle,
        channelName: channel.name,
        channelKey: channel.key,
        sectionCategory: classifyVideoSection(title, snippet),
      });
    }
  }

  // Format 2: lockupViewModel LOCKUP_CONTENT_TYPE_VIDEO (/videos tab)
  if (rec.lockupViewModel && typeof rec.lockupViewModel === 'object') {
    const l = rec.lockupViewModel as {
      contentType?: string;
      contentId?: string;
      metadata?: { lockupMetadataViewModel?: { title?: { content?: string } } };
      contentImage?: {
        thumbnailViewModel?: {
          overlays?: Array<{
            thumbnailBottomOverlayViewModel?: {
              badges?: Array<{ thumbnailBadgeViewModel?: { text?: string } }>;
            };
          }>;
        };
      };
    };
    if (
      l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' &&
      typeof l.contentId === 'string' &&
      !seen.has(l.contentId)
    ) {
      seen.add(l.contentId);
      const rawTitle = l.metadata?.lockupMetadataViewModel?.title?.content || '';
      const badge =
        l.contentImage?.thumbnailViewModel?.overlays?.[0]?.thumbnailBottomOverlayViewModel
          ?.badges?.[0]?.thumbnailBadgeViewModel?.text || '';
      if (rawTitle) {
        const title = decodeHtmlEntities(rawTitle);
        out.push({
          videoId: l.contentId,
          title,
          lengthText: decodeHtmlEntities(badge),
          snippet: '',
          channelHandle: channel.handle,
          channelName: channel.name,
          channelKey: channel.key,
          sectionCategory: classifyVideoSection(title),
        });
      }
    }
  }

  for (const k of Object.keys(rec)) {
    collectYtVideosFromObject(rec[k], out, seen, channel, limit);
  }
}

function findYtContinuationToken(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;
  const cont = rec.continuationCommand as { token?: string } | undefined;
  if (cont && typeof cont.token === 'string') {
    return cont.token;
  }
  for (const k of Object.keys(rec)) {
    const res = findYtContinuationToken(rec[k]);
    if (res) return res;
  }
  return null;
}

async function fetchYouTubePlaylistsForChannel(
  channel: YouTubeChannelConfig
): Promise<YouTubePlaylistEntry[]> {
  const cached = ytPlaylistsByChannelCache.get(channel.key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.playlists;
  }

  const htmlRes = await fetchWithTimeout(
    `https://www.youtube.com/${channel.fetchHandle}/playlists`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept-Language': 'ar,en;q=0.9',
      },
    },
    5000
  );
  const html = await htmlRes.text();

  const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
  const initMatch = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!initMatch) {
    return [];
  }

  const initData = JSON.parse(initMatch[1]) as unknown;
  const playlists: YouTubePlaylistEntry[] = [];
  collectYtPlaylistsFromObject(initData, playlists, channel);

  let token = findYtContinuationToken(initData);
  const apiKey = apiKeyMatch?.[1];
  let rounds = 0;
  while (token && apiKey && rounds < 15) {
    rounds += 1;
    try {
      const nextRes = await fetchWithTimeout(
        `https://www.youtube.com/youtubei/v1/browse?key=${apiKey}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept-Language': 'ar,en;q=0.9',
          },
          body: JSON.stringify({
            context: {
              client: { clientName: 'WEB', clientVersion: '2.20241101.00.00', hl: 'ar' },
            },
            continuation: token,
          }),
        },
        3200
      );
      if (!nextRes.ok) break;
      const nextJson = (await nextRes.json()) as unknown;
      collectYtPlaylistsFromObject(nextJson, playlists, channel);
      token = findYtContinuationToken(nextJson);
    } catch {
      break;
    }
  }

  const uniquePlaylists = Array.from(
    new Map(playlists.map((p) => [p.id, p])).values()
  );

  if (uniquePlaylists.length > 0) {
    ytPlaylistsByChannelCache.set(channel.key, {
      playlists: uniquePlaylists,
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
    });
  }

  return uniquePlaylists;
}

async function fetchYouTubeChannelVideosForChannel(
  channel: YouTubeChannelConfig,
  maxRounds = 3
): Promise<YouTubeChannelVideoMatchEntry[]> {
  const cached = ytChannelVideosCache.get(channel.key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.videos;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const html = await fetch(`https://www.youtube.com/${channel.fetchHandle}/videos`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept-Language': 'ar,en;q=0.9',
      },
    }).then((r) => r.text());
    clearTimeout(timer);

    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    const initMatch = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!initMatch) return [];

    const initData = JSON.parse(initMatch[1]) as unknown;
    const videos: YouTubeChannelVideoMatchEntry[] = [];
    const seen = new Set<string>();
    collectYtVideosFromObject(initData, videos, seen, channel, 150);

    let token = findYtContinuationToken(initData);
    const apiKey = apiKeyMatch?.[1];
    let rounds = 0;
    while (token && apiKey && rounds < maxRounds && videos.length < 120) {
      rounds += 1;
      const nextRes = await fetch(`https://www.youtube.com/youtubei/v1/browse?key=${apiKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'ar,en;q=0.9',
        },
        body: JSON.stringify({
          context: {
            client: { clientName: 'WEB', clientVersion: '2.20241101.00.00', hl: 'ar' },
          },
          continuation: token,
        }),
      });
      if (!nextRes.ok) break;
      const nextJson = (await nextRes.json()) as unknown;
      collectYtVideosFromObject(nextJson, videos, seen, channel, 150);
      token = findYtContinuationToken(nextJson);
    }

    if (videos.length > 0) {
      ytChannelVideosCache.set(channel.key, {
        videos,
        expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
      });
    }
    return videos;
  } catch {
    clearTimeout(timer);
    return [];
  }
}

async function searchSingleYouTubeChannel(
  query: string,
  channel: YouTubeChannelConfig,
  timeoutMs = 3800
): Promise<YouTubeChannelVideoMatchEntry[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const html = await fetch(
      `https://www.youtube.com/${channel.fetchHandle}/search?query=${encodeURIComponent(cleanQ)}`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept-Language': 'ar,en;q=0.9',
        },
      }
    ).then((r) => r.text());
    clearTimeout(timer);

    const initMatch = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!initMatch) return [];

    const data = JSON.parse(initMatch[1]) as unknown;
    const vids: YouTubeChannelVideoMatchEntry[] = [];
    const seen = new Set<string>();
    collectYtVideosFromObject(data, vids, seen, channel, 16);
    return vids;
  } catch {
    clearTimeout(timer);
    return [];
  }
}

function getTargetYtChannels(channelParam?: string): YouTubeChannelConfig[] {
  if (
    channelParam === 'main' ||
    channelParam === 'fatwa' ||
    channelParam === 'rawae' ||
    channelParam === 'eladawy'
  ) {
    return YT_CHANNELS.filter((c) => c.key === channelParam);
  }
  return YT_CHANNELS;
}

async function searchYouTubeChannels(
  query: string,
  channelFilter: 'all' | YouTubeChannelKey = 'all',
  timeoutMs = 2400
): Promise<YouTubeChannelVideoMatchEntry[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const cacheKey = `${channelFilter}:${cleanQ}`;
  const cached = ytChannelSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.videos;
  }

  const targets = getTargetYtChannels(channelFilter);
  const lists = await Promise.all(
    targets.map((c) => searchSingleYouTubeChannel(cleanQ, c, timeoutMs))
  );

  // Interleave results across all channels cleanly and deduplicate by videoId
  const combined: YouTubeChannelVideoMatchEntry[] = [];
  const seen = new Set<string>();
  const maxLen = Math.max(...lists.map((l) => l.length), 0);
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of lists) {
      const item = list[i];
      if (item && !seen.has(item.videoId)) {
        seen.add(item.videoId);
        combined.push(item);
      }
    }
  }

  // Augment instantly from in-memory cached channel videos if needed
  const tokens = extractSearchTokensServer(cleanQ);
  const normQ = normalizeArabicServer(cleanQ);
  for (const ch of targets) {
    const cachedVids = ytChannelVideosCache.get(ch.key)?.videos || [];
    for (const v of cachedVids) {
      if (seen.has(v.videoId)) continue;
      const hay = normalizeArabicServer(`${v.title} ${v.sectionCategory}`);
      if ((normQ && hay.includes(normQ)) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)))) {
        seen.add(v.videoId);
        combined.push(v);
      }
    }
  }

  if (combined.length > 0) {
    ytChannelSearchCache.set(cacheKey, {
      videos: combined,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
  }

  return combined;
}

function collectPlaylistHtmlVideos(
  obj: unknown,
  out: YouTubePlaylistVideoEntry[],
  seen: Set<string>,
  playlistId: string,
  playlistTitle: string
) {
  if (!obj || typeof obj !== 'object' || out.length >= 60) return;
  const rec = obj as Record<string, unknown>;
  const plv = rec.playlistVideoRenderer as
    | {
        videoId?: string;
        title?: { runs?: Array<{ text?: string }>; simpleText?: string };
        lengthText?: { simpleText?: string };
      }
    | undefined;
  if (plv && typeof plv.videoId === 'string' && !seen.has(plv.videoId)) {
    const title =
      plv.title?.simpleText ||
      (plv.title?.runs || []).map((r) => r.text || '').join('').trim();
    if (title) {
      seen.add(plv.videoId);
      out.push({
        videoId: plv.videoId,
        title: decodeHtmlEntities(title),
        published: plv.lengthText?.simpleText || 'يوتيوب',
        playlistId,
        playlistTitle,
      });
    }
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      collectPlaylistHtmlVideos(item, out, seen, playlistId, playlistTitle);
    }
    return;
  }
  for (const key of Object.keys(rec)) {
    collectPlaylistHtmlVideos(rec[key], out, seen, playlistId, playlistTitle);
  }
}

async function fetchYouTubePlaylistVideos(
  playlistId: string
): Promise<YouTubePlaylistVideoEntry[]> {
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(playlistId)) {
    throw new Error('معرّف قائمة التشغيل غير صالح.');
  }

  const cached = ytPlaylistItemsCache.get(playlistId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.videos;
  }

  const videos: YouTubePlaylistVideoEntry[] = [];
  let playlistTitle = 'قائمة تشغيل';

  // 1. Try YouTube RSS feed first (fast)
  try {
    const rssRes = await fetchWithTimeout(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
      {},
      3500
    );
    if (rssRes.ok) {
      const xml = await rssRes.text();
      const plTitleMatch = xml.match(/<title>([\s\S]*?)<\/title>/);
      playlistTitle = plTitleMatch ? decodeHtmlEntities(plTitleMatch[1]) : 'قائمة تشغيل';

      const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
      let m: RegExpExecArray | null;
      while ((m = entryRegex.exec(xml)) !== null) {
        const block = m[1];
        const vid = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] || '';
        const title = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
        const published = block.match(/<published>([^T<]+)/)?.[1] || '';
        if (vid && title) {
          videos.push({
            videoId: vid.trim(),
            title: decodeHtmlEntities(title),
            published: published.trim(),
            playlistId,
            playlistTitle,
          });
        }
      }
    }
  } catch {
    // Fall back to playlist HTML parsing below
  }

  // 2. Fallback to playlist watch page HTML if RSS returned empty or failed
  if (videos.length === 0) {
    const htmlRes = await fetchWithTimeout(
      `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept-Language': 'ar,en;q=0.9',
        },
      },
      4500
    );
    if (!htmlRes.ok) {
      throw new Error('تعذر جلب مقاطع قائمة التشغيل.');
    }
    const html = await htmlRes.text();
    const initMatch = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (initMatch) {
      const initData = JSON.parse(initMatch[1]) as unknown;
      const seen = new Set<string>();
      collectPlaylistHtmlVideos(initData, videos, seen, playlistId, playlistTitle);
    }
  }

  if (videos.length > 0) {
    ytPlaylistItemsCache.set(playlistId, {
      videos,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
  }
  return videos;
}

async function getOrLoadPdfData(
  pdfUrl: string,
  fetchTimeoutMs = 9000,
  maxBytes = 40 * 1024 * 1024
): Promise<{
  bytes: Uint8Array;
  pagesText: string[];
  totalPages: number;
}> {
  const cached = pdfBufferCache.get(pdfUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const safeUrl = pdfUrl.startsWith('http://') ? pdfUrl.replace('http://', 'https://') : pdfUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), fetchTimeoutMs);
  const res = await fetch(safeUrl, { signal: controller.signal });
  clearTimeout(timer);

  if (!res.ok) {
    throw new Error('تعذر تحميل ملف PDF للكتاب من الموقع الرسمي.');
  }

  const contentLength = Number(res.headers.get('content-length') || '0');
  if (contentLength > maxBytes) {
    throw new Error('حجم ملف الكتاب كبير للفحص السريع، يمكنك فتحه مباشرة عبر PDF.');
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new Error('حجم ملف الكتاب كبير جداً للفحص الفوري، يمكنك فتحه مباشرة عبر PDF.');
  }

  let pagesText: string[] = [];
  let totalPages = 0;
  try {
    // Pass a copy so extractText cannot detach our cached buffer
    const extracted = await withTimeout(
      extractText(bytes.slice(), { mergePages: false }),
      4500,
      { totalPages: 0, text: [] as string[] }
    );
    totalPages = extracted.totalPages || 0;
    pagesText = Array.isArray(extracted.text) ? extracted.text : [];
  } catch {
    pagesText = [];
  }

  // Keep cache bounded to 6 recent PDFs
  if (pdfBufferCache.size >= 6) {
    const oldestKey = pdfBufferCache.keys().next().value;
    if (oldestKey) pdfBufferCache.delete(oldestKey);
  }

  const entry = {
    bytes,
    pagesText,
    totalPages,
    expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
  };
  pdfBufferCache.set(pdfUrl, entry);
  return entry;
}

function buildLocalPdfSnippet(rawText: string, tokens: string[]): string {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const norm = normalizeArabicServer(clean);
  for (const tok of tokens) {
    const idx = norm.indexOf(tok);
    if (idx !== -1) {
      const start = Math.max(0, idx - 60);
      const end = Math.min(clean.length, idx + 180);
      return clean.slice(start, end);
    }
  }
  return clean.slice(0, 200);
}

async function searchInsideSinglePdf(
  pdfUrl: string,
  bookTitle: string,
  query: string,
  options?: {
    skipGemini?: boolean;
    fetchTimeoutMs?: number;
    maxBytes?: number;
    geminiTimeoutMs?: number;
  }
): Promise<{
  totalPages: number;
  summary: string;
  passages: Array<{ pageNumber: number; topic: string; quote: string }>;
}> {
  const { bytes, pagesText, totalPages: extractedTotal } = await getOrLoadPdfData(
    pdfUrl,
    options?.fetchTimeoutMs ?? 9000,
    options?.maxBytes ?? 40 * 1024 * 1024
  );
  const tokens = extractSearchTokensServer(query);

  let totalPages = extractedTotal;
  let srcDoc: PDFDocument | null = null;
  if (!totalPages || (!options?.skipGemini && isGeminiReady())) {
    srcDoc = await PDFDocument.load(bytes);
    totalPages = totalPages || srcDoc.getPageCount();
  }

  // Score every page using BOTH standard Arabic normalization and legacy glyph-mapped normalization
  const scoredPages: Array<{ pageNumber: number; score: number; rawText: string }> = [];
  for (let idx = 0; idx < totalPages; idx += 1) {
    const rawPage = pagesText[idx] || '';
    if (!rawPage.trim()) continue;
    const normStd = normalizeArabicServer(rawPage);
    const normMapped = normalizeExtractedPdfArabic(rawPage);

    let score = 0;
    for (const tok of tokens) {
      if (normStd.includes(tok)) score += 3;
      if (normMapped.includes(tok)) score += 2;
    }
    if (score > 0) {
      scoredPages.push({ pageNumber: idx + 1, score, rawText: rawPage });
    }
  }

  scoredPages.sort((a, b) => b.score - a.score);

  let candidatePages: number[] = [];
  if (totalPages <= 14 && bytes.byteLength <= 4 * 1024 * 1024) {
    candidatePages = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else if (scoredPages.length > 0) {
    const topPages = scoredPages.slice(0, 7).map((p) => p.pageNumber);
    const set = new Set<number>([...topPages]);
    if (set.size < 9 && totalPages >= 3) {
      set.add(2);
      set.add(3);
    }
    candidatePages = Array.from(set).sort((a, b) => a - b);
  } else {
    const tocMax = Math.min(10, totalPages);
    candidatePages = Array.from({ length: tocMax }, (_, i) => i + 1);
  }

  // Try bounded Gemini document analysis on the compact sliced PDF, with instant local fallback on timeout or 429
  if (!options?.skipGemini && isGeminiReady() && srcDoc && candidatePages.length > 0) {
    try {
      const subDoc = await PDFDocument.create();
      const copied = await subDoc.copyPages(
        srcDoc,
        candidatePages.map((p) => p - 1)
      );
      copied.forEach((p) => subDoc.addPage(p));
      const subBytes = await subDoc.save();
      const subBase64 = Buffer.from(subBytes).toString('base64');

      const pageMapDesc = candidatePages
        .map((realPg, idx) => `صفحة الملف المرفق ${idx + 1} تقابل صفحة الكتاب الحقيقية رقم ${realPg}`)
        .join('، ');

      const interaction = await runGeminiInteraction(
        () =>
          ai.interactions.create({
            model: 'gemini-4-hydrogen',
            input: [
              {
                type: 'document',
                mime_type: 'application/pdf',
                data: subBase64,
              },
              {
                type: 'text',
                text: `أنت باحث متخصص في كتب الشيخ مصطفى العدوي.
الكتاب: «${bookTitle}» (إجمالي ${totalPages} صفحة).
المطلوب البحث داخله عن: «${query}».

ملاحظة ترقيم الصفحات بدقة:
${pageMapDesc}.

اقرأ الصفحات المرفقة بدقة، واستخرج المواضع والفقرات المتعلقة بـ«${query}» مع ذكر رقم صفحة الكتاب الحقيقية (وليس رقم صفحة الملف المرفق). إذا كانت الصفحات المرفقة فهرساً فقط فاذكر أرقام الصفحات المحال إليها في الفهرس.`,
              },
            ],
            generation_config: { thinking_level: 'low' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  summary: { type: 'string' },
                  passages: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        pageNumber: { type: 'integer' },
                        topic: { type: 'string' },
                        quote: { type: 'string' },
                      },
                      required: ['pageNumber', 'topic', 'quote'],
                    },
                  },
                },
                required: ['summary', 'passages'],
              },
            },
          }),
        options?.geminiTimeoutMs ?? 4500
      );

      if (interaction?.output_text) {
        const parsed = JSON.parse(interaction.output_text.trim()) as {
          summary?: string;
          passages?: Array<{ pageNumber: number; topic: string; quote: string }>;
        };

        return {
          totalPages,
          summary:
            parsed.summary ||
            `تم فحص كتاب «${bookTitle}» واستخراج المواضع المرتبطة ببحثك.`,
          passages: Array.isArray(parsed.passages) ? parsed.passages.slice(0, 8) : [],
        };
      }
    } catch (aiErr) {
      console.warn('Gemini PDF search fallback to local text index:', aiErr);
    }
  }

  // Deterministic local fallback using unpdf extracted pages
  if (scoredPages.length > 0) {
    return {
      totalPages,
      summary: `تم العثور على ${scoredPages.length} صفحة مطابقة داخل كتاب «${bookTitle}» (من أصل ${totalPages} صفحة) بناءً على الفحص المباشر لنص الـ PDF.`,
      passages: scoredPages.slice(0, 6).map((p) => ({
        pageNumber: p.pageNumber,
        topic: `موضع مطابق في الصفحة ${p.pageNumber}`,
        quote: buildLocalPdfSnippet(p.rawText, tokens) || `وردت كلمات البحث في الصفحة ${p.pageNumber}.`,
      })),
    };
  }

  return {
    totalPages,
    summary: `تم تحميل وفهرسة ملف كتاب «${bookTitle}» (${totalPages} صفحة). بعض طبعات الكتاب مصوّرة بالرسم الخطي، ويمكنك فتح ملف الـ PDF مباشرة وتصفح الفهرس في الصفحات الأولى.`,
    passages: [
      {
        pageNumber: 1,
        topic: 'بداية الكتاب وفهرس الموضوعات',
        quote: `افتح الكتاب مباشرة بصيغة PDF (إجمالي ${totalPages} صفحة).`,
      },
    ],
  };
}

const BOOK_TOPIC_SYNONYMS: Array<{ trigger: RegExp; boosts: string[] }> = [
  {
    trigger: /(بنك|بنوك|ربا|قرض|قروض|تقسيط|بيع|بيوع|شراء|معاملات|تجاره|مال)/,
    boosts: ['البيوع', 'بيوع', 'معاملات', 'فتاوي', 'فقه'],
  },
  {
    trigger: /(صلاه|وضوء|غسل|طهاره|زكاه|صيام|حج|عمره|عبادات|تراويح)/,
    boosts: ['فقه العبادات', 'الصلاه', 'الزكاه', 'الصيام', 'الحج', 'تسهيل'],
  },
  {
    trigger: /(نكاح|زواج|طلاق|خلع|عده|مواريث|اسره)/,
    boosts: ['النكاح', 'الطلاق', 'الاحوال', 'الاسره', 'المواريث', 'فتاوي'],
  },
  {
    trigger: /(تفسير|سوره|ايه|قران)/,
    boosts: ['تفسير', 'الربانيين'],
  },
  {
    trigger: /(حديث|بخاري|مسلم|صحيح|سنن|اسناد)/,
    boosts: ['الصحيح', 'بخاري', 'مسلم', 'حديث', 'مصطلح'],
  },
];

async function rankMatchingBooksFromCatalog(query: string, limit = 8) {
  const catalog = await fetchCompleteBooksCatalog();
  const tokens = extractSearchTokensServer(query);
  const normQuery = normalizeArabicServer(query);

  const extraBoosts: string[] = [];
  for (const rule of BOOK_TOPIC_SYNONYMS) {
    if (rule.trigger.test(normQuery)) {
      extraBoosts.push(...rule.boosts.map((b) => normalizeArabicServer(b)));
    }
  }

  const catNameById = new Map<number, string>();
  for (const cat of catalog.categories) {
    catNameById.set(cat.id, cat.name);
  }

  const scored = catalog.books
    .map((book) => {
      const catNames = book.categoryIds.map((id) => catNameById.get(id) || '').join(' ');
      const haystack = normalizeArabicServer(`${book.title} ${catNames}`);
      let score = 0;
      if (normQuery && haystack.includes(normQuery)) score += 12;
      for (const tok of tokens) {
        if (haystack.includes(tok)) score += 4;
      }
      for (const bTok of extraBoosts) {
        if (bTok && haystack.includes(bTok)) score += 2;
      }
      return { book, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.book);

  return scored;
}

const app = express();
app.use(express.json({ limit: '15mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/archive/youtube-playlists', async (req, res) => {
  try {
    const channelParam = typeof req.query.channel === 'string' ? req.query.channel : 'all';
    const targets = getTargetYtChannels(channelParam);

    const perChannel = await Promise.all(
      targets.map(async (c) => ({
        key: c.key,
        playlists: await fetchYouTubePlaylistsForChannel(c).catch(() => []),
      }))
    );

    const counts = { main: 0, fatwa: 0, rawae: 0, eladawy: 0, total: 0 };
    const playlists: YouTubePlaylistEntry[] = [];
    for (const item of perChannel) {
      counts[item.key] = item.playlists.length;
      playlists.push(...item.playlists);
    }
    counts.total = playlists.length;

    res.json({
      channelUrls: {
        main: YT_CHANNELS[0].featuredUrl,
        fatwa: YT_CHANNELS[1].featuredUrl,
        rawae: YT_CHANNELS[2].featuredUrl,
        eladawy: YT_CHANNELS[3].featuredUrl,
      },
      counts,
      playlists,
    });
  } catch (err) {
    console.error('YouTube playlists error:', err);
    res.status(500).json({ error: 'تعذر جلب قوائم تشغيل قنوات اليوتيوب حالياً.' });
  }
});

app.get('/api/archive/youtube-channel-videos', async (req, res) => {
  try {
    const channelParam = typeof req.query.channel === 'string' ? req.query.channel : 'all';
    const sectionParam = typeof req.query.section === 'string' ? req.query.section.trim() : '';
    const qParam = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const targets = getTargetYtChannels(channelParam);
    const perChannel = await Promise.all(
      targets.map(async (c) => ({
        key: c.key,
        videos: await fetchYouTubeChannelVideosForChannel(c, 2),
      }))
    );

    const counts = { main: 0, fatwa: 0, rawae: 0, eladawy: 0, total: 0 };
    const combined: YouTubeChannelVideoMatchEntry[] = [];
    const seen = new Set<string>();
    const maxLen = Math.max(...perChannel.map((p) => p.videos.length), 0);

    for (const entry of perChannel) {
      counts[entry.key] = entry.videos.length;
    }

    // Interleave videos across channels so all 4 channels appear cleanly
    for (let i = 0; i < maxLen; i += 1) {
      for (const entry of perChannel) {
        const v = entry.videos[i];
        if (v && !seen.has(v.videoId)) {
          seen.add(v.videoId);
          combined.push(v);
        }
      }
    }

    const sectionCounts = Object.fromEntries(
      ALL_VIDEO_SECTIONS.map((sec) => [sec, 0])
    ) as Record<VideoSectionCategory, number>;

    for (const v of combined) {
      sectionCounts[v.sectionCategory] = (sectionCounts[v.sectionCategory] || 0) + 1;
    }

    const tokens = qParam ? extractSearchTokensServer(qParam) : [];
    const normQ = qParam ? normalizeArabicServer(qParam) : '';
    const filtered = combined.filter((v) => {
      if (sectionParam && sectionParam !== 'الكل' && v.sectionCategory !== sectionParam) {
        return false;
      }
      if (!normQ) return true;
      const hay = normalizeArabicServer(`${v.title} ${v.channelName} ${v.sectionCategory}`);
      return hay.includes(normQ) || tokens.every((t) => hay.includes(t));
    });

    counts.total = filtered.length;
    res.json({ counts, sectionCounts, videos: filtered });
  } catch (err) {
    console.error('YouTube channel videos error:', err);
    res.status(500).json({ error: 'تعذر جلب وتوزيع فيديوهات القنوات حالياً.' });
  }
});

app.get('/api/archive/youtube-search', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const channelParam =
      req.query.channel === 'main' ||
      req.query.channel === 'fatwa' ||
      req.query.channel === 'rawae' ||
      req.query.channel === 'eladawy'
        ? req.query.channel
        : 'all';
    const videos = await searchYouTubeChannels(q, channelParam);
    res.json({ videos });
  } catch (err) {
    console.error('YouTube channel search error:', err);
    res.status(500).json({ error: 'تعذر البحث داخل فيديوهات قنوات اليوتيوب حالياً.' });
  }
});

app.get('/api/archive/youtube-playlist-items', async (req, res) => {
  try {
    const playlistId = typeof req.query.playlistId === 'string' ? req.query.playlistId.trim() : '';
    const videos = await fetchYouTubePlaylistVideos(playlistId);
    res.json({ videos });
  } catch (err) {
    console.error('YouTube playlist items error:', err);
    res.status(500).json({ error: 'تعذر جلب فيديوهات قائمة التشغيل المختارة.' });
  }
});

app.get('/api/archive/books-catalog', async (_req, res) => {
  try {
    const payload = await fetchCompleteBooksCatalog();
    res.json(payload);
  } catch (err) {
    console.error('Books catalog error:', err);
    res.status(500).json({ error: 'تعذر جلب الفهرس الكامل للكتب حالياً.' });
  }
});

// Single-click direct redirect to the book's PDF file on mostafaaladwy.com
app.get('/api/archive/book-pdf-redirect', async (req, res) => {
  const url = typeof req.query.url === 'string' ? req.query.url : '';
  if (!isAllowedOfficialUrl(url)) {
    res.status(400).send('رابط غير صالح.');
    return;
  }
  const resolved = await resolveMediaFromOfficialUrl(url, 4500);
  let target = url;
  if (resolved.pdfUrl) {
    const normalizedPdf = resolved.pdfUrl.replace(/^http:\/\//i, 'https://');
    if (isAllowedOfficialUrl(normalizedPdf)) {
      target = normalizedPdf;
    }
  }
  res.redirect(302, target);
});

app.post('/api/archive/search-book-content', async (req, res) => {
  try {
    const { bookId, bookTitle, bookLink, query } = req.body as {
      bookId?: number;
      bookTitle?: string;
      bookLink?: string;
      query?: string;
    };

    const cleanQuery = (query || '').trim();
    if (!cleanQuery || !bookLink || !isAllowedOfficialUrl(bookLink)) {
      res.status(400).json({ error: 'يرجى إدخال كلمة البحث والتأكد من صحة رابط الكتاب.' });
      return;
    }

    const resolved = await resolveMediaFromOfficialUrl(bookLink, 3200);
    if (!resolved.pdfUrl) {
      res.status(404).json({ error: 'لم يتم العثور على ملف PDF مرفق لهذا الكتاب على الموقع.' });
      return;
    }

    const result = await searchInsideSinglePdf(
      resolved.pdfUrl,
      bookTitle || 'كتاب للشيخ مصطفى العدوي',
      cleanQuery,
      { fetchTimeoutMs: 7500, geminiTimeoutMs: 4200 }
    );

    res.json({
      bookId: bookId || 0,
      bookTitle: bookTitle || '',
      pdfUrl: resolved.pdfUrl.replace(/^http:\/\//i, 'https://'),
      totalPages: result.totalPages,
      summary: result.summary,
      passages: result.passages,
    });
  } catch (err: unknown) {
    console.error('Search inside book error:', err);
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'تعذر البحث داخل ملف الكتاب حالياً.',
    });
  }
});

app.post('/api/archive/search-books-global', async (req, res) => {
  try {
    const { query } = req.body as { query?: string };
    const cleanQuery = (query || '').trim();
    if (!cleanQuery) {
      res.status(400).json({ error: 'يرجى كتابة موضوع البحث داخل الكتب.' });
      return;
    }

    const cachedBooksRes = booksGlobalCache.get(cleanQuery);
    if (cachedBooksRes && cachedBooksRes.expiresAt > Date.now()) {
      res.json(cachedBooksRes.payload);
      return;
    }

    const [matchingBooks, catalog] = await Promise.all([
      rankMatchingBooksFromCatalog(cleanQuery, 12),
      fetchCompleteBooksCatalog(),
    ]);
    const candidates =
      matchingBooks.length > 0 ? matchingBooks.slice(0, 3) : catalog.books.slice(0, 2);

    const groundedPromise = runGeminiInteraction(
      () =>
        ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: `ابحث في مؤلفات وكتب الشيخ مصطفى العدوي (على موقع mostafaaladwy.com/books) عن: «${cleanQuery}»، ولخص ما ورد في كتبه مع ذكر أسماء الكتب وأرقام الأجزاء أو الأبواب إن وجدت.`,
          tools: [{ type: 'google_search' }],
          generation_config: { thinking_level: 'low' },
          store: false,
        }),
      2600
    );

    const [resolvedCandidates, groundedBooks] = await Promise.all([
      Promise.all(
        candidates.map(async (b) => {
          const r = await resolveMediaFromOfficialUrl(b.link, 1600);
          return { book: b, pdfUrl: r.pdfUrl };
        })
      ),
      groundedPromise,
    ]);

    const passages: Array<{
      bookId: number;
      bookTitle: string;
      bookUrl: string;
      pdfUrl: string | null;
      pageNumber?: number | null;
      excerpt: string;
    }> = [];

    // Fast bounded PDF text scan (no blocking multi-minute Gemini file upload inside global search)
    const topWithPdf = resolvedCandidates.find((c) => Boolean(c.pdfUrl));
    if (topWithPdf?.pdfUrl && matchingBooks.length > 0) {
      try {
        const pdfResult = await withTimeout(
          searchInsideSinglePdf(topWithPdf.pdfUrl, topWithPdf.book.title, cleanQuery, {
            skipGemini: true,
            fetchTimeoutMs: 2800,
            maxBytes: 12 * 1024 * 1024,
          }),
          3400,
          null
        );
        if (pdfResult) {
          for (const p of pdfResult.passages.slice(0, 4)) {
            passages.push({
              bookId: topWithPdf.book.id,
              bookTitle: topWithPdf.book.title,
              bookUrl: topWithPdf.book.link,
              pdfUrl: topWithPdf.pdfUrl.replace(/^http:\/\//i, 'https://'),
              pageNumber: p.pageNumber,
              excerpt: `${p.topic}: ${p.quote}`,
            });
          }
        }
      } catch (pdfErr) {
        console.warn('Global PDF inspect skipped:', pdfErr);
      }
    }

    for (const c of resolvedCandidates) {
      if (!passages.some((p) => p.bookId === c.book.id)) {
        passages.push({
          bookId: c.book.id,
          bookTitle: c.book.title,
          bookUrl: c.book.link,
          pdfUrl: c.pdfUrl ? c.pdfUrl.replace(/^http:\/\//i, 'https://') : null,
          pageNumber: null,
          excerpt: 'كتاب مطابق في فهرس مؤلفات الشيخ — اضغط «بحث داخل هذا الكتاب» لفحص جميع صفحاته.',
        });
      }
    }

    const summaryText =
      (groundedBooks?.output_text || '').trim() ||
      (matchingBooks.length > 0
        ? `تم العثور على ${matchingBooks.length} كتاباً مطابقاً لبحثك «${cleanQuery}» في فهرس مؤلفات الشيخ (٣١٦ كتاباً)، ويمكنك فتح ملف PDF أو البحث داخل صفحات كل كتاب مباشرة.`
        : `لم تتطابق عناوين الكتب حرفياً مع «${cleanQuery}»، ويمكنك اختيار أي كتاب من المكتبة والبحث داخل صفحاته مباشرة.`);

    const payload = {
      query: cleanQuery,
      matchingBooks,
      summary: summaryText,
      passages,
    };

    booksGlobalCache.set(cleanQuery, {
      payload,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    res.json(payload);
  } catch (err: unknown) {
    console.error('Global books search error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'تعذر البحث داخل الكتب حالياً.',
    });
  }
});

app.post('/api/archive/search-inside-video', async (req, res) => {
  try {
    const { title, youtubeId, sourceUrl, query } = req.body as {
      title?: string;
      youtubeId?: string;
      sourceUrl?: string;
      query?: string;
    };

    const cleanQuery = (query || '').trim();
    if (!cleanQuery) {
      res.status(400).json({ error: 'يرجى كتابة كلمة أو مسألة للبحث داخل الفيديو.' });
      return;
    }

    const tokens = extractSearchTokensServer(cleanQuery);

    // 1. Check local curated segments for this video by youtubeId OR matching media title
    const normTitle = title ? normalizeArabicServer(title) : '';
    const localSegments = ALL_SEGMENTS.filter((seg) => {
      const media = ARCHIVE_MEDIA.find((m) => m.id === seg.mediaId);
      const matchesVideoId = Boolean(youtubeId && seg.youtubeId === youtubeId);
      const matchesTitle = Boolean(
        normTitle && media && normalizeArabicServer(media.title).includes(normTitle)
      );
      if ((youtubeId || normTitle) && !matchesVideoId && !matchesTitle) return false;
      const hay = normalizeArabicServer(
        `${seg.topic} ${seg.fatwaQuestion} ${seg.fatwaAnswer} ${seg.transcriptSnippet} ${seg.tags.join(' ')}`
      );
      return tokens.some((t) => hay.includes(t));
    });

    // 2. Fetch live description, chapters, and captions from YouTube watch page if available
    let contextHint = '';
    const transcriptSnippets: Array<{ topic: string; detail: string; timeHint?: string }> = [];

    if (youtubeId) {
      try {
        const ytHtml = await fetchWithTimeout(
          `https://www.youtube.com/watch?v=${encodeURIComponent(youtubeId)}`,
          { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'ar,en;q=0.9' } },
          2200
        ).then((r) => r.text());
        const desc = ytHtml.match(/"shortDescription":"([^"]{0,3000})"/)?.[1];
        if (desc) {
          contextHint = desc.replace(/\\n/g, '\n');
          // Parse chapter timestamps like 02:38 ...
          for (const line of contextHint.split('\n')) {
            const m = line.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b\s*[-–—]?\s*(.+)/);
            if (m && m[2]) {
              const normLine = normalizeArabicServer(m[2]);
              if (tokens.some((t) => normLine.includes(t)) || transcriptSnippets.length < 3) {
                transcriptSnippets.push({
                  topic: m[2].trim().slice(0, 90),
                  detail: m[2].trim(),
                  timeHint: m[1],
                });
              }
            }
          }
        }

        // Try fetching YouTube captionTracks if available for inside-speech search
        const capMatch = ytHtml.match(/"captionTracks":(\[.*?\])/s);
        if (capMatch) {
          const tracks = JSON.parse(capMatch[1]) as Array<{ baseUrl?: string; languageCode?: string }>;
          const arTrack = tracks.find((t) => t.languageCode?.startsWith('ar')) || tracks[0];
          if (arTrack?.baseUrl) {
            const capUrl = `${arTrack.baseUrl}&fmt=json3`;
            const capJson = (await fetchWithTimeout(capUrl, {}, 1600).then((r) => r.json())) as {
              events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
            };
            const events = capJson.events || [];
            for (const ev of events) {
              const txt = (ev.segs || []).map((s) => s.utf8 || '').join('').trim();
              if (!txt) continue;
              const normTxt = normalizeArabicServer(txt);
              if (tokens.some((t) => normTxt.includes(t))) {
                const totalSec = Math.floor((ev.tStartMs || 0) / 1000);
                const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
                const ss = String(totalSec % 60).padStart(2, '0');
                transcriptSnippets.push({
                  topic: `موضع مطابق داخل الكلام (${mm}:${ss})`,
                  detail: txt,
                  timeHint: `${mm}:${ss}`,
                });
                if (transcriptSnippets.length >= 6) break;
              }
            }
          }
        }
      } catch {
        // Ignore optional YouTube description/captions fetch failures
      }
    }

    // 3. Use bounded Gemini grounded search if ready, otherwise return local/YouTube extracted results immediately
    if (isGeminiReady()) {
      try {
        const interaction = await runGeminiInteraction(
          () =>
            ai.interactions.create({
              model: 'gemini-4-hydrogen',
              input: `المادة المرئية للشيخ مصطفى العدوي: «${title || 'درس مرئي'}»
رابط المصدر: ${sourceUrl || (youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : 'غير محدد')}
${contextHint ? `وصف الفيديو: ${contextHint.slice(0, 1500)}` : ''}

المطلوب البحث داخل مضمون هذا الدرس / الفيديو عن: «${cleanQuery}».
أعطني خلاصة ما تقرر في هذا الباب وفق منهج الشيخ مصطفى العدوي مع المحاور والتفصيل بصيغة JSON.`,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: 'low' },
              store: false,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    summary: { type: 'string' },
                    highlights: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          topic: { type: 'string' },
                          detail: { type: 'string' },
                          timeHint: { type: 'string' },
                        },
                        required: ['topic', 'detail'],
                      },
                    },
                  },
                  required: ['summary', 'highlights'],
                },
              },
            }),
          3000
        );

        if (interaction?.output_text) {
          const parsed = JSON.parse(interaction.output_text.trim()) as {
            summary?: string;
            highlights?: Array<{ topic: string; detail: string; timeHint?: string }>;
          };

          const mergedHighlights = [
            ...localSegments.map((s) => ({
              topic: s.topic,
              detail: s.fatwaAnswer,
              timeHint: s.startTime,
            })),
            ...transcriptSnippets,
            ...(Array.isArray(parsed.highlights) ? parsed.highlights : []),
          ].slice(0, 6);

          res.json({
            summary: parsed.summary || 'تم تحليل موضوع البحث ضمن هذه المادة المرئية.',
            highlights: mergedHighlights,
          });
          return;
        }
      } catch (aiErr) {
        console.warn('Gemini search-inside-video fallback to extracted segments:', aiErr);
      }
    }

    const fallbackHighlights = [
      ...localSegments.map((s) => ({
        topic: s.topic,
        detail: s.fatwaAnswer,
        timeHint: s.startTime,
      })),
      ...transcriptSnippets,
    ].slice(0, 6);

    if (fallbackHighlights.length === 0 && contextHint) {
      fallbackHighlights.push({
        topic: 'وصف ومحاور الفيديو من يوتيوب',
        detail: contextHint.slice(0, 320),
      });
    }

    if (fallbackHighlights.length === 0) {
      const [ytRelated, siteRelated] = await Promise.all([
        searchYouTubeChannels(cleanQuery, 'all', 1800).catch(() => []),
        searchOfficialSite(cleanQuery, 'video', 3, 1500),
      ]);
      for (const v of ytRelated.slice(0, 3)) {
        fallbackHighlights.push({
          topic: `${v.title} (${v.channelHandle})`,
          detail: v.snippet || `مقطع مرئي مطابق لموضوع «${cleanQuery}» على ${v.channelName}`,
          timeHint: v.lengthText || undefined,
        });
      }
      for (const s of siteRelated.slice(0, 2)) {
        fallbackHighlights.push({
          topic: s.title,
          detail: `مادة من الموقع الرسمي (mostafaaladwy.com) مرتبطة بـ«${cleanQuery}»`,
        });
      }
    }

    res.json({
      summary:
        fallbackHighlights.length > 0
          ? `تم استخراج ${fallbackHighlights.length} موضعاً مرتبطاً بـ«${cleanQuery}» من فهرس الفيديو والمقاطع ذات الصلة.`
          : `فيديو «${title || 'الدرس'}» جاهز للتشغيل؛ يمكنك البحث عن عنوان فرعي أو التبديل إلى فهرس المقاطع أو البحث العام في قناتي اليوتيوب.`,
      highlights: fallbackHighlights,
    });
  } catch (err: unknown) {
    console.error('Search inside video error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'تعذر البحث داخل مضمون الفيديو حالياً.',
    });
  }
});

app.get('/api/archive/official-series', async (req, res) => {
  try {
    const kind = req.query.kind === 'fatwa' ? 'fatwa' : 'video';
    const categories = await fetchOfficialSeriesCategories(kind);
    res.json({ categories });
  } catch (err) {
    console.error('Official series error:', err);
    res.status(500).json({ error: 'تعذر جلب فهرس السلاسل الرسمية حالياً.' });
  }
});

app.get('/api/archive/series-items', async (req, res) => {
  try {
    const kind = req.query.kind === 'fatwa' ? 'fatwa' : 'video';
    const categoryId = Number(req.query.categoryId);
    const page = Math.max(1, Number(req.query.page || '1'));
    if (!Number.isFinite(categoryId) || categoryId <= 0) {
      res.status(400).json({ error: 'معرّف السلسلة غير صالح.' });
      return;
    }
    const payload = await fetchSeriesItems(kind, categoryId, page);
    res.json(payload);
  } catch (err) {
    console.error('Series items error:', err);
    res.status(500).json({ error: 'تعذر جلب محتويات السلسلة من الموقع الرسمي.' });
  }
});

app.get('/api/archive/live-search', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const type =
      req.query.type === 'fatwa' || req.query.type === 'video' || req.query.type === 'book'
        ? req.query.type
        : 'all';
    const items = await searchOfficialSite(q, type, type === 'all' ? 8 : 24, 4500);
    res.json({ items });
  } catch (err) {
    console.error('Live search error:', err);
    res.status(500).json({ error: 'تعذر الاتصال بأرشيف الموقع الرسمي حالياً.' });
  }
});

app.get('/api/archive/resolve-media', async (req, res) => {
  const url = typeof req.query.url === 'string' ? req.query.url : '';
  if (!isAllowedOfficialUrl(url)) {
    res.status(400).json({ error: 'الرابط غير صالح أو لا ينتمي إلى mostafaaladwy.com' });
    return;
  }
  const resolved = await resolveMediaFromOfficialUrl(url, 4500);
  res.json(resolved);
});

app.post('/api/voice/transcribe', async (req, res) => {
  try {
    getGeminiApiKey();
    const { audioBase64, mimeType } = req.body as {
      audioBase64?: string;
      mimeType?: string;
    };

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'لم يتم استلام الملف الصوتي.' });
      return;
    }

    const cleanMime = (mimeType || 'audio/webm').split(';')[0].trim();

    let transcript = '';
    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: cleanMime,
          },
          {
            type: 'text',
            text: 'فرّغ هذا التسجيل الصوتي باللغة العربية بدقة تامة دون أي مقدمات أو تعليقات إضافية.',
          },
        ],
        store: false,
      });
      transcript = (interaction.output_text || '').trim();
    } catch {
      const fallbackInteraction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: cleanMime,
          },
          {
            type: 'text',
            text: 'استمع لهذا التسجيل الصوتي واكتب النص العربي المنطوق فيه بدقة تامة فقط بدون أي مقدمات.',
          },
        ],
        generation_config: { thinking_level: 'low' },
        store: false,
      });
      transcript = (fallbackInteraction.output_text || '').trim();
    }

    if (!transcript) {
      res.status(422).json({ error: 'تعذر التعرف على كلام واضح في التسجيل الصوتي، يرجى المحاولة مرة أخرى.' });
      return;
    }

    res.json({ transcript });
  } catch (err: unknown) {
    console.error('Voice transcription error:', err);
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء تفريغ الصوت.';
    res.status(500).json({ error: message });
  }
});

// Compact local index for ultra-fast Gemini matching
const COMPACT_INDEX = ARCHIVE_MEDIA.map((media) => ({
  mediaId: media.id,
  mediaType: media.mediaType,
  title: media.title,
  segments: media.segments.map((seg) => ({
    segmentId: seg.id,
    topic: seg.topic,
    q: seg.fatwaQuestion,
    a: seg.fatwaAnswer.slice(0, 180),
    tags: seg.tags,
  })),
}));

app.post('/api/fatwa/ask', async (req, res) => {
  try {
    const { question, mediaTypeFilter } = req.body as {
      question?: string;
      mediaTypeFilter?: string;
    };

    const trimmedQuestion = (question || '').trim();
    if (!trimmedQuestion) {
      res.status(400).json({ error: 'يرجى كتابة نص السؤال أو الفتوى المطلوبة.' });
      return;
    }

    const cacheKey = `${mediaTypeFilter || 'الكل'}::${trimmedQuestion.toLowerCase()}`;
    const cached = fatwaAskCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const indexSlice =
      mediaTypeFilter && mediaTypeFilter !== 'الكل'
        ? COMPACT_INDEX.filter((m) => m.mediaType === mediaTypeFilter)
        : COMPACT_INDEX;

    const promptText = `السؤال: "${trimmedQuestion}"

الفهرس:
${JSON.stringify(indexSlice)}

المطلوب بصيغة JSON:
1. searchQueryArabic: كلمتان فصيحتان للبحث في فتاوى الموقع الرسمي.
2. إذا وجدت مقاطع مطابقة في الفهرس أعلاه، اجعل foundInLocalArchive=true واختر أدق 1 إلى 3 مقاطع في matchedSegments مع خلاصة الفتوى والدليل مستنداً للمقاطع.
3. إذا لم تجد، اجعل foundInLocalArchive=false و matchedSegments=[].`;

    const aiPromise = runGeminiInteraction(
      () =>
        ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: promptText,
          system_instruction:
            'أنت مفهرس علمي أمين لفتاوى الشيخ مصطفى العدوي. التزم بالمقاطع الموجودة فقط عند المطابقة وأجب بسرعة ودقة.',
          generation_config: { thinking_level: 'low' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                foundInLocalArchive: { type: 'boolean' },
                searchQueryArabic: { type: 'string' },
                scholarlySummary: { type: 'string' },
                evidenceSummary: { type: 'string' },
                matchedSegments: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      mediaId: { type: 'string' },
                      segmentId: { type: 'string' },
                      relevanceReason: { type: 'string' },
                      quoteFromLecture: { type: 'string' },
                    },
                    required: ['mediaId', 'segmentId', 'relevanceReason', 'quoteFromLecture'],
                  },
                },
                suggestedKeywords: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: [
                'foundInLocalArchive',
                'searchQueryArabic',
                'scholarlySummary',
                'evidenceSummary',
                'matchedSegments',
                'suggestedKeywords',
              ],
            },
          },
        }),
      2600
    );

    // Run bounded Gemini matching + live site search + 4-channel YouTube search + 316-books ranking IN PARALLEL
    const [interaction, rawSiteItems, ytChannelVideos, matchedBooks] = await Promise.all([
      aiPromise,
      searchOfficialSite(trimmedQuestion, 'all', 4, 1800),
      searchYouTubeChannels(trimmedQuestion, 'all', 2000).catch(() => []),
      rankMatchingBooksFromCatalog(trimmedQuestion, 4).catch(() => []),
    ]);

    let parsed: {
      foundInLocalArchive: boolean;
      searchQueryArabic: string;
      scholarlySummary: string;
      evidenceSummary: string;
      matchedSegments: Array<{
        mediaId: string;
        segmentId: string;
        relevanceReason: string;
        quoteFromLecture: string;
      }>;
      suggestedKeywords: string[];
    } | null = null;

    if (interaction?.output_text) {
      try {
        parsed = JSON.parse(interaction.output_text.trim());
      } catch {
        parsed = null;
      }
    }

    // Fast deterministic Arabic fallback if Gemini is rate-limited or timed out
    if (!parsed) {
      const tokens = extractSearchTokensServer(trimmedQuestion);
      const localScored = indexSlice
        .flatMap((m) =>
          m.segments.map((s) => {
            const hay = normalizeArabicServer(`${m.title} ${s.topic} ${s.q} ${s.a} ${s.tags.join(' ')}`);
            let score = 0;
            for (const tok of tokens) {
              if (hay.includes(tok)) score += 2;
            }
            return { mediaId: m.mediaId, seg: s, score };
          })
        )
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);

      const topSeg = localScored[0]
        ? ALL_SEGMENTS.find((s) => s.id === localScored[0].seg.segmentId)
        : undefined;

      parsed = {
        foundInLocalArchive: localScored.length > 0,
        searchQueryArabic: tokens.slice(0, 2).join(' '),
        scholarlySummary:
          topSeg?.fatwaAnswer ||
          `تم استخراج النتائج المطابقة لسؤالك «${trimmedQuestion}» مباشرة من أرشيف الموقع الرسمي، وقنوات اليوتيوب الأربع، ومكتبة الكتب (٣١٦ كتاباً).`,
        evidenceSummary:
          topSeg?.evidence ||
          'النتائج مستخرجة مباشرة من الفهرس المفصل، والموقع الرسمي، وقنوات اليوتيوب الرسمية، وفهرس الـ ٣١٦ كتاباً.',
        matchedSegments: localScored.map((x) => ({
          mediaId: x.mediaId,
          segmentId: x.seg.segmentId,
          relevanceReason: `تطابق مباشر مع موضوع «${x.seg.topic}»`,
          quoteFromLecture: x.seg.a,
        })),
        suggestedKeywords: tokens.slice(0, 4),
      };
    }

    const validMatches = (parsed.matchedSegments || [])
      .map((match) => {
        const media = ARCHIVE_MEDIA.find((m) => m.id === match.mediaId);
        const segment = ALL_SEGMENTS.find((s) => s.id === match.segmentId);
        if (!media || !segment) return null;
        return {
          media,
          segment,
          relevanceReason: match.relevanceReason,
          quoteFromLecture: match.quoteFromLecture,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const kw = parsed.searchQueryArabic?.trim();
    const shouldTryKw = Boolean(kw && normalizeArabicServer(kw) !== normalizeArabicServer(trimmedQuestion));
    const [kwSiteItems, kwYtVideos, kwBooks] = shouldTryKw
      ? await Promise.all([
          rawSiteItems.filter((i) => i.kind !== 'book').length === 0
            ? searchOfficialSite(kw!, 'all', 3, 1200)
            : Promise.resolve([]),
          ytChannelVideos.length === 0
            ? searchYouTubeChannels(kw!, 'all', 1400).catch(() => [])
            : Promise.resolve([]),
          matchedBooks.length === 0
            ? rankMatchingBooksFromCatalog(kw!, 3).catch(() => [])
            : Promise.resolve([]),
        ])
      : [[], [], []];

    const siteCandidates = (
      rawSiteItems.filter((i) => i.kind !== 'book').length > 0
        ? rawSiteItems.filter((i) => i.kind !== 'book')
        : kwSiteItems.filter((i) => i.kind !== 'book')
    ).slice(0, 4);

    const youtubeMatches = (ytChannelVideos.length > 0 ? ytChannelVideos : kwYtVideos).slice(0, 8);
    const candidateBooks = (matchedBooks.length > 0 ? matchedBooks : kwBooks).slice(0, 3);

    const [liveSiteMatches, bookMatches] = await Promise.all([
      Promise.all(
        siteCandidates.map(async (item) => {
          const resolved = await resolveMediaFromOfficialUrl(item.link, 1200);
          return {
            ...item,
            youtubeId: resolved.youtubeId,
            pdfUrl: resolved.pdfUrl,
            audioUrl: resolved.audioUrl,
          };
        })
      ),
      Promise.all(
        candidateBooks.map(async (b) => {
          const resolved = await resolveMediaFromOfficialUrl(b.link, 1200);
          return {
            bookId: b.id,
            bookTitle: b.title,
            bookUrl: b.link,
            pdfUrl: resolved.pdfUrl ? resolved.pdfUrl.replace(/^http:\/\//i, 'https://') : null,
            pageNumber: null,
            excerpt: `مرجع من مؤلفات الشيخ مصطفى العدوي (${b.date}) — متاح للبحث داخل صفحات الكتاب وقراءة PDF.`,
          };
        })
      ),
    ]);

    let webCitations: Array<{ url: string; title?: string }> = [];
    let finalSummary = parsed.scholarlySummary;
    let finalEvidence = parsed.evidenceSummary;

    if ((!parsed.foundInLocalArchive || validMatches.length === 0) && isGeminiReady()) {
      try {
        const groundedInteraction = await runGeminiInteraction(
          () =>
            ai.interactions.create({
              model: 'gemini-4-hydrogen',
              input: `لخص فتوى الشيخ مصطفى العدوي من موقعه (mostafaaladwy.com) وكتبه وقنوات اليوتيوب في: "${trimmedQuestion}" باختصار مع الدليل.`,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: 'low' },
              store: false,
            }),
          2400
        );

        if (groundedInteraction?.output_text?.trim()) {
          finalSummary = groundedInteraction.output_text.trim();
          finalEvidence =
            'نتيجة مستخرجة بالبحث المباشر في أرشيف الموقع الرسمي ومؤلفات الشيخ وقنوات اليوتيوب.';
        }

        const seenUrls = new Set<string>();
        for (const step of groundedInteraction?.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url && !seenUrls.has(ann.url)) {
                    seenUrls.add(ann.url);
                    webCitations.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
      } catch (searchErr) {
        console.warn('Grounded search fallback failed:', searchErr);
      }
    }

    const responsePayload = {
      question: trimmedQuestion,
      foundInLocalArchive: validMatches.length > 0,
      scholarlySummary: finalSummary,
      evidenceSummary: finalEvidence,
      matches: validMatches,
      liveSiteMatches,
      youtubeMatches,
      bookMatches,
      suggestedKeywords: parsed.suggestedKeywords || [],
      webCitations,
    };

    fatwaAskCache.set(cacheKey, {
      payload: responsePayload,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    res.json(responsePayload);
  } catch (err: unknown) {
    console.error('Fatwa ask error:', err);
    const message = err instanceof Error ? err.message : 'تعذر تحليل طلب الفتوى حالياً.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/assistant/chat', async (req, res) => {
  try {
    const { message, history } = req.body as {
      message?: string;
      history?: Array<{ role?: string; text?: string }>;
    };

    const trimmedMessage = (message || '').trim().slice(0, 1200);
    if (!trimmedMessage) {
      res.status(400).json({ error: 'يرجى كتابة سؤالك أو رسالتك أولاً.' });
      return;
    }

    // Gather live & local archive context in parallel for grounded responses
    const tokens = extractSearchTokensServer(trimmedMessage);
    const localMatches = ARCHIVE_MEDIA.flatMap((media) =>
      media.segments.map((seg) => {
        const hay = normalizeArabicServer(
          `${media.title} ${media.series} ${media.category} ${seg.topic} ${seg.fatwaQuestion} ${seg.fatwaAnswer} ${seg.evidence} ${seg.tags.join(' ')}`
        );
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) score += 2;
        }
        return { media, seg, score };
      })
    )
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);

    const [rawSiteItems, ytChannelVideos, matchedBooks] = await Promise.all([
      searchOfficialSite(trimmedMessage, 'all', 3, 1800).catch(() => []),
      searchYouTubeChannels(trimmedMessage, 'all', 1800).catch(() => []),
      rankMatchingBooksFromCatalog(trimmedMessage, 3).catch(() => []),
    ]);

    const sources: Array<{
      id: string;
      kind: 'segment' | 'video' | 'site' | 'book';
      title: string;
      subtitle: string;
      url: string;
      mediaId?: string;
      segmentId?: string;
      startTime?: string;
      youtubeId?: string;
      channelName?: string;
      channelHandle?: string;
      lengthText?: string;
      siteItem?: {
        id: number;
        kind: 'fatwa' | 'video' | 'book';
        title: string;
        link: string;
        date: string;
        youtubeId?: string | null;
        pdfUrl?: string | null;
        audioUrl?: string | null;
      };
      pdfUrl?: string | null;
    }> = [];

    for (const { media, seg } of localMatches) {
      sources.push({
        id: `seg-${seg.id}`,
        kind: 'segment',
        title: seg.topic,
        subtitle: `${media.series} · الدقيقة ${seg.startTime}`,
        url: media.sourceUrl,
        mediaId: media.id,
        segmentId: seg.id,
        startTime: seg.startTime,
        youtubeId: seg.youtubeId || media.youtubeId,
      });
    }

    for (const vid of ytChannelVideos.slice(0, 3)) {
      sources.push({
        id: `yt-${vid.videoId}`,
        kind: 'video',
        title: vid.title,
        subtitle: `${vid.channelName}${vid.lengthText ? ` · ${vid.lengthText}` : ''}`,
        url: `https://www.youtube.com/watch?v=${vid.videoId}`,
        youtubeId: vid.videoId,
        channelName: vid.channelName,
        channelHandle: vid.channelHandle,
        lengthText: vid.lengthText,
      });
    }

    for (const item of rawSiteItems.filter((i) => i.kind !== 'book').slice(0, 2)) {
      sources.push({
        id: `site-${item.id}`,
        kind: 'site',
        title: item.title,
        subtitle: `${item.kind === 'video' ? 'فيديو من الموقع الرسمي' : 'فتوى من الموقع الرسمي'} · ${item.date}`,
        url: item.link,
        siteItem: item,
      });
    }

    for (const book of matchedBooks.slice(0, 2)) {
      sources.push({
        id: `book-${book.id}`,
        kind: 'book',
        title: book.title,
        subtitle: `كتاب من مؤلفات الشيخ · ${book.date}`,
        url: `/api/archive/book-pdf-redirect?url=${encodeURIComponent(book.link)}`,
      });
    }

    // Fail honestly if GEMINI_API_KEY is missing (per API error handling guidelines)
    getGeminiApiKey();

    const contextLines: string[] = [];
    if (localMatches.length > 0) {
      contextLines.push('### مقاطع فتاوى ودروس مفهرسة بدقة زمنية:');
      for (const { media, seg } of localMatches) {
        contextLines.push(
          `- [${seg.topic}] (${media.title} - الدقيقة ${seg.startTime}): السؤال: ${seg.fatwaQuestion} | الجواب: ${seg.fatwaAnswer} | الدليل: ${seg.evidence}`
        );
      }
    }
    if (ytChannelVideos.length > 0) {
      contextLines.push('### فيديوهات مطابقة من قنوات الشيخ الرسمية على يوتيوب:');
      for (const v of ytChannelVideos.slice(0, 4)) {
        contextLines.push(`- ${v.title} (${v.channelName})`);
      }
    }
    if (rawSiteItems.length > 0) {
      contextLines.push('### مواد مطابقة من الموقع الرسمي mostafaaladwy.com:');
      for (const i of rawSiteItems.slice(0, 3)) {
        contextLines.push(`- ${i.title} (${i.kind === 'video' ? 'فيديو' : i.kind === 'book' ? 'كتاب' : 'فتوى'})`);
      }
    }
    if (matchedBooks.length > 0) {
      contextLines.push('### كتب مطابقة من فهرس المؤلفات (316 كتاباً):');
      for (const b of matchedBooks.slice(0, 3)) {
        contextLines.push(`- ${b.title}`);
      }
    }

    const systemInstruction = `أنت المساعد العلمي التفاعلي لمنصة «أرشيف الشيخ مصطفى العدوي».
مهمتك مساعدة المستخدم في الحوار العلمي والبحث داخل دروس وفتاوى ومؤلفات وقنوات فضيلة الشيخ مصطفى العدوي حفظه الله.
قواعد الإجابة:
1. أجب بلغة عربية فصيحة، مهذبة، واضحة ومختصرة ومنظمة.
2. اعتمد أولاً على المصادر المرفقة من الأرشيف واذكر عنوان الدرس أو الكتاب أو الدقيقة عند توفرها، ولا تنسب للشيخ قولاً لم يرد في المصادر المرفقة؛ وإن كان السؤال عاماً ولم يوجد نص مباشر له في المرفقات، وضّح ذلك بأمانة وقدّم توجيهاً علمياً موجزاً ينفع الباحث مع نصيحة الرجوع للمصدر الرسمي أو سؤال أهل العلم المختصين في النوازل الخاصة.
3. وجّه المستخدم بوضوح للاستفادة من بطاقات المصادر الظاهرة أسفل ردك لتشغيل الفيديو أو الاستماع في وضع السكون أو فتح الكتاب.
4. لا تستخدم وسوم Markdown معقدة أو جداول؛ اكتفِ بفقرات واضحة أو نقاط موجزة.`;

    const safeHistory = Array.isArray(history)
      ? history
          .filter(
            (h): h is { role: 'user' | 'assistant'; text: string } =>
              (h?.role === 'user' || h?.role === 'assistant') &&
              typeof h?.text === 'string' &&
              h.text.trim().length > 0
          )
          .slice(-8)
      : [];

    const userPromptWithContext =
      contextLines.length > 0
        ? `سؤال المستخدم: ${trimmedMessage}\n\nالمصادر المستخرجة تلقائياً من أرشيف الشيخ:\n${contextLines.join('\n')}`
        : `سؤال المستخدم: ${trimmedMessage}\n\n(لم تُعثر على مقاطع مطابقة مباشرة بهذه الكلمات في الفهرس السريع، أجب بإيجاز وأمانة واقترح كلمات بحث أدق.)`;

    const inputSteps = [
      ...safeHistory.map((turn) =>
        turn.role === 'user'
          ? {
              type: 'user_input' as const,
              content: [{ type: 'text' as const, text: turn.text.slice(0, 1000) }],
            }
          : {
              type: 'model_output' as const,
              content: [{ type: 'text' as const, text: turn.text.slice(0, 1400) }],
            }
      ),
      {
        type: 'user_input' as const,
        content: [{ type: 'text' as const, text: userPromptWithContext }],
      },
    ];

    const interaction = await withTimeout(
      ai.interactions.create({
        model: 'gemini-helium',
        input: inputSteps,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      20_000,
      null
    );

    if (!interaction?.output_text?.trim()) {
      res.status(504).json({
        error: 'استغرق المساعد الذكي وقتاً أطول من المعتاد. يرجى إعادة المحاولة.',
        sources,
      });
      return;
    }

    const replyText = interaction.output_text.trim();
    const suggestedFollowUps =
      localMatches.length > 0
        ? [
            `هل هناك دليل أو حديث آخر حول «${localMatches[0].seg.topic.slice(0, 42)}»؟`,
            'اقترح لي دروساً أو كتباً مرتبطة بهذا الموضوع',
            'لخّص لي الإجابة في نقاط سريعة',
          ]
        : [
            'ما أبرز السلاسل العلمية في الفقه والتفسير؟',
            'أبحث عن فتاوى الطهارة والصلاة',
            'ما أهم كتب الشيخ مصطفى العدوي؟',
          ];

    res.json({
      reply: replyText,
      sources: sources.slice(0, 6),
      suggestedFollowUps,
    });
  } catch (err: unknown) {
    console.error('Assistant chat error:', err);
    const rawMsg = err instanceof Error ? err.message : String(err);
    let userMessage = 'تعذر الاتصال بالمساعد الذكي حالياً. يرجى المحاولة مرة أخرى.';
    let statusCode = 500;
    if (/GEMINI_API_KEY|API_KEY_INVALID|403|PERMISSION_DENIED/i.test(rawMsg)) {
      userMessage =
        'خدمة المساعد الذكي غير مفعّلة بمفتاح صالح في إعدادات الخادم حالياً. يرجى التحقق من مفتاح API في الإعدادات.';
      statusCode = 503;
    } else if (/429|RESOURCE_EXHAUSTED|quota|rate/i.test(rawMsg)) {
      userMessage =
        'تم تجاوز الحد المؤقت لطلبات المساعد الذكي. يرجى الانتظار قليلاً ثم إعادة المحاولة.';
      statusCode = 429;
    }
    res.status(statusCode).json({ error: userMessage });
  }
});

app.post('/api/fatwa/speak', async (req, res) => {
  try {
    getGeminiApiKey();
    const { text } = req.body as { text?: string };
    const cleanText = (text || '').trim().slice(0, 1200);

    if (!cleanText) {
      res.status(400).json({ error: 'لا يوجد نص للقراءة الصوتية.' });
      return;
    }

    const cached = speakTtsCache.get(cleanText);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({
        audioBase64: cached.audioBase64,
        mimeType: cached.mimeType,
      });
      return;
    }

    const interaction = await runGeminiInteraction(
      () =>
        audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: cleanText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: 'قراءة عربية فصيحة هادئة وموزونة تليق بالفتاوى والدروس العلمية',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                voice: 'Charon',
              },
            ],
          },
          store: false,
        }),
      5500
    );

    const audio = interaction?.output_audio;
    if (!audio?.data) {
      res.status(503).json({ error: 'استخدام القارئ الصوتي للمتصفح.' });
      return;
    }

    const mimeType = audio.mime_type || 'audio/wav';
    speakTtsCache.set(cleanText, {
      audioBase64: audio.data,
      mimeType,
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
    });

    res.json({
      audioBase64: audio.data,
      mimeType,
    });
  } catch (err: unknown) {
    console.error('TTS error:', err);
    const message = err instanceof Error ? err.message : 'تعذر توليد القراءة الصوتية.';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath, { maxAge: '1d' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Archive server running on http://0.0.0.0:${PORT}`);

    // Pre-warm catalogs & YouTube channels in the background so first user searches hit RAM caches
    setTimeout(() => {
      void Promise.allSettled([
        fetchCompleteBooksCatalog(),
        fetchOfficialSeriesCategories('video'),
        fetchOfficialSeriesCategories('fatwa'),
        ...YT_CHANNELS.map((c) => fetchYouTubeChannelVideosForChannel(c, 2)),
        ...YT_CHANNELS.map((c) => fetchYouTubePlaylistsForChannel(c)),
      ]);
    }, 400);
  });
}

startServer();
