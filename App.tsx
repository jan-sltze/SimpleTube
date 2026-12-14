import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Platform,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { XMLParser } from 'fast-xml-parser';
import { ALLOWED_CHANNELS, toLongFormPlaylistId } from './src/channels';
import {
  formatTimestamp,
  loadWatchHistory,
  saveWatchProgress,
  toggleWatchedState,
  WatchHistoryMap,
} from './src/watchHistory';

interface VideoItem {
  videoId: string;
  title: string;
  channelName: string;
  published: string;
  thumbnail: string;
}

const PLAYBACK_RATES = [1, 1.25, 1.5, 2];

export default function App() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<string>('ALL');
  const [watchHistory, setWatchHistory] = useState<WatchHistoryMap>({});

  const [activeVideo, setActiveVideo] = useState<VideoItem | null>(null);
  const [initialStartSec, setInitialStartSec] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  const webViewRef = useRef<WebView | null>(null);
  const lastSavedRef = useRef<number>(0);

  const validChannels = useMemo(
    () =>
      ALLOWED_CHANNELS.filter(
        (c) => c.channelId.startsWith('UC') && !c.channelId.includes('HIER_')
      ),
    []
  );

  const fetchVideos = useCallback(async () => {
    const parser = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) => name === 'entry',
    });

    try {
      const results = await Promise.all(
        validChannels.map(async (channel) => {
          const playlistId = toLongFormPlaylistId(channel.channelId);
          const url = `https://www.youtube.com/feeds/videos.xml?playlist_id=${playlistId}`;
          const res = await fetch(url);
          if (!res.ok) return [];
          const xml = await res.text();
          const parsed = parser.parse(xml);
          const entries = parsed?.feed?.entry ?? [];

          return entries.map((entry: any): VideoItem => {
            const videoId = String(entry['yt:videoId'] ?? '');
            return {
              videoId,
              title: String(entry.title ?? 'Ohne Titel'),
              channelName: channel.name,
              published: String(entry.published ?? ''),
              thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            };
          });
        })
      );

      const merged = results
        .flat()
        .filter((v) => v.videoId.length > 0)
        .sort(
          (a, b) =>
            new Date(b.published).getTime() - new Date(a.published).getTime()
        );

      setVideos(merged);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [validChannels]);

  useEffect(() => {
    loadWatchHistory().then(setWatchHistory);
    fetchVideos();
  }, [fetchVideos]);

  const onRefresh = () => {
    setRefreshing(true);
    loadWatchHistory().then(setWatchHistory);
    fetchVideos();
  };

  const openVideo = (video: VideoItem) => {
    const entry = watchHistory[video.videoId];
    const startAt = entry && !entry.watched && entry.position >= 10 ? entry.position : 0;
    setInitialStartSec(startAt);
    setPlaybackRate(1);
    lastSavedRef.current = 0;
    setActiveVideo(video);
  };

  const handlePlayerMessage = async (event: WebViewMessageEvent) => {
    if (!activeVideo) return;
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'progress') {
        const pos = Number(data.currentTime) || 0;
        const dur = Number(data.duration) || 0;
        if (dur > 0 && Math.abs(pos - lastSavedRef.current) >= 2) {
          lastSavedRef.current = pos;
          const updated = await saveWatchProgress(activeVideo.videoId, pos, dur);
          setWatchHistory(updated);
        }
      }
    } catch {
      // Ignore malformed messages
    }
  };

  const seekBy = (deltaSeconds: number) => {
    webViewRef.current?.injectJavaScript(`
      if (window.player && typeof window.player.getCurrentTime === 'function') {
        var next = Math.max(0, window.player.getCurrentTime() + (${deltaSeconds}));
        window.player.seekTo(next, true);
      }
      true;
    `);
  };

  const restartVideo = async () => {
    if (!activeVideo) return;
    webViewRef.current?.injectJavaScript(`
      if (window.player && typeof window.player.seekTo === 'function') {
        window.player.seekTo(0, true);
        window.player.playVideo();
      }
      true;
    `);
    lastSavedRef.current = 0;
    const dur = watchHistory[activeVideo.videoId]?.duration ?? 0;
    const updated = await saveWatchProgress(activeVideo.videoId, 0, dur);
    setWatchHistory(updated);
  };

  const cyclePlaybackRate = () => {
    const nextIdx = (PLAYBACK_RATES.indexOf(playbackRate) + 1) % PLAYBACK_RATES.length;
    const nextRate = PLAYBACK_RATES[nextIdx];
    setPlaybackRate(nextRate);
    webViewRef.current?.injectJavaScript(`
      if (window.player && typeof window.player.setPlaybackRate === 'function') {
        window.player.setPlaybackRate(${nextRate});
      }
      true;
    `);
  };

  const handleToggleWatched = async (videoId: string) => {
    const updated = await toggleWatchedState(videoId);
    setWatchHistory(updated);
  };

  const playerHtml = useMemo(() => {
    if (!activeVideo) return '';
    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
          <style>
            * { margin: 0; padding: 0; box-sizing: border-box; }
            html, body { width: 100%; height: 100%; background: #000; overflow: hidden; }
            #player { width: 100%; height: 100%; }
          </style>
        </head>
        <body>
          <div id="player"></div>
          <script src="https://www.youtube.com/iframe_api"></script>
          <script>
            var player;
            var timer = null;

            function sendProgress() {
              if (!player || typeof player.getCurrentTime !== 'function') return;
              window.ReactNativeWebView.postMessage(JSON.stringify({
                type: 'progress',
                currentTime: player.getCurrentTime(),
                duration: player.getDuration()
              }));
            }

            function onYouTubeIframeAPIReady() {
              player = new YT.Player('player', {
                videoId: '${activeVideo.videoId}',
                playerVars: {
                  playsinline: 1,
                  autoplay: 1,
                  start: ${Math.floor(initialStartSec)},
                  rel: 0,
                  modestbranding: 1,
                  fs: 1
                },
                events: {
                  onStateChange: function(event) {
                    if (event.data === YT.PlayerState.PLAYING) {
                      if (!timer) timer = setInterval(sendProgress, 2000);
                    } else {
                      sendProgress();
                      if (timer) { clearInterval(timer); timer = null; }
                    }
                  }
                }
              });
              window.player = player;
            }
          </script>
        </body>
      </html>
    `;
  }, [activeVideo, initialStartSec]);

  const filteredVideos = useMemo(() => {
    if (selectedChannel === 'ALL') return videos;
    return videos.filter((v) => v.channelName === selectedChannel);
  }, [videos, selectedChannel]);

  const formatDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0f0f0f" />

      <View style={styles.header}>
        <Text style={styles.headerTitle}>SimpleTube</Text>
      </View>

      {activeVideo && (
        <View style={styles.playerSection}>
          <View style={styles.webViewWrapper}>
            <WebView
              ref={webViewRef}
              source={{ html: playerHtml, baseUrl: 'https://www.youtube.com' }}
              style={styles.webView}
              javaScriptEnabled
              domStorageEnabled
              allowsInlineMediaPlayback
              allowsFullscreenVideo
              allowsPictureInPictureMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              onMessage={handlePlayerMessage}
            />
          </View>

          <View style={styles.controlsBar}>
            <TouchableOpacity style={styles.controlBtn} onPress={() => seekBy(-15)}>
              <Text style={styles.controlText}>-15s</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.controlBtn} onPress={() => seekBy(15)}>
              <Text style={styles.controlText}>+15s</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.controlBtn} onPress={cyclePlaybackRate}>
              <Text style={styles.controlText}>{playbackRate}x</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.controlBtn} onPress={restartVideo}>
              <Text style={styles.controlText}>Von vorne</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.controlBtn, styles.closeBtn]}
              onPress={() => setActiveVideo(null)}
            >
              <Text style={styles.controlText}>Schließen</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.activeMeta}>
            <Text style={styles.activeTitle} numberOfLines={2}>
              {activeVideo.title}
            </Text>
            <Text style={styles.activeSub}>
              {activeVideo.channelName}
              {watchHistory[activeVideo.videoId]?.position > 0
                ? ` · Stand: ${formatTimestamp(watchHistory[activeVideo.videoId].position)}`
                : ''}
            </Text>
          </View>
        </View>
      )}

      <View style={styles.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <TouchableOpacity
            style={[styles.chip, selectedChannel === 'ALL' && styles.chipActive]}
            onPress={() => setSelectedChannel('ALL')}
          >
            <Text style={[styles.chipText, selectedChannel === 'ALL' && styles.chipTextActive]}>
              Alle
            </Text>
          </TouchableOpacity>
          {validChannels.map((ch) => (
            <TouchableOpacity
              key={ch.channelId}
              style={[styles.chip, selectedChannel === ch.name && styles.chipActive]}
              onPress={() => setSelectedChannel(ch.name)}
            >
              <Text
                style={[styles.chipText, selectedChannel === ch.name && styles.chipTextActive]}
              >
                {ch.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#ffffff" />
        </View>
      ) : (
        <FlatList
          data={filteredVideos}
          keyExtractor={(item) => item.videoId}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />
          }
          renderItem={({ item }) => {
            const entry = watchHistory[item.videoId];
            const progressPct =
              entry && entry.duration > 0
                ? Math.min(100, Math.round((entry.position / entry.duration) * 100))
                : 0;
            const isWatched = Boolean(entry?.watched);
            const hasResume = !isWatched && (entry?.position ?? 0) >= 10;

            return (
              <TouchableOpacity
                style={[styles.card, isWatched && styles.cardWatched]}
                onPress={() => openVideo(item)}
                activeOpacity={0.85}
              >
                <View style={styles.thumbWrapper}>
                  <Image source={{ uri: item.thumbnail }} style={styles.thumbnail} />

                  {isWatched && (
                    <View style={[styles.badge, styles.badgeWatched]}>
                      <Text style={styles.badgeText}>✓ Geschaut</Text>
                    </View>
                  )}

                  {hasResume && (
                    <View style={[styles.badge, styles.badgeResume]}>
                      <Text style={styles.badgeText}>
                        ⏸ Weiter bei {formatTimestamp(entry!.position)}
                      </Text>
                    </View>
                  )}

                  {progressPct > 0 && (
                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          { width: `${isWatched ? 100 : progressPct}%` },
                        ]}
                      />
                    </View>
                  )}
                </View>

                <View style={styles.cardFooter}>
                  <View style={styles.cardTextCol}>
                    <Text style={styles.videoTitle} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Text style={styles.videoMeta}>
                      {item.channelName} · {formatDate(item.published)}
                    </Text>
                  </View>

                  <TouchableOpacity
                    style={styles.watchToggleBtn}
                    onPress={() => handleToggleWatched(item.videoId)}
                  >
                    <Text style={styles.watchToggleText}>{isWatched ? '↺' : '✓'}</Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f0f0f',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0,
  },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#222',
  },
  headerTitle: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '700',
  },
  playerSection: {
    backgroundColor: '#161616',
    borderBottomWidth: 1,
    borderBottomColor: '#272727',
  },
  webViewWrapper: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000',
  },
  webView: {
    flex: 1,
    backgroundColor: '#000',
  },
  controlsBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  controlBtn: {
    backgroundColor: '#272727',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  closeBtn: {
    backgroundColor: '#3a1d1d',
    marginLeft: 'auto',
  },
  controlText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  activeMeta: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  activeTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  activeSub: {
    color: '#aaa',
    fontSize: 12,
    marginTop: 4,
  },
  filterBar: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1e1e1e',
  },
  chip: {
    backgroundColor: '#222',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    marginRight: 8,
  },
  chipActive: {
    backgroundColor: '#fff',
  },
  chipText: {
    color: '#ddd',
    fontSize: 13,
    fontWeight: '500',
  },
  chipTextActive: {
    color: '#0f0f0f',
    fontWeight: '700',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  card: {
    marginBottom: 18,
  },
  cardWatched: {
    opacity: 0.65,
  },
  thumbWrapper: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#1a1a1a',
    position: 'relative',
  },
  thumbnail: {
    width: '100%',
    height: '100%',
  },
  badge: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  badgeWatched: {
    backgroundColor: 'rgba(22, 101, 52, 0.92)',
  },
  badgeResume: {
    backgroundColor: 'rgba(15, 15, 15, 0.9)',
    borderWidth: 1,
    borderColor: '#ff4444',
  },
  badgeText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  progressTrack: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#ff0000',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  cardTextCol: {
    flex: 1,
    paddingRight: 10,
  },
  videoTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  videoMeta: {
    color: '#999',
    fontSize: 12,
    marginTop: 4,
  },
  watchToggleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#222',
    justifyContent: 'center',
    alignItems: 'center',
  },
  watchToggleText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
});
