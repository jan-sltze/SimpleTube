import { XMLParser } from 'fast-xml-parser';
import { ALLOWED_CHANNELS, toLongFormPlaylistId } from './channels';

export interface VideoItem {
  id: string;
  title: string;
  channelName: string;
  channelId: string;
  publishedAt: string;
  thumbnailUrl: string;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  isArray: (name) => name === 'entry',
});

export async function fetchWhitelistVideos(): Promise<VideoItem[]> {
  const requests = ALLOWED_CHANNELS.map(async (channel) => {
    const playlistId = toLongFormPlaylistId(channel.channelId);
    const url = `https://www.youtube.com/feeds/videos.xml?playlist_id=${playlistId}`;

    try {
      const response = await fetch(url);
      if (!response.ok) return [];

      const xmlText = await response.text();
      const parsed = parser.parse(xmlText);
      const entries = parsed?.feed?.entry ?? [];

      return entries.map((entry: any): VideoItem => {
        const videoId = String(entry.videoId);
        return {
          id: videoId,
          title: String(entry.title ?? 'Ohne Titel'),
          channelName: channel.name,
          channelId: channel.channelId,
          publishedAt: String(entry.published ?? ''),
          thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        };
      });
    } catch {
      return [];
    }
  });

  const results = await Promise.all(requests);
  return results
    .flat()
    .sort(
      (a, b) =>
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
}
