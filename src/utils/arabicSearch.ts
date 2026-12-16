const ARABIC_DIACRITICS_REGEX = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const PUNCTUATION_REGEX = /[؟?!.,،؛:"'()[\]{}\-ـ]/g;

const ARABIC_STOPWORDS = new Set([
  'ما',
  'هل',
  'حكم',
  'كيف',
  'متى',
  'اين',
  'لماذا',
  'في',
  'من',
  'عن',
  'على',
  'الي',
  'الى',
  'و',
  'او',
  'ان',
  'هو',
  'هي',
  'مع',
  'بين',
  'عند',
  'اذا',
  'لو',
  'كل',
  'بعض',
  'الشيخ',
  'مصطفي',
  'العدوي',
]);

export function normalizeArabic(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_REGEX, '')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractMeaningfulTokens(query: string): string[] {
  const normalized = normalizeArabic(query);
  if (!normalized) return [];

  const tokens = normalized
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !ARABIC_STOPWORDS.has(t));

  if (tokens.length > 0) return tokens;

  return normalized
    .split(' ')
    .map((t) => t.trim())
    .filter(Boolean);
}

export function matchesArabicSearch(haystackParts: string[], rawQuery: string): boolean {
  const normalizedQuery = normalizeArabic(rawQuery);
  if (!normalizedQuery) return true;

  const normalizedHaystack = normalizeArabic(haystackParts.join(' '));
  if (normalizedHaystack.includes(normalizedQuery)) {
    return true;
  }

  const tokens = extractMeaningfulTokens(rawQuery);
  if (tokens.length === 0) return true;

  let matchedCount = 0;
  for (const token of tokens) {
    const cleanStem = token.startsWith('ال') && token.length > 4 ? token.slice(2) : token;
    if (normalizedHaystack.includes(token) || normalizedHaystack.includes(cleanStem)) {
      matchedCount += 1;
    }
  }

  if (tokens.length <= 2) {
    return matchedCount === tokens.length;
  }

  const requiredMatches = Math.max(2, Math.ceil(tokens.length * 0.5));
  return matchedCount >= requiredMatches;
}
