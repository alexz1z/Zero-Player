import * as Crypto from 'expo-crypto';
import Constants from 'expo-constants';
import {mainStorage} from '../storage/StorageService';
import {settingsStorage, watchProgressStorage} from '../storage';
import {
  WatchListKeys,
  watchListStorage,
  type LibraryCollection,
  type WatchListItem,
} from '../storage/WatchListStorage';
import {
  ExtensionKeys,
  type ProviderExtension,
  type ProviderModule,
  type ProviderSource,
} from '../storage/extensionStorage';
import {ProvidersKeys} from '../storage/ProvidersStorage';
import useContentStore from '../zustand/contentStore';
import useContinueWatchingStore, {
  type ContinueWatchingItem,
} from '../zustand/continueWatchingStore';
import {
  MAX_SYNC_HISTORY_ITEMS,
  mergeSyncManifests,
  VEGA_SYNC_SCHEMA_VERSION,
  type SyncedHistory,
  type SyncedLibraryCollection,
  type SyncedWatchListItem,
  type SyncTombstone,
  type VegaSyncManifest,
} from './manifest';

const PROFILE_SESSION_KEY = 'zero-cloud-profile-session-v1';
const PROFILE_REVISION_KEY = 'zero-cloud-profile-revision';
const PROFILE_PROVIDERS_UPDATED_KEY = 'zero-cloud-providers-updated-at';
const TOMBSTONES_KEY = 'vega-sync-tombstones';
const HISTORY_KEY = 'vega-sync-history';
const PROGRESS_CLEARED_KEY = 'vega-sync-progress-cleared-at';
const DEVICE_ID_KEY = 'vega-sync-device-id';

export interface CloudProfileSession {
  username: string;
  profileId: string;
  passwordHash: string;
  lastSyncedAt?: number;
}

interface CloudProvidersSnapshot {
  installed: ProviderExtension[];
  sources: ProviderSource[];
  modules: ProviderModule[];
  disabled?: string[];
  selected?: ProviderExtension;
  updatedAt: number;
}

interface CloudProfileDocument {
  username: string;
  passwordHash: string;
  updatedAt: number;
  manifest: VegaSyncManifest;
  providers?: CloudProvidersSnapshot;
}

function getRepoConfig(): {token: string; repo: string} {
  const extra = (Constants.expoConfig?.extra || {}) as Record<string, any>;
  return {
    token: String(extra.syncRepoToken || '').trim(),
    repo: String(extra.syncRepo || 'alexz1z/Zero-Player-Sync').trim(),
  };
}

export function isCloudProfileConfigured(): boolean {
  const {token, repo} = getRepoConfig();
  return Boolean(token && repo);
}

export function getCloudProfileSession(): CloudProfileSession | null {
  return (
    mainStorage.getObject<CloudProfileSession>(PROFILE_SESSION_KEY) || null
  );
}

function saveCloudProfileSession(session: CloudProfileSession | null): void {
  if (!session) {
    mainStorage.delete(PROFILE_SESSION_KEY);
    return;
  }
  mainStorage.setObject(PROFILE_SESSION_KEY, session);
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function deriveCredentials(username: string, password: string) {
  const normUser = username.trim().toLowerCase();
  const profileId = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `zero-player-profile-v1:${normUser}`,
  );
  const passwordHash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `zero-player-pass-v1:${normUser}:${password}`,
  );
  return {normUser, profileId, passwordHash};
}

function getDeviceId(): string {
  const existing = mainStorage.getString(DEVICE_ID_KEY);
  if (existing) return existing;
  const created = Crypto.randomUUID();
  mainStorage.setString(DEVICE_ID_KEY, created);
  return created;
}

