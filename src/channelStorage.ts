import AsyncStorage from '@react-native-async-storage/async-storage';
import { XMLParser } from 'fast-xml-parser';
import * as ChannelsModule from './channels';
import type { Channel } from './channels';

export interface FeedVideoItem {
  videoId: string;
  title: string;
  channelName: string;
  channelId?: string;
  published: string;
  publishedText?: string;
  thumbnail: string;
}

export interface WatchlistVideoItem extends FeedVideoItem {
  addedAt: number;
}

export interface HistoryVideoMeta extends FeedVideoItem {
  lastWatchedAt: number;
}

export type DefaultHomeView = 'WATCHLIST' | 'ALL';

export interface AppBackupPayload {
  version: number;
  exportedAt: string;
  defaultHome?: DefaultHomeView;
  channels: Channel[];
  watchlist: WatchlistVideoItem[];
  watchHistory: Record<
    string,
    { position: number; duration: number; watched?: boolean }
  >;
  historyMeta: Record<string, HistoryVideoMeta>;
}

export interface ChannelSearchResult {
  channelId: string;
  name: string;
  avatar?: string;
  subtitle?: string;
}

export interface ChannelContinuationState {
  apiKey: string;
  clientVersion: string;
  visitorData?: string;
  rolloutToken?: string;
  token: string | null;
}

export interface ChannelPageResult {
  videos: FeedVideoItem[];
  continuation: ChannelContinuationState | null;
}

const DEFAULT_STORAGE_KEY = 'simpletube_channels_v1';
const HISTORY_META_STORAGE_KEY = 'simpletube_history_meta_v1';
const WATCHLIST_STORAGE_KEY = 'simpletube_watchlist_v1';
const DEFAULT_HOME_STORAGE_KEY = 'simpletube_default_home_v1';
let resolvedStorageKey: string | null = null;

const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const YOUTUBE_HEADERS: Record<string, string> = {
  'User-Agent': DESKTOP_UA,
  'Accept-Language': 'en-US,en;q=0.9',
  Cookie:
    'CONSENT=YES+cb.20210328-17-p0.en+FX+999; SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiA_LyaBg',
};

function getDefaultChannels(): Channel[] {
  const mod = ChannelsModule as any;
  const list = mod.DEFAULT_CHANNELS ?? mod.CHANNELS ?? mod.default;
  if (Array.isArray(list)) {
    return list.map((c: Channel) => ({ name: c.name, channelId: c.channelId }));
  }
  return [];
}

function isValidChannelArray(value: unknown): value is Channel[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof (item as Channel).name === 'string' &&
        typeof (item as Channel).channelId === 'string' &&
        (item as Channel).channelId.startsWith('UC')
    )
  );
}

export async function loadChannels(): Promise<Channel[]> {
  try {
    if (resolvedStorageKey) {
      const raw = await AsyncStorage.getItem(resolvedStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidChannelArray(parsed)) return parsed;
      }
    }

    const allKeys = await AsyncStorage.getAllKeys();
    const candidateKeys = [
      DEFAULT_STORAGE_KEY,
      ...allKeys.filter(
        (k) =>
          !k.toLowerCase().includes('watch') &&
          k !== HISTORY_META_STORAGE_KEY &&
          k !== WATCHLIST_STORAGE_KEY &&
          k !== DEFAULT_HOME_STORAGE_KEY
      ),
    ];

    for (const key of candidateKeys) {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (isValidChannelArray(parsed)) {
          resolvedStorageKey = key;
          return parsed;
        }
      } catch {
        // Ignore non-JSON keys
      }
    }
  } catch {
    // Fallback to defaults
  }

  resolvedStorageKey = DEFAULT_STORAGE_KEY;
  return getDefaultChannels();
}

export async function saveChannels(channels: Channel[]): Promise<Channel[]> {
  const key = resolvedStorageKey ?? DEFAULT_STORAGE_KEY;
  resolvedStorageKey = key;
  await AsyncStorage.setItem(key, JSON.stringify(channels));
  return channels;
}

export async function resetDefaultChannels(): Promise<Channel[]> {
  const defaults = getDefaultChannels();
  return saveChannels(defaults);
}

export async function loadDefaultHome(): Promise<DefaultHomeView> {
  try {
    const raw = await AsyncStorage.getItem(DEFAULT_HOME_STORAGE_KEY);
    if (raw === 'ALL' || raw === 'WATCHLIST') {
      return raw;
    }
  } catch {
    // Fallback to Watchlist
  }
  return 'WATCHLIST';
}

