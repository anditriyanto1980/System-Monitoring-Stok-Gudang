import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { generateId, normalizeBarcode } from './inventoryService';

export const PHONE_CONNECTED_SIGNAL = '__PHONE_CONNECTED__';

export interface RemoteScanSession {
  id: string;
  ownerUid: string;
  pairingToken: string;
  status: 'ACTIVE' | 'CLOSED';
  modeLabel: string;
  lastScanFeedback?: string;
  lastScanStatus?: 'IDLE' | 'SUCCESS' | 'ERROR';
  lastScanAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RemoteScanEvent {
  id: string;
  barcode: string;
  pairingToken: string;
  sessionOwnerUid: string;
  deviceLabel?: string;
  createdAt: string;
}

function randomDigits(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += Math.floor(Math.random() * 10).toString();
  }
  return out;
}

/**
 * Create a new laptop-hosted remote barcode scanning session in Firestore
 */
export async function createRemoteScanSession(
  ownerUid: string,
  modeLabel: string
): Promise<RemoteScanSession> {
  const sessionId = `SCAN-${randomDigits(4)}`;
  const pairingToken = randomDigits(4);
  const now = new Date().toISOString();

  const sessionDoc: RemoteScanSession = {
    id: sessionId,
    ownerUid,
    pairingToken,
    status: 'ACTIVE',
    modeLabel: modeLabel.slice(0, 120),
    lastScanFeedback: '',
    lastScanStatus: 'IDLE',
    lastScanAt: '',
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'remote_scan_sessions', sessionId), sessionDoc);
    return sessionDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `remote_scan_sessions/${sessionId}`);
    throw err;
  }
}

/**
 * Update session metadata (active mode label or feedback sent back to the paired phone)
 */
export async function updateRemoteScanSession(
  sessionId: string,
  updates: Partial<Pick<RemoteScanSession, 'modeLabel' | 'status' | 'lastScanFeedback' | 'lastScanStatus' | 'lastScanAt'>>
): Promise<void> {
  const payload: Record<string, any> = {
    updatedAt: new Date().toISOString(),
  };
  if (typeof updates.modeLabel === 'string') {
    payload.modeLabel = updates.modeLabel.slice(0, 120);
  }
  if (updates.status) {
    payload.status = updates.status;
  }
  if (typeof updates.lastScanFeedback === 'string') {
    payload.lastScanFeedback = updates.lastScanFeedback.slice(0, 240);
  }
  if (updates.lastScanStatus) {
    payload.lastScanStatus = updates.lastScanStatus;
  }
  if (typeof updates.lastScanAt === 'string') {
    payload.lastScanAt = updates.lastScanAt.slice(0, 64);
  }

  try {
    await updateDoc(doc(db, 'remote_scan_sessions', sessionId), payload);
  } catch (err) {
    // Non-fatal if session was already closed
    console.warn('updateRemoteScanSession warning:', err);
  }
}

/**
 * Close an active remote scan session on the laptop
 */
export async function closeRemoteScanSession(sessionId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'remote_scan_sessions', sessionId), {
      status: 'CLOSED',
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // Ignore if already closed or offline
  }
}

/**
 * Fetch a remote session once (used by mobile phone to validate code & PIN)
 */
export async function getRemoteScanSession(sessionId: string): Promise<RemoteScanSession | null> {
  const cleanId = sessionId.trim().toUpperCase();
  if (!cleanId || cleanId.length > 64) return null;
  try {
    const snap = await getDoc(doc(db, 'remote_scan_sessions', cleanId));
    if (!snap.exists()) return null;
    return snap.data() as RemoteScanSession;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `remote_scan_sessions/${cleanId}`);
    return null;
  }
}

/**
 * Subscribe to live updates of a remote scan session document (used by phone to show laptop mode & live ACK)
 */
export function subscribeRemoteScanSession(
  sessionId: string,
  onUpdate: (session: RemoteScanSession | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const ref = doc(db, 'remote_scan_sessions', sessionId);
  return onSnapshot(
    ref,
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as RemoteScanSession) : null);
    },
    (err) => {
      onError?.(err);
    }
  );
}

/**
 * Subscribe to incoming scan events from paired mobile phones on the host laptop.
 * Automatically acknowledges and cleans up processed event documents.
 */
export function subscribeIncomingRemoteScans(
  sessionId: string,
  ownerUid: string,
  onScanEvent: (event: RemoteScanEvent) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const scansRef = collection(db, 'remote_scan_sessions', sessionId, 'scans');
  const q = query(scansRef, where('sessionOwnerUid', '==', ownerUid));
  const processedIds = new Set<string>();

  return onSnapshot(
    q,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        const data = change.doc.data() as RemoteScanEvent;
        if (!data?.id || processedIds.has(data.id)) return;
        processedIds.add(data.id);

        // Immediately delete consumed scan event doc to keep subcollection spotless
        deleteDoc(change.doc.ref).catch(() => {});

        onScanEvent(data);
      });
    },
    (err) => {
      onError?.(err);
    }
  );
}

/**
 * Push a scanned barcode (or connection handshake) from the mobile phone to the paired laptop
 */
export async function sendRemoteBarcodeEvent(params: {
  sessionId: string;
  pairingToken: string;
  sessionOwnerUid: string;
  barcode: string;
  deviceLabel?: string;
}): Promise<RemoteScanEvent> {
  const cleanBarcode =
    params.barcode === PHONE_CONNECTED_SIGNAL
      ? PHONE_CONNECTED_SIGNAL
      : normalizeBarcode(params.barcode);

  if (!cleanBarcode) {
    throw new Error('Kode barcode tidak valid.');
  }

  const scanId = generateId('RSCAN');
  const now = new Date().toISOString();

  const eventDoc: RemoteScanEvent = {
    id: scanId,
    barcode: cleanBarcode.slice(0, 128),
    pairingToken: params.pairingToken.trim().slice(0, 64),
    sessionOwnerUid: params.sessionOwnerUid,
    deviceLabel: (params.deviceLabel || 'Kamera HP').slice(0, 100),
    createdAt: now,
  };

  try {
    await setDoc(
      doc(db, 'remote_scan_sessions', params.sessionId, 'scans', scanId),
      eventDoc
    );
    return eventDoc;
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.CREATE,
      `remote_scan_sessions/${params.sessionId}/scans/${scanId}`
    );
    throw err;
  }
}

/**
 * Build shareable pairing URL for QR code generation
 */
export function buildRemoteScannerUrl(sessionId: string, pairingToken: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('scanSession', sessionId);
  url.searchParams.set('pin', pairingToken);
  return url.toString();
}