function buildLocalManifestSnapshot(): VegaSyncManifest {
  const revision = (mainStorage.getNumber(PROFILE_REVISION_KEY) || 0) + 1;
  mainStorage.setNumber(PROFILE_REVISION_KEY, revision);

  const watchlist: Record<string, SyncedWatchListItem> = Object.fromEntries(
    watchListStorage
      .getWatchList()
      .map(item => [item.link, {...item, updatedAt: item.updatedAt || 0}]),
  );
  const collections: Record<string, SyncedLibraryCollection> =
    Object.fromEntries(
      watchListStorage.getCollections().map(c => [c.id, c]),
    );

  const history: Record<string, SyncedHistory> = {
    ...(mainStorage.getObject<Record<string, SyncedHistory>>(HISTORY_KEY) || {}),
  };
  for (const item of useContinueWatchingStore.getState().items) {
    const id =
      item.episode.sourceLink || item.episode.id || item.episode.link || item.id;
    const existing = history[id];
    if (!existing || item.updatedAt >= existing.updatedAt) {
      history[id] = {
        id,
        title: item.title,
        poster: item.poster,
        background: item.background,
        provider: item.providerValue,
        link: item.infoUrl,
        duration: item.duration,
        progress: item.position,
        currentTime: item.position,
        isSeries: item.type === 'series',
        lastPlayed: item.updatedAt,
        episodeTitle: item.episodeTitle || item.episode.title,
        seasonTitle: item.seasonTitle,
        episode: item.episode,
        type: item.type,
        updatedAt: item.updatedAt,
      };
    }
  }

  const limitedHistory = Object.fromEntries(
    Object.entries(history)
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SYNC_HISTORY_ITEMS),
  );

  return {
    schemaVersion: VEGA_SYNC_SCHEMA_VERSION,
    deviceId: getDeviceId(),
    revision,
    generatedAt: Date.now(),
    downloads: {},
    history: limitedHistory,
    watchlist,
    collections,
    tombstones:
      mainStorage.getObject<Record<string, SyncTombstone>>(TOMBSTONES_KEY) || {},
    progressClearedAt: mainStorage.getNumber(PROGRESS_CLEARED_KEY) || 0,
  };
}

function buildLocalProvidersSnapshot(): CloudProvidersSnapshot {
  const selected = useContentStore.getState().provider;
  return {
    installed:
      mainStorage.getArray<ProviderExtension>(
        ExtensionKeys.INSTALLED_PROVIDERS,
      ) || [],
    sources:
      mainStorage.getArray<ProviderSource>(ExtensionKeys.PROVIDER_SOURCES) ||
      [],
    modules:
      mainStorage.getArray<ProviderModule>(ExtensionKeys.PROVIDER_MODULES) ||
      [],
    disabled: mainStorage.getArray<string>(ProvidersKeys.DISABLED_PROVIDERS),
    selected: selected?.value ? selected : undefined,
    updatedAt: mainStorage.getNumber(PROFILE_PROVIDERS_UPDATED_KEY) || Date.now(),
  };
}

