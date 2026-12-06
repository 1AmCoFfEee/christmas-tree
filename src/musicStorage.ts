export type LoopMode = 'all' | 'one';

export type StoredMusicFile = {
  id: string;
  name: string;
  mimeType: string;
  lastModified: number;
  blob: Blob;
};

export type SavedMusicSettings = {
  currentTrackId: string | null;
  volume: number;
  loopMode: LoopMode;
  shuffle: boolean;
};

type SettingsRecord = SavedMusicSettings & { key: 'settings' };
type MusicLibrary = { files: StoredMusicFile[]; settings: SavedMusicSettings | null };

const DATABASE_NAME = 'magic-tree-music';
const DATABASE_VERSION = 1;
const DEFAULT_SETTINGS: SavedMusicSettings = {
  currentTrackId: null,
  volume: 0.4,
  loopMode: 'all',
  shuffle: false
};

let databasePromise: Promise<IDBDatabase> | null = null;

const openDatabase = () => {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
  if (databasePromise) return databasePromise;

  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('files')) database.createObjectStore('files', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('settings')) database.createObjectStore('settings', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open the local music library.'));
    request.onblocked = () => reject(new Error('The local music library is blocked by another open tab.'));
  }).catch(error => {
    databasePromise = null;
    throw error;
  });

  return databasePromise;
};

export const loadMusicLibrary = async (): Promise<MusicLibrary> => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(['files', 'settings'], 'readonly');
    const filesRequest = transaction.objectStore('files').getAll() as IDBRequest<StoredMusicFile[]>;
    const settingsRequest = transaction.objectStore('settings').get('settings') as IDBRequest<SettingsRecord | undefined>;
    transaction.oncomplete = () => resolve({
      files: filesRequest.result ?? [],
      settings: settingsRequest.result
        ? {
            currentTrackId: settingsRequest.result.currentTrackId,
            volume: settingsRequest.result.volume,
            loopMode: settingsRequest.result.loopMode,
            shuffle: settingsRequest.result.shuffle
          }
        : null
    });
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to read the local music library.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Reading the local music library was interrupted.'));
  });
};

export const saveMusicFiles = async (files: StoredMusicFile[]) => {
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('files', 'readwrite');
    const store = transaction.objectStore('files');
    files.forEach(file => store.put(file));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save uploaded music.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Saving uploaded music was interrupted.'));
  });
};

export const removeMusicFile = async (id: string) => {
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('files', 'readwrite');
    transaction.objectStore('files').delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to remove the selected track.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Removing the selected track was interrupted.'));
  });
};

export const clearMusicFiles = async () => {
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('files', 'readwrite');
    transaction.objectStore('files').clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to reset the local music library.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Resetting the local music library was interrupted.'));
  });
};

export const saveMusicSettings = async (settings: SavedMusicSettings) => {
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('settings', 'readwrite');
    transaction.objectStore('settings').put({ key: 'settings', ...settings } satisfies SettingsRecord);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save music settings.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Saving music settings was interrupted.'));
  });
};

export const defaultMusicSettings = DEFAULT_SETTINGS;
