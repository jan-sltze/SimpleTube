import React, { useEffect, useState, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Image,
  TouchableOpacity,
  Modal,
  SafeAreaView,
  ScrollView,
  RefreshControl,
  StatusBar,
  Platform,
} from 'react-native';
import { WebView, WebViewNavigation } from 'react-native-webview';
import { ALLOWED_CHANNELS } from './src/channels';
import { fetchWhitelistVideos, VideoItem } from './src/youtubeFeed';

export default function App() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [selectedChannel, setSelectedChannel] = useState<string | null>(null);
  const [activeVideo, setActiveVideo] = useState<VideoItem | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadVideos = useCallback(async () => {
    setRefreshing(true);
    const data = await fetchWhitelistVideos();
    setVideos(data);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    loadVideos();
  }, [loadVideos]);

  const filteredVideos = selectedChannel
    ? videos.filter((v) => v.channelId === selectedChannel)
    : videos;

  // Verhindert, dass Klicks auf das YouTube-Logo im Player das normale YouTube öffnen
  const handleNavigationRequest = (request: WebViewNavigation) => {
    const { url } = request;
    if (
      url.startsWith('https://www.youtube-nocookie.com/embed/') ||
      url.includes('googlevideo.com') ||
      url === 'about:blank'
    ) {
      return true;
    }
    return false;
  };

  const formatDate = (isoString: string) => {
    if (!isoString) return '';
    return new Date(isoString).toLocaleDateString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.logo}>simpletube</Text>
      </View>

      {/* Kanal-Filterleiste */}
      <View style={styles.filterWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          <TouchableOpacity
            style={[
              styles.chip,
              selectedChannel === null && styles.chipActive,
            ]}
            onPress={() => setSelectedChannel(null)}
          >
            <Text
              style={[
                styles.chipText,
                selectedChannel === null && styles.chipTextActive,
              ]}
            >
              Alle
            </Text>
          </TouchableOpacity>

          {ALLOWED_CHANNELS.map((ch) => {
            const isActive = selectedChannel === ch.channelId;
            return (
              <TouchableOpacity
                key={ch.channelId}
                style={[styles.chip, isActive && styles.chipActive]}
                onPress={() => setSelectedChannel(ch.channelId)}
              >
                <Text
                  style={[
                    styles.chipText,
                    isActive && styles.chipTextActive,
                  ]}
                >
                  {ch.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Chronologischer Video-Feed */}
      <FlatList
        data={filteredVideos}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={loadVideos}
            tintColor="#ffffff"
          />
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.card}
            activeOpacity={0.85}
            onPress={() => setActiveVideo(item)}
          >
            <Image
              source={{ uri: item.thumbnailUrl }}
              style={styles.thumbnail}
            />
            <View style={styles.meta}>
              <Text style={styles.title} numberOfLines={2}>
                {item.title}
              </Text>
              <Text style={styles.subtitle}>
                {item.channelName} · {formatDate(item.publishedAt)}
              </Text>
            </View>
          </TouchableOpacity>
        )}
      />

      {/* Ablenkungsfreier Player */}
      <Modal
        visible={activeVideo !== null}
        animationType="slide"
        onRequestClose={() => setActiveVideo(null)}
      >
        <SafeAreaView style={styles.playerContainer}>
          <View style={styles.playerHeader}>
            <TouchableOpacity onPress={() => setActiveVideo(null)}>
              <Text style={styles.closeButton}>← Zurück zum Feed</Text>
            </TouchableOpacity>
          </View>

          {activeVideo && (
            <>
              <View style={styles.webviewWrapper}>
                <WebView
                  source={{
                    uri: `https://www.youtube-nocookie.com/embed/${activeVideo.id}?rel=0&playsinline=1&autoplay=1`,
                    headers: {
                      Referer: 'https://www.youtube-nocookie.com',
                    },
                  }}
                  style={styles.webview}
                  allowsInlineMediaPlayback
                  allowsFullscreenVideo
                  mediaPlaybackRequiresUserAction={false}
                  onShouldStartLoadWithRequest={handleNavigationRequest}
                />
              </View>

              <View style={styles.playerMeta}>
                <Text style={styles.playerTitle}>{activeVideo.title}</Text>
                <Text style={styles.playerChannel}>
                  {activeVideo.channelName} ·{' '}
                  {formatDate(activeVideo.publishedAt)}
                </Text>
              </View>
            </>
          )}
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
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  logo: {
    color: '#f5f5f5',
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  filterWrapper: {
    borderBottomWidth: 1,
    borderBottomColor: '#1f1f1f',
    paddingBottom: 12,
  },
  filterRow: {
    paddingHorizontal: 16,
    gap: 8,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#1c1c1e',
  },
  chipActive: {
    backgroundColor: '#f5f5f5',
  },
  chipText: {
    color: '#a1a1aa',
    fontSize: 13,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#0f0f0f',
  },
  listContent: {
    padding: 16,
    gap: 20,
  },
  card: {
    backgroundColor: '#18181b',
    borderRadius: 12,
    overflow: 'hidden',
  },
  thumbnail: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#27272a',
  },
  meta: {
    padding: 12,
    gap: 4,
  },
  title: {
    color: '#f4f4f5',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  subtitle: {
    color: '#71717a',
    fontSize: 13,
  },
  playerContainer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  playerHeader: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1c1c1e',
  },
  closeButton: {
    color: '#f4f4f5',
    fontSize: 15,
    fontWeight: '600',
  },
  webviewWrapper: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000000',
  },
  webview: {
    flex: 1,
    backgroundColor: '#000000',
  },
  playerMeta: {
    padding: 16,
    gap: 6,
  },
  playerTitle: {
    color: '#f4f4f5',
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 24,
  },
  playerChannel: {
    color: '#a1a1aa',
    fontSize: 14,
  },
});
