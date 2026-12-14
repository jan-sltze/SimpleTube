import AsyncStorage from '@react-native-async-storage/async-storage';
import { XMLParser } from 'fast-xml-parser';
import { ALLOWED_CHANNELS, Channel, toLongFormPlaylistId } from './channels';

const CHANNELS_STORAGE_KEY = '@simpletube_channels_v1';

export interface FeedVideoItem {
  videoId: string;
  title: string;
  channelName: string;
  published: string;
  thumbnail: string;
}

export interface ChannelSearchResult {
  channelId: string;
  name: string;
  subtitle: string;
  avatar: string | null;
}

const YOUTUBE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Cookie: 'CONSENT=PENDING+987; SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmRlIAEaBgiA_LyaBg',
};

function getInitialChannels(): Channel[] {
  return ALLOWED_CHANNELS.filter(
    (c) => c.channelId.startsWith('UC') && !c.channelId.includes('HIER_')
  );
}

export async function loadChannels(): Promise<Channel[]> {
  try {
    const raw = await AsyncStorage.getItem(CHANNELS_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as Channel[];
      }
    }
    const initial = getInitialChannels();
    await AsyncStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(initial));
    return initial;
  } catch {
    return getInitialChannels();
  }
}

export async function saveChannels(channels: Channel[]): Promise<Channel[]> {
  await AsyncStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(channels));
  return channels;
}

export async function resetDefaultChannels(): Promise<Channel[]> {
  const initial = getInitialChannels();
  return saveChannels(initial);
}

export async function fetchVideosForChannel(channel: Channel): Promise<FeedVideoItem[]> {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) => name === 'entry',
    });

    const playlistId = toLongFormPlaylistId(channel.channelId);
    let res = await fetch(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${playlistId}`
    );

    if (!res.ok) {
      res = await fetch(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${channel.channelId}`
      );
    }
    if (!res.ok) return [];

    const xml = await res.text();
    const parsed = parser.parse(xml);
    const entries = parsed?.feed?.entry ?? [];

    return entries
      .map((entry: any): FeedVideoItem => {
        const videoId = String(entry['yt:videoId'] ?? '');
        return {
          videoId,
          title: String(entry.title ?? 'Untitled'),
          channelName: channel.name,
          published: String(entry.published ?? ''),
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        };
      })
      .filter((v: FeedVideoItem) => v.videoId.length > 0);
  } catch {
    return [];
  }
}

async function fetchChannelTitleFromRss(channelId: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`
    );
    if (!res.ok) return null;
    const xml = await res.text();
    const parser = new XMLParser({ ignoreAttributes: false });
    const parsed = parser.parse(xml);
    const title = parsed?.feed?.title;
    return typeof title === 'string' && title.trim().length > 0 ? title.trim() : null;
  } catch {
    return null;
  }
}

function normalizeYouTubeUrl(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith('@')) {
    return `https://www.youtube.com/${trimmed}`;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function extractChannelIdFromHtml(html: string): string | null {
  const patterns = [
    /"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/,
    /"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/,
    /<meta\s+itemprop="identifier"\s+content="(UC[a-zA-Z0-9_-]{22})"/i,
    /https:\/\/www\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})/,
  ];

  for (const regex of patterns) {
    const match = html.match(regex);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export async function resolveChannelFromInput(rawInput: string): Promise<Channel> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Please enter a YouTube link, @handle, or channel ID.');
  }

  let channelId: string | null = null;

  const directMatch = trimmed.match(/(?:^|\/channel\/)(UC[a-zA-Z0-9_-]{22})(?:[/?#&]|$)/);
  if (directMatch?.[1]) {
    channelId = directMatch[1];
  } else {
    const targetUrl = normalizeYouTubeUrl(trimmed);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(targetUrl);
    } catch {
      throw new Error('Invalid link. Example: https://www.youtube.com/@Kurzgesagt');
    }

    const host = parsedUrl.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'youtu.be') {
      throw new Error('Please enter a valid YouTube link.');
    }

    const response = await fetch(targetUrl, { headers: YOUTUBE_HEADERS });
    if (!response.ok) {
      throw new Error('Could not load YouTube page.');
    }

    const html = await response.text();
    channelId = extractChannelIdFromHtml(html);
  }

  if (!channelId) {
    throw new Error(
      'Could not find channel ID. Try the direct channel link (youtube.com/@Name).'
    );
  }

  const name = await fetchChannelTitleFromRss(channelId);
  if (!name) {
    throw new Error('No valid YouTube feed found for this channel ID.');
  }

  return { name, channelId };
}

