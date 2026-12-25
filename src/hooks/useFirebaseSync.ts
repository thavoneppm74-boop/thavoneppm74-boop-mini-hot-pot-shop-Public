import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type { BankCode, PosStatePayload } from '../types/pos';
import { summarizeReceipts } from '../utils/billing';
import {
  compressImageDataUrlToLimit,
  quickDataUrlSignature,
} from '../utils/imageCompress';

export interface CloudSnapshotSummary {
  shopName: string;
  menuCount: number;
  receiptCount: number;
  debtCount: number;
  voiceCommandCount?: number;
  mediaCount?: number;
  totalSalesLak: number;
  cashSalesLak?: number;
  transferSalesLak?: number;
  unpaidDebtLak: number;
}

interface VoiceCommandApiEntry {
  id: string;
  trigger: string;
  replyLao: string;
  source: 'owner' | 'learned';
  hits: number;
  createdAt?: string;
  lastUsedAt?: string;
}

function sanitizeDocId(raw: string, fallback: string): string {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || fallback;
}

function clampStr(val: string | undefined, max: number, fallback = ''): string {
  const s = (val ?? fallback).trim();
  return s.length > max ? s.slice(0, max) : s;
}

function isCustomRasterDataUrl(url: string | undefined): url is string {
  return Boolean(
    url &&
      url.startsWith('data:image/') &&
      !url.startsWith('data:image/svg+xml')
  );
}

function buildStateSyncSignature(posState: PosStatePayload): string {
  const receiptTotal = posState.receipts.reduce((s, r) => s + r.totalAmount, 0);
  const openTablesTotal = posState.tables.reduce(
    (s, t) => s + t.items.reduce((a, i) => a + i.unitPrice * i.quantity, 0),
    0
  );
  const menuSig = posState.menu
    .map((m) => {
      const imgSig = !m.imageUrl
        ? ''
        : m.imageUrl.startsWith('data:image/')
          ? quickDataUrlSignature(m.imageUrl)
          : m.imageUrl;
      return `${m.id}|${m.name}|${m.price}|${m.category}|${(m.aliases || []).join(',')}|${imgSig}`;
    })
    .join(';');
  const catSig = posState.categories.map((c) => `${c.id}|${c.label}`).join(';');
  const tableSig = posState.tables.map((t) => `${t.tableId}|${t.label}`).join(';');
  const qrSig = (posState.settings.qrProfiles || [])
    .map((q) => {
      const imgSig = isCustomRasterDataUrl(q.qrImageDataUrl)
        ? quickDataUrlSignature(q.qrImageDataUrl)
        : '';
      return `${q.bank}|${q.accountName}|${q.accountNumber}|${imgSig}`;
    })
    .join(';');
  const logoSig = isCustomRasterDataUrl(posState.settings.shopLogoDataUrl)
    ? quickDataUrlSignature(posState.settings.shopLogoDataUrl)
    : '';
  const debtSig = (posState.debts || [])
    .map((d) => `${d.id}|${d.status}|${d.paymentMethod || ''}|${d.paidAt || ''}|${d.totalAmount}`)
    .sort()
    .join(';');
  return JSON.stringify({
    shopName: posState.settings.shopName,
    assistantName: posState.settings.assistantName,
    assistantVoice: posState.settings.assistantVoice,
    assistantReplyLanguage: posState.settings.assistantReplyLanguage,
    menuDisplayLanguage: posState.settings.menuDisplayLanguage,
    billDisplayLanguage: posState.settings.billDisplayLanguage,
    voiceSpeakReply: Boolean(posState.settings.voiceSpeakReply),
    voiceAssistantEnabled: Boolean(posState.settings.voiceAssistantEnabled),
    autoQuotaSaver: Boolean(posState.settings.autoQuotaSaver),
    defaultDiscountValue: Number(posState.settings.defaultDiscountValue) || 0,
    webhookSecret: posState.settings.webhookSecret || '',
    logoSig,
    qrSig,
    menuSig,
    catSig,
    tableSig,
    recLen: posState.receipts.length,
    receiptTotal,
    openTablesTotal,
    debtSig,
    isPermanent: Boolean(posState.license.isPermanent),
  });
}

function getUploadedMediaCacheKey(ownerId: string): string {
  return `mhp_cloud_media_sigs_v1_${ownerId}`;
}

function loadUploadedMediaCache(ownerId: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(getUploadedMediaCacheKey(ownerId));
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, string>;
      }
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function saveUploadedMediaCache(ownerId: string, cache: Record<string, string>): void {
  try {
    window.localStorage.setItem(getUploadedMediaCacheKey(ownerId), JSON.stringify(cache));
  } catch {
    // ignore storage errors
  }
}

async function fetchLocalVoiceCommands(): Promise<VoiceCommandApiEntry[]> {
  try {
    const res = await fetch('/api/voice/memory');
    if (!res.ok) return [];
    const data = (await res.json()) as { commandEntries?: VoiceCommandApiEntry[] };
    return Array.isArray(data.commandEntries) ? data.commandEntries : [];
  } catch {
    return [];
  }
}

type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;

async function commitOpsInChunks(ops: BatchOp[], chunkSize = 200): Promise<void> {
  for (let i = 0; i < ops.length; i += chunkSize) {
    const slice = ops.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const apply of slice) {
      apply(batch);
    }
    await batch.commit();
  }
}

