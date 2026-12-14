import AsyncStorage from '@react-native-async-storage/async-storage';
import { XMLParser } from 'fast-xml-parser';
import { ALLOWED_CHANNELS, Channel } from './channels';

const CHANNELS_STORAGE_KEY = '@simpletube_channels_v1';

function getInitialChannels(): Channel[] {
  return ALLOWED_CHANNELS.filter(
    (c) => c.channelId.startsWith('UC') && !c.channelId.includes('HIER_')
  );
}

export async function loadChannels(): Promise<Channel[]> {
  try {
    const raw = await AsyncStorage.getItem(CHANNELS_STORAGE_KEY);
    if (raw === null) {
      const initial = getInitialChannels();
      await AsyncStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    return JSON.parse(raw) as Channel[];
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
    throw new Error('Bitte einen YouTube-Link, ein @Handle oder eine Kanal-ID eingeben.');
  }

  let channelId: string | null = null;

  // 1. Direkte UC-ID oder /channel/UC...-Link
  const directMatch = trimmed.match(/(?:^|\/channel\/)(UC[a-zA-Z0-9_-]{22})(?:[/?#&]|$)/);
  if (directMatch?.[1]) {
    channelId = directMatch[1];
  } else {
    // 2. @Handle-, /c/-, /user/- oder Video-Link über YouTube-HTML auflösen
    const targetUrl = normalizeYouTubeUrl(trimmed);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(targetUrl);
    } catch {
      throw new Error('Ungültiger Link. Beispiel: https://www.youtube.com/@Kurzgesagt');
    }

    const host = parsedUrl.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'youtu.be') {
      throw new Error('Bitte einen gültigen YouTube-Link eingeben.');
    }

    const response = await fetch(targetUrl, {
      headers: {
        Cookie: 'CONSENT=PENDING+987; SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmRlIAEaBgiA_LyaBg',
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
      },
    });

    if (!response.ok) {
      throw new Error('YouTube-Seite konnte nicht geladen werden.');
    }

    const html = await response.text();
    channelId = extractChannelIdFromHtml(html);
  }

  if (!channelId) {
    throw new Error(
      'Kanal-ID konnte nicht gefunden werden. Versuche den direkten Kanallink (youtube.com/@Name).'
    );
  }

  const name = await fetchChannelTitleFromRss(channelId);
  if (!name) {
    throw new Error('Für diese Kanal-ID wurde kein gültiger YouTube-Feed gefunden.');
  }

  return { name, channelId };
}