function applyMergedManifestToLocal(manifest: VegaSyncManifest): void {
  const progressClearedAt = Math.max(
    mainStorage.getNumber(PROGRESS_CLEARED_KEY) || 0,
    manifest.progressClearedAt || 0,
  );
  mainStorage.setNumber(PROGRESS_CLEARED_KEY, progressClearedAt);
  mainStorage.setObject(TOMBSTONES_KEY, manifest.tombstones || {});

  const history = manifest.history || {};
  const limitedHistory = Object.fromEntries(
    Object.entries(history)
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SYNC_HISTORY_ITEMS),
  );
  mainStorage.setObject(HISTORY_KEY, limitedHistory);

  const latestByInfoUrl = new Map<string, SyncedHistory>();
  for (const item of Object.values(limitedHistory)) {
    const position = item.progress ?? item.currentTime ?? 0;
    const duration = item.duration ?? 0;
    if (
      item.episode?.link &&
      duration > 0 &&
      item.updatedAt > progressClearedAt
    ) {
      [item.episode.link, item.episode.sourceLink]
        .filter((k): k is string => Boolean(k))
        .forEach(k => watchProgressStorage.setProgress(k, position, duration));
    }
    if (!item.link || !item.provider || duration === 1) continue;
    const existing = latestByInfoUrl.get(item.link);
    if (!existing || item.updatedAt > existing.updatedAt) {
      latestByInfoUrl.set(item.link, item);
    }
  }

  const currentItems = useContinueWatchingStore.getState().items;
  const itemsById = new Map(currentItems.map(item => [item.id, item]));
  for (const item of latestByInfoUrl.values()) {
    const episode = item.episode || {
      id: item.id,
      title: item.episodeTitle || item.title,
      link: item.id,
      sourceLink: item.id,
    };
    const position = item.progress ?? item.currentTime ?? 0;
    const duration = item.duration ?? 0;
    const nextItem: ContinueWatchingItem = {
      id: item.link,
      title: item.title,
      episodeTitle:
        item.episodeTitle ||
        (episode.title !== item.title ? episode.title : undefined),
      seasonTitle: item.seasonTitle,
      episode,
      type: item.type || (item.isSeries ? 'series' : 'movie'),
      poster: item.poster,
      background: item.background,
      providerValue: item.provider!,
      infoUrl: item.link,
      position,
      duration,
      updatedAt: item.updatedAt,
    };
    const existing = itemsById.get(nextItem.id);
    if (!existing || nextItem.updatedAt >= existing.updatedAt) {
      itemsById.set(nextItem.id, nextItem);
    }
  }

  const mergedCW = [...itemsById.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 30);
  if (JSON.stringify(mergedCW) !== JSON.stringify(currentItems)) {
    useContinueWatchingStore.setState({items: mergedCW});
  }

  const watchItems = Object.values(manifest.watchlist || {}).sort(
    (a, b) => a.updatedAt - b.updatedAt,
  ) as WatchListItem[];
  mainStorage.setArray(WatchListKeys.WATCH_LIST, watchItems);

  const collectionItems = Object.values(manifest.collections || {}).sort(
    (a, b) => a.createdAt - b.createdAt,
  ) as LibraryCollection[];
  watchListStorage.saveCollections(collectionItems);
}

function applyRemoteProviders(remote?: CloudProvidersSnapshot): void {
  if (!remote || !Array.isArray(remote.installed)) return;
  const localInstalled =
    mainStorage.getArray<ProviderExtension>(ExtensionKeys.INSTALLED_PROVIDERS) ||
    [];
  const byValue = new Map<string, ProviderExtension>();
  for (const p of localInstalled) {
    if (p?.value) byValue.set(p.value, p);
  }
  for (const p of remote.installed) {
    if (p?.value && !byValue.has(p.value)) {
      byValue.set(p.value, p);
    }
  }
  const mergedInstalled = Array.from(byValue.values());
  if (mergedInstalled.length !== localInstalled.length) {
    mainStorage.setArray(ExtensionKeys.INSTALLED_PROVIDERS, mergedInstalled);
    useContentStore.getState().setInstalledProviders(mergedInstalled);
  }

  if (Array.isArray(remote.sources) && remote.sources.length > 0) {
    const localSources =
      mainStorage.getArray<ProviderSource>(ExtensionKeys.PROVIDER_SOURCES) ||
      [];
    const srcMap = new Map<string, ProviderSource>();
    for (const s of localSources) if (s?.url) srcMap.set(s.url, s);
    for (const s of remote.sources) if (s?.url && !srcMap.has(s.url)) srcMap.set(s.url, s);
    mainStorage.setArray(
      ExtensionKeys.PROVIDER_SOURCES,
      Array.from(srcMap.values()),
    );
  }

  if (Array.isArray(remote.modules) && remote.modules.length > 0) {
    const localModules =
      mainStorage.getArray<ProviderModule>(ExtensionKeys.PROVIDER_MODULES) ||
      [];
    const modMap = new Map<string, ProviderModule>();
    for (const m of localModules) if (m?.value) modMap.set(m.value, m);
    for (const m of remote.modules) if (m?.value && !modMap.has(m.value)) modMap.set(m.value, m);
    mainStorage.setArray(
      ExtensionKeys.PROVIDER_MODULES,
      Array.from(modMap.values()),
    );
  }

  const currentSelected = useContentStore.getState().provider;
  if (!currentSelected?.value && remote.selected?.value) {
    useContentStore.getState().setProvider(remote.selected);
  }
}

