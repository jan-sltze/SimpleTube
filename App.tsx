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
import { Ionicons } from '@expo/vector-icons';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { Channel } from './src/channels';
import {
  ChannelSearchResult,
  fetchVideosForChannel,
  FeedVideoItem,
  loadChannels,
  resetDefaultChannels,
  resolveChannelFromInput,
  saveChannels,
  searchYouTubeChannels,
} from './src/channelStorage';
import {
  formatTimestamp,
  loadWatchHistory,
  saveWatchProgress,
  toggleWatchedState,
  WatchHistoryMap,
} from './src/watchHistory';

const PLAYBACK_RATES = [1, 1.25, 1.5, 2];
const EMBED_ORIGIN = 'https://simpletube.app';

export default function App() {
  const { width, height } = useWindowDimensions();

  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [videos, setVideos] = useState<FeedVideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<string>('ALL');
  const [channelListExpanded, setChannelListExpanded] = useState(false);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryMap>({});

  const [activeVideo, setActiveVideo] = useState<FeedVideoItem | null>(null);
  const [initialStartSec, setInitialStartSec] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  // Channel management modal
  const [manageModalVisible, setManageModalVisible] = useState(false);
  const [channelInput, setChannelInput] = useState('');
  const [addingChannel, setAddingChannel] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);

  // Optional search modal
  const [searchModalVisible, setSearchModalVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchTab, setSearchTab] = useState<'CHANNELS' | 'VIDEOS'>('CHANNELS');
  const [searchingChannels, setSearchingChannels] = useState(false);
  const [channelResults, setChannelResults] = useState<ChannelSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [previewChannel, setPreviewChannel] = useState<ChannelSearchResult | null>(null);
  const [previewVideos, setPreviewVideos] = useState<FeedVideoItem[]>([]);
  const [loadingPreviewVideos, setLoadingPreviewVideos] = useState(false);

  const webViewRef = useRef<WebView | null>(null);
  const lastSavedRef = useRef<number>(0);

  const isFullscreen = Boolean(activeVideo) && width > height;

  const sortedChannels = useMemo(
    () =>
      [...channels].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      ),
    [channels]
  );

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

    try {
      const results = await Promise.all(
        targetChannels.map((channel) => fetchVideosForChannel(channel))
      );

      const merged = results
        .flat()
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

  const handleToggleChannelFromSearch = async (item: ChannelSearchResult) => {
    const exists = channels.some((c) => c.channelId === item.channelId);
    if (exists) {
      const next = await saveChannels(
        channels.filter((c) => c.channelId !== item.channelId)
      );
      setChannels(next);
      if (selectedChannel === item.name) {
        setSelectedChannel('ALL');
      }
    } else {
      const next = await saveChannels([
        ...channels,
        { name: item.name, channelId: item.channelId },
      ]);
      setChannels(next);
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

  const handleSearchSubmit = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setPreviewChannel(null);
    setPreviewVideos([]);
    setSearchError(null);
    setSearchingChannels(true);
    try {
      const found = await searchYouTubeChannels(q);
      setChannelResults(found);
      if (found.length === 0) {
        setSearchError('No matching channels found.');
      }
    } catch (err: any) {
      setSearchError(err?.message ?? 'Search failed.');
    } finally {
      setSearchingChannels(false);
    }
  };

  const handleInspectChannelVideos = async (item: ChannelSearchResult) => {
    setPreviewChannel(item);
    setPreviewVideos([]);
    setLoadingPreviewVideos(true);
    try {
      const list = await fetchVideosForChannel({
        name: item.name,
        channelId: item.channelId,
      });
      setPreviewVideos(list);
    } finally {
      setLoadingPreviewVideos(false);
    }
  };

  const openVideo = (video: FeedVideoItem) => {
    const entry = watchHistory[video.videoId];
    const startAt = entry && !entry.watched && entry.position >= 10 ? entry.position : 0;
    setInitialStartSec(startAt);
    setPlaybackRate(1);
    lastSavedRef.current = 0;
    setChannelListExpanded(false);
    setSearchModalVisible(false);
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

  const videoCountByChannel = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const v of videos) {
      counts[v.channelName] = (counts[v.channelName] ?? 0) + 1;
    }
    return counts;
  }, [videos]);

  const filteredVideos = useMemo(() => {
    if (selectedChannel === 'ALL') return videos;
    return videos.filter((v) => v.channelName === selectedChannel);
  }, [videos, selectedChannel]);

  const localMatchingVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return videos.slice(0, 25);
    return videos.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        v.channelName.toLowerCase().includes(q)
    );
  }, [videos, searchQuery]);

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
            style={styles.searchIconBtn}
            activeOpacity={0.75}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            onPress={() => {
              setChannelListExpanded(false);
              setSearchError(null);
              setPreviewChannel(null);
              setSearchModalVisible(true);
            }}
          >
            <Ionicons name="search" size={18} color="#fff" />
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
                  <Ionicons name="close" size={16} color="#ddd" />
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
                style={[
                  styles.chip,
                  (selectedChannel === 'ALL' || channelListExpanded) && styles.chipActive,
                ]}
                activeOpacity={0.8}
                onPress={() => setChannelListExpanded((prev) => !prev)}
              >
                <Text
                  style={[
                    styles.chipText,
                    (selectedChannel === 'ALL' || channelListExpanded) && styles.chipTextActive,
                  ]}
                >
                  All {channelListExpanded ? '▴' : '▾'}
                </Text>
              </TouchableOpacity>

              {sortedChannels.map((ch) => (
                <TouchableOpacity
                  key={ch.channelId}
                  style={[styles.chip, selectedChannel === ch.name && styles.chipActive]}
                  activeOpacity={0.8}
                  onPress={() => {
                    setSelectedChannel(ch.name);
                    setChannelListExpanded(false);
                  }}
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

          {channelListExpanded ? (
            <View style={styles.fullPageChannelPanel}>
              <View style={styles.verticalChannelHeader}>
                <Text style={styles.verticalChannelHeaderText}>
                  Channels ({sortedChannels.length})
                </Text>
                <TouchableOpacity
                  onPress={() => setChannelListExpanded(false)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={20} color="#999" />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={styles.verticalChannelScroll}
                contentContainerStyle={styles.verticalChannelScrollContent}
                showsVerticalScrollIndicator
              >
                <TouchableOpacity
                  style={[
                    styles.verticalChannelItem,
                    selectedChannel === 'ALL' && styles.verticalChannelItemActive,
                  ]}
                  activeOpacity={0.75}
                  onPress={() => {
                    setSelectedChannel('ALL');
                    setChannelListExpanded(false);
                  }}
                >
                  <Text
                    style={[
                      styles.verticalChannelName,
                      selectedChannel === 'ALL' && styles.verticalChannelNameActive,
                    ]}
                  >
                    All Channels
                  </Text>
                  <Text
                    style={[
                      styles.verticalChannelCount,
                      selectedChannel === 'ALL' && styles.verticalChannelCountActive,
                    ]}
                  >
                    {videos.length} {selectedChannel === 'ALL' ? '· ✓' : ''}
                  </Text>
                </TouchableOpacity>

                {sortedChannels.map((ch) => {
                  const isSelected = selectedChannel === ch.name;
                  const count = videoCountByChannel[ch.name] ?? 0;
                  return (
                    <TouchableOpacity
                      key={ch.channelId}
                      style={[
                        styles.verticalChannelItem,
                        isSelected && styles.verticalChannelItemActive,
                      ]}
                      activeOpacity={0.75}
                      onPress={() => {
                        setSelectedChannel(ch.name);
                        setChannelListExpanded(false);
                      }}
                    >
                      <Text
                        style={[
                          styles.verticalChannelName,
                          isSelected && styles.verticalChannelNameActive,
                        ]}
                        numberOfLines={1}
                      >
                        {ch.name}
                      </Text>
                      <Text
                        style={[
                          styles.verticalChannelCount,
                          isSelected && styles.verticalChannelCountActive,
                        ]}
                      >
                        {count} {isSelected ? '· ✓' : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <View style={styles.verticalChannelFooter}>
                <TouchableOpacity
                  style={styles.manageChannelsBottomBtn}
                  activeOpacity={0.8}
                  onPress={() => {
                    setChannelListExpanded(false);
                    setChannelError(null);
                    setManageModalVisible(true);
                  }}
                >
                  <Ionicons name="add" size={18} color="#0f0f0f" />
                  <Text style={styles.manageChannelsBottomBtnText}>Channels</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color="#ffffff" />
            </View>
          ) : filteredVideos.length === 0 ? (
            <View style={styles.center}>
              <Text style={styles.emptyText}>No videos found.</Text>
              <TouchableOpacity
                style={styles.emptyBtn}
                activeOpacity={0.8}
                onPress={onRefresh}
              >
                <Text style={styles.emptyBtnText}>Reload Feed</Text>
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

      {/* Optional Search Modal */}
      <Modal
        visible={searchModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setSearchModalVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Search</Text>
            <TouchableOpacity
              style={styles.modalDoneBtn}
              activeOpacity={0.75}
              onPress={() => setSearchModalVisible(false)}
            >
              <Text style={styles.modalDoneText}>Done</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.addSection}>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                placeholder="Search YouTube channels or your videos..."
                placeholderTextColor="#777"
                value={searchQuery}
                onChangeText={(text) => {
                  setSearchQuery(text);
                  if (searchError) setSearchError(null);
                }}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                onSubmitEditing={handleSearchSubmit}
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity
                  style={styles.clearInputBtn}
                  activeOpacity={0.75}
                  onPress={() => {
                    setSearchQuery('');
                    setChannelResults([]);
                    setPreviewChannel(null);
                    setSearchError(null);
                  }}
                >
                  <Ionicons name="close" size={14} color="#bbb" />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[
                  styles.addBtn,
                  (!searchQuery.trim() || searchingChannels) && styles.addBtnDisabled,
                ]}
                activeOpacity={0.8}
                onPress={handleSearchSubmit}
                disabled={!searchQuery.trim() || searchingChannels}
              >
                {searchingChannels ? (
                  <ActivityIndicator size="small" color="#0f0f0f" />
                ) : (
                  <Text style={styles.addBtnText}>Search</Text>
                )}
              </TouchableOpacity>
            </View>

            <View style={styles.searchTabsRow}>
              <TouchableOpacity
                style={[
                  styles.searchTabBtn,
                  searchTab === 'CHANNELS' && styles.searchTabBtnActive,
                ]}
                activeOpacity={0.8}
                onPress={() => {
                  setSearchTab('CHANNELS');
                  setPreviewChannel(null);
                }}
              >
                <Text
                  style={[
                    styles.searchTabText,
                    searchTab === 'CHANNELS' && styles.searchTabTextActive,
                  ]}
                >
                  Channels
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.searchTabBtn,
                  searchTab === 'VIDEOS' && styles.searchTabBtnActive,
                ]}
                activeOpacity={0.8}
                onPress={() => setSearchTab('VIDEOS')}
              >
                <Text
                  style={[
                    styles.searchTabText,
                    searchTab === 'VIDEOS' && styles.searchTabTextActive,
                  ]}
                >
                  My Videos ({localMatchingVideos.length})
                </Text>
              </TouchableOpacity>
            </View>

            {searchError && searchTab === 'CHANNELS' && (
              <Text style={styles.errorText}>{searchError}</Text>
            )}
          </View>

          {searchTab === 'VIDEOS' ? (
            <FlatList
              data={localMatchingVideos}
              keyExtractor={(item) => item.videoId}
              contentContainerStyle={styles.channelList}
              ListEmptyComponent={
                <Text style={styles.emptySearchHint}>
                  No matching videos in your subscribed channels.
                </Text>
              }
              renderItem={({ item }) => {
                const entry = watchHistory[item.videoId];
                return (
                  <TouchableOpacity
                    style={styles.searchVideoRow}
                    activeOpacity={0.8}
                    onPress={() => openVideo(item)}
                  >
                    <Image
                      source={{ uri: item.thumbnail }}
                      style={styles.searchVideoThumb}
                    />
                    <View style={styles.searchVideoMeta}>
                      <Text style={styles.searchVideoTitle} numberOfLines={2}>
                        {item.title}
                      </Text>
                      <Text style={styles.searchVideoSub}>
                        {item.channelName} · {formatDate(item.published)}
                        {entry?.watched ? ' · ✓ Watched' : ''}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          ) : previewChannel ? (
            <View style={{ flex: 1 }}>
              <View style={styles.previewBar}>
                <TouchableOpacity
                  style={styles.backBtn}
                  activeOpacity={0.75}
                  onPress={() => setPreviewChannel(null)}
                >
                  <Text style={styles.backBtnText}>← Results</Text>
                </TouchableOpacity>
                <Text style={styles.previewChannelTitle} numberOfLines={1}>
                  {previewChannel.name}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.subscribeBtn,
                    channels.some((c) => c.channelId === previewChannel.channelId) &&
                      styles.subscribeBtnAdded,
                  ]}
                  activeOpacity={0.75}
                  onPress={() => handleToggleChannelFromSearch(previewChannel)}
                >
                  <Text
                    style={[
                      styles.subscribeBtnText,
                      channels.some((c) => c.channelId === previewChannel.channelId) &&
                        styles.subscribeBtnTextAdded,
                    ]}
                  >
                    {channels.some((c) => c.channelId === previewChannel.channelId)
                      ? '✓ Added'
                      : '+ Add'}
                  </Text>
                </TouchableOpacity>
              </View>

              {loadingPreviewVideos ? (
                <View style={styles.center}>
                  <ActivityIndicator size="large" color="#ffffff" />
                </View>
              ) : (
                <FlatList
                  data={previewVideos}
                  keyExtractor={(item) => item.videoId}
                  contentContainerStyle={styles.channelList}
                  ListEmptyComponent={
                    <Text style={styles.emptySearchHint}>
                      No videos found for this channel.
                    </Text>
                  }
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      style={styles.searchVideoRow}
                      activeOpacity={0.8}
                      onPress={() => openVideo(item)}
                    >
                      <Image
                        source={{ uri: item.thumbnail }}
                        style={styles.searchVideoThumb}
                      />
                      <View style={styles.searchVideoMeta}>
                        <Text style={styles.searchVideoTitle} numberOfLines={2}>
                          {item.title}
                        </Text>
                        <Text style={styles.searchVideoSub}>
                          {formatDate(item.published)}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  )}
                />
              )}
            </View>
          ) : (
            <FlatList
              data={channelResults}
              keyExtractor={(item) => item.channelId}
              contentContainerStyle={styles.channelList}
              ListEmptyComponent={
                !searchingChannels ? (
                  <Text style={styles.emptySearchHint}>
                    Search by channel name (e.g. "Kurzgesagt", "Arte") to browse their videos or add the channel.
                  </Text>
                ) : null
              }
              renderItem={({ item }) => {
                const isAdded = channels.some((c) => c.channelId === item.channelId);
                return (
                  <View style={styles.channelResultRow}>
                    <TouchableOpacity
                      style={styles.channelResultMain}
                      activeOpacity={0.75}
                      onPress={() => handleInspectChannelVideos(item)}
                    >
                      {item.avatar ? (
                        <Image
                          source={{ uri: item.avatar }}
                          style={styles.channelAvatar}
                        />
                      ) : (
                        <View style={styles.channelAvatarFallback}>
                          <Text style={styles.channelAvatarInitial}>
                            {item.name.charAt(0).toUpperCase()}
                          </Text>
                        </View>
                      )}
                      <View style={styles.channelInfo}>
                        <Text style={styles.channelRowName} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.channelRowId} numberOfLines={1}>
                          {item.subtitle || item.channelId}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    <View style={styles.channelResultActions}>
                      <TouchableOpacity
                        style={styles.videosPreviewBtn}
                        activeOpacity={0.75}
                        onPress={() => handleInspectChannelVideos(item)}
                      >
                        <Text style={styles.videosPreviewBtnText}>Videos</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.subscribeBtn,
                          isAdded && styles.subscribeBtnAdded,
                        ]}
                        activeOpacity={0.75}
                        onPress={() => handleToggleChannelFromSearch(item)}
                      >
                        <Text
                          style={[
                            styles.subscribeBtnText,
                            isAdded && styles.subscribeBtnTextAdded,
                          ]}
                        >
                          {isAdded ? '✓ Added' : '+ Add'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }}
            />
          )}
        </SafeAreaView>
      </Modal>

      {/* Manage Subscribed Channels Modal */}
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
            data={sortedChannels}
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
  searchIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#1e1e1e',
    borderWidth: 1,
    borderColor: '#333',
    alignItems: 'center',
    justifyContent: 'center',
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
  fullPageChannelPanel: {
    flex: 1,
    backgroundColor: '#0f0f0f',
    paddingHorizontal: 12,
    paddingTop: 12,
  },
  verticalChannelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingBottom: 10,
  },
  verticalChannelHeaderText: {
    color: '#888',
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  verticalChannelScroll: {
    flex: 1,
  },
  verticalChannelScrollContent: {
    paddingBottom: 12,
  },
  verticalChannelItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#1a1a1a',
    borderWidth: 1,
    borderColor: '#262626',
    marginBottom: 8,
  },
  verticalChannelItemActive: {
    backgroundColor: '#fff',
    borderColor: '#fff',
  },
  verticalChannelName: {
    flex: 1,
    color: '#eee',
    fontSize: 15,
    fontWeight: '600',
    paddingRight: 10,
  },
  verticalChannelNameActive: {
    color: '#0f0f0f',
    fontWeight: '700',
  },
  verticalChannelCount: {
    color: '#888',
    fontSize: 13,
    fontWeight: '600',
  },
  verticalChannelCountActive: {
    color: '#0f0f0f',
  },
  verticalChannelFooter: {
    paddingTop: 10,
    paddingBottom: 14,
    borderTopWidth: 1,
    borderTopColor: '#202020',
  },
  manageChannelsBottomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#fff',
    paddingVertical: 12,
    borderRadius: 12,
  },
  manageChannelsBottomBtnText: {
    color: '#0f0f0f',
    fontSize: 15,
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
    alignItems: 'center',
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
  clearInputBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#262626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: {
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    justifyContent: 'center',
    alignItems: 'center',
    minWidth: 74,
  },
  addBtnDisabled: {
    opacity: 0.45,
  },
  addBtnText: {
    color: '#0f0f0f',
    fontSize: 14,
    fontWeight: '700',
  },
  searchTabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  searchTabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#1c1c1c',
    borderWidth: 1,
    borderColor: '#2c2c2c',
    alignItems: 'center',
  },
  searchTabBtnActive: {
    backgroundColor: '#fff',
    borderColor: '#fff',
  },
  searchTabText: {
    color: '#ccc',
    fontSize: 13,
    fontWeight: '600',
  },
  searchTabTextActive: {
    color: '#0f0f0f',
    fontWeight: '700',
  },
  emptySearchHint: {
    color: '#888',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 28,
    lineHeight: 20,
    paddingHorizontal: 12,
  },
  channelResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#202020',
    gap: 8,
  },
  channelResultMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  channelAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#222',
  },
  channelAvatarFallback: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#262626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  channelAvatarInitial: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  channelResultActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  videosPreviewBtn: {
    backgroundColor: '#222',
    borderWidth: 1,
    borderColor: '#343434',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  videosPreviewBtnText: {
    color: '#eee',
    fontSize: 12,
    fontWeight: '600',
  },
  subscribeBtn: {
    backgroundColor: '#fff',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  subscribeBtnAdded: {
    backgroundColor: 'rgba(22, 101, 52, 0.35)',
    borderWidth: 1,
    borderColor: '#2e7d4b',
  },
  subscribeBtnText: {
    color: '#0f0f0f',
    fontSize: 12,
    fontWeight: '700',
  },
  subscribeBtnTextAdded: {
    color: '#86efac',
  },
  previewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#181818',
    borderBottomWidth: 1,
    borderBottomColor: '#262626',
    gap: 10,
  },
  backBtn: {
    backgroundColor: '#242424',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  backBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  previewChannelTitle: {
    flex: 1,
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  searchVideoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#202020',
  },
  searchVideoThumb: {
    width: 112,
    aspectRatio: 16 / 9,
    borderRadius: 6,
    backgroundColor: '#1e1e1e',
  },
  searchVideoMeta: {
    flex: 1,
  },
  searchVideoTitle: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
  },
  searchVideoSub: {
    color: '#999',
    fontSize: 12,
    marginTop: 4,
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
    paddingRight: 8,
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
