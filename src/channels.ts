export interface Channel {
  name: string;
  channelId: string; // Normale UC... ID
}

export const ALLOWED_CHANNELS: Channel[] = [
  { name: '3Blue1Brown', channelId: 'UCYO_jab_esuFRV4b17AJtAw' },
  { name: 'Fern', channelId: 'UCODHrzPMGbNv67e84WDZhQQ' },
  { name: 'Simplicissimus', channelId: 'UCKGMhvPPP1hfzetTUfjvJAQ' },
  { name: 'Terra X', channelId: 'UC53bIpnef1pwAx69FbbhKkQ' },
  { name: 'Handwerkskunst', channelId: 'UC4-a6QWRyBlzTFGdS-T_wfw' },
  { name: 'PULS Reportage', channelId: 'UCBzai1GXVKDdVCrwlKZg_6Q' },
  { name: 'NDR Doku', channelId: 'UCTPAHk1b-h-WGQn9cfGlw2Q' },
];

export function toLongFormPlaylistId(channelId: string): string {
  if (channelId.startsWith('UC')) {
    return 'UULF' + channelId.slice(2);
  }
  return channelId;
}