async function fetchRemoteProfileFile(
  profileId: string,
): Promise<{doc: CloudProfileDocument; sha: string} | null> {
  const {token, repo} = getRepoConfig();
  if (!token || !repo) {
    throw new Error('Cloud sync token is not configured in this build');
  }
  const url = `https://api.github.com/repos/${repo}/contents/profiles/${profileId}.json?t=${Date.now()}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Cloud sync fetch failed (${res.status})`);
  }
  const payload = await res.json();
  if (!payload?.content || !payload?.sha) {
    return null;
  }
  const decoded = base64ToUtf8(String(payload.content));
  const doc = JSON.parse(decoded) as CloudProfileDocument;
  return {doc, sha: String(payload.sha)};
}

async function writeRemoteProfileFile(
  profileId: string,
  doc: CloudProfileDocument,
  sha?: string,
): Promise<void> {
  const {token, repo} = getRepoConfig();
  if (!token || !repo) {
    throw new Error('Cloud sync token is not configured in this build');
  }
  const url = `https://api.github.com/repos/${repo}/contents/profiles/${profileId}.json`;
  const body: Record<string, unknown> = {
    message: `Sync profile ${doc.username}`,
    content: utf8ToBase64(JSON.stringify(doc, null, 2)),
  };
  if (sha) {
    body.sha = sha;
  }
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Cloud sync save failed (${res.status})`);
  }
}

export async function createCloudProfile(
  username: string,
  password: string,
): Promise<CloudProfileSession> {
  if (username.trim().length < 3) {
    throw new Error('Username must be at least 3 characters');
  }
  if (password.length < 4) {
    throw new Error('Password must be at least 4 characters');
  }
  const {normUser, profileId, passwordHash} = await deriveCredentials(
    username,
    password,
  );
  const existing = await fetchRemoteProfileFile(profileId);
  if (existing) {
    throw new Error('Username already exists. Tap Login instead.');
  }
  const now = Date.now();
  const doc: CloudProfileDocument = {
    username: normUser,
    passwordHash,
    updatedAt: now,
    manifest: buildLocalManifestSnapshot(),
    providers: buildLocalProvidersSnapshot(),
  };
  await writeRemoteProfileFile(profileId, doc);
  const session: CloudProfileSession = {
    username: normUser,
    profileId,
    passwordHash,
    lastSyncedAt: now,
  };
  saveCloudProfileSession(session);
  settingsStorage.setSyncEnabled(true);
  return session;
}

export async function loginCloudProfile(
  username: string,
  password: string,
): Promise<CloudProfileSession> {
  if (!username.trim() || !password) {
    throw new Error('Enter both username and password');
  }
  const {normUser, profileId, passwordHash} = await deriveCredentials(
    username,
    password,
  );
  const existing = await fetchRemoteProfileFile(profileId);
  if (!existing) {
    throw new Error('Profile not found. Tap Create Profile first.');
  }
  if (existing.doc.passwordHash !== passwordHash) {
    throw new Error('Incorrect password');
  }
  const localManifest = buildLocalManifestSnapshot();
  const mergedState = mergeSyncManifests([existing.doc.manifest, localManifest]);
  const mergedManifest: VegaSyncManifest = {
    schemaVersion: VEGA_SYNC_SCHEMA_VERSION,
    deviceId: getDeviceId(),
    revision: localManifest.revision,
    generatedAt: Date.now(),
    downloads: mergedState.downloads,
    history: mergedState.history,
    watchlist: mergedState.watchlist,
    collections: mergedState.collections,
    tombstones: mergedState.tombstones,
    progressClearedAt: mergedState.progressClearedAt,
  };
  applyMergedManifestToLocal(mergedManifest);
  applyRemoteProviders(existing.doc.providers);

  const now = Date.now();
  const session: CloudProfileSession = {
    username: normUser,
    profileId,
    passwordHash,
    lastSyncedAt: now,
  };
  saveCloudProfileSession(session);
  settingsStorage.setSyncEnabled(true);
  return session;
}

export function logoutCloudProfile(): void {
  saveCloudProfileSession(null);
}

let activeCloudOp: Promise<void> | null = null;
let pushDebounceTimer: ReturnType<typeof setTimeout> | null = null;

export function pullCloudProfile(): Promise<void> {
  const session = getCloudProfileSession();
  if (!session || !isCloudProfileConfigured()) {
    return Promise.resolve();
  }
  if (activeCloudOp) {
    return activeCloudOp;
  }
  activeCloudOp = (async () => {
    try {
      const existing = await fetchRemoteProfileFile(session.profileId);
      if (!existing || existing.doc.passwordHash !== session.passwordHash) {
        return;
      }
      const localManifest = buildLocalManifestSnapshot();
      const mergedState = mergeSyncManifests([
        existing.doc.manifest,
        localManifest,
      ]);
      const mergedManifest: VegaSyncManifest = {
        schemaVersion: VEGA_SYNC_SCHEMA_VERSION,
        deviceId: getDeviceId(),
        revision: localManifest.revision,
        generatedAt: Date.now(),
        downloads: mergedState.downloads,
        history: mergedState.history,
        watchlist: mergedState.watchlist,
        collections: mergedState.collections,
        tombstones: mergedState.tombstones,
        progressClearedAt: mergedState.progressClearedAt,
      };
      applyMergedManifestToLocal(mergedManifest);
      applyRemoteProviders(existing.doc.providers);
      saveCloudProfileSession({...session, lastSyncedAt: Date.now()});
    } catch (err) {
      console.warn('[CloudProfile] Pull failed:', err);
    }
  })().finally(() => {
    activeCloudOp = null;
  });
  return activeCloudOp;
}

export function pushCloudProfile(): Promise<void> {
  const session = getCloudProfileSession();
  if (!session || !isCloudProfileConfigured()) {
    return Promise.resolve();
  }
  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
    pushDebounceTimer = null;
  }
  if (activeCloudOp) {
    return activeCloudOp;
  }
  activeCloudOp = (async () => {
    try {
      const existing = await fetchRemoteProfileFile(session.profileId);
      if (existing && existing.doc.passwordHash !== session.passwordHash) {
        return;
      }
      const localManifest = buildLocalManifestSnapshot();
      const manifests = existing?.doc?.manifest
        ? [existing.doc.manifest, localManifest]
        : [localManifest];
      const mergedState = mergeSyncManifests(manifests);
      const mergedManifest: VegaSyncManifest = {
        schemaVersion: VEGA_SYNC_SCHEMA_VERSION,
        deviceId: getDeviceId(),
        revision: localManifest.revision,
        generatedAt: Date.now(),
        downloads: mergedState.downloads,
        history: mergedState.history,
        watchlist: mergedState.watchlist,
        collections: mergedState.collections,
        tombstones: mergedState.tombstones,
        progressClearedAt: mergedState.progressClearedAt,
      };
      applyMergedManifestToLocal(mergedManifest);
      if (existing?.doc?.providers) {
        applyRemoteProviders(existing.doc.providers);
      }
      const now = Date.now();
      const nextDoc: CloudProfileDocument = {
        username: session.username,
        passwordHash: session.passwordHash,
        updatedAt: now,
        manifest: mergedManifest,
        providers: buildLocalProvidersSnapshot(),
      };
      await writeRemoteProfileFile(
        session.profileId,
        nextDoc,
        existing?.sha,
      );
      saveCloudProfileSession({...session, lastSyncedAt: now});
    } catch (err) {
      console.warn('[CloudProfile] Push failed:', err);
    }
  })().finally(() => {
    activeCloudOp = null;
  });
  return activeCloudOp;
}

export function scheduleCloudProfilePush(): void {
  const session = getCloudProfileSession();
  if (!session || !isCloudProfileConfigured()) {
    return;
  }
  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
  }
  pushDebounceTimer = setTimeout(() => {
    pushDebounceTimer = null;
    void pushCloudProfile();
  }, 2000);
}