export async function saveDefaultHome(
  view: DefaultHomeView
): Promise<DefaultHomeView> {
  try {
    await AsyncStorage.setItem(DEFAULT_HOME_STORAGE_KEY, view);
  } catch {
    // Ignore storage errors
  }
  return view;
}

export async function loadWatchlist(): Promise<WatchlistVideoItem[]> {
  try {
    const raw = await AsyncStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof item.videoId === 'string' &&
          typeof item.title === 'string'
      );
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

export async function saveWatchlist(
  items: WatchlistVideoItem[]
): Promise<WatchlistVideoItem[]> {
  try {
    await AsyncStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
  return items;
}

export async function toggleWatchlistItem(
  video: FeedVideoItem
): Promise<WatchlistVideoItem[]> {
  const current = await loadWatchlist();
  const exists = current.some((item) => item.videoId === video.videoId);
  if (exists) {
    const next = current.filter((item) => item.videoId !== video.videoId);
    return saveWatchlist(next);
  }
  const newItem: WatchlistVideoItem = {
    videoId: video.videoId,
    title: video.title,
    channelName: video.channelName,
    channelId: video.channelId,
    published: video.published,
    publishedText: video.publishedText,
    thumbnail:
      video.thumbnail ||
      `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`,
    addedAt: Date.now(),
  };
  return saveWatchlist([newItem, ...current]);
}

export async function loadHistoryMeta(): Promise<Record<string, HistoryVideoMeta>> {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, HistoryVideoMeta>;
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

export async function saveHistoryMeta(
  meta: Record<string, HistoryVideoMeta>
): Promise<Record<string, HistoryVideoMeta>> {
  const entries = Object.values(meta);
  let toStore = meta;

  if (entries.length > 300) {
    entries.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);
    toStore = {};
    for (const item of entries.slice(0, 300)) {
      toStore[item.videoId] = item;
    }
  }

  try {
    await AsyncStorage.setItem(HISTORY_META_STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // Ignore storage errors
  }
  return toStore;
}

export async function upsertHistoryMeta(
  video: FeedVideoItem,
  watchedAt: number = Date.now()
): Promise<Record<string, HistoryVideoMeta>> {
  const current = await loadHistoryMeta();
  const prev = current[video.videoId];

  const updated: Record<string, HistoryVideoMeta> = {
    ...current,
    [video.videoId]: {
      videoId: video.videoId,
      title: video.title || prev?.title || video.videoId,
      channelName: video.channelName || prev?.channelName || '',
      channelId: video.channelId ?? prev?.channelId,
      published: video.published || prev?.published || '',
      publishedText: video.publishedText ?? prev?.publishedText,
      thumbnail:
        video.thumbnail ||
        prev?.thumbnail ||
        `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`,
      lastWatchedAt: watchedAt,
    },
  };

  return saveHistoryMeta(updated);
}

export function createBackupJson(params: {
  defaultHome: DefaultHomeView;
  channels: Channel[];
  watchlist: WatchlistVideoItem[];
  watchHistory: Record<
    string,
    { position: number; duration: number; watched?: boolean }
  >;
  historyMeta: Record<string, HistoryVideoMeta>;
}): string {
  const payload: AppBackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    defaultHome: params.defaultHome,
    channels: params.channels.map((c) => ({
      name: c.name,
      channelId: c.channelId,
    })),
    watchlist: params.watchlist,
    watchHistory: params.watchHistory,
    historyMeta: params.historyMeta,
  };
  return JSON.stringify(payload);
}

export function parseBackupJson(rawInput: string): AppBackupPayload {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Please paste a backup code first.');
  }

  let parsed: any;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('Invalid backup format. Make sure the full JSON was pasted.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid backup structure.');
  }

  const hasKnownSection =
    Array.isArray(parsed.channels) ||
    Array.isArray(parsed.watchlist) ||
    (parsed.watchHistory && typeof parsed.watchHistory === 'object') ||
    (parsed.historyMeta && typeof parsed.historyMeta === 'object');

  if (!hasKnownSection) {
    throw new Error('Backup does not contain any channel, watchlist, or history data.');
  }

  const channels: Channel[] = Array.isArray(parsed.channels)
    ? parsed.channels
        .filter(
          (c: any) =>
            c &&
            typeof c.name === 'string' &&
            typeof c.channelId === 'string' &&
            c.channelId.startsWith('UC')
        )
        .map((c: any) => ({ name: c.name.trim(), channelId: c.channelId.trim() }))
    : [];

  const watchlist: WatchlistVideoItem[] = Array.isArray(parsed.watchlist)
    ? parsed.watchlist
        .filter(
          (v: any) =>
            v &&
            typeof v.videoId === 'string' &&
            v.videoId.trim().length > 0 &&
            typeof v.title === 'string'
        )
        .map((v: any) => ({
          videoId: v.videoId.trim(),
          title: v.title,
          channelName: typeof v.channelName === 'string' ? v.channelName : '',
          channelId: typeof v.channelId === 'string' ? v.channelId : undefined,
          published: typeof v.published === 'string' ? v.published : '',
          publishedText:
            typeof v.publishedText === 'string' ? v.publishedText : undefined,
          thumbnail:
            typeof v.thumbnail === 'string' && v.thumbnail
              ? v.thumbnail
              : `https://i.ytimg.com/vi/${v.videoId.trim()}/hqdefault.jpg`,
          addedAt: typeof v.addedAt === 'number' ? v.addedAt : Date.now(),
        }))
    : [];

  const watchHistory: Record<
    string,
    { position: number; duration: number; watched?: boolean }
  > = {};
  if (
    parsed.watchHistory &&
    typeof parsed.watchHistory === 'object' &&
    !Array.isArray(parsed.watchHistory)
  ) {
    for (const [videoId, entry] of Object.entries<any>(parsed.watchHistory)) {
      if (!videoId || !entry || typeof entry !== 'object') continue;
      watchHistory[videoId] = {
        position: Number(entry.position) || 0,
        duration: Number(entry.duration) || 0,
        watched: Boolean(entry.watched),
      };
    }
  }

  const historyMeta: Record<string, HistoryVideoMeta> = {};
  if (
    parsed.historyMeta &&
    typeof parsed.historyMeta === 'object' &&
    !Array.isArray(parsed.historyMeta)
  ) {
    for (const [videoId, meta] of Object.entries<any>(parsed.historyMeta)) {
      if (!videoId || !meta || typeof meta !== 'object') continue;
      historyMeta[videoId] = {
        videoId,
        title: typeof meta.title === 'string' ? meta.title : videoId,
        channelName:
          typeof meta.channelName === 'string' ? meta.channelName : '',
        channelId:
          typeof meta.channelId === 'string' ? meta.channelId : undefined,
        published: typeof meta.published === 'string' ? meta.published : '',
        publishedText:
          typeof meta.publishedText === 'string'
            ? meta.publishedText
            : undefined,
        thumbnail:
          typeof meta.thumbnail === 'string' && meta.thumbnail
            ? meta.thumbnail
            : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        lastWatchedAt:
          typeof meta.lastWatchedAt === 'number' ? meta.lastWatchedAt : 0,
      };
    }
  }

  const defaultHome: DefaultHomeView | undefined =
    parsed.defaultHome === 'WATCHLIST' || parsed.defaultHome === 'ALL'
      ? parsed.defaultHome
      : undefined;

  return {
    version: Number(parsed.version) || 1,
    exportedAt:
      typeof parsed.exportedAt === 'string'
        ? parsed.exportedAt
        : new Date().toISOString(),
    defaultHome,
    channels,
    watchlist,
    watchHistory,
    historyMeta,
  };
}

