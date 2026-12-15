import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Image,
  Modal,
  Platform,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { Channel } from './src/channels';
import {
  ChannelContinuationState,
  ChannelSearchResult,
  createBackupJson,
  DefaultHomeView,
  fetchChannelVideosPage,
  fetchMoreChannelVideos,
  fetchVideosForChannel,
  FeedVideoItem,
  HistoryVideoMeta,
  loadChannels,
  loadDefaultHome,
  loadHistoryMeta,
  loadWatchlist,
  parseBackupJson,
  resetDefaultChannels,
  resolveChannelFromInput,
  saveChannels,
  saveDefaultHome,
  saveHistoryMeta,
  saveWatchlist,
  searchYouTubeChannels,
  toggleWatchlistItem,
  upsertHistoryMeta,
  WatchlistVideoItem,
} from './src/channelStorage';
import {
  formatTimestamp,
  loadWatchHistory,
  saveWatchProgress,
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

  const [defaultHome, setDefaultHome] = useState<DefaultHomeView>('WATCHLIST');
  const [selectedChannel, setSelectedChannel] = useState<string>('WATCHLIST');
  const [browsingChannel, setBrowsingChannel] = useState<Channel | null>(null);
  const [channelListExpanded, setChannelListExpanded] = useState(false);
  const [showWatched, setShowWatched] = useState(false);

  const [watchlist, setWatchlist] = useState<WatchlistVideoItem[]>([]);
  const [watchlistLoaded, setWatchlistLoaded] = useState(false);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryMap>({});
  const [historyMeta, setHistoryMeta] = useState<Record<string, HistoryVideoMeta>>({});

  // Single-channel extended feed state (~30 videos + pagination)
  const [channelVideos, setChannelVideos] = useState<FeedVideoItem[]>([]);
  const [channelContinuation, setChannelContinuation] =
    useState<ChannelContinuationState | null>(null);
  const [loadingChannelPage, setLoadingChannelPage] = useState(false);
  const [loadingMoreVideos, setLoadingMoreVideos] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const [activeVideo, setActiveVideo] = useState<FeedVideoItem | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  // Watch History modal
  const [historyModalVisible, setHistoryModalVisible] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'IN_PROGRESS' | 'WATCHED'>('ALL');

  // Channel management modal
  const [manageModalVisible, setManageModalVisible] = useState(false);
  const [channelInput, setChannelInput] = useState('');
  const [addingChannel, setAddingChannel] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);

  // Export / Import Backup modal
  const [backupModalVisible, setBackupModalVisible] = useState(false);
  const [importInput, setImportInput] = useState('');
  const [importingBackup, setImportingBackup] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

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
  const activeVideoRef = useRef<{ videoId: string; startSec: number } | null>(null);

  const showPlayer = Boolean(activeVideo) && !channelListExpanded;
  const isFullscreen = showPlayer && width > height;

  const sortedChannels = useMemo(
    () =>
      [...channels].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      ),
    [channels]
  );

  const watchlistIds = useMemo(
    () => new Set(watchlist.map((item) => item.videoId)),
    [watchlist]
  );

  const unwatchedWatchlistCount = useMemo(
    () => watchlist.filter((item) => !watchHistory[item.videoId]?.watched).length,
    [watchlist, watchHistory]
  );

  const backupJsonString = useMemo(
    () =>
      createBackupJson({
        defaultHome,
        channels,
        watchlist,
        watchHistory,
        historyMeta,
      }),
    [defaultHome, channels, watchlist, watchHistory, historyMeta]
  );

  const selectedChannelObj = useMemo(() => {
    if (selectedChannel === 'ALL' || selectedChannel === 'WATCHLIST') return null;
    const saved = channels.find((c) => c.name === selectedChannel);
    if (saved) return saved;
    if (browsingChannel && browsingChannel.name === selectedChannel) {
      return browsingChannel;
    }
    return null;
  }, [channels, selectedChannel, browsingChannel]);

  const sendLoadCommandToPlayer = useCallback((videoId: string, startSec: number) => {
    const safeId = JSON.stringify(videoId);
    const safeStart = Math.max(0, Math.floor(startSec));
    webViewRef.current?.injectJavaScript(`
      if (typeof window.loadAndPlayVideo === 'function') {
        window.loadAndPlayVideo(${safeId}, ${safeStart});
      }
      true;
    `);
  }, []);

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
    loadDefaultHome().then((savedHome) => {
      setDefaultHome(savedHome);
      setSelectedChannel(savedHome);
    });
    loadWatchlist().then((items) => {
      setWatchlist(items);
      setWatchlistLoaded(true);
    });
    loadChannels().then((loaded) => {
      setChannels(loaded);
      setChannelsLoaded(true);
    });
    loadWatchHistory().then(setWatchHistory);
    loadHistoryMeta().then(setHistoryMeta);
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

  const loadSingleChannelPage = useCallback(async (channel: Channel) => {
    setLoadingChannelPage(true);
    setChannelVideos([]);
    setChannelContinuation(null);
    setLoadMoreError(null);
    try {
      const page = await fetchChannelVideosPage(channel);
      setChannelVideos(page.videos);
      setChannelContinuation(page.continuation);
    } catch {
      setChannelVideos([]);
      setChannelContinuation(null);
    } finally {
      setLoadingChannelPage(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedChannelObj) {
      setChannelVideos([]);
      setChannelContinuation(null);
      setLoadingChannelPage(false);
      setLoadMoreError(null);
      return;
    }
    loadSingleChannelPage(selectedChannelObj);
  }, [selectedChannelObj, loadSingleChannelPage]);

  const handleLoadMoreVideos = async () => {
    if (!selectedChannelObj || !channelContinuation?.token || loadingMoreVideos) {
      return;
    }
    setLoadingMoreVideos(true);
    setLoadMoreError(null);
    try {
      const nextPage = await fetchMoreChannelVideos(
        selectedChannelObj,
        channelContinuation
      );
      if (nextPage.videos.length === 0) {
        setLoadMoreError('No additional videos returned.');
        setChannelContinuation(null);
        return;
      }
      setChannelVideos((prev) => {
        const seen = new Set(prev.map((v) => v.videoId));
        const uniqueNew = nextPage.videos.filter((v) => !seen.has(v.videoId));
        return [...prev, ...uniqueNew];
      });
      setChannelContinuation(nextPage.continuation);
    } catch (err: any) {
      setLoadMoreError(err?.message ?? 'Could not load more videos.');
    } finally {
      setLoadingMoreVideos(false);
    }
  };

  const onRefresh = () => {
    setRefreshing(true);
    loadWatchHistory().then(setWatchHistory);
    loadHistoryMeta().then(setHistoryMeta);
    loadWatchlist().then(setWatchlist);
    if (selectedChannel === 'WATCHLIST') {
      setRefreshing(false);
    } else if (selectedChannelObj) {
      loadSingleChannelPage(selectedChannelObj);
    } else {
      fetchVideos(channels);
    }
  };

  const handleChangeDefaultHome = async (nextDefault: DefaultHomeView) => {
    setDefaultHome(nextDefault);
    await saveDefaultHome(nextDefault);
  };

  const handleToggleWatchlist = async (video: FeedVideoItem) => {
    const updated = await toggleWatchlistItem(video);
    setWatchlist(updated);
  };

  const handleShareBackup = async () => {
    try {
      await Share.share({
        message: backupJsonString,
        title: 'SimpleTube Backup',
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const handleImportBackup = async (mode: 'MERGE' | 'REPLACE') => {
    setBackupFeedback(null);
    setImportingBackup(true);
    try {
      const parsed = parseBackupJson(importInput);

      // 1. Channels
      let nextChannels: Channel[];
      if (mode === 'REPLACE' && parsed.channels.length > 0) {
        nextChannels = parsed.channels;
      } else {
        const existingIds = new Set(channels.map((c) => c.channelId));
        const added = parsed.channels.filter((c) => !existingIds.has(c.channelId));
        nextChannels = [...channels, ...added];
      }
      await saveChannels(nextChannels);
      setChannels(nextChannels);

      // 2. Watchlist
      let nextWatchlist: WatchlistVideoItem[];
      if (mode === 'REPLACE') {
        nextWatchlist = parsed.watchlist;
      } else {
        const existingWatchlistIds = new Set(watchlist.map((v) => v.videoId));
        const addedWatchlist = parsed.watchlist.filter(
          (v) => !existingWatchlistIds.has(v.videoId)
        );
        nextWatchlist = [...addedWatchlist, ...watchlist];
      }
      await saveWatchlist(nextWatchlist);
      setWatchlist(nextWatchlist);

      // 3. History Metadata
      let nextHistoryMeta: Record<string, HistoryVideoMeta>;
      if (mode === 'REPLACE') {
        nextHistoryMeta = parsed.historyMeta;
      } else {
        nextHistoryMeta = { ...historyMeta };
        for (const [videoId, item] of Object.entries(parsed.historyMeta)) {
          const existing = nextHistoryMeta[videoId];
          if (!existing || item.lastWatchedAt > existing.lastWatchedAt) {
            nextHistoryMeta[videoId] = item;
          }
        }
      }
      const savedMeta = await saveHistoryMeta(nextHistoryMeta);
      setHistoryMeta(savedMeta);

      // 4. Watch Progress / History
      const nextHistory: WatchHistoryMap =
        mode === 'REPLACE' ? {} : { ...watchHistory };
      let latestUpdatedMap: WatchHistoryMap = nextHistory;

      for (const [videoId, entry] of Object.entries(parsed.watchHistory)) {
        const existing = nextHistory[videoId];
        if (
          mode === 'MERGE' &&
          existing &&
          (existing.watched || existing.position >= entry.position)
        ) {
          continue;
        }
        const pos =
          entry.watched && entry.duration > 0 ? entry.duration : entry.position;
        latestUpdatedMap = await saveWatchProgress(videoId, pos, entry.duration);
        nextHistory[videoId] = {
          position: pos,
          duration: entry.duration,
          watched: Boolean(entry.watched),
        };
      }
      setWatchHistory(
        Object.keys(parsed.watchHistory).length > 0 && mode === 'MERGE'
          ? latestUpdatedMap
          : nextHistory
      );

      // 5. Default Home
      if (mode === 'REPLACE' && parsed.defaultHome) {
        setDefaultHome(parsed.defaultHome);
        await saveDefaultHome(parsed.defaultHome);
        setSelectedChannel(parsed.defaultHome);
      }

      setImportInput('');
      setBackupFeedback({
        type: 'success',
        text: `${mode === 'MERGE' ? 'Merged' : 'Restored'} ${parsed.channels.length} channels, ${parsed.watchlist.length} watchlist, and ${Object.keys(parsed.watchHistory).length} history entries.`,
      });
    } catch (err: any) {
      setBackupFeedback({
        type: 'error',
        text: err?.message ?? 'Could not import backup.',
      });
    } finally {
      setImportingBackup(false);
    }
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

  const handleSubscribeBrowsingChannel = async () => {
    if (!browsingChannel) return;
    const exists = channels.some((c) => c.channelId === browsingChannel.channelId);
    if (!exists) {
      const next = await saveChannels([...channels, browsingChannel]);
      setChannels(next);
    }
    setBrowsingChannel(null);
  };

  const handleToggleChannelFromSearch = async (item: ChannelSearchResult) => {
    const exists = channels.some((c) => c.channelId === item.channelId);
    if (exists) {
      const next = await saveChannels(
        channels.filter((c) => c.channelId !== item.channelId)
      );
      setChannels(next);
      if (selectedChannel === item.name) {
        setSelectedChannel(defaultHome);
      }
    } else {
      const next = await saveChannels([
        ...channels,
        { name: item.name, channelId: item.channelId },
      ]);
      setChannels(next);
      if (browsingChannel?.channelId === item.channelId) {
        setBrowsingChannel(null);
      }
    }
  };

  const handleRemoveChannel = async (channelToRemove: Channel) => {
    const next = await saveChannels(
      channels.filter((c) => c.channelId !== channelToRemove.channelId)
    );
    setChannels(next);
    if (selectedChannel === channelToRemove.name) {
      setSelectedChannel(defaultHome);
    }
  };

  const handleResetChannels = async () => {
    setChannelError(null);
    const restored = await resetDefaultChannels();
    setChannels(restored);
    setBrowsingChannel(null);
    setSelectedChannel(defaultHome);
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
      const page = await fetchChannelVideosPage({
        name: item.name,
        channelId: item.channelId,
      });
      if (page.videos.length > 0) {
        setPreviewVideos(page.videos);
      } else {
        const rssList = await fetchVideosForChannel({
          name: item.name,
          channelId: item.channelId,
        });
        setPreviewVideos(rssList);
      }
    } catch {
      const rssList = await fetchVideosForChannel({
        name: item.name,
        channelId: item.channelId,
      });
      setPreviewVideos(rssList);
    } finally {
      setLoadingPreviewVideos(false);
    }
  };

  const openVideo = (video: FeedVideoItem) => {
    setChannelListExpanded(false);
    setSearchModalVisible(false);
    setHistoryModalVisible(false);

    upsertHistoryMeta(video).then(setHistoryMeta);

    const entry = watchHistory[video.videoId];
    const startAt = entry && !entry.watched && entry.position >= 10 ? entry.position : 0;

    activeVideoRef.current = { videoId: video.videoId, startSec: startAt };
    setPlaybackRate(1);
    lastSavedRef.current = 0;
    setActiveVideo(video);
    sendLoadCommandToPlayer(video.videoId, startAt);
  };

  const closeVideo = () => {
    activeVideoRef.current = null;
    setActiveVideo(null);
    webViewRef.current?.injectJavaScript(`
      if (typeof window.stopAndClearVideo === 'function') {
        window.stopAndClearVideo();
      }
      true;
    `);
  };

  const handleToggleChannelMenu = () => {
    setChannelListExpanded((prev) => {
      const next = !prev;
      if (next) {
        webViewRef.current?.injectJavaScript(`
          if (window.player && typeof window.player.pauseVideo === 'function') {
            window.player.pauseVideo();
          }
          true;
        `);
      }
      return next;
    });
  };

  const handleJumpToActiveChannel = () => {
    if (!activeVideo) return;
    setChannelListExpanded(false);

    const matchedById = activeVideo.channelId
      ? channels.find((c) => c.channelId === activeVideo.channelId)
      : undefined;
    const matchedByName = channels.find(
      (c) => c.name.toLowerCase() === activeVideo.channelName.toLowerCase()
    );
    const matched = matchedById ?? matchedByName;

    if (matched) {
      setBrowsingChannel(null);
      setSelectedChannel(matched.name);
      return;
    }

    if (activeVideo.channelId) {
      const tempChannel: Channel = {
        name: activeVideo.channelName,
        channelId: activeVideo.channelId,
      };
      setBrowsingChannel(tempChannel);
      setSelectedChannel(tempChannel.name);
    }
  };

  const handlePlayerMessage = async (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'ready') {
        if (activeVideoRef.current) {
          sendLoadCommandToPlayer(
            activeVideoRef.current.videoId,
            activeVideoRef.current.startSec
          );
        }
        return;
      }

      if (data.type === 'progress' && activeVideo) {
        const pos = Number(data.currentTime) || 0;
        const dur = Number(data.duration) || 0;
        if (dur > 0 && Math.abs(pos - lastSavedRef.current) >= 2) {
          lastSavedRef.current = pos;
          const updated = await saveWatchProgress(activeVideo.videoId, pos, dur);
          setWatchHistory(updated);
          const updatedMeta = await upsertHistoryMeta(activeVideo);
          setHistoryMeta(updatedMeta);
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

  const playerHtml = useMemo(
    () => `
      <!DOCTYPE html>
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover">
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
            var player = null;
            var playerReady = false;
            var pendingVideo = null;
            var currentLoadedId = null;
            var timer = null;

            function sendProgress() {
              if (!player || typeof player.getCurrentTime !== 'function') return;
              window.ReactNativeWebView.postMessage(JSON.stringify({
                type: 'progress',
                currentTime: player.getCurrentTime(),
                duration: player.getDuration()
              }));
            }

            window.loadAndPlayVideo = function(videoId, startSeconds) {
              if (!videoId) return;
              var start = Math.max(0, Math.floor(startSeconds || 0));
              if (player && playerReady && typeof player.loadVideoById === 'function') {
                pendingVideo = null;
                if (currentLoadedId === videoId) {
                  if (typeof player.playVideo === 'function') {
                    player.playVideo();
                  }
                  return;
                }
                currentLoadedId = videoId;
                player.loadVideoById({
                  videoId: videoId,
                  startSeconds: start
                });
                if (typeof player.setPlaybackRate === 'function') {
                  player.setPlaybackRate(1);
                }
                if (typeof player.playVideo === 'function') {
                  player.playVideo();
                }
              } else {
                pendingVideo = { videoId: videoId, startSeconds: start };
              }
            };

            window.stopAndClearVideo = function() {
              pendingVideo = null;
              currentLoadedId = null;
              if (timer) {
                clearInterval(timer);
                timer = null;
              }
              if (player && playerReady) {
                if (typeof player.pauseVideo === 'function') {
                  player.pauseVideo();
                }
                if (typeof player.stopVideo === 'function') {
                  player.stopVideo();
                }
              }
            };

            function onYouTubeIframeAPIReady() {
              player = new YT.Player('player', {
                host: 'https://www.youtube.com',
                playerVars: {
                  hl: 'en',
                  playsinline: 1,
                  autoplay: 1,
                  rel: 0,
                  modestbranding: 1,
                  fs: 1,
                  enablejsapi: 1,
                  origin: '${EMBED_ORIGIN}',
                  widget_referrer: '${EMBED_ORIGIN}'
                },
                events: {
                  onReady: function(event) {
                    playerReady = true;
                    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ready' }));
                    if (pendingVideo) {
                      var next = pendingVideo;
                      pendingVideo = null;
                      currentLoadedId = next.videoId;
                      event.target.loadVideoById({
                        videoId: next.videoId,
                        startSeconds: next.startSeconds
                      });
                      event.target.playVideo();
                    }
                  },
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
    `,
    []
  );

  const channelScopeVideos = useMemo(() => {
    if (selectedChannel === 'WATCHLIST') return watchlist;
    if (selectedChannel === 'ALL') return videos;
    if (channelVideos.length > 0) return channelVideos;
    return videos.filter((v) => v.channelName === selectedChannel);
  }, [videos, selectedChannel, channelVideos, watchlist]);

  const watchedCount = useMemo(
    () => channelScopeVideos.filter((v) => Boolean(watchHistory[v.videoId]?.watched)).length,
    [channelScopeVideos, watchHistory]
  );

  const visibleVideos = useMemo(() => {
    const baseList = showWatched
      ? channelScopeVideos
      : channelScopeVideos.filter((v) => !watchHistory[v.videoId]?.watched);
    if (!activeVideo) return baseList;
    return baseList.filter((v) => v.videoId !== activeVideo.videoId);
  }, [channelScopeVideos, showWatched, watchHistory, activeVideo]);

  const historyItems = useMemo(() => {
    const feedLookup = new Map<string, FeedVideoItem>();
    for (const v of videos) feedLookup.set(v.videoId, v);
    for (const v of channelVideos) feedLookup.set(v.videoId, v);
    for (const v of watchlist) feedLookup.set(v.videoId, v);
    if (activeVideo) feedLookup.set(activeVideo.videoId, activeVideo);

    const ids = new Set<string>([
      ...Object.keys(historyMeta),
      ...Object.keys(watchHistory).filter(
        (id) => Boolean(watchHistory[id]?.watched) || (watchHistory[id]?.position ?? 0) >= 5
      ),
    ]);

    const combined: HistoryVideoMeta[] = [];
    for (const videoId of ids) {
      const meta = historyMeta[videoId];
      const fallback = feedLookup.get(videoId);
      const entry = watchHistory[videoId];
      if (!meta && !fallback) continue;
      if (!entry && !meta) continue;

      combined.push({
        videoId,
        title: meta?.title || fallback?.title || videoId,
        channelName: meta?.channelName || fallback?.channelName || '',
        channelId: meta?.channelId ?? fallback?.channelId,
        published: meta?.published || fallback?.published || '',
        publishedText: meta?.publishedText ?? fallback?.publishedText,
        thumbnail:
          meta?.thumbnail ||
          fallback?.thumbnail ||
          `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        lastWatchedAt: meta?.lastWatchedAt ?? 0,
      });
    }

    combined.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);

    if (historyFilter === 'IN_PROGRESS') {
      return combined.filter((item) => {
        const entry = watchHistory[item.videoId];
        return Boolean(entry && !entry.watched && entry.position >= 5);
      });
    }
    if (historyFilter === 'WATCHED') {
      return combined.filter((item) => Boolean(watchHistory[item.videoId]?.watched));
    }
    return combined;
  }, [historyMeta, watchHistory, videos, channelVideos, watchlist, activeVideo, historyFilter]);

  const localMatchingVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return videos.slice(0, 25);
    return videos.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        v.channelName.toLowerCase().includes(q)
    );
  }, [videos, searchQuery]);

  const formatVideoDate = (item: FeedVideoItem) => {
    if (item.publishedText) return item.publishedText;
    const d = new Date(item.published);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  };

  const activeHeaderLabel =
    selectedChannel === 'WATCHLIST'
      ? 'Watchlist'
      : selectedChannel === 'ALL'
      ? 'All Channels'
      : selectedChannel;

  const isFeedLoading =
    selectedChannel === 'WATCHLIST'
      ? !watchlistLoaded
      : selectedChannel === 'ALL'
      ? loading
      : loadingChannelPage;

  const canLoadMore =
    Boolean(selectedChannelObj) && Boolean(channelContinuation?.token);

  const canJumpToActiveChannel = useMemo(() => {
    if (!activeVideo) return false;
    if (activeVideo.channelId) return true;
    return channels.some(
      (c) => c.name.toLowerCase() === activeVideo.channelName.toLowerCase()
    );
  }, [activeVideo, channels]);

  const isActiveInWatchlist = Boolean(
    activeVideo && watchlistIds.has(activeVideo.videoId)
  );

  const showChannelNameOnCard =
    selectedChannel === 'ALL' || selectedChannel === 'WATCHLIST';

  return (
    <View style={[styles.container, isFullscreen && styles.containerFullscreen]}>
      <StatusBar hidden={isFullscreen} barStyle="light-content" backgroundColor="#000000" />

      {!isFullscreen && (
        <SafeAreaView style={styles.topSafeArea}>
          <View style={styles.header}>
            <TouchableOpacity
              style={styles.headerTitleBtn}
              activeOpacity={0.7}
              onPress={handleToggleChannelMenu}
            >
              <Text style={styles.headerTitle} numberOfLines={1}>
                {activeHeaderLabel}
              </Text>
              <Feather
                name={channelListExpanded ? 'chevron-up' : 'chevron-down'}
                size={17}
                color="#737373"
              />
            </TouchableOpacity>

            <View style={styles.headerActions}>
              {browsingChannel &&
                selectedChannel === browsingChannel.name &&
                !channels.some((c) => c.channelId === browsingChannel.channelId) && (
                  <TouchableOpacity
                    style={styles.headerAddChannelBtn}
                    activeOpacity={0.75}
                    onPress={handleSubscribeBrowsingChannel}
                  >
                    <Text style={styles.headerAddChannelBtnText}>+ Add</Text>
                  </TouchableOpacity>
                )}

              <TouchableOpacity
                style={styles.headerIconBtn}
                activeOpacity={0.7}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                onPress={() => {
                  setChannelListExpanded(false);
                  setHistoryModalVisible(true);
                }}
              >
                <Feather name="clock" size={18} color="#A3A3A3" />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.headerIconBtn}
                activeOpacity={0.7}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                onPress={() => {
                  setChannelListExpanded(false);
                  setSearchError(null);
                  setPreviewChannel(null);
                  setSearchModalVisible(true);
                }}
              >
                <Feather name="search" size={19} color="#A3A3A3" />
              </TouchableOpacity>
            </View>
          </View>
        </SafeAreaView>
      )}

      {/* Persistent WebView Player (edge-to-edge in landscape without SafeArea margins) */}
      <View
        pointerEvents={showPlayer ? 'auto' : 'none'}
        style={[
          !showPlayer
            ? styles.playerSectionHidden
            : isFullscreen
            ? styles.playerSectionFullscreen
            : styles.playerSection,
        ]}
      >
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
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            scrollEnabled={false}
            bounces={false}
            onLoadEnd={() => {
              if (activeVideoRef.current) {
                sendLoadCommandToPlayer(
                  activeVideoRef.current.videoId,
                  activeVideoRef.current.startSec
                );
              }
            }}
            onMessage={handlePlayerMessage}
          />
        </View>

        {showPlayer && !isFullscreen && activeVideo && (
          <View style={styles.nowPlayingPanel}>
            <View style={styles.controlsBar}>
              <TouchableOpacity
                style={styles.controlBtn}
                activeOpacity={0.65}
                onPress={() => seekBy(-15)}
              >
                <Text style={styles.controlText}>-15s</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.controlBtn}
                activeOpacity={0.65}
                onPress={() => seekBy(15)}
              >
                <Text style={styles.controlText}>+15s</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.controlBtn}
                activeOpacity={0.65}
                onPress={cyclePlaybackRate}
              >
                <Text style={styles.controlText}>{playbackRate}x</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.controlBtn}
                activeOpacity={0.65}
                onPress={restartVideo}
              >
                <Text style={styles.controlText}>Restart</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.activeMetaRow}>
              <View style={styles.activeMetaText}>
                <Text style={styles.activeTitle} numberOfLines={2}>
                  {activeVideo.title}
                </Text>
                <View style={styles.activeSubRow}>
                  <TouchableOpacity
                    style={styles.activeChannelBtn}
                    activeOpacity={canJumpToActiveChannel ? 0.65 : 1}
                    disabled={!canJumpToActiveChannel}
                    hitSlop={{ top: 6, bottom: 6, left: 4, right: 6 }}
                    onPress={handleJumpToActiveChannel}
                  >
                    <Text
                      style={[
                        styles.activeChannelText,
                        canJumpToActiveChannel && styles.activeChannelTextClickable,
                      ]}
                      numberOfLines={1}
                    >
                      {activeVideo.channelName}
                    </Text>
                    {canJumpToActiveChannel && (
                      <Feather
                        name="chevron-right"
                        size={13}
                        color="#B5B5B5"
                        style={styles.activeChannelChevron}
                      />
                    )}
                  </TouchableOpacity>

                  {watchHistory[activeVideo.videoId]?.position > 0 && (
                    <Text style={styles.activeSub}>
                      {` · ${formatTimestamp(watchHistory[activeVideo.videoId].position)}`}
                    </Text>
                  )}
                </View>
              </View>

              <View style={styles.activeRightActions}>
                <TouchableOpacity
                  style={styles.nowPlayingActionBtn}
                  activeOpacity={0.65}
                  hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                  onPress={() => handleToggleWatchlist(activeVideo)}
                >
                  <Ionicons
                    name={isActiveInWatchlist ? 'bookmark' : 'bookmark-outline'}
                    size={15}
                    color={isActiveInWatchlist ? '#A3A3A3' : '#737373'}
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.nowPlayingActionBtn}
                  activeOpacity={0.65}
                  hitSlop={{ top: 10, bottom: 10, left: 8, right: 10 }}
                  onPress={closeVideo}
                >
                  <Feather name="x" size={16} color="#999999" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}
      </View>

      {!isFullscreen && (
        <SafeAreaView style={styles.bottomSafeArea}>
          {channelListExpanded ? (
            <View style={styles.fullPageChannelPanel}>
              <ScrollView
                style={styles.verticalChannelScroll}
                contentContainerStyle={styles.verticalChannelScrollContent}
                showsVerticalScrollIndicator={false}
              >
                <TouchableOpacity
                  style={styles.verticalChannelItem}
                  activeOpacity={0.65}
                  onPress={() => {
                    setBrowsingChannel(null);
                    setSelectedChannel('WATCHLIST');
                    setChannelListExpanded(false);
                  }}
                >
                  <View style={styles.verticalChannelLeft}>
                    <Text
                      style={[
                        styles.verticalChannelName,
                        selectedChannel === 'WATCHLIST' &&
                          styles.verticalChannelNameActive,
                      ]}
                    >
                      Watchlist
                    </Text>
                    {unwatchedWatchlistCount > 0 && (
                      <Text style={styles.channelCountBadge}>
                        {unwatchedWatchlistCount}
                      </Text>
                    )}
                    {defaultHome === 'WATCHLIST' && (
                      <View style={styles.defaultHomePill}>
                        <Text style={styles.defaultHomePillText}>Default</Text>
                      </View>
                    )}
                  </View>
                  {selectedChannel === 'WATCHLIST' && (
                    <View style={styles.activeDot} />
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.verticalChannelItem}
                  activeOpacity={0.65}
                  onPress={() => {
                    setBrowsingChannel(null);
                    setSelectedChannel('ALL');
                    setChannelListExpanded(false);
                  }}
                >
                  <View style={styles.verticalChannelLeft}>
                    <Text
                      style={[
                        styles.verticalChannelName,
                        selectedChannel === 'ALL' && styles.verticalChannelNameActive,
                      ]}
                    >
                      All Channels
                    </Text>
                    {defaultHome === 'ALL' && (
                      <View style={styles.defaultHomePill}>
                        <Text style={styles.defaultHomePillText}>Default</Text>
                      </View>
                    )}
                  </View>
                  {selectedChannel === 'ALL' && (
                    <View style={styles.activeDot} />
                  )}
                </TouchableOpacity>

                {sortedChannels.map((ch) => {
                  const isSelected = selectedChannel === ch.name;
                  return (
                    <TouchableOpacity
                      key={ch.channelId}
                      style={styles.verticalChannelItem}
                      activeOpacity={0.65}
                      onPress={() => {
                        setBrowsingChannel(null);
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
                      {isSelected && <View style={styles.activeDot} />}
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <View style={styles.verticalChannelFooter}>
                <View style={styles.defaultHomeSwitcherRow}>
                  <Text style={styles.defaultHomeLabel}>Start screen</Text>
                  <View style={styles.defaultHomeSegmented}>
                    <TouchableOpacity
                      style={[
                        styles.defaultHomeSegmentBtn,
                        defaultHome === 'WATCHLIST' &&
                          styles.defaultHomeSegmentBtnActive,
                      ]}
                      activeOpacity={0.75}
                      onPress={() => handleChangeDefaultHome('WATCHLIST')}
                    >
                      <Text
                        style={[
                          styles.defaultHomeSegmentText,
                          defaultHome === 'WATCHLIST' &&
                            styles.defaultHomeSegmentTextActive,
                        ]}
                      >
                        Watchlist
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.defaultHomeSegmentBtn,
                        defaultHome === 'ALL' && styles.defaultHomeSegmentBtnActive,
                      ]}
                      activeOpacity={0.75}
                      onPress={() => handleChangeDefaultHome('ALL')}
                    >
                      <Text
                        style={[
                          styles.defaultHomeSegmentText,
                          defaultHome === 'ALL' &&
                            styles.defaultHomeSegmentTextActive,
                        ]}
                      >
                        All Channels
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.footerButtonsRow}>
                  <TouchableOpacity
                    style={[styles.manageChannelsBottomBtn, { flex: 1 }]}
                    activeOpacity={0.7}
                    onPress={() => {
                      setChannelListExpanded(false);
                      setChannelError(null);
                      setManageModalVisible(true);
                    }}
                  >
                    <Feather name="plus" size={16} color="#EAEAEA" />
                    <Text style={styles.manageChannelsBottomBtnText}>Channels</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.manageChannelsBottomBtn, { flex: 1 }]}
                    activeOpacity={0.7}
                    onPress={() => {
                      setChannelListExpanded(false);
                      setBackupFeedback(null);
                      setBackupModalVisible(true);
                    }}
                  >
                    <Feather name="repeat" size={15} color="#EAEAEA" />
                    <Text style={styles.manageChannelsBottomBtnText}>Backup</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : isFeedLoading ? (
            <View style={styles.center}>
              <ActivityIndicator size="small" color="#737373" />
            </View>
          ) : visibleVideos.length === 0 ? (
            <View style={styles.center}>
              <Text style={styles.emptyTitle}>
                {selectedChannel === 'WATCHLIST'
                  ? activeVideo
                    ? 'No other videos in your watchlist.'
                    : watchedCount > 0
                    ? 'All watchlist videos watched.'
                    : 'Your watchlist is empty.'
                  : activeVideo
                  ? 'No other videos in this view.'
                  : watchedCount > 0
                  ? 'All caught up.'
                  : 'No videos.'}
              </Text>

              {selectedChannel === 'WATCHLIST' &&
                !activeVideo &&
                watchedCount === 0 && (
                  <>
                    <Text style={styles.emptySubHint}>
                      Tap the bookmark icon on any video to save it here.
                    </Text>
                    <TouchableOpacity
                      style={styles.loadMoreBtn}
                      activeOpacity={0.75}
                      onPress={() => setSelectedChannel('ALL')}
                    >
                      <Text style={styles.loadMoreBtnText}>Browse All Channels</Text>
                    </TouchableOpacity>
                  </>
                )}

              {canLoadMore && (
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  activeOpacity={0.7}
                  onPress={handleLoadMoreVideos}
                  disabled={loadingMoreVideos}
                >
                  {loadingMoreVideos ? (
                    <ActivityIndicator size="small" color="#EAEAEA" />
                  ) : (
                    <Text style={styles.loadMoreBtnText}>Load more</Text>
                  )}
                </TouchableOpacity>
              )}
              {loadMoreError && (
                <Text style={styles.errorText}>{loadMoreError}</Text>
              )}
              {watchedCount > 0 ? (
                <TouchableOpacity
                  style={styles.subtleActionBtn}
                  activeOpacity={0.7}
                  onPress={() => setShowWatched(true)}
                >
                  <Text style={styles.subtleActionBtnText}>
                    Show {watchedCount} watched
                  </Text>
                </TouchableOpacity>
              ) : !activeVideo &&
                !canLoadMore &&
                selectedChannel !== 'WATCHLIST' ? (
                <TouchableOpacity
                  style={styles.subtleActionBtn}
                  activeOpacity={0.7}
                  onPress={onRefresh}
                >
                  <Text style={styles.subtleActionBtnText}>Reload</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : (
            <FlatList
              data={visibleVideos}
              keyExtractor={(item) => item.videoId}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor="#737373"
                />
              }
              ListFooterComponent={
                <View style={styles.listFooter}>
                  {canLoadMore && (
                    <TouchableOpacity
                      style={styles.loadMoreBtn}
                      activeOpacity={0.7}
                      onPress={handleLoadMoreVideos}
                      disabled={loadingMoreVideos}
                    >
                      {loadingMoreVideos ? (
                        <ActivityIndicator size="small" color="#EAEAEA" />
                      ) : (
                        <Text style={styles.loadMoreBtnText}>Load more</Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {loadMoreError && (
                    <Text style={styles.errorText}>{loadMoreError}</Text>
                  )}

                  {watchedCount > 0 && (
                    <TouchableOpacity
                      style={styles.subtleActionBtn}
                      activeOpacity={0.7}
                      onPress={() => setShowWatched((prev) => !prev)}
                    >
                      <Text style={styles.subtleActionBtnText}>
                        {showWatched
                          ? 'Hide watched'
                          : `Show ${watchedCount} watched`}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              }
              renderItem={({ item }) => {
                const entry = watchHistory[item.videoId];
                const progressPct =
                  entry && entry.duration > 0
                    ? Math.min(100, Math.round((entry.position / entry.duration) * 100))
                    : 0;
                const isWatched = Boolean(entry?.watched);
                const hasResume = !isWatched && (entry?.position ?? 0) >= 10;
                const isBookmarked = watchlistIds.has(item.videoId);

                return (
                  <TouchableOpacity
                    style={[styles.card, isWatched && styles.cardWatched]}
                    onPress={() => openVideo(item)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.cardTextCol}>
                      <Text style={styles.videoTitle} numberOfLines={3}>
                        {item.title}
                      </Text>

                      <Text style={styles.videoMeta} numberOfLines={1}>
                        {showChannelNameOnCard ? `${item.channelName} · ` : ''}
                        {formatVideoDate(item)}
                        {hasResume ? (
                          <Text style={styles.resumeText}>
                            {` · Resume ${formatTimestamp(entry!.position)}`}
                          </Text>
                        ) : null}
                      </Text>

                      {progressPct > 0 && !isWatched && (
                        <View style={styles.progressTrack}>
                          <View
                            style={[styles.progressFill, { width: `${progressPct}%` }]}
                          />
                        </View>
                      )}
                    </View>

                    <Image source={{ uri: item.thumbnail }} style={styles.thumbnail} />

                    <TouchableOpacity
                      style={styles.bookmarkBtn}
                      activeOpacity={0.6}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      onPress={() => handleToggleWatchlist(item)}
                    >
                      <Ionicons
                        name={isBookmarked ? 'bookmark' : 'bookmark-outline'}
                        size={17}
                        color={isBookmarked ? '#9E9E9E' : '#525252'}
                      />
                    </TouchableOpacity>
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </SafeAreaView>
      )}

      {/* Export / Import Backup Modal */}
      <Modal
        visible={backupModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setBackupModalVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Export & Import</Text>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setBackupModalVisible(false)}
            >
              <Text style={styles.modalDoneText}>Done</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            contentContainerStyle={styles.backupScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.backupSection}>
              <Text style={styles.backupSectionTitle}>Export Backup</Text>
              <Text style={styles.backupSectionSub}>
                {channels.length} channels · {watchlist.length} watchlist ·{' '}
                {Object.keys(watchHistory).length} history entries
              </Text>

              <TouchableOpacity
                style={styles.primaryActionBtn}
                activeOpacity={0.8}
                onPress={handleShareBackup}
              >
                <Feather name="share" size={15} color="#000000" />
                <Text style={styles.primaryActionBtnText}>
                  Share / Copy Backup
                </Text>
              </TouchableOpacity>

              <Text style={styles.backupHintText}>
                Use Copy, Save to Files, or AirDrop in the share sheet to move
                your data to another device.
              </Text>

              <TextInput
                style={styles.backupPreviewBox}
                value={backupJsonString}
                editable={false}
                multiline
                selectTextOnFocus
              />
            </View>

            <View style={styles.backupSection}>
              <Text style={styles.backupSectionTitle}>Import Backup</Text>
              <Text style={styles.backupSectionSub}>
                Paste a previously exported backup code below.
              </Text>

              <TextInput
                style={styles.importInputBox}
                placeholder='{"version":1,"channels":[...]}'
                placeholderTextColor="#555"
                value={importInput}
                onChangeText={(text) => {
                  setImportInput(text);
                  if (backupFeedback) setBackupFeedback(null);
                }}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
              />

              <View style={styles.importActionsRow}>
                <TouchableOpacity
                  style={[
                    styles.importBtnPrimary,
                    (!importInput.trim() || importingBackup) &&
                      styles.addBtnDisabled,
                  ]}
                  activeOpacity={0.8}
                  disabled={!importInput.trim() || importingBackup}
                  onPress={() => handleImportBackup('MERGE')}
                >
                  {importingBackup ? (
                    <ActivityIndicator size="small" color="#000000" />
                  ) : (
                    <Text style={styles.importBtnPrimaryText}>Merge</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.importBtnSecondary,
                    (!importInput.trim() || importingBackup) &&
                      styles.addBtnDisabled,
                  ]}
                  activeOpacity={0.8}
                  disabled={!importInput.trim() || importingBackup}
                  onPress={() => handleImportBackup('REPLACE')}
                >
                  <Text style={styles.importBtnSecondaryText}>Replace</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.backupHintText}>
                Merge keeps existing items and adds missing ones. Replace
                overwrites everything with the backup.
              </Text>

              {backupFeedback && (
                <Text
                  style={
                    backupFeedback.type === 'error'
                      ? styles.errorText
                      : styles.successText
                  }
                >
                  {backupFeedback.text}
                </Text>
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Watch History Modal */}
      <Modal
        visible={historyModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setHistoryModalVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>History</Text>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setHistoryModalVisible(false)}
            >
              <Text style={styles.modalDoneText}>Done</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.historyFilterBar}>
            <TouchableOpacity
              style={[
                styles.searchTabBtn,
                historyFilter === 'ALL' && styles.searchTabBtnActive,
              ]}
              activeOpacity={0.8}
              onPress={() => setHistoryFilter('ALL')}
            >
              <Text
                style={[
                  styles.searchTabText,
                  historyFilter === 'ALL' && styles.searchTabTextActive,
                ]}
              >
                All
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.searchTabBtn,
                historyFilter === 'IN_PROGRESS' && styles.searchTabBtnActive,
              ]}
              activeOpacity={0.8}
              onPress={() => setHistoryFilter('IN_PROGRESS')}
            >
              <Text
                style={[
                  styles.searchTabText,
                  historyFilter === 'IN_PROGRESS' && styles.searchTabTextActive,
                ]}
              >
                In Progress
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.searchTabBtn,
                historyFilter === 'WATCHED' && styles.searchTabBtnActive,
              ]}
              activeOpacity={0.8}
              onPress={() => setHistoryFilter('WATCHED')}
            >
              <Text
                style={[
                  styles.searchTabText,
                  historyFilter === 'WATCHED' && styles.searchTabTextActive,
                ]}
              >
                Watched
              </Text>
            </TouchableOpacity>
          </View>

          <FlatList
            data={historyItems}
            keyExtractor={(item) => item.videoId}
            contentContainerStyle={styles.historyListContent}
            ListEmptyComponent={
              <Text style={styles.emptySearchHint}>
                No videos in your watch history yet.
              </Text>
            }
            renderItem={({ item }) => {
              const entry = watchHistory[item.videoId];
              const isWatched = Boolean(entry?.watched);
              const isBookmarked = watchlistIds.has(item.videoId);
              const pos = entry?.position ?? 0;
              const dur = entry?.duration ?? 0;
              const progressPct =
                dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;

              let statusText = '';
              if (isWatched) {
                statusText = 'Watched';
              } else if (pos > 0 && dur > 0) {
                statusText = `${formatTimestamp(pos)} / ${formatTimestamp(dur)}`;
              } else if (pos > 0) {
                statusText = formatTimestamp(pos);
              }

              return (
                <TouchableOpacity
                  style={styles.historyRow}
                  activeOpacity={0.75}
                  onPress={() => openVideo(item)}
                >
                  <View style={styles.cardTextCol}>
                    <Text style={styles.historyVideoTitle} numberOfLines={2}>
                      {item.title}
                    </Text>

                    <Text style={styles.videoMeta} numberOfLines={1}>
                      {item.channelName}
                      {statusText ? (
                        <Text style={!isWatched ? styles.resumeText : undefined}>
                          {` · ${statusText}`}
                        </Text>
                      ) : null}
                    </Text>

                    {progressPct > 0 && !isWatched && (
                      <View style={styles.progressTrack}>
                        <View
                          style={[styles.progressFill, { width: `${progressPct}%` }]}
                        />
                      </View>
                    )}
                  </View>

                  <Image
                    source={{ uri: item.thumbnail }}
                    style={styles.searchVideoThumb}
                  />

                  <TouchableOpacity
                    style={styles.bookmarkBtn}
                    activeOpacity={0.6}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    onPress={() => handleToggleWatchlist(item)}
                  >
                    <Ionicons
                      name={isBookmarked ? 'bookmark' : 'bookmark-outline'}
                      size={17}
                      color={isBookmarked ? '#9E9E9E' : '#525252'}
                    />
                  </TouchableOpacity>
                </TouchableOpacity>
              );
            }}
          />
        </SafeAreaView>
      </Modal>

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
              activeOpacity={0.7}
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
                placeholderTextColor="#555"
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
                  activeOpacity={0.7}
                  onPress={() => {
                    setSearchQuery('');
                    setChannelResults([]);
                    setPreviewChannel(null);
                    setSearchError(null);
                  }}
                >
                  <Feather name="x" size={14} color="#888" />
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
                  <ActivityIndicator size="small" color="#000" />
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
                  No matching videos in your channels.
                </Text>
              }
              renderItem={({ item }) => {
                const isBookmarked = watchlistIds.has(item.videoId);
                return (
                  <TouchableOpacity
                    style={styles.searchVideoRow}
                    activeOpacity={0.75}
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
                        {item.channelName} · {formatVideoDate(item)}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.bookmarkBtn}
                      activeOpacity={0.6}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      onPress={() => handleToggleWatchlist(item)}
                    >
                      <Ionicons
                        name={isBookmarked ? 'bookmark' : 'bookmark-outline'}
                        size={17}
                        color={isBookmarked ? '#9E9E9E' : '#525252'}
                      />
                    </TouchableOpacity>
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
                      ? 'Added'
                      : '+ Add'}
                  </Text>
                </TouchableOpacity>
              </View>

              {loadingPreviewVideos ? (
                <View style={styles.center}>
                  <ActivityIndicator size="small" color="#737373" />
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
                  renderItem={({ item }) => {
                    const isBookmarked = watchlistIds.has(item.videoId);
                    return (
                      <TouchableOpacity
                        style={styles.searchVideoRow}
                        activeOpacity={0.75}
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
                            {formatVideoDate(item)}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.bookmarkBtn}
                          activeOpacity={0.6}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                          onPress={() => handleToggleWatchlist(item)}
                        >
                          <Ionicons
                            name={isBookmarked ? 'bookmark' : 'bookmark-outline'}
                            size={17}
                            color={isBookmarked ? '#9E9E9E' : '#525252'}
                          />
                        </TouchableOpacity>
                      </TouchableOpacity>
                    );
                  }}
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
                    Search by channel name to browse videos or add the channel.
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
                          {isAdded ? 'Added' : '+ Add'}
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

      {/* Manage Channels Modal */}
      <Modal
        visible={manageModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setManageModalVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Channels</Text>
            <TouchableOpacity
              activeOpacity={0.7}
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
                placeholderTextColor="#555"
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
                  <ActivityIndicator size="small" color="#000" />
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  containerFullscreen: {
    flex: 1,
    backgroundColor: '#000000',
  },
  topSafeArea: {
    backgroundColor: '#000000',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0,
  },
  bottomSafeArea: {
    flex: 1,
    backgroundColor: '#000000',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#141414',
  },
  headerTitleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 12,
  },
  headerTitle: {
    color: '#EAEAEA',
    fontSize: 19,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  headerAddChannelBtn: {
    backgroundColor: '#1A1A1A',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  headerAddChannelBtnText: {
    color: '#EAEAEA',
    fontSize: 12,
    fontWeight: '600',
  },
  headerIconBtn: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playerSection: {
    backgroundColor: '#141414',
    borderBottomWidth: 1,
    borderBottomColor: '#262626',
    marginBottom: 6,
  },
  playerSectionHidden: {
    position: 'absolute',
    top: -9999,
    left: 0,
    width: 320,
    height: 180,
    opacity: 0,
  },
  playerSectionFullscreen: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
    borderBottomWidth: 0,
    marginBottom: 0,
  },
  webViewWrapper: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000000',
  },
  webViewWrapperFullscreen: {
    flex: 1,
    width: '100%',
    height: '100%',
    aspectRatio: undefined,
  },
  webView: {
    flex: 1,
    backgroundColor: '#000000',
  },
  nowPlayingPanel: {
    backgroundColor: '#141414',
  },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F1F',
  },
  controlBtn: {
    paddingVertical: 4,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlText: {
    color: '#B5B5B5',
    fontSize: 13,
    fontWeight: '500',
  },
  activeMetaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 13,
    gap: 12,
  },
  activeMetaText: {
    flex: 1,
  },
  activeTitle: {
    color: '#F2F2F2',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 21,
  },
  activeSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 5,
    flexWrap: 'wrap',
  },
  activeChannelBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  activeChannelText: {
    color: '#8E8E8E',
    fontSize: 12,
    fontWeight: '500',
  },
  activeChannelTextClickable: {
    color: '#C2C2C2',
  },
  activeChannelChevron: {
    marginLeft: 2,
    marginTop: 1,
  },
  activeSub: {
    color: '#8E8E8E',
    fontSize: 12,
  },
  activeRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 1,
  },
  nowPlayingActionBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#222222',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullPageChannelPanel: {
    flex: 1,
    backgroundColor: '#000000',
    paddingHorizontal: 18,
  },
  verticalChannelScroll: {
    flex: 1,
  },
  verticalChannelScrollContent: {
    paddingTop: 8,
    paddingBottom: 16,
  },
  verticalChannelItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#121212',
  },
  verticalChannelLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 12,
  },
  verticalChannelName: {
    color: '#888888',
    fontSize: 17,
    fontWeight: '400',
  },
  verticalChannelNameActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  channelCountBadge: {
    color: '#737373',
    fontSize: 13,
    fontWeight: '500',
  },
  defaultHomePill: {
    backgroundColor: '#161616',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  defaultHomePillText: {
    color: '#888888',
    fontSize: 11,
    fontWeight: '500',
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  verticalChannelFooter: {
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#141414',
    gap: 10,
  },
  defaultHomeSwitcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  defaultHomeLabel: {
    color: '#737373',
    fontSize: 13,
    fontWeight: '500',
  },
  defaultHomeSegmented: {
    flexDirection: 'row',
    backgroundColor: '#121212',
    borderRadius: 8,
    padding: 2,
  },
  defaultHomeSegmentBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  defaultHomeSegmentBtnActive: {
    backgroundColor: '#242424',
  },
  defaultHomeSegmentText: {
    color: '#737373',
    fontSize: 12,
    fontWeight: '500',
  },
  defaultHomeSegmentTextActive: {
    color: '#EAEAEA',
    fontWeight: '600',
  },
  footerButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  manageChannelsBottomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#121212',
  },
  manageChannelsBottomBtnText: {
    color: '#EAEAEA',
    fontSize: 14,
    fontWeight: '500',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  emptyTitle: {
    color: '#737373',
    fontSize: 15,
    marginBottom: 8,
    textAlign: 'center',
  },
  emptySubHint: {
    color: '#555555',
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 19,
  },
  subtleActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  subtleActionBtnText: {
    color: '#888888',
    fontSize: 13,
    fontWeight: '500',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#121212',
  },
  cardWatched: {
    opacity: 0.45,
  },
  cardTextCol: {
    flex: 1,
    paddingRight: 12,
  },
  videoTitle: {
    color: '#EAEAEA',
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 21,
  },
  videoMeta: {
    color: '#737373',
    fontSize: 12,
    marginTop: 5,
  },
  resumeText: {
    color: '#B5B5B5',
  },
  progressTrack: {
    marginTop: 8,
    height: 2,
    width: '65%',
    backgroundColor: '#1C1C1C',
    borderRadius: 1,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#A3A3A3',
  },
  thumbnail: {
    width: 132,
    height: 74,
    borderRadius: 6,
    backgroundColor: '#111111',
    opacity: 0.88,
  },
  bookmarkBtn: {
    paddingLeft: 12,
    paddingVertical: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listFooter: {
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  loadMoreBtn: {
    backgroundColor: '#141414',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    minWidth: 112,
    alignItems: 'center',
  },
  loadMoreBtnText: {
    color: '#EAEAEA',
    fontSize: 13,
    fontWeight: '500',
  },
  modalContainer: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#181818',
  },
  modalTitle: {
    color: '#EAEAEA',
    fontSize: 17,
    fontWeight: '600',
  },
  modalDoneText: {
    color: '#EAEAEA',
    fontSize: 15,
    fontWeight: '500',
  },
  backupScrollContent: {
    padding: 18,
    gap: 24,
  },
  backupSection: {
    backgroundColor: '#111111',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1A1A1A',
  },
  backupSectionTitle: {
    color: '#EAEAEA',
    fontSize: 15,
    fontWeight: '600',
  },
  backupSectionSub: {
    color: '#888888',
    fontSize: 12,
    marginTop: 4,
    marginBottom: 14,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#EAEAEA',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  primaryActionBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '600',
  },
  backupHintText: {
    color: '#666666',
    fontSize: 12,
    lineHeight: 17,
    marginTop: 10,
  },
  backupPreviewBox: {
    marginTop: 12,
    backgroundColor: '#0A0A0A',
    color: '#737373',
    borderRadius: 8,
    padding: 10,
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    maxHeight: 84,
    borderWidth: 1,
    borderColor: '#181818',
  },
  importInputBox: {
    backgroundColor: '#0A0A0A',
    color: '#EAEAEA',
    borderRadius: 10,
    padding: 12,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    minHeight: 100,
    maxHeight: 150,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: '#1E1E1E',
  },
  importActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  importBtnPrimary: {
    flex: 1,
    backgroundColor: '#EAEAEA',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importBtnPrimaryText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '600',
  },
  importBtnSecondary: {
    flex: 1,
    backgroundColor: '#1C1C1C',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importBtnSecondaryText: {
    color: '#EAEAEA',
    fontSize: 14,
    fontWeight: '500',
  },
  successText: {
    color: '#7BC47F',
    fontSize: 13,
    marginTop: 10,
    lineHeight: 18,
  },
  historyFilterBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#181818',
  },
  historyListContent: {
    paddingHorizontal: 18,
    paddingBottom: 24,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#161616',
  },
  historyVideoTitle: {
    color: '#EAEAEA',
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 19,
  },
  addSection: {
    padding: 18,
    borderBottomWidth: 1,
    borderBottomColor: '#181818',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    backgroundColor: '#141414',
    color: '#EAEAEA',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  clearInputBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#1C1C1C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: {
    backgroundColor: '#EAEAEA',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    justifyContent: 'center',
    alignItems: 'center',
    minWidth: 70,
  },
  addBtnDisabled: {
    opacity: 0.35,
  },
  addBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '600',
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
    backgroundColor: '#141414',
    alignItems: 'center',
  },
  searchTabBtnActive: {
    backgroundColor: '#EAEAEA',
  },
  searchTabText: {
    color: '#888888',
    fontSize: 13,
    fontWeight: '500',
  },
  searchTabTextActive: {
    color: '#000000',
    fontWeight: '600',
  },
  emptySearchHint: {
    color: '#666666',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 32,
    lineHeight: 20,
    paddingHorizontal: 16,
  },
  channelResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#161616',
    gap: 8,
  },
  channelResultMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  channelAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#181818',
  },
  channelAvatarFallback: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1A1A1A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  channelAvatarInitial: {
    color: '#EAEAEA',
    fontSize: 15,
    fontWeight: '600',
  },
  channelResultActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  videosPreviewBtn: {
    backgroundColor: '#181818',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  videosPreviewBtnText: {
    color: '#CCCCCC',
    fontSize: 12,
    fontWeight: '500',
  },
  subscribeBtn: {
    backgroundColor: '#EAEAEA',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  subscribeBtnAdded: {
    backgroundColor: '#1C1C1C',
  },
  subscribeBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '600',
  },
  subscribeBtnTextAdded: {
    color: '#888888',
  },
  previewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 10,
    backgroundColor: '#101010',
    borderBottomWidth: 1,
    borderBottomColor: '#181818',
    gap: 10,
  },
  backBtn: {
    paddingVertical: 4,
    paddingRight: 8,
  },
  backBtnText: {
    color: '#A3A3A3',
    fontSize: 13,
    fontWeight: '500',
  },
  previewChannelTitle: {
    flex: 1,
    color: '#EAEAEA',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  searchVideoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#161616',
  },
  searchVideoThumb: {
    width: 114,
    height: 64,
    borderRadius: 6,
    backgroundColor: '#141414',
    opacity: 0.88,
  },
  searchVideoMeta: {
    flex: 1,
  },
  searchVideoTitle: {
    color: '#EAEAEA',
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 19,
  },
  searchVideoSub: {
    color: '#737373',
    fontSize: 12,
    marginTop: 4,
  },
  inputHint: {
    color: '#666666',
    fontSize: 12,
    marginTop: 8,
  },
  errorText: {
    color: '#D47272',
    fontSize: 13,
    marginTop: 10,
    lineHeight: 18,
  },
  channelList: {
    padding: 18,
  },
  channelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#161616',
  },
  channelInfo: {
    flex: 1,
    paddingRight: 8,
  },
  channelRowName: {
    color: '#EAEAEA',
    fontSize: 15,
    fontWeight: '500',
  },
  channelRowId: {
    color: '#666666',
    fontSize: 12,
    marginTop: 2,
  },
  removeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  removeBtnText: {
    color: '#A3A3A3',
    fontSize: 12,
    fontWeight: '500',
  },
  resetBtn: {
    marginTop: 24,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: '#141414',
  },
  resetBtnText: {
    color: '#888888',
    fontSize: 13,
    fontWeight: '500',
  },
});
