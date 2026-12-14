import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Image,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { XMLParser } from 'fast-xml-parser';
import { Channel, toLongFormPlaylistId } from './src/channels';
import {
  loadChannels,
  resetDefaultChannels,
  resolveChannelFromInput,
  saveChannels,
} from './src/channelStorage';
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
const EMBED_ORIGIN = 'https://simpletube.app';

export default function App() {
  const { width, height } = useWindowDimensions();

  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<string>('ALL');
  const [watchHistory, setWatchHistory] = useState<WatchHistoryMap>({});

  const [activeVideo, setActiveVideo] = useState<VideoItem | null>(null);
  const [initialStartSec, setInitialStartSec] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  // Channel management modal
  const [manageModalVisible, setManageModalVisible] = useState(false);
  const [channelInput, setChannelInput] = useState('');
  const [addingChannel, setAddingChannel] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);

  const webViewRef = useRef<WebView | null>(null);
  const lastSavedRef = useRef<number>(0);

  const isFullscreen = Boolean(activeVideo) && width > height;

  // Pause playback when the app goes into the background
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        webViewRef.current?.injectJavaScript(`
          if (window.player && typeof window.player.pauseVideo === 'function') {
            window.player.pauseVideo();
          }
          true;
        `);
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    loadChannels().then((loaded) => {
      setChannels(loaded);
      setChannelsLoaded(true);
    });
    loadWatchHistory().then(setWatchHistory);
  }, []);

  const fetchVideos = useCallback(async (targetChannels: Channel[]) => {
    if (targetChannels.length === 0) {
      setVideos([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const parser = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) => name === 'entry',
    });

    try {
      const results = await Promise.all(
        targetChannels.map(async (channel) => {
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
              title: String(entry.title ?? 'Untitled'),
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
  }, []);

  useEffect(() => {
    if (!channelsLoaded) return;
    setLoading(true);
    fetchVideos(channels);
  }, [channels, channelsLoaded, fetchVideos]);

  const onRefresh = () => {
    setRefreshing(true);
    loadWatchHistory().then(setWatchHistory);
    fetchVideos(channels);
  };

  const handleAddChannel = async () => {
    setChannelError(null);
    setAddingChannel(true);
    try {
      const resolved = await resolveChannelFromInput(channelInput);
      const exists = channels.some((c) => c.channelId === resolved.channelId);
      if (exists) {
        setChannelError(`"${resolved.name}" is already in your list.`);
        return;
      }
      const next = await saveChannels([...channels, resolved]);
      setChannels(next);
      setChannelInput('');
    } catch (err: any) {
      setChannelError(err?.message ?? 'Could not add channel.');
    } finally {
      setAddingChannel(false);
    }
  };

  const handleRemoveChannel = async (channelToRemove: Channel) => {
    const next = await saveChannels(
      channels.filter((c) => c.channelId !== channelToRemove.channelId)
    );
    setChannels(next);
    if (selectedChannel === channelToRemove.name) {
      setSelectedChannel('ALL');
    }
  };

  const handleResetChannels = async () => {
    setChannelError(null);
    const restored = await resetDefaultChannels();
    setChannels(restored);
    setSelectedChannel('ALL');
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
          <meta name="referrer" content="strict-origin-when-cross-origin">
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
                host: 'https://www.youtube.com',
                playerVars: {
                  hl: 'en',
                  playsinline: 1,
                  autoplay: 1,
                  start: ${Math.floor(initialStartSec)},
                  rel: 0,
                  modestbranding: 1,
                  fs: 1,
                  enablejsapi: 1,
                  origin: '${EMBED_ORIGIN}',
                  widget_referrer: '${EMBED_ORIGIN}'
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
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  return (
    <SafeAreaView style={[styles.container, isFullscreen && styles.containerFullscreen]}>
      <StatusBar hidden={isFullscreen} barStyle="light-content" backgroundColor="#0f0f0f" />

      {!isFullscreen && (
        <View style={styles.header}>
          <Text style={styles.headerTitle}>SimpleTube</Text>
          <TouchableOpacity
            style={styles.manageHeaderBtn}
            activeOpacity={0.75}
            onPress={() => {
              setChannelError(null);
              setManageModalVisible(true);
            }}
          >
            <Text style={styles.manageHeaderBtnText}>+ Channels</Text>
          </TouchableOpacity>
        </View>
      )}

      {activeVideo && (
        <View style={[styles.playerSection, isFullscreen && styles.playerSectionFullscreen]}>
          <View style={[styles.webViewWrapper, isFullscreen && styles.webViewWrapperFullscreen]}>
            <WebView
              ref={webViewRef}
              source={{ html: playerHtml, baseUrl: EMBED_ORIGIN }}
              originWhitelist={['*']}
              style={styles.webView}
              javaScriptEnabled
              domStorageEnabled
              allowsInlineMediaPlayback
              allowsFullscreenVideo
              allowsPictureInPictureMediaPlayback={false}
              mediaPlaybackRequiresUserAction={false}
              onMessage={handlePlayerMessage}
            />
          </View>

          {!isFullscreen && (
            <>
              <View style={styles.controlsBar}>
                <TouchableOpacity
                  style={styles.controlBtn}
                  activeOpacity={0.75}
                  onPress={() => seekBy(-15)}
                >
                  <Text style={styles.controlText}>-15s</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.controlBtn}
                  activeOpacity={0.75}
                  onPress={() => seekBy(15)}
                >
                  <Text style={styles.controlText}>+15s</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.controlBtn}
                  activeOpacity={0.75}
                  onPress={cyclePlaybackRate}
                >
                  <Text style={styles.controlText}>{playbackRate}x</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.controlBtn}
                  activeOpacity={0.75}
                  onPress={restartVideo}
                >
                  <Text style={styles.controlText}>Restart</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.controlBtn}
                  activeOpacity={0.75}
                  onPress={() =>
                    Linking.openURL(`https://www.youtube.com/watch?v=${activeVideo.videoId}`)
                  }
                >
                  <Text style={styles.controlText}>YouTube ↗</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.activeMetaRow}>
                <View style={styles.activeMetaText}>
                  <Text style={styles.activeTitle} numberOfLines={2}>
                    {activeVideo.title}
                  </Text>
                  <Text style={styles.activeSub}>
                    {activeVideo.channelName}
                    {watchHistory[activeVideo.videoId]?.position > 0
                      ? ` · At ${formatTimestamp(watchHistory[activeVideo.videoId].position)}`
                      : ''}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.closeIconBtn}
                  activeOpacity={0.75}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  onPress={() => setActiveVideo(null)}
                >
                  <Text style={styles.closeIconText}>✕</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      )}

      {!isFullscreen && (
        <>
          <View style={styles.filterBar}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <TouchableOpacity
                style={[styles.chip, selectedChannel === 'ALL' && styles.chipActive]}
                activeOpacity={0.8}
                onPress={() => setSelectedChannel('ALL')}
              >
                <Text style={[styles.chipText, selectedChannel === 'ALL' && styles.chipTextActive]}>
                  All
                </Text>
              </TouchableOpacity>
              {channels.map((ch) => (
                <TouchableOpacity
                  key={ch.channelId}
                  style={[styles.chip, selectedChannel === ch.name && styles.chipActive]}
                  activeOpacity={0.8}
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
          ) : filteredVideos.length === 0 ? (
            <View style={styles.center}>
              <Text style={styles.emptyText}>No videos found.</Text>
              <TouchableOpacity
                style={styles.emptyBtn}
                activeOpacity={0.8}
                onPress={() => setManageModalVisible(true)}
              >
                <Text style={styles.emptyBtnText}>Manage Channels</Text>
              </TouchableOpacity>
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
                          <Text style={styles.badgeText}>✓ Watched</Text>
                        </View>
                      )}

                      {hasResume && (
                        <View style={[styles.badge, styles.badgeResume]}>
                          <Text style={styles.badgeText}>
                            ⏸ Resume at {formatTimestamp(entry!.position)}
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
                        style={[
                          styles.watchToggleBtn,
                          isWatched && styles.watchToggleBtnActive,
                        ]}
                        activeOpacity={0.75}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        onPress={() => handleToggleWatched(item.videoId)}
                      >
                        <Text
                          style={[
                            styles.watchToggleText,
                            isWatched && styles.watchToggleTextActive,
                          ]}
                        >
                          {isWatched ? '↺' : '✓'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </>
      )}

      {/* Modal: Add & remove channels */}
      <Modal
        visible={manageModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setManageModalVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Manage Channels</Text>
            <TouchableOpacity
              style={styles.modalDoneBtn}
              activeOpacity={0.75}
              onPress={() => setManageModalVisible(false)}
            >
              <Text style={styles.modalDoneText}>Done</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.addSection}>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                placeholder="YouTube link, @handle, or UC ID..."
                placeholderTextColor="#777"
                value={channelInput}
                onChangeText={(text) => {
                  setChannelInput(text);
                  if (channelError) setChannelError(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={handleAddChannel}
              />
              <TouchableOpacity
                style={[
                  styles.addBtn,
                  (!channelInput.trim() || addingChannel) && styles.addBtnDisabled,
                ]}
                activeOpacity={0.8}
                onPress={handleAddChannel}
                disabled={!channelInput.trim() || addingChannel}
              >
                {addingChannel ? (
                  <ActivityIndicator size="small" color="#0f0f0f" />
                ) : (
                  <Text style={styles.addBtnText}>Add</Text>
                )}
              </TouchableOpacity>
            </View>

            <Text style={styles.inputHint}>
              Supports channel links (@handle), video links, and direct UC IDs.
            </Text>

            {channelError && <Text style={styles.errorText}>{channelError}</Text>}
          </View>

          <FlatList
            data={channels}
            keyExtractor={(item) => item.channelId}
            contentContainerStyle={styles.channelList}
            renderItem={({ item }) => (
              <View style={styles.channelRow}>
                <View style={styles.channelInfo}>
                  <Text style={styles.channelRowName}>{item.name}</Text>
                  <Text style={styles.channelRowId}>{item.channelId}</Text>
                </View>
                <TouchableOpacity
                  style={styles.removeBtn}
                  activeOpacity={0.75}
                  onPress={() => handleRemoveChannel(item)}
                >
                  <Text style={styles.removeBtnText}>Remove</Text>
                </TouchableOpacity>
              </View>
            )}
            ListFooterComponent={
              <TouchableOpacity
                style={styles.resetBtn}
                activeOpacity={0.75}
                onPress={handleResetChannels}
              >
                <Text style={styles.resetBtnText}>Restore default channels</Text>
              </TouchableOpacity>
            }
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f0f0f',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0,
  },
  containerFullscreen: {
    backgroundColor: '#000',
    paddingTop: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#222',
  },
  headerTitle: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  manageHeaderBtn: {
    backgroundColor: '#1e1e1e',
    borderWidth: 1,
    borderColor: '#333',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 18,
  },
  manageHeaderBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  playerSection: {
    backgroundColor: '#141414',
    borderBottomWidth: 1,
    borderBottomColor: '#262626',
  },
  playerSectionFullscreen: {
    flex: 1,
    backgroundColor: '#000',
    borderBottomWidth: 0,
  },
  webViewWrapper: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000',
  },
  webViewWrapperFullscreen: {
    flex: 1,
    aspectRatio: undefined,
  },
  webView: {
    flex: 1,
    backgroundColor: '#000',
  },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  controlBtn: {
    flex: 1,
    backgroundColor: '#222',
    borderWidth: 1,
    borderColor: '#303030',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlText: {
    color: '#f2f2f2',
    fontSize: 12,
    fontWeight: '600',
  },
  activeMetaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  activeMetaText: {
    flex: 1,
  },
  activeTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  activeSub: {
    color: '#999',
    fontSize: 12,
    marginTop: 3,
  },
  closeIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#262626',
    borderWidth: 1,
    borderColor: '#363636',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIconText: {
    color: '#ddd',
    fontSize: 13,
    fontWeight: '700',
  },
  filterBar: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1e1e1e',
  },
  chip: {
    backgroundColor: '#1d1d1d',
    borderWidth: 1,
    borderColor: '#2c2c2c',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    marginRight: 8,
  },
  chipActive: {
    backgroundColor: '#fff',
    borderColor: '#fff',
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
    paddingHorizontal: 24,
  },
  emptyText: {
    color: '#999',
    fontSize: 15,
    marginBottom: 12,
  },
  emptyBtn: {
    backgroundColor: '#222',
    borderWidth: 1,
    borderColor: '#333',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  emptyBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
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
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#1d1d1d',
    borderWidth: 1,
    borderColor: '#303030',
    justifyContent: 'center',
    alignItems: 'center',
  },
  watchToggleBtnActive: {
    backgroundColor: 'rgba(22, 101, 52, 0.35)',
    borderColor: '#2e7d4b',
  },
  watchToggleText: {
    color: '#ddd',
    fontSize: 15,
    fontWeight: '700',
  },
  watchToggleTextActive: {
    color: '#86efac',
  },
  modalContainer: {
    flex: 1,
    backgroundColor: '#121212',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#242424',
  },
  modalTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
  modalDoneBtn: {
    backgroundColor: '#222',
    borderWidth: 1,
    borderColor: '#333',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
  },
  modalDoneText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  addSection: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#242424',
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
    backgroundColor: '#1c1c1c',
    color: '#fff',
    borderWidth: 1,
    borderColor: '#333',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  addBtn: {
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
    minWidth: 76,
  },
  addBtnDisabled: {
    opacity: 0.45,
  },
  addBtnText: {
    color: '#0f0f0f',
    fontSize: 14,
    fontWeight: '700',
  },
  inputHint: {
    color: '#888',
    fontSize: 12,
    marginTop: 8,
  },
  errorText: {
    color: '#ff6b6b',
    fontSize: 13,
    marginTop: 8,
  },
  channelList: {
    padding: 16,
  },
  channelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#202020',
  },
  channelInfo: {
    flex: 1,
    paddingRight: 12,
  },
  channelRowName: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  channelRowId: {
    color: '#777',
    fontSize: 12,
    marginTop: 2,
  },
  removeBtn: {
    backgroundColor: '#2a1818',
    borderWidth: 1,
    borderColor: '#4a2525',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  removeBtnText: {
    color: '#ff8787',
    fontSize: 12,
    fontWeight: '600',
  },
  resetBtn: {
    marginTop: 24,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: '#1c1c1c',
    borderWidth: 1,
    borderColor: '#2c2c2c',
  },
  resetBtnText: {
    color: '#bbb',
    fontSize: 13,
    fontWeight: '600',
  },
});