function extractText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node.content === 'string') return node.content;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) {
    return node.runs.map((r: any) => r?.text ?? '').join('');
  }
  return '';
}

function decodeEscapedString(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/');
}

function relativeTimeToIso(rel: string): string {
  const now = Date.now();
  const match = rel
    .toLowerCase()
    .match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/);
  if (!match) return new Date(now).toISOString();

  const amount = Number(match[1]) || 1;
  const unit = match[2];
  const msMap: Record<string, number> = {
    second: 1000,
    minute: 60 * 1000,
    hour: 3600 * 1000,
    day: 86400 * 1000,
    week: 7 * 86400 * 1000,
    month: 30 * 86400 * 1000,
    year: 365 * 86400 * 1000,
  };
  return new Date(now - amount * (msMap[unit] ?? 86400 * 1000)).toISOString();
}

function extractJsonObject(html: string, markerRegex: RegExp): any | null {
  const match = markerRegex.exec(html);
  if (!match) return null;
  const startIdx = html.indexOf('{', match.index + match[0].length - 1);
  if (startIdx === -1) return null;

  let depth = 0;
  let inString = false;
  let escapeNext = false;

  for (let i = startIdx; i < html.length; i++) {
    const ch = html[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(startIdx, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

function parseGridItems(
  items: any[],
  channel: Channel
): { videos: FeedVideoItem[]; nextToken: string | null } {
  const videos: FeedVideoItem[] = [];
  let nextToken: string | null = null;

  for (const item of items) {
    // 1. Modern YouTube lockupViewModel (used on channel /videos tabs & continuations)
    const lvm =
      item?.richItemRenderer?.content?.lockupViewModel ??
      item?.lockupViewModel;

    if (lvm && typeof lvm === 'object') {
      const contentType = String(lvm.contentType ?? '');
      if (contentType && contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') {
        continue;
      }

      const innertubeCmd =
        lvm.rendererContext?.commandContext?.onTap?.innertubeCommand;
      const navUrl = String(
        innertubeCmd?.commandMetadata?.webCommandMetadata?.url ?? ''
      );
      if (innertubeCmd?.reelWatchEndpoint || navUrl.includes('/shorts/')) {
        continue;
      }

      const videoId = String(
        lvm.contentId ?? innertubeCmd?.watchEndpoint?.videoId ?? ''
      ).trim();
      const metaVm = lvm.metadata?.lockupMetadataViewModel;
      const title = extractText(metaVm?.title).trim();

      if (videoId && title) {
        const rows: any[] =
          metaVm?.metadata?.contentMetadataViewModel?.metadataRows ?? [];
        const parts: string[] = [];
        for (const row of rows) {
          for (const part of row?.metadataParts ?? []) {
            const text = extractText(part?.text).trim();
            if (text) parts.push(text);
          }
        }

        const isUpcoming = parts.some((p) =>
          /^(premieres|scheduled|upcoming)\b/i.test(p)
        );
        if (isUpcoming) continue;

        const publishedText =
          parts.find((p) => /\bago\b/i.test(p)) ??
          parts.find((p) => !/\bviews?\b/i.test(p)) ??
          '';

        videos.push({
          videoId,
          title,
          channelName: channel.name,
          channelId: channel.channelId,
          published: publishedText
            ? relativeTimeToIso(publishedText)
            : new Date().toISOString(),
          publishedText: publishedText || undefined,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        });
      }
      continue;
    }

    // 2. Legacy videoRenderer / gridVideoRenderer fallback
    const vr =
      item?.richItemRenderer?.content?.videoRenderer ??
      item?.gridVideoRenderer ??
      item?.videoRenderer;

    if (vr && typeof vr.videoId === 'string') {
      if (vr.upcomingEventData) continue;

      const navUrl = String(
        vr.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url ?? ''
      );
      if (
        vr.navigationEndpoint?.reelWatchEndpoint ||
        navUrl.includes('/shorts/')
      ) {
        continue;
      }

      const title = extractText(vr.title).trim();
      const publishedText = extractText(vr.publishedTimeText).trim();
      if (!title) continue;

      videos.push({
        videoId: vr.videoId,
        title,
        channelName: channel.name,
        channelId: channel.channelId,
        published: publishedText
          ? relativeTimeToIso(publishedText)
          : new Date().toISOString(),
        publishedText: publishedText || undefined,
        thumbnail: `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
      });
      continue;
    }

    // 3. Pagination continuation token
    const cir =
      item?.continuationItemRenderer ??
      item?.richItemRenderer?.content?.continuationItemRenderer;
    const token =
      cir?.continuationEndpoint?.continuationCommand?.token ??
      cir?.button?.buttonRenderer?.command?.continuationCommand?.token ??
      cir?.button?.buttonRenderer?.navigationEndpoint?.continuationCommand
        ?.token;
    if (typeof token === 'string' && token.length > 0) {
      nextToken = token;
    }
  }

  return { videos, nextToken };
}

export async function fetchChannelVideosPage(
  channel: Channel
): Promise<ChannelPageResult> {
  const url = `https://www.youtube.com/channel/${channel.channelId}/videos?hl=en&gl=US`;
  const response = await fetch(url, { headers: YOUTUBE_HEADERS });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const html = await response.text();
  const initialData = extractJsonObject(
    html,
    /(?:var\s+ytInitialData|window\["ytInitialData"\])\s*=\s*\{/
  );
  if (!initialData) {
    throw new Error('Could not parse channel data');
  }

  const ytcfg = extractJsonObject(html, /ytcfg\.set\s*\(\s*\{/);

  const apiKey =
    ytcfg?.INNERTUBE_API_KEY ??
    decodeEscapedString(
      html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/)?.[1]
    ) ??
    '';

  const clientVersion =
    ytcfg?.INNERTUBE_CLIENT_VERSION ??
    ytcfg?.INNERTUBE_CONTEXT?.client?.clientVersion ??
    decodeEscapedString(
      html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1]
    ) ??
    '2.20250101.00.00';

  const visitorData =
    initialData?.responseContext?.visitorData ??
    ytcfg?.VISITOR_DATA ??
    ytcfg?.INNERTUBE_CONTEXT?.client?.visitorData ??
    decodeEscapedString(html.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/)?.[1]);

  const rolloutToken =
    ytcfg?.INNERTUBE_CONTEXT?.client?.rolloutToken ??
    decodeEscapedString(html.match(/"rolloutToken"\s*:\s*"([^"]+)"/)?.[1]);

  const tabs: any[] =
    initialData?.contents?.twoColumnBrowseResultsRenderer?.tabs ?? [];
  const videosTab =
    tabs.find(
      (t) =>
        t?.tabRenderer?.selected === true ||
        t?.tabRenderer?.title === 'Videos' ||
        t?.tabRenderer?.endpoint?.commandMetadata?.webCommandMetadata?.url?.endsWith(
          '/videos'
        )
    ) ?? tabs[1];

  const gridContents: any[] =
    videosTab?.tabRenderer?.content?.richGridRenderer?.contents ?? [];

  const { videos, nextToken } = parseGridItems(gridContents, channel);

  return {
    videos,
    continuation:
      apiKey && nextToken
        ? {
            apiKey,
            clientVersion,
            visitorData,
            rolloutToken,
            token: nextToken,
          }
        : null,
  };
}

export async function fetchMoreChannelVideos(
  channel: Channel,
  continuation: ChannelContinuationState
): Promise<ChannelPageResult> {
  if (!continuation.token || !continuation.apiKey) {
    return { videos: [], continuation: null };
  }

  const endpoint = `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(
    continuation.apiKey
  )}&prettyPrint=false`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': DESKTOP_UA,
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://www.youtube.com',
      Referer: `https://www.youtube.com/channel/${channel.channelId}/videos`,
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': continuation.clientVersion,
      Cookie: YOUTUBE_HEADERS.Cookie,
      ...(continuation.visitorData
        ? { 'X-Goog-Visitor-Id': continuation.visitorData }
        : {}),
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: continuation.clientVersion,
          hl: 'en',
          gl: 'US',
          ...(continuation.visitorData
            ? { visitorData: continuation.visitorData }
            : {}),
          ...(continuation.rolloutToken
            ? { rolloutToken: continuation.rolloutToken }
            : {}),
        },
      },
      continuation: continuation.token,
    }),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();
  const actions: any[] = [
    ...(Array.isArray(data?.onResponseReceivedActions)
      ? data.onResponseReceivedActions
      : []),
    ...(Array.isArray(data?.onResponseReceivedEndpoints)
      ? data.onResponseReceivedEndpoints
      : []),
  ];
  const continuationItems: any[] = [];

  for (const action of actions) {
    const items =
      action?.appendContinuationItemsAction?.continuationItems ??
      action?.reloadContinuationItemsCommand?.continuationItems;
    if (Array.isArray(items)) {
      continuationItems.push(...items);
    }
  }

  const { videos, nextToken } = parseGridItems(continuationItems, channel);

  return {
    videos,
    continuation: nextToken
      ? {
          ...continuation,
          token: nextToken,
        }
      : null,
  };
}

export async function fetchVideosForChannel(
  channel: Channel
): Promise<FeedVideoItem[]> {
  try {
    const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${channel.channelId}`;
    const response = await fetch(url);
    if (!response.ok) return [];

    const xml = await response.text();
    const parser = new XMLParser({ ignoreAttributes: false });
    const parsed = parser.parse(xml);
    const entries = parsed?.feed?.entry;
    if (!entries) return [];

    const list = Array.isArray(entries) ? entries : [entries];
    return list
      .map((entry: any) => {
        const videoId = String(entry['yt:videoId'] ?? '').trim();
        if (!videoId) return null;

        // Block YouTube Shorts (identified via /shorts/ in entry link href)
        const links = Array.isArray(entry.link)
          ? entry.link
          : entry.link
          ? [entry.link]
          : [];
        const isShort = links.some((l: any) => {
          const href = String(l?.['@_href'] ?? l?.href ?? '');
          return href.includes('/shorts/');
        });
        if (isShort) return null;

        return {
          videoId,
          title: String(entry.title ?? '').trim(),
          channelName: channel.name,
          channelId: channel.channelId,
          published: String(entry.published ?? ''),
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        } as FeedVideoItem;
      })
      .filter((item): item is FeedVideoItem => Boolean(item && item.title));
  } catch {
    return [];
  }
}

export async function resolveChannelFromInput(input: string): Promise<Channel> {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Please enter a YouTube link, @handle, or UC channel ID.');
  }

  if (/^UC[\w-]{22}$/.test(trimmed)) {
    const rssRes = await fetch(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${trimmed}`
    );
    if (!rssRes.ok) {
      throw new Error('Could not find a channel with that ID.');
    }
    const xml = await rssRes.text();
    const parser = new XMLParser({ ignoreAttributes: false });
    const parsed = parser.parse(xml);
    const title =
      parsed?.feed?.author?.name ?? parsed?.feed?.title ?? trimmed;
    return { name: String(title).trim(), channelId: trimmed };
  }

  let targetUrl = trimmed;
  if (trimmed.startsWith('@')) {
    targetUrl = `https://www.youtube.com/${trimmed}`;
  } else if (!/^https?:\/\//i.test(trimmed)) {
    targetUrl = `https://www.youtube.com/@${trimmed}`;
  }

  const res = await fetch(targetUrl, { headers: YOUTUBE_HEADERS });
  if (!res.ok) {
    throw new Error('Could not load that YouTube URL.');
  }
  const html = await res.text();

  const channelId =
    html.match(
      /<link[^>]+rel="canonical"[^>]+href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/
    )?.[1] ??
    html.match(/"channelId"\s*:\s*"(UC[\w-]{22})"/)?.[1] ??
    html.match(/"externalId"\s*:\s*"(UC[\w-]{22})"/)?.[1];

  if (!channelId) {
    throw new Error('No YouTube channel ID found at that link.');
  }

  const rawName =
    html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/)?.[1] ??
    html.match(/"author"\s*:\s*"([^"]+)"/)?.[1] ??
    channelId;

  const cleanName = rawName
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

  return { name: cleanName || channelId, channelId };
}

export async function searchYouTubeChannels(
  query: string
): Promise<ChannelSearchResult[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    query
  )}&sp=EgIQAg%253D%253D&hl=en`;
  const res = await fetch(url, { headers: YOUTUBE_HEADERS });
  if (!res.ok) {
    throw new Error('Search request failed.');
  }

  const html = await res.text();
  const initialData = extractJsonObject(
    html,
    /(?:var\s+ytInitialData|window\["ytInitialData"\])\s*=\s*\{/
  );
  if (!initialData) return [];

  const sections: any[] =
    initialData?.contents?.twoColumnSearchResultsRenderer?.primaryContents
      ?.sectionListRenderer?.contents ?? [];

  const results: ChannelSearchResult[] = [];
  for (const section of sections) {
    const items: any[] = section?.itemSectionRenderer?.contents ?? [];
    for (const item of items) {
      const cr = item?.channelRenderer;
      if (!cr || typeof cr.channelId !== 'string') continue;

      const name = extractText(cr.title).trim();
      if (!name) continue;

      const thumbs: any[] = cr.thumbnail?.thumbnails ?? [];
      let avatar: string | undefined = thumbs[thumbs.length - 1]?.url;
      if (avatar && avatar.startsWith('//')) {
        avatar = `https:${avatar}`;
      }

      const handle = extractText(cr.subscriberCountText).trim();
      const videoCount = extractText(cr.videoCountText).trim();
      const subtitle = [handle, videoCount].filter(Boolean).join(' · ');

      results.push({
        channelId: cr.channelId,
        name,
        avatar,
        subtitle: subtitle || undefined,
      });
    }
  }

  return results;
}
