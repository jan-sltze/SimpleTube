export interface Channel {
  name: string;
  channelId: string; // Normale UC... ID
}

export const ALLOWED_CHANNELS: Channel[] = [
  { name: '3Blue1Brown', channelId: 'UCYO_jab_esuFRV4b17AJtAw' },
  { name: 'Fern', channelId: 'UCODHrzPMGbNv67e84WDZhQQ' },
  { name: 'Simplicissimus', channelId: 'UCKGMhvPPP1hfzetTUfjvJAQ' },
];

export function toLongFormPlaylistId(channelId: string): string {
  if (channelId.startsWith('UC')) {
    return 'UULF' + channelId.slice(2);
  }
  return channelId;
}
