import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import musicManifest from 'virtual:music-manifest';
import {
  clearMusicFiles,
  defaultMusicSettings,
  loadMusicLibrary,
  removeMusicFile,
  saveMusicFiles,
  saveMusicSettings,
  type LoopMode,
  type SavedMusicSettings,
  type StoredMusicFile
} from './musicStorage';

type MusicTrack = {
  id: string;
  name: string;
  src: string;
  source: 'bundled' | 'uploaded';
};

const AUDIO_EXTENSIONS = new Set(['aac', 'flac', 'm4a', 'mp3', 'oga', 'ogg', 'opus', 'wav', 'webm']);

const createTrackId = () => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

const isAudioFile = (file: File) =>
  file.type.startsWith('audio/') || AUDIO_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() ?? '');

export const formatMusicTime = (time: number) => {
  if (!Number.isFinite(time) || time < 0) return '0:00';
  const minutes = Math.floor(time / 60);
  const seconds = Math.floor(time % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
};

export const useMusicPlayer = (audioLevelRef: React.MutableRefObject<number>) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const uploadedUrlsRef = useRef(new Map<string, string>());
  const currentTrackRef = useRef<MusicTrack | null>(null);
  const volumeRef = useRef(defaultMusicSettings.volume);
  const manuallyPausedRef = useRef(false);
  const attemptingPlayRef = useRef(false);
  const fadeFrameRef = useRef<number | null>(null);
  const settingsErrorRef = useRef('');
  const [uploadedTracks, setUploadedTracks] = useState<MusicTrack[]>([]);
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [libraryReady, setLibraryReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayPrompt, setAutoplayPrompt] = useState(false);
  const [volume, setVolume] = useState(defaultMusicSettings.volume);
  const [loopMode, setLoopMode] = useState<LoopMode>(defaultMusicSettings.loopMode);
  const [shuffle, setShuffle] = useState(defaultMusicSettings.shuffle);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [musicError, setMusicError] = useState('');
  const builtinTracks = useMemo<MusicTrack[]>(() => musicManifest.map(track => ({
    id: track.id,
    name: track.name,
    src: `${import.meta.env.BASE_URL}${track.src}`,
    source: 'bundled'
  })), []);
  const playlist = uploadedTracks.length > 0 ? uploadedTracks : builtinTracks;
  const currentTrack = playlist.find(track => track.id === currentTrackId) ?? playlist[0] ?? null;

  currentTrackRef.current = currentTrack;
  volumeRef.current = volume;

  const fadeTo = useCallback((target: number, durationMs: number, onComplete?: () => void) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (fadeFrameRef.current !== null) cancelAnimationFrame(fadeFrameRef.current);
    const startVolume = audio.volume;
    const startTime = performance.now();
    const animate = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - (1 - progress) ** 3;
      audio.volume = startVolume + (target - startVolume) * eased;
      if (progress < 1) {
        fadeFrameRef.current = requestAnimationFrame(animate);
      } else {
        fadeFrameRef.current = null;
        onComplete?.();
      }
    };
    fadeFrameRef.current = requestAnimationFrame(animate);
  }, []);

  const startPlayback = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !currentTrackRef.current || manuallyPausedRef.current || attemptingPlayRef.current) return;
    attemptingPlayRef.current = true;
    audio.volume = Math.min(volumeRef.current, 0.04);
    try {
      await audio.play();
      setIsPlaying(true);
      setAutoplayPrompt(false);
      setMusicError('');
      fadeTo(volumeRef.current, 1500);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setAutoplayPrompt(true);
      } else {
        setMusicError(error instanceof Error ? error.message : 'Unable to play this audio file.');
      }
    } finally {
      attemptingPlayRef.current = false;
    }
  }, [fadeTo]);

  const startPlaybackRef = useRef(startPlayback);
  startPlaybackRef.current = startPlayback;

  useEffect(() => {
    let active = true;
    loadMusicLibrary().then(library => {
      const tracks = library.files.map(file => {
        const src = URL.createObjectURL(file.blob);
        uploadedUrlsRef.current.set(file.id, src);
        return { id: file.id, name: file.name, src, source: 'uploaded' as const };
      });
      if (!active) {
        tracks.forEach(track => URL.revokeObjectURL(track.src));
        return;
      }
      setUploadedTracks(tracks);
      const saved = library.settings;
      if (saved) {
        setVolume(Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : defaultMusicSettings.volume);
        setLoopMode(saved.loopMode === 'one' ? 'one' : 'all');
        setShuffle(saved.shuffle === true);
      }
      const initialPlaylist = tracks.length > 0 ? tracks : builtinTracks;
      const savedTrackId = saved?.currentTrackId;
      setCurrentTrackId(
        savedTrackId && initialPlaylist.some(track => track.id === savedTrackId)
          ? savedTrackId
          : initialPlaylist[0]?.id ?? null
      );
      setLibraryReady(true);
    }).catch(error => {
      if (!active) return;
      setMusicError(error instanceof Error ? `Local music storage is unavailable: ${error.message}` : 'Local music storage is unavailable.');
      setCurrentTrackId(builtinTracks[0]?.id ?? null);
      setLibraryReady(true);
    });
    return () => {
      active = false;
    };
  }, [builtinTracks]);

  useEffect(() => {
    if (!libraryReady || !currentTrack || manuallyPausedRef.current) return;
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.getAttribute('src') !== currentTrack.src) {
      audio.pause();
      audio.src = currentTrack.src;
      audio.load();
    }
    if (!audio.paused) return;
    void startPlaybackRef.current();
  }, [libraryReady, currentTrack?.id]);

  useEffect(() => {
    if (!autoplayPrompt || !currentTrack || manuallyPausedRef.current) return;
    const onUserInteraction = () => {
      void startPlaybackRef.current();
    };
    const options: AddEventListenerOptions = { capture: true, passive: true };
    const events = ['pointerdown', 'touchstart', 'keydown'] as const;
    events.forEach(eventName => window.addEventListener(eventName, onUserInteraction, options));
    return () => events.forEach(eventName => window.removeEventListener(eventName, onUserInteraction, options));
  }, [autoplayPrompt, currentTrack?.id]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) audio.volume = volume;
    else fadeTo(volume, 180);
  }, [volume, fadeTo]);

  useEffect(() => {
    if (!libraryReady) return;
    const settings: SavedMusicSettings = { currentTrackId: currentTrack?.id ?? null, volume, loopMode, shuffle };
    const timer = window.setTimeout(() => {
      void saveMusicSettings(settings).catch(error => {
        const message = error instanceof Error ? `Unable to save music settings: ${error.message}` : 'Unable to save music settings.';
        if (settingsErrorRef.current !== message) {
          settingsErrorRef.current = message;
          setMusicError(message);
        }
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [libraryReady, currentTrack?.id, volume, loopMode, shuffle]);

  useEffect(() => () => {
    if (fadeFrameRef.current !== null) cancelAnimationFrame(fadeFrameRef.current);
    uploadedUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
    audioLevelRef.current = 0;
  }, [audioLevelRef]);

  useEffect(() => {
    audioLevelRef.current = isPlaying ? volume * 0.2 : 0;
  }, [isPlaying, volume, audioLevelRef]);

  const playPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrackRef.current) return;
    if (!audio.paused) {
      manuallyPausedRef.current = true;
      setAutoplayPrompt(false);
      fadeTo(0, 500, () => audio.pause());
      return;
    }
    manuallyPausedRef.current = false;
    void startPlaybackRef.current();
  }, [fadeTo]);

  const changeTrack = useCallback((direction: -1 | 1, automatic = false) => {
    if (playlist.length < 2) return;
    const index = Math.max(0, playlist.findIndex(track => track.id === currentTrackRef.current?.id));
    let nextIndex = index + direction;
    if (shuffle && direction === 1) {
      nextIndex = Math.floor(Math.random() * (playlist.length - 1));
      if (nextIndex >= index) nextIndex += 1;
    } else if (automatic) {
      if (loopMode !== 'all') return;
      nextIndex = (nextIndex + playlist.length) % playlist.length;
    } else {
      nextIndex = (nextIndex + playlist.length) % playlist.length;
    }
    setCurrentTrackId(playlist[nextIndex].id);
  }, [playlist, shuffle, loopMode]);

  const previousTrack = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    changeTrack(-1);
  }, [changeTrack]);

  const nextTrack = useCallback(() => changeTrack(1), [changeTrack]);
  const onEnded = useCallback(() => changeTrack(1, true), [changeTrack]);
  const onPlay = useCallback(() => {
    setIsPlaying(true);
    setAutoplayPrompt(false);
  }, []);
  const onPause = useCallback(() => setIsPlaying(false), []);
  const onTimeUpdate = useCallback(() => {
    const audio = audioRef.current;
    if (audio) setCurrentTime(audio.currentTime);
  }, []);
  const onLoadedMetadata = useCallback(() => {
    const audio = audioRef.current;
    if (audio) setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
  }, []);
  const onAudioError = useCallback(() => {
    setMusicError('Unable to load this audio file. Check its format and availability.');
  }, []);

  const addMusicFiles = useCallback(async (files: FileList | null) => {
    const selected = Array.from(files ?? []).filter(isAudioFile);
    if (selected.length === 0) {
      setMusicError('Choose supported audio files to add music.');
      return;
    }
    const storedFiles: StoredMusicFile[] = selected.map(file => ({
      id: createTrackId(),
      name: file.name.replace(/\.[^.]+$/, ''),
      mimeType: file.type || 'application/octet-stream',
      lastModified: file.lastModified,
      blob: file
    }));
    const tracks = storedFiles.map(file => {
      const src = URL.createObjectURL(file.blob);
      uploadedUrlsRef.current.set(file.id, src);
      return { id: file.id, name: file.name, src, source: 'uploaded' as const };
    });
    setUploadedTracks(previous => [...previous, ...tracks]);
    setCurrentTrackId(tracks[0].id);
    manuallyPausedRef.current = false;
    setAutoplayPrompt(false);
    setMusicError('');

    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.src = tracks[0].src;
      audio.load();
      audio.volume = Math.min(volumeRef.current, 0.04);
      attemptingPlayRef.current = true;
      void audio.play().then(() => {
        setIsPlaying(true);
        setAutoplayPrompt(false);
        fadeTo(volumeRef.current, 1500);
      }).catch(error => {
        if (error instanceof DOMException && error.name === 'NotAllowedError') setAutoplayPrompt(true);
        else setMusicError(error instanceof Error ? error.message : 'Unable to play this audio file.');
      }).finally(() => {
        attemptingPlayRef.current = false;
      });
    }
    try {
      await saveMusicFiles(storedFiles);
    } catch (error) {
      setMusicError(error instanceof Error
        ? `Music is available for this session but could not be saved: ${error.message}`
        : 'Music is available for this session but could not be saved.');
    }
  }, [fadeTo]);

  const removeTrack = useCallback(async (id: string) => {
    if (!uploadedTracks.some(track => track.id === id)) return;
    try {
      await removeMusicFile(id);
    } catch (error) {
      setMusicError(error instanceof Error ? `Unable to remove the selected track: ${error.message}` : 'Unable to remove the selected track.');
      return;
    }
    const remaining = uploadedTracks.filter(track => track.id !== id);
    const wasCurrent = currentTrackRef.current?.id === id;
    if (wasCurrent) {
      const audio = audioRef.current;
      audio?.pause();
      audio?.removeAttribute('src');
      audio?.load();
    }
    setUploadedTracks(remaining);
    if (wasCurrent) setCurrentTrackId((remaining[0] ?? builtinTracks[0])?.id ?? null);
    const url = uploadedUrlsRef.current.get(id);
    if (url) URL.revokeObjectURL(url);
    uploadedUrlsRef.current.delete(id);
  }, [uploadedTracks, builtinTracks]);

  const resetMusic = useCallback(async () => {
    try {
      await clearMusicFiles();
    } catch (error) {
      setMusicError(error instanceof Error ? `Unable to reset the local music library: ${error.message}` : 'Unable to reset the local music library.');
      return;
    }
    const audio = audioRef.current;
    audio?.pause();
    audio?.removeAttribute('src');
    audio?.load();
    uploadedUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
    uploadedUrlsRef.current.clear();
    setUploadedTracks([]);
    setCurrentTrackId(builtinTracks[0]?.id ?? null);
    manuallyPausedRef.current = false;
    setAutoplayPrompt(false);
    setMusicError('');
  }, [builtinTracks]);

  const seek = useCallback((time: number) => {
    if (audioRef.current && Number.isFinite(time)) audioRef.current.currentTime = time;
  }, []);

  return {
    audioRef,
    autoplayPrompt,
    currentTime,
    currentTrack,
    duration,
    isPlaying,
    libraryReady,
    loopMode,
    musicError,
    onEnded,
    onAudioError,
    onLoadedMetadata,
    onPause,
    onPlay,
    onTimeUpdate,
    nextTrack,
    playlist,
    playPause,
    previousTrack,
    removeTrack,
    resetMusic,
    seek,
    setLoopMode,
    setShuffle,
    shuffle,
    volume,
    setVolume,
    addMusicFiles,
    setCurrentTrackId,
    setCurrentTime,
    setDuration
  };
};
