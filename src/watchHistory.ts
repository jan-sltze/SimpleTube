import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@simpletube_watch_history_v1';

export interface WatchEntry {
  position: number;
  duration: number;
  watched: boolean;
  updatedAt: number;
}

export type WatchHistoryMap = Record<string, WatchEntry>;

export async function loadWatchHistory(): Promise<WatchHistoryMap> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as WatchHistoryMap) : {};
  } catch {
    return {};
  }
}

export async function saveWatchProgress(
  videoId: string,
  position: number,
  duration: number
): Promise<WatchHistoryMap> {
  const history = await loadWatchHistory();
  const prev = history[videoId];
  const ratio = duration > 0 ? position / duration : 0;
  const watched = prev?.watched || ratio >= 0.9;

  const next: WatchHistoryMap = {
    ...history,
    [videoId]: {
      position: Math.max(0, Math.floor(position)),
      duration: Math.max(0, Math.floor(duration)),
      watched,
      updatedAt: Date.now(),
    },
  };

  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export async function toggleWatchedState(
  videoId: string,
  duration = 0
): Promise<WatchHistoryMap> {
  const history = await loadWatchHistory();
  const prev = history[videoId];
  const nextWatched = !prev?.watched;

  const next: WatchHistoryMap = {
    ...history,
    [videoId]: {
      position: nextWatched ? prev?.position ?? 0 : 0,
      duration: prev?.duration ?? duration,
      watched: nextWatched,
      updatedAt: Date.now(),
    },
  };

  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');

  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${mins}:${pad(secs)}`;
}