function extractYtInitialData(html: string): any | null {
  const markers = [
    'var ytInitialData = ',
    'window["ytInitialData"] = ',
    'ytInitialData = ',
  ];
  let startIdx = -1;
  for (const marker of markers) {
    const idx = html.indexOf(marker);
    if (idx !== -1) {
      startIdx = html.indexOf('{', idx + marker.length);
      break;
    }
  }
  if (startIdx === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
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
  return null;
}

function collectChannelsFromTree(
  node: any,
  results: ChannelSearchResult[],
  seen: Set<string>
): void {
  if (!node || typeof node !== 'object' || results.length >= 15) return;

  if (node.channelRenderer) {
    const cr = node.channelRenderer;
    const channelId = String(cr.channelId ?? '');
    const name =
      cr.title?.simpleText ??
      (Array.isArray(cr.title?.runs)
        ? cr.title.runs.map((r: any) => r.text).join('')
        : '');

    if (channelId.startsWith('UC') && name && !seen.has(channelId)) {
      seen.add(channelId);

      const subText =
        cr.subscriberCountText?.simpleText ??
        cr.subscriberCountText?.runs?.map((r: any) => r.text).join('') ??
        '';
      const vidText =
        cr.videoCountText?.simpleText ??
        cr.videoCountText?.runs?.map((r: any) => r.text).join('') ??
        '';
      const subtitle = [subText, vidText].filter(Boolean).join(' · ');

      const thumbs = cr.thumbnail?.thumbnails;
      let avatar: string | null = null;
      if (Array.isArray(thumbs) && thumbs.length > 0) {
        const rawUrl = String(thumbs[thumbs.length - 1]?.url ?? thumbs[0]?.url ?? '');
        if (rawUrl.startsWith('//')) {
          avatar = `https:${rawUrl}`;
        } else if (rawUrl.startsWith('http')) {
          avatar = rawUrl;
        }
      }

      results.push({
        channelId,
        name: String(name).trim(),
        subtitle,
        avatar,
      });
    }
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      collectChannelsFromTree(item, results, seen);
      if (results.length >= 15) break;
    }
  } else {
    for (const key of Object.keys(node)) {
      collectChannelsFromTree(node[key], results, seen);
      if (results.length >= 15) break;
    }
  }
}

export async function searchYouTubeChannels(
  rawQuery: string
): Promise<ChannelSearchResult[]> {
  const query = rawQuery.trim();
  if (!query) return [];

  if (
    query.startsWith('@') ||
    query.includes('youtube.com/') ||
    query.includes('youtu.be/') ||
    /^UC[a-zA-Z0-9_-]{22}$/.test(query)
  ) {
    try {
      const resolved = await resolveChannelFromInput(query);
      return [
        {
          channelId: resolved.channelId,
          name: resolved.name,
          subtitle: resolved.channelId,
          avatar: null,
        },
      ];
    } catch {
      // Fall through to keyword search
    }
  }

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    query
  )}&sp=EgIQAg%253D%253D`;

  const response = await fetch(searchUrl, { headers: YOUTUBE_HEADERS });
  if (!response.ok) {
    throw new Error('YouTube search failed. Please try again.');
  }

  const html = await response.text();
  const initialData = extractYtInitialData(html);
  if (!initialData) {
    throw new Error('Could not parse YouTube search results.');
  }

  const results: ChannelSearchResult[] = [];
  const seen = new Set<string>();
  collectChannelsFromTree(initialData, results, seen);
  return results;
}
