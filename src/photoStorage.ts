export type StoredPhoto = {
  id: string;
  name: string;
  mimeType: string;
  lastModified: number;
  createdAt: number;
  blob: Blob;
};

export type PhotoLibrary = {
  uploads: StoredPhoto[];
  deletedBuiltinIds: string[];
};

type SettingsRecord = {
  key: 'library';
  deletedBuiltinIds: string[];
};

const DATABASE_NAME = 'magic-tree-photos';
const DATABASE_VERSION = 1;

let databasePromise: Promise<IDBDatabase> | null = null;

const openDatabase = () => {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
  if (databasePromise) return databasePromise;

  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('uploads')) database.createObjectStore('uploads', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('settings')) database.createObjectStore('settings', { keyPath: 'key' });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        databasePromise = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error('Unable to open the local photo library.'));
    request.onblocked = () => reject(new Error('The local photo library is blocked by another open tab.'));
  }).catch(error => {
    databasePromise = null;
    throw error;
  });

  return databasePromise;
};

export const loadPhotoLibrary = async (): Promise<PhotoLibrary> => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(['uploads', 'settings'], 'readonly');
    const uploadsRequest = transaction.objectStore('uploads').getAll() as IDBRequest<StoredPhoto[]>;
    const settingsRequest = transaction.objectStore('settings').get('library') as IDBRequest<SettingsRecord | undefined>;

    transaction.oncomplete = () => resolve({
      uploads: (uploadsRequest.result ?? []).sort((left, right) => left.createdAt - right.createdAt),
      deletedBuiltinIds: settingsRequest.result?.deletedBuiltinIds ?? []
    });
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to read the local photo library.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Reading the local photo library was interrupted.'));
  });
};

export const saveUploadedPhotos = async (photos: StoredPhoto[]) => {
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('uploads', 'readwrite');
    const store = transaction.objectStore('uploads');
    photos.forEach(photo => store.put(photo));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save uploaded photos.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Saving uploaded photos was interrupted.'));
  });
};

export const savePhotoLibraryChanges = async (uploadIdsToRemove: string[], deletedBuiltinIds: string[]) => {
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(['uploads', 'settings'], 'readwrite');
    const uploads = transaction.objectStore('uploads');
    const settings = transaction.objectStore('settings');

    uploadIdsToRemove.forEach(id => uploads.delete(id));
    if (deletedBuiltinIds.length > 0) {
      settings.put({ key: 'library', deletedBuiltinIds } satisfies SettingsRecord);
    } else {
      settings.delete('library');
    }

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to update the local photo library.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Updating the local photo library was interrupted.'));
  });
};
