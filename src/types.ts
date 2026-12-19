import type { ArchiveMediaItem, IndexedSegment, MediaType } from './data/archiveCatalog';

export interface FatwaMatch {
  media: ArchiveMediaItem;
  segment: IndexedSegment;
  relevanceReason: string;
  quoteFromLecture: string;
}

export interface LiveSiteResult {
  id: number;
  kind: 'fatwa' | 'video' | 'book';
  title: string;
  link: string;
  date: string;
  youtubeId?: string | null;
  pdfUrl?: string | null;
  audioUrl?: string | null;
  excerpt?: string;
}

export type YouTubeChannelKey = 'all' | 'main' | 'fatwa' | 'rawae' | 'eladawy';

export type VideoSectionCategory =
  | 'التفسير والقرآن'
  | 'الحديث والصحيحين'
  | 'فقه العبادات والمعاملات'
  | 'الفتاوى والأحوال الشخصية'
  | 'العقيدة والسيرة والآداب'
  | 'التلاوات والمقاطع المختارة';

export interface YouTubeChannelVideoMatch {
  videoId: string;
  title: string;
  lengthText: string;
  snippet: string;
  channelHandle: string;
  channelName: string;
  channelKey?: Exclude<YouTubeChannelKey, 'all'>;
  sectionCategory?: VideoSectionCategory;
}

export interface YouTubeChannelVideosResponse {
  counts: {
    main: number;
    fatwa: number;
    rawae: number;
    eladawy: number;
    total: number;
  };
  sectionCounts: Record<VideoSectionCategory, number>;
  videos: YouTubeChannelVideoMatch[];
}

export interface BookContentMatch {
  bookId: number;
  bookTitle: string;
  bookUrl: string;
  pdfUrl: string | null;
  pageNumber?: number | null;
  excerpt: string;
}

export interface WebCitation {
  url: string;
  title?: string;
}

export interface FatwaAskResponse {
  question: string;
  foundInLocalArchive: boolean;
  scholarlySummary: string;
  evidenceSummary: string;
  matches: FatwaMatch[];
  liveSiteMatches: LiveSiteResult[];
  youtubeMatches?: YouTubeChannelVideoMatch[];
  bookMatches?: BookContentMatch[];
  suggestedKeywords: string[];
  webCitations: WebCitation[];
}

export interface OfficialBookCategory {
  id: number;
  name: string;
  count: number;
}

export interface OfficialBookItem {
  id: number;
  title: string;
  link: string;
  date: string;
  categoryIds: number[];
}

export interface BooksCatalogResponse {
  total: number;
  categories: OfficialBookCategory[];
  books: OfficialBookItem[];
}

export interface BookContentSearchResponse {
  bookId: number;
  bookTitle: string;
  pdfUrl: string | null;
  totalPages: number;
  summary: string;
  passages: Array<{
    pageNumber: number;
    topic: string;
    quote: string;
  }>;
}

export interface BooksGlobalSearchResponse {
  query: string;
  matchingBooks: OfficialBookItem[];
  summary: string;
  passages: BookContentMatch[];
}

export interface VideoInsideSearchResponse {
  summary: string;
  highlights: Array<{
    topic: string;
    detail: string;
    timeHint?: string;
  }>;
}

export interface OfficialSeriesCategory {
  id: number;
  name: string;
  count: number;
  kind: 'video' | 'fatwa';
}

export interface SeriesItemsResponse {
  items: LiveSiteResult[];
  total: number;
  totalPages: number;
}

export interface YouTubePlaylistSummary {
  id: string;
  title: string;
  countText: string;
  channelUrl: string;
  channelHandle: string;
  channelName: string;
  channelKey?: Exclude<YouTubeChannelKey, 'all'>;
  sectionCategory?: VideoSectionCategory;
}

export interface YouTubePlaylistVideo {
  videoId: string;
  title: string;
  published: string;
  playlistId: string;
  playlistTitle: string;
}

export type MediaTypeFilter = 'الكل' | MediaType;

export interface AssistantSource {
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
  siteItem?: LiveSiteResult;
  pdfUrl?: string | null;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: AssistantSource[];
  suggestedFollowUps?: string[];
  error?: boolean;
  timestamp: number;
}

export interface AssistantChatResponse {
  reply: string;
  sources: AssistantSource[];
  suggestedFollowUps: string[];
}