export function useFirebaseSync(
  posState: PosStatePayload | null,
  onCloudRestored?: (nextState: PosStatePayload) => void
) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cloudSummary, setCloudSummary] = useState<CloudSnapshotSummary | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [rulesWarning, setRulesWarning] = useState<string | null>(null);
  const [restoredForUid, setRestoredForUid] = useState<string | null>(null);
  const [restoreRetryTick, setRestoreRetryTick] = useState(0);
  const [syncRetryTick, setSyncRetryTick] = useState(0);

  const lastSignatureRef = useRef<string>('');
  const syncTimerRef = useRef<number | null>(null);
  const restoreRetryTimerRef = useRef<number | null>(null);
  const inFlightSyncRef = useRef(false);
  const pendingSyncRef = useRef<PosStatePayload | null>(null);
  const lastLocalWriteAtRef = useRef<number>(0);
  const lastSnapshotMillisRef = useRef<number>(0);
  const latestPosStateRef = useRef<PosStatePayload | null>(posState);
  latestPosStateRef.current = posState;
  const onCloudRestoredRef = useRef(onCloudRestored);
  onCloudRestoredRef.current = onCloudRestored;
  const hasPosState = Boolean(posState);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setSyncError(null);
    });
    return unsubscribe;
  }, []);

  const fetchCloudSummary = useCallback(async (uid: string) => {
    const ownerId = sanitizeDocId(uid, 'owner');
    const snapPath = `shops/${ownerId}/snapshots/latest`;
    try {
      const snap = await getDoc(doc(db, 'shops', ownerId, 'snapshots', 'latest'));
      if (snap.exists()) {
        const d = snap.data() as CloudSnapshotSummary;
        setCloudSummary({
          shopName: d.shopName,
          menuCount: d.menuCount,
          receiptCount: d.receiptCount,
          debtCount: d.debtCount,
          voiceCommandCount: typeof d.voiceCommandCount === 'number' ? d.voiceCommandCount : undefined,
          mediaCount: typeof d.mediaCount === 'number' ? d.mediaCount : undefined,
          totalSalesLak: d.totalSalesLak,
          unpaidDebtLak: d.unpaidDebtLak,
        });
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.GET, snapPath);
      } catch (wrapped) {
        setSyncError(wrapped instanceof Error ? wrapped.message : String(wrapped));
      }
    }
  }, []);

  useEffect(() => {
    if (authReady && user?.uid && user.emailVerified) {
      void fetchCloudSummary(user.uid);
    } else if (authReady && !user) {
      setCloudSummary(null);
      setRestoredForUid(null);
    }
  }, [authReady, user, fetchCloudSummary]);

  const pullAndRestoreFromCloud = useCallback(
    async (
      uid: string,
      options?: { preferCloudMenu?: boolean }
    ): Promise<{ ok: boolean; restored?: boolean; error?: string }> => {
      const ownerId = sanitizeDocId(uid, 'owner');
      const preferCloudMenu = Boolean(options?.preferCloudMenu);
      setRestoring(true);
      try {
        // Core collections (must succeed before marking restored so auto-sync never overwrites Cloud)
        const [shopSnap, catSnap, menuSnap, recSnap, debtSnap] = await Promise.all([
          getDoc(doc(db, 'shops', ownerId)),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'categories'),
              where('ownerId', '==', ownerId),
              limit(80)
            )
          ),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'menu'),
              where('ownerId', '==', ownerId),
              limit(200)
            )
          ),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'receipts'),
              where('ownerId', '==', ownerId),
              limit(400)
            )
          ),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'debts'),
              where('ownerId', '==', ownerId),
              limit(400)
            )
          ),
        ]);

        // Extended collections (best-effort so older deployed rules never block core restore)
        const [tablesSnap, qrSnap, mediaSnap, voiceSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'tables'),
              where('ownerId', '==', ownerId),
              limit(80)
            )
          ).catch(() => null),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'qrProfiles'),
              where('ownerId', '==', ownerId),
              limit(16)
            )
          ).catch(() => null),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'media'),
              where('ownerId', '==', ownerId),
              limit(200)
            )
          ).catch(() => null),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'voiceCommands'),
              where('ownerId', '==', ownerId),
              limit(150)
            )
          ).catch(() => null),
        ]);

        const shopData = shopSnap.exists()
          ? (shopSnap.data() as Record<string, unknown>)
          : undefined;

        const cloudSettings = shopData
          ? {
              shopName: typeof shopData.shopName === 'string' ? shopData.shopName : undefined,
              assistantName:
                typeof shopData.assistantName === 'string' ? shopData.assistantName : undefined,
              assistantVoice:
                typeof shopData.assistantVoice === 'string' ? shopData.assistantVoice : undefined,
              assistantReplyLanguage:
                typeof shopData.assistantReplyLanguage === 'string'
                  ? shopData.assistantReplyLanguage
                  : undefined,
              menuDisplayLanguage:
                typeof shopData.menuDisplayLanguage === 'string'
                  ? shopData.menuDisplayLanguage
                  : undefined,
              billDisplayLanguage:
                typeof shopData.billDisplayLanguage === 'string'
                  ? shopData.billDisplayLanguage
                  : undefined,
              voiceSpeakReply:
                typeof shopData.voiceSpeakReply === 'boolean'
                  ? shopData.voiceSpeakReply
                  : undefined,
              voiceAssistantEnabled:
                typeof shopData.voiceAssistantEnabled === 'boolean'
                  ? shopData.voiceAssistantEnabled
                  : undefined,
              autoQuotaSaver:
                typeof shopData.autoQuotaSaver === 'boolean'
                  ? shopData.autoQuotaSaver
                  : undefined,
              defaultDiscountValue:
                typeof shopData.defaultDiscountValue === 'number'
                  ? shopData.defaultDiscountValue
                  : undefined,
              menuCustomized:
                typeof shopData.menuCustomized === 'boolean'
                  ? shopData.menuCustomized
                  : undefined,
              webhookSecret:
                typeof shopData.webhookSecret === 'string' ? shopData.webhookSecret : undefined,
            }
          : undefined;

        const cloudCategories = catSnap.docs
          .map((d) => {
            const data = d.data() as { label?: string };
            return { id: d.id, label: (data.label || '').trim() };
          })
          .filter((c) => Boolean(c.label));

        const cloudMenu = menuSnap.docs
          .map((d) => {
            const data = d.data() as {
              name?: string;
              category?: string;
              price?: number;
              aliases?: string[];
              imageUrl?: string;
            };
            return {
              id: d.id,
              name: (data.name || '').trim(),
              category: (data.category || 'custom').trim(),
              price: Math.max(0, Number(data.price) || 0),
              aliases: Array.isArray(data.aliases) ? data.aliases : [],
              imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : undefined,
            };
          })
          .filter((m) => Boolean(m.name));

        const cloudTables = tablesSnap
          ? tablesSnap.docs
              .map((d) => {
                const data = d.data() as { label?: string };
                return { tableId: d.id, label: (data.label || '').trim() };
              })
              .filter((t) => Boolean(t.label))
          : [];

        const cloudQrProfiles = qrSnap
          ? qrSnap.docs
              .map((d) => {
                const data = d.data() as {
                  bank?: BankCode;
                  accountName?: string;
                  accountNumber?: string;
                };
                return {
                  bank: (data.bank || d.id) as BankCode,
                  accountName: typeof data.accountName === 'string' ? data.accountName : '',
                  accountNumber: typeof data.accountNumber === 'string' ? data.accountNumber : '',
                };
              })
              .filter((p) => ['BCEL', 'LDB', 'JDB', 'OTHER'].includes(p.bank))
          : [];

        const cloudMedia = mediaSnap
          ? mediaSnap.docs
              .map((d) => {
                const data = d.data() as {
                  kind?: 'menu_image' | 'shop_logo' | 'qr_image';
                  targetId?: string;
                  dataUrl?: string;
                };
                return {
                  kind: data.kind as 'menu_image' | 'shop_logo' | 'qr_image',
                  targetId: typeof data.targetId === 'string' ? data.targetId : '',
                  dataUrl: typeof data.dataUrl === 'string' ? data.dataUrl : '',
                };
              })
              .filter(
                (m) =>
                  (m.kind === 'menu_image' ||
                    m.kind === 'shop_logo' ||
                    m.kind === 'qr_image') &&
                  Boolean(m.targetId) &&
                  m.dataUrl.startsWith('data:image/')
              )
          : [];

        const cloudVoiceCommands = voiceSnap
          ? voiceSnap.docs
              .map((d) => {
                const data = d.data() as {
                  trigger?: string;
                  replyLao?: string;
                  source?: 'owner' | 'learned';
                  hits?: number;
                  createdAtIso?: string;
                  lastUsedAtIso?: string;
                };
                return {
                  id: d.id,
                  trigger: (data.trigger || '').trim(),
                  replyLao: (data.replyLao || '').trim(),
                  source: (data.source === 'owner' ? 'owner' : 'learned') as 'owner' | 'learned',
                  hits: Math.max(0, Number(data.hits) || 0),
                  createdAtIso: typeof data.createdAtIso === 'string' ? data.createdAtIso : undefined,
                  lastUsedAtIso: typeof data.lastUsedAtIso === 'string' ? data.lastUsedAtIso : undefined,
                };
              })
              .filter((v) => Boolean(v.trigger) && Boolean(v.replyLao))
          : [];

        const cloudReceipts = recSnap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        }));
        const cloudDebts = debtSnap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        }));

        let localLicensePref: string | null = null;
        try {
          localLicensePref = window.localStorage.getItem('mhp_license_permanent');
        } catch {
          localLicensePref = null;
        }
        const shouldRestorePermanent =
          shopData?.licensePermanent === true && localLicensePref !== '0';

        const hasAnything =
          cloudCategories.length > 0 ||
          cloudMenu.length > 0 ||
          cloudReceipts.length > 0 ||
          cloudDebts.length > 0 ||
          cloudTables.length > 0 ||
          cloudQrProfiles.length > 0 ||
          cloudMedia.length > 0 ||
          cloudVoiceCommands.length > 0 ||
          Boolean(cloudSettings) ||
          shouldRestorePermanent;

        if (hasAnything) {
          const res = await fetch('/api/sync/restore-cloud', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              categories: cloudCategories,
              menu: cloudMenu,
              receipts: cloudReceipts,
              debts: cloudDebts,
              tables: cloudTables,
              qrProfiles: cloudQrProfiles,
              media: cloudMedia,
              voiceCommands: cloudVoiceCommands,
              settings: cloudSettings,
              licensePermanent: shouldRestorePermanent ? true : undefined,
              preferCloudMenu,
            }),
          });
          if (!res.ok) {
            throw new Error(`Cloud restore failed (HTTP ${res.status})`);
          }
          const payload = (await res.json()) as {
            restored?: boolean;
            voiceMemoryRestored?: boolean;
            state?: PosStatePayload;
          };
          if (payload.state) {
            lastSignatureRef.current = buildStateSyncSignature(payload.state);
          }
          if (payload.restored && payload.state) {
            onCloudRestoredRef.current?.(payload.state);
          }
          if (payload.voiceMemoryRestored) {
            window.dispatchEvent(new Event('mhp:voice-memory-restored'));
          }
          return { ok: true, restored: Boolean(payload.restored) };
        }
        return { ok: true, restored: false };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: msg };
      } finally {
        setRestoring(false);
      }
    },
    []
  );

  // Restore saved cloud data once per sign-in BEFORE any auto-sync pushes local state upward.
  useEffect(() => {
    if (!authReady || !user?.uid || !user.emailVerified || !hasPosState) return;
    if (restoredForUid === user.uid) return;
    let cancelled = false;

    (async () => {
      const res = await pullAndRestoreFromCloud(user.uid, { preferCloudMenu: false });
      if (cancelled) return;
      if (res.ok) {
        setSyncError(null);
        setRestoredForUid(user.uid);
      } else {
        const msg = res.error || 'unknown error';
        console.warn('Cloud restore failed (auto-sync paused to protect cloud data):', msg);
        setSyncError(`ກູ້ຄືນຂໍ້ມູນຈາກ Cloud ບໍ່ສຳເລັດ — ກຳລັງລອງໃໝ່ອັດຕະໂນມັດ (${msg})`);
        if (restoreRetryTimerRef.current) window.clearTimeout(restoreRetryTimerRef.current);
        restoreRetryTimerRef.current = window.setTimeout(() => {
          if (!cancelled) setRestoreRetryTick((n) => n + 1);
        }, 15000);
      }
    })();

    return () => {
      cancelled = true;
      if (restoreRetryTimerRef.current) window.clearTimeout(restoreRetryTimerRef.current);
    };
  }, [authReady, user, hasPosState, restoredForUid, restoreRetryTick, pullAndRestoreFromCloud]);

  // Retry failed cloud restore or auto-sync immediately when internet returns
  useEffect(() => {
    const handleOnline = () => {
      if (user?.uid && user.emailVerified && restoredForUid !== user.uid) {
        setRestoreRetryTick((n) => n + 1);
      } else {
        setSyncRetryTick((n) => n + 1);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user, restoredForUid]);

  const signInGoogle = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setSyncError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSyncError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const signOutGoogle = useCallback(async () => {
    await signOut(auth);
    setCloudSummary(null);
    setLastSyncedAt(null);
    lastSignatureRef.current = '';
  }, []);

  const syncVoiceCommandsOnly = useCallback(
    async (ownerId: string): Promise<{ ok: boolean; count: number; unsupported?: boolean }> => {
      const entries = await fetchLocalVoiceCommands();
      try {
        const snap = await getDocs(
          query(
            collection(db, 'shops', ownerId, 'voiceCommands'),
            where('ownerId', '==', ownerId),
            limit(150)
          )
        );
        const existingIds = new Set<string>();
        snap.forEach((d) => existingIds.add(d.id));

        const ops: BatchOp[] = [];
        const currentIds = new Set<string>();
        for (const entry of entries.slice(0, 100)) {
          const cmdId = sanitizeDocId(entry.id, 'cmd');
          const cleanTrigger = clampStr(entry.trigger, 200);
          const cleanReply = clampStr(entry.replyLao, 600);
          if (!cleanTrigger || !cleanReply) continue;
          currentIds.add(cmdId);
          ops.push((batch) => {
            batch.set(
              doc(db, 'shops', ownerId, 'voiceCommands', cmdId),
              {
                ownerId,
                trigger: cleanTrigger,
                replyLao: cleanReply,
                source: entry.source === 'owner' ? 'owner' : 'learned',
                hits: Math.max(0, Math.min(1000000, Number(entry.hits) || 0)),
                ...(entry.createdAt ? { createdAtIso: clampStr(entry.createdAt, 64) } : {}),
                ...(entry.lastUsedAt ? { lastUsedAtIso: clampStr(entry.lastUsedAt, 64) } : {}),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          });
        }
        if (ops.length > 0) {
          await commitOpsInChunks(ops, 150);
        }
        for (const oldId of existingIds) {
          if (!currentIds.has(oldId)) {
            await deleteDoc(doc(db, 'shops', ownerId, 'voiceCommands', oldId)).catch(() => {});
          }
        }
        return { ok: true, count: currentIds.size };
      } catch (err) {
        const msg = String(err instanceof Error ? err.message : err).toLowerCase();
        const unsupported = msg.includes('permission') || msg.includes('missing or insufficient');
        return { ok: false, count: entries.length, unsupported };
      }
    },
    []
  );

  const syncMediaAssets = useCallback(
    async (
      ownerId: string,
      stateToSync: PosStatePayload
    ): Promise<{ ok: boolean; count: number; unsupported?: boolean }> => {
      const cache = loadUploadedMediaCache(ownerId);
      const nextCache: Record<string, string> = {};
      const desiredAssets: Array<{
        id: string;
        kind: 'menu_image' | 'shop_logo' | 'qr_image';
        targetId: string;
        rawDataUrl: string;
      }> = [];

      if (isCustomRasterDataUrl(stateToSync.settings.shopLogoDataUrl)) {
        desiredAssets.push({
          id: 'shop_logo',
          kind: 'shop_logo',
          targetId: 'shop_logo',
          rawDataUrl: stateToSync.settings.shopLogoDataUrl,
        });
      }

      for (const qr of stateToSync.settings.qrProfiles || []) {
        if (isCustomRasterDataUrl(qr.qrImageDataUrl)) {
          const bankId = sanitizeDocId(qr.bank, 'OTHER');
          desiredAssets.push({
            id: `qr_${bankId}`,
            kind: 'qr_image',
            targetId: qr.bank,
            rawDataUrl: qr.qrImageDataUrl,
          });
        }
      }

      for (const item of stateToSync.menu.slice(0, 120)) {
        if (isCustomRasterDataUrl(item.imageUrl)) {
          const menuId = sanitizeDocId(item.id, 'item');
          desiredAssets.push({
            id: `menu_${menuId}`,
            kind: 'menu_image',
            targetId: item.id,
            rawDataUrl: item.imageUrl,
          });
        }
      }

      try {
        const existingMediaSnap = await getDocs(
          query(
            collection(db, 'shops', ownerId, 'media'),
            where('ownerId', '==', ownerId),
            limit(200)
          )
        );
        const existingIds = new Set<string>();
        existingMediaSnap.forEach((d) => existingIds.add(d.id));

        const desiredIds = new Set(desiredAssets.map((a) => a.id));
        const ops: BatchOp[] = [];

        for (const asset of desiredAssets) {
          const sig = quickDataUrlSignature(asset.rawDataUrl);
          nextCache[asset.id] = sig;
          // Skip re-compressing/re-uploading unchanged media already present in Cloud
          if (cache[asset.id] === sig && existingIds.has(asset.id)) {
            continue;
          }
          const compressed = await compressImageDataUrlToLimit(
            asset.rawDataUrl,
            90000,
            asset.kind === 'qr_image' ? 320 : 280
          );
          if (!compressed) continue;
          ops.push((batch) => {
            batch.set(
              doc(db, 'shops', ownerId, 'media', asset.id),
              {
                ownerId,
                kind: asset.kind,
                targetId: clampStr(asset.targetId, 120, asset.id),
                dataUrl: compressed,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          });
        }

        if (ops.length > 0) {
          // Small chunk size because each image doc can be up to ~90 KB
          await commitOpsInChunks(ops, 25);
        }

        for (const oldId of existingIds) {
          if (!desiredIds.has(oldId)) {
            await deleteDoc(doc(db, 'shops', ownerId, 'media', oldId)).catch(() => {});
          }
        }
        saveUploadedMediaCache(ownerId, nextCache);
        return { ok: true, count: desiredAssets.length };
      } catch (err) {
        const msg = String(err instanceof Error ? err.message : err).toLowerCase();
        const unsupported = msg.includes('permission') || msg.includes('missing or insufficient');
        return { ok: false, count: desiredAssets.length, unsupported };
      }
    },
    []
  );

  const syncNow = useCallback(
    async (stateToSync: PosStatePayload): Promise<{ ok: boolean; error?: string }> => {
      const uid = auth.currentUser?.uid;
      if (!uid || !auth.currentUser?.emailVerified) {
        return { ok: false, error: 'ກະລຸນາເຂົ້າສູ່ລະບົບບັນຊີ Google ກ່ອນ' };
      }

      const ownerId = sanitizeDocId(uid, 'owner');
      const rootPath = `shops/${ownerId}`;
      setSyncing(true);
      setSyncError(null);

      try {
        // Ensure shop root exists first so all subcollection create rules (`shopExistsAfter`) pass
        const existingReceiptIds = new Set<string>();
        const existingDebtStatus = new Map<string, string>();
        const existingMenuIds = new Set<string>();
        const existingCatIds = new Set<string>();

        const [catSnap, menuSnap, recSnap, debtSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'categories'),
              where('ownerId', '==', ownerId),
              limit(80)
            )
          ),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'menu'),
              where('ownerId', '==', ownerId),
              limit(200)
            )
          ),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'receipts'),
              where('ownerId', '==', ownerId),
              limit(400)
            )
          ),
          getDocs(
            query(
              collection(db, 'shops', ownerId, 'debts'),
              where('ownerId', '==', ownerId),
              limit(400)
            )
          ),
        ]);

        catSnap.forEach((d) => existingCatIds.add(d.id));
        menuSnap.forEach((d) => existingMenuIds.add(d.id));
        recSnap.forEach((d) => existingReceiptIds.add(d.id));
        debtSnap.forEach((d) => {
          const data = d.data() as { status?: string };
          existingDebtStatus.set(d.id, data.status || 'unpaid');
        });

        const commitCore = async (legacyMode: boolean): Promise<CloudSnapshotSummary> => {
          const ops: BatchOp[] = [];

          ops.push((batch) => {
            batch.set(
              doc(db, 'shops', ownerId),
              {
                ownerId,
                shopName: clampStr(stateToSync.settings.shopName, 120, 'Mini Hot Pot Shop'),
                assistantName: clampStr(stateToSync.settings.assistantName, 60, 'ເຄົາເຕີ້'),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          });

          const receiptSummary = summarizeReceipts(stateToSync.receipts);
          const totalSalesLak = receiptSummary.paidRevenue;
          const unpaidDebtLak = (stateToSync.debts || [])
            .filter((d) => d.status === 'unpaid')
            .reduce((s, d) => s + d.totalAmount, 0);

          const summaryPayload: CloudSnapshotSummary = {
            shopName: clampStr(stateToSync.settings.shopName, 120, 'Mini Hot Pot Shop'),
            menuCount: stateToSync.menu.length,
            receiptCount: stateToSync.receipts.length,
            debtCount: (stateToSync.debts || []).length,
            totalSalesLak,
            ...(legacyMode
              ? {}
              : {
                  cashSalesLak: receiptSummary.cash,
                  transferSalesLak: receiptSummary.transfer,
                }),
            unpaidDebtLak,
          };

          ops.push((batch) => {
            batch.set(
              doc(db, 'shops', ownerId, 'snapshots', 'latest'),
              {
                ownerId,
                ...summaryPayload,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          });

          for (const cat of stateToSync.categories.slice(0, 40)) {
            const catId = sanitizeDocId(cat.id, 'cat');
            ops.push((batch) => {
              batch.set(
                doc(db, 'shops', ownerId, 'categories', catId),
                {
                  ownerId,
                  label: clampStr(cat.label, 80, 'ໝວດໝູ່'),
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
            });
          }

          for (const item of stateToSync.menu.slice(0, 120)) {
            const menuId = sanitizeDocId(item.id, 'item');
            const safeAliases = (item.aliases || [])
              .slice(0, 15)
              .map((a) => clampStr(a, 80))
              .filter(Boolean);
            const safeImageUrl =
              item.imageUrl &&
              !item.imageUrl.startsWith('data:') &&
              item.imageUrl.length <= 2000
                ? item.imageUrl
                : undefined;
            ops.push((batch) => {
              batch.set(
                doc(db, 'shops', ownerId, 'menu', menuId),
                {
                  ownerId,
                  name: clampStr(item.name, 120, 'ເມນູ'),
                  category: clampStr(item.category, 64, 'custom'),
                  price: Math.max(0, Math.min(100000000, Number(item.price) || 0)),
                  aliases: safeAliases,
                  ...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
            });
          }

          for (const tbl of stateToSync.tables.slice(0, 60)) {
            const tableId = sanitizeDocId(tbl.tableId, 'T1');
            const itemCount = tbl.items.reduce((s, it) => s + it.quantity, 0);
            const totalAmount = tbl.items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
            ops.push((batch) => {
              batch.set(
                doc(db, 'shops', ownerId, 'tables', tableId),
                {
                  ownerId,
                  label: clampStr(tbl.label, 60, tableId),
                  itemCount,
                  totalAmount,
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
            });
          }

          const unsyncedReceipts = stateToSync.receipts.filter(
            (rec) => !existingReceiptIds.has(sanitizeDocId(rec.id, 'rec'))
          );
          for (const rec of unsyncedReceipts.slice(0, 120)) {
            const recId = sanitizeDocId(rec.id, 'rec');
            const baseSummary = rec.items.map((it) => `${it.name} x${it.quantity}`).join(', ');
            const splitNote =
              rec.paymentMethod === 'SPLIT'
                ? ` [ແຍກຈ່າຍ: ສົດ ${(rec.cashAmount || 0).toLocaleString()} · ໂອນ ${(rec.transferAmount || 0).toLocaleString()} · ຕິດໜີ້ ${(rec.debtAmount || 0).toLocaleString()}]`
                : '';
            const itemSummary = clampStr(
              legacyMode ? `${baseSummary}${splitNote}` : baseSummary,
              1000
            );
            const safeMethod = legacyMode
              ? rec.paymentMethod === 'TRANSFER' ||
                (rec.paymentMethod === 'SPLIT' &&
                  (rec.transferAmount || 0) > (rec.cashAmount || 0))
                ? 'TRANSFER'
                : 'CASH'
              : rec.paymentMethod === 'TRANSFER'
                ? 'TRANSFER'
                : rec.paymentMethod === 'SPLIT'
                  ? 'SPLIT'
                  : 'CASH';
            ops.push((batch) => {
              batch.set(doc(db, 'shops', ownerId, 'receipts', recId), {
                ownerId,
                receiptNumber: clampStr(rec.receiptNumber, 64, recId),
                tableId: clampStr(rec.tableId, 64, 'T1'),
                tableLabel: clampStr(rec.tableLabel, 64, 'ໂຕະ'),
                itemSummary,
                totalAmount: Math.max(0, Number(rec.totalAmount) || 0),
                paymentMethod: safeMethod,
                ...(!legacyMode && safeMethod === 'SPLIT'
                  ? {
                      cashAmount: Math.max(0, Number(rec.cashAmount) || 0),
                      transferAmount: Math.max(0, Number(rec.transferAmount) || 0),
                      debtAmount: Math.max(0, Number(rec.debtAmount) || 0),
                    }
                  : {}),
                ...(!legacyMode && typeof rec.subtotalAmount === 'number'
                  ? { subtotalAmount: Math.max(0, Number(rec.subtotalAmount) || 0) }
                  : {}),
                ...(!legacyMode && typeof rec.discountAmount === 'number'
                  ? { discountAmount: Math.max(0, Number(rec.discountAmount) || 0) }
                  : {}),
                ...(!legacyMode && typeof rec.prepaidAmount === 'number'
                  ? { prepaidAmount: Math.max(0, Number(rec.prepaidAmount) || 0) }
                  : {}),
                ...(!legacyMode && rec.customerName
                  ? { customerName: clampStr(rec.customerName, 120) }
                  : {}),
                ...(!legacyMode && rec.receiptKind ? { receiptKind: rec.receiptKind } : {}),
                ...(rec.bank ? { bank: clampStr(rec.bank, 16) } : {}),
                ...(rec.referenceId ? { referenceId: clampStr(rec.referenceId, 120) } : {}),
                paidAt: clampStr(rec.paidAt, 64, new Date().toISOString()),
                updatedAt: serverTimestamp(),
              });
            });
          }

          const debtsToSync = (stateToSync.debts || []).filter((debt) => {
            const debtId = sanitizeDocId(debt.id, 'debt');
            const priorStatus = existingDebtStatus.get(debtId);
            if (!priorStatus) return true;
            return priorStatus !== 'paid' && debt.status === 'paid';
          });
          for (const debt of debtsToSync.slice(0, 120)) {
            const debtId = sanitizeDocId(debt.id, 'debt');
            const priorStatus = existingDebtStatus.get(debtId);
            if (!priorStatus) {
              const itemSummary = clampStr(
                debt.items.map((it) => `${it.name} x${it.quantity}`).join(', '),
                1000
              );
              ops.push((batch) => {
                batch.set(doc(db, 'shops', ownerId, 'debts', debtId), {
                  ownerId,
                  debtNumber: clampStr(debt.debtNumber, 64, debtId),
                  tableId: clampStr(debt.tableId, 64, 'T1'),
                  tableLabel: clampStr(debt.tableLabel, 64, 'ໂຕະ'),
                  customerName: clampStr(debt.customerName, 120, 'ລູກຄ້າ'),
                  itemSummary,
                  totalAmount: Math.max(0, Number(debt.totalAmount) || 0),
                  status: debt.status === 'paid' ? 'paid' : 'unpaid',
                  createdAtIso: clampStr(debt.createdAt, 64, new Date().toISOString()),
                  ...(debt.paidAt ? { paidAtIso: clampStr(debt.paidAt, 64) } : {}),
                  ...(debt.paymentMethod
                    ? { paymentMethod: clampStr(debt.paymentMethod, 16) }
                    : {}),
                  updatedAt: serverTimestamp(),
                });
              });
            } else if (debt.status === 'paid') {
              ops.push((batch) => {
                batch.update(doc(db, 'shops', ownerId, 'debts', debtId), {
                  status: 'paid',
                  paidAtIso: clampStr(debt.paidAt, 64, new Date().toISOString()),
                  paymentMethod: clampStr(debt.paymentMethod, 16, 'CASH'),
                  updatedAt: serverTimestamp(),
                });
              });
            }
          }

          // Commit in safe chunks well under Firestore's 500-op batch limit
          await commitOpsInChunks(ops, 200);
          return summaryPayload;
        };

        let summaryPayload: CloudSnapshotSummary;
        try {
          summaryPayload = await commitCore(false);
        } catch (firstErr) {
          const msg = String(firstErr instanceof Error ? firstErr.message : firstErr).toLowerCase();
          if (msg.includes('permission') || msg.includes('missing or insufficient')) {
            summaryPayload = await commitCore(true);
          } else {
            throw firstErr;
          }
        }

        // Remove deleted categories and menu items from Firestore so they never reappear on restart
        const currentCatIds = new Set(
          stateToSync.categories.slice(0, 40).map((c) => sanitizeDocId(c.id, 'cat'))
        );
        const currentMenuIds = new Set(
          stateToSync.menu.slice(0, 120).map((m) => sanitizeDocId(m.id, 'item'))
        );
        const deleteFailures: string[] = [];
        for (const oldCatId of existingCatIds) {
          if (!currentCatIds.has(oldCatId)) {
            try {
              await deleteDoc(doc(db, 'shops', ownerId, 'categories', oldCatId));
            } catch {
              deleteFailures.push(`category:${oldCatId}`);
            }
          }
        }
        for (const oldMenuId of existingMenuIds) {
          if (!currentMenuIds.has(oldMenuId)) {
            try {
              await deleteDoc(doc(db, 'shops', ownerId, 'menu', oldMenuId));
            } catch {
              deleteFailures.push(`menu:${oldMenuId}`);
            }
          }
        }

        // Isolated extended writes so undeployed rules never break core POS backup
        const extendedWarnings: string[] = [];

        try {
          await setDoc(
            doc(db, 'shops', ownerId),
            {
              ownerId,
              shopName: clampStr(stateToSync.settings.shopName, 120, 'Mini Hot Pot Shop'),
              assistantName: clampStr(stateToSync.settings.assistantName, 60, 'ເຄົາເຕີ້'),
              assistantVoice: stateToSync.settings.assistantVoice || 'Kore',
              assistantReplyLanguage: clampStr(
                stateToSync.settings.assistantReplyLanguage,
                16,
                'lo-LA'
              ),
              menuDisplayLanguage: clampStr(stateToSync.settings.menuDisplayLanguage, 8, 'lo'),
              billDisplayLanguage: clampStr(stateToSync.settings.billDisplayLanguage, 8, 'lo'),
              voiceSpeakReply: Boolean(stateToSync.settings.voiceSpeakReply),
              voiceAssistantEnabled: Boolean(stateToSync.settings.voiceAssistantEnabled),
              autoQuotaSaver: Boolean(stateToSync.settings.autoQuotaSaver),
              defaultDiscountValue: Math.max(
                0,
                Math.min(100, Number(stateToSync.settings.defaultDiscountValue) || 0)
              ),
              menuCustomized: true,
              ...(stateToSync.settings.webhookSecret
                ? { webhookSecret: clampStr(stateToSync.settings.webhookSecret, 120) }
                : {}),
              licensePermanent: Boolean(stateToSync.license.isPermanent),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        } catch {
          // Fallback for older deployed rules: persist licensePermanent alone if permitted
          try {
            await setDoc(
              doc(db, 'shops', ownerId),
              {
                ownerId,
                shopName: clampStr(stateToSync.settings.shopName, 120, 'Mini Hot Pot Shop'),
                assistantName: clampStr(stateToSync.settings.assistantName, 60, 'ເຄົາເຕີ້'),
                licensePermanent: Boolean(stateToSync.license.isPermanent),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          } catch {
            extendedWarnings.push('ການຕັ້ງຄ່າຂັ້ນສູງ');
          }
        }

        // Sync QR bank metadata (isolated)
        try {
          const qrOps: BatchOp[] = [];
          for (const qr of stateToSync.settings.qrProfiles || []) {
            if (!['BCEL', 'LDB', 'JDB', 'OTHER'].includes(qr.bank)) continue;
            const bankId = sanitizeDocId(qr.bank, 'OTHER');
            qrOps.push((batch) => {
              batch.set(
                doc(db, 'shops', ownerId, 'qrProfiles', bankId),
                {
                  ownerId,
                  bank: qr.bank,
                  accountName: clampStr(qr.accountName, 120),
                  accountNumber: clampStr(qr.accountNumber, 80),
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
            });
          }
          if (qrOps.length > 0) await commitOpsInChunks(qrOps, 20);
        } catch {
          extendedWarnings.push('ບັນຊີ QR');
        }

        // Sync voice memory commands & compressed custom images (isolated)
        const [voiceRes, mediaRes] = await Promise.all([
          syncVoiceCommandsOnly(ownerId),
          syncMediaAssets(ownerId, stateToSync),
        ]);
        if (!voiceRes.ok && voiceRes.unsupported) {
          extendedWarnings.push('ຄຳສອນສຽງ');
        }
        if (!mediaRes.ok && mediaRes.unsupported) {
          extendedWarnings.push('ຮູບເມນູ/ໂລໂກ້/QR');
        }

        const enrichedSummary: CloudSnapshotSummary = {
          ...summaryPayload,
          voiceCommandCount: voiceRes.ok ? voiceRes.count : summaryPayload.voiceCommandCount,
          mediaCount: mediaRes.ok ? mediaRes.count : summaryPayload.mediaCount,
        };

        if (voiceRes.ok || mediaRes.ok) {
          await setDoc(
            doc(db, 'shops', ownerId, 'snapshots', 'latest'),
            {
              ownerId,
              ...enrichedSummary,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ).catch(() => {});
        } else {
          // Ensure snapshots/latest still bumps updatedAt after menu/category deletions & edits
          await setDoc(
            doc(db, 'shops', ownerId, 'snapshots', 'latest'),
            {
              ownerId,
              ...summaryPayload,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ).catch(() => {});
        }

        const uniqueWarnings = Array.from(new Set(extendedWarnings));
        if (uniqueWarnings.length > 0) {
          const warnMsg = `ລໍຖ້າອັບເດດ Firestore Rules ໃນ Firebase Console ເພື່ອສຳຮອງ: ${uniqueWarnings.join(', ')}`;
          setRulesWarning(warnMsg);
          setSyncError(
            deleteFailures.length > 0
              ? `ລຶບບາງລາຍການຈາກ Cloud ບໍ່ສຳເລັດ (${deleteFailures.length}) · ${warnMsg}`
              : `ຊິ້ງຂໍ້ມູນຫຼັກສຳເລັດແລ້ວ (${warnMsg})`
          );
        } else {
          setRulesWarning(null);
          if (deleteFailures.length > 0) {
            setSyncError(
              `ລຶບບາງລາຍການຈາກ Cloud ບໍ່ສຳເລັດ (${deleteFailures.length}) — ກະລຸນາກົດຊິ້ງໃໝ່`
            );
          }
        }

        lastLocalWriteAtRef.current = Date.now();
        lastSignatureRef.current = buildStateSyncSignature(stateToSync);
        setCloudSummary(enrichedSummary);
        setLastSyncedAt(new Date().toISOString());
        return { ok: true };
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, rootPath);
        } catch (wrapped) {
          const msg = wrapped instanceof Error ? wrapped.message : String(wrapped);
          setSyncError(msg);
          return { ok: false, error: msg };
        }
      } finally {
        setSyncing(false);
      }
    },
    [syncMediaAssets, syncVoiceCommandsOnly]
  );

  // Serialized queue so rapid menu, category, or image edits NEVER get dropped while a sync is in flight
  const runQueuedSync = useCallback(
    async (stateToSync: PosStatePayload): Promise<{ ok: boolean; error?: string }> => {
      if (inFlightSyncRef.current) {
        pendingSyncRef.current = stateToSync;
        return { ok: true };
      }
      inFlightSyncRef.current = true;
      let lastRes: { ok: boolean; error?: string } = { ok: true };
      try {
        lastRes = await syncNow(stateToSync);
        while (pendingSyncRef.current) {
          const next = pendingSyncRef.current;
          pendingSyncRef.current = null;
          if (buildStateSyncSignature(next) !== lastSignatureRef.current) {
            lastRes = await syncNow(next);
          }
        }
      } finally {
        inFlightSyncRef.current = false;
      }
      return lastRes;
    },
    [syncNow]
  );

  const restoreNow = useCallback(async (): Promise<{
    ok: boolean;
    restored?: boolean;
    error?: string;
  }> => {
    const uid = auth.currentUser?.uid;
    if (!uid || !auth.currentUser?.emailVerified) {
      return { ok: false, error: 'ກະລຸນາເຂົ້າສູ່ລະບົບບັນຊີ Google ກ່ອນ' };
    }
    setSyncError(null);
    const res = await pullAndRestoreFromCloud(uid, { preferCloudMenu: true });
    if (res.ok) {
      void fetchCloudSummary(uid);
      setRestoredForUid(uid);
    } else if (res.error) {
      setSyncError(`ກູ້ຄືນຈາກ Cloud ບໍ່ສຳເລັດ: ${res.error}`);
    }
    return res;
  }, [pullAndRestoreFromCloud, fetchCloudSummary]);

  // Listen for voice memory edits so newly taught phrases sync upward immediately
  useEffect(() => {
    const handleVoiceMemoryChanged = () => {
      const uid = auth.currentUser?.uid;
      if (!uid || !auth.currentUser?.emailVerified) return;
      if (restoredForUid !== uid) return;
      const ownerId = sanitizeDocId(uid, 'owner');
      void syncVoiceCommandsOnly(ownerId).then((res) => {
        if (res.ok) {
          setCloudSummary((prev) =>
            prev ? { ...prev, voiceCommandCount: res.count } : prev
          );
          setLastSyncedAt(new Date().toISOString());
        } else if (res.unsupported) {
          setSyncError(
            'ລໍຖ້າອັບເດດ Firestore Rules ໃນ Firebase Console ເພື່ອສຳຮອງຄຳສອນສຽງຂຶ້ນ Cloud'
          );
        }
      });
    };
    window.addEventListener('mhp:voice-memory-changed', handleVoiceMemoryChanged);
    return () => window.removeEventListener('mhp:voice-memory-changed', handleVoiceMemoryChanged);
  }, [restoredForUid, syncVoiceCommandsOnly]);

  // Real-time cross-device listener (single-doc watch on snapshots/latest for quota efficiency):
  // whenever another open tab, laptop, or phone saves menu/category/image/receipt/debt changes,
  // automatically pull & apply them here in real time!
  useEffect(() => {
    if (!authReady || !user?.uid || !user.emailVerified) return;
    if (restoredForUid !== user.uid) return;
    const ownerId = sanitizeDocId(user.uid, 'owner');
    const snapRef = doc(db, 'shops', ownerId, 'snapshots', 'latest');
    const snapPath = `shops/${ownerId}/snapshots/latest`;
    let initialEmit = true;

    const unsubscribe = onSnapshot(
      snapRef,
      (snap) => {
        if (!snap.exists()) {
          initialEmit = false;
          return;
        }
        const d = snap.data() as CloudSnapshotSummary & {
          updatedAt?: { toMillis?: () => number };
        };
        const updatedMs =
          typeof d.updatedAt?.toMillis === 'function' ? d.updatedAt.toMillis() : 0;

        setCloudSummary({
          shopName: d.shopName,
          menuCount: d.menuCount,
          receiptCount: d.receiptCount,
          debtCount: d.debtCount,
          voiceCommandCount:
            typeof d.voiceCommandCount === 'number' ? d.voiceCommandCount : undefined,
          mediaCount: typeof d.mediaCount === 'number' ? d.mediaCount : undefined,
          totalSalesLak: d.totalSalesLak,
          unpaidDebtLak: d.unpaidDebtLak,
        });

        if (initialEmit) {
          initialEmit = false;
          if (updatedMs > 0) lastSnapshotMillisRef.current = updatedMs;
          return;
        }

        // Ignore echo updates triggered by our own recent write
        const recentlyWrote = Date.now() - lastLocalWriteAtRef.current < 4000;
        const hasPendingLocalChanges =
          Boolean(latestPosStateRef.current) &&
          buildStateSyncSignature(latestPosStateRef.current!) !== lastSignatureRef.current;

        if (
          updatedMs > 0 &&
          updatedMs > lastSnapshotMillisRef.current &&
          !recentlyWrote &&
          !inFlightSyncRef.current &&
          !hasPendingLocalChanges
        ) {
          lastSnapshotMillisRef.current = updatedMs;
          void pullAndRestoreFromCloud(user.uid, { preferCloudMenu: true }).then((res) => {
            if (res.ok) {
              setLastSyncedAt(new Date().toISOString());
            }
          });
        } else if (updatedMs > lastSnapshotMillisRef.current) {
          lastSnapshotMillisRef.current = updatedMs;
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, snapPath);
        } catch (wrapped) {
          setSyncError(wrapped instanceof Error ? wrapped.message : String(wrapped));
        }
      }
    );

    return () => unsubscribe();
  }, [authReady, user, restoredForUid, pullAndRestoreFromCloud]);

  // Fast debounced auto-sync (500ms) after initial cloud restore succeeds
  useEffect(() => {
    if (!authReady || !user?.emailVerified || !posState) return;
    if (restoredForUid !== user.uid) return;
    const signature = buildStateSyncSignature(posState);
    if (signature === lastSignatureRef.current) return;

    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => {
      void runQueuedSync(posState);
    }, 500);

    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, [authReady, user, posState, restoredForUid, runQueuedSync, syncRetryTick]);

  // Flush pending dirty changes if user hides tab / closes window
  useEffect(() => {
    const flushIfDirty = () => {
      const current = latestPosStateRef.current;
      if (!current || !auth.currentUser?.uid || !auth.currentUser?.emailVerified) return;
      if (restoredForUid !== auth.currentUser.uid) return;
      const signature = buildStateSyncSignature(current);
      if (signature !== lastSignatureRef.current) {
        void runQueuedSync(current);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushIfDirty();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', flushIfDirty);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', flushIfDirty);
    };
  }, [restoredForUid, runQueuedSync]);

  return {
    authReady,
    user,
    syncing,
    restoring,
    lastSyncedAt,
    cloudSummary,
    syncError,
    rulesWarning,
    signInGoogle,
    signOutGoogle,
    syncNow: runQueuedSync,
    restoreNow,
  };
}
