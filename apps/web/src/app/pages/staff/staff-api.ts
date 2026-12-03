/**
 * 工作人員後台的 Firebase 操作（只在 /staff 動態載入 auth 與完整 firestore）。
 * 資料模型見規格 §6。發布／撤回皆以單一交易更新 winners_published/current 並寫入 audit。
 */
import type { User } from 'firebase/auth';
import { firebaseApp } from '../../core/firebase';
import { normalizeWinners, type WinnerRow, type WinnersDoc } from '../../core/winners';

export interface AuditEntry {
  id: string;
  atMs: number | null;
  email: string;
  action: 'publish' | 'revoke' | 'export';
  batchId: string;
  rowCount: number;
}

interface RawBatch {
  batchId: string;
  title: string;
  publishedAt: string;
  rows: WinnerRow[];
}

/** Firestore 單一文件上限 1 MiB；接近 800 KB 時警告 */
export const DOC_WARN_BYTES = 800 * 1024;
export const DOC_MAX_BYTES = 1_000_000;

async function fs() {
  const app = await firebaseApp();
  const m = await import('firebase/firestore');
  return { db: m.getFirestore(app), m };
}

export async function watchAuth(cb: (u: User | null) => void): Promise<() => void> {
  const app = await firebaseApp();
  const { getAuth, onAuthStateChanged } = await import('firebase/auth');
  return onAuthStateChanged(getAuth(app), cb);
}

export async function signIn(): Promise<void> {
  const app = await firebaseApp();
  const { GoogleAuthProvider, getAuth, signInWithPopup, signInWithRedirect } = await import('firebase/auth');
  const auth = getAuth(app);
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, provider);
    } else {
      throw e;
    }
  }
}

export async function signOutStaff(): Promise<void> {
  const app = await firebaseApp();
  const { getAuth, signOut } = await import('firebase/auth');
  await signOut(getAuth(app));
}

/** 是否為授權管理者：嘗試讀 audit（只有 isAdmin 可讀），permission-denied 即無權限 */
export async function checkAccess(): Promise<boolean> {
  const { db, m } = await fs();
  try {
    await m.getDocs(m.query(m.collection(db, 'audit'), m.limit(1)));
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === 'permission-denied') return false;
    throw e;
  }
}

export async function loadPublished(): Promise<WinnersDoc> {
  const { db, m } = await fs();
  const snap = await m.getDoc(m.doc(db, 'winners_published', 'current'));
  return normalizeWinners(snap.exists() ? snap.data() : null);
}

export async function loadAudit(max = 50): Promise<AuditEntry[]> {
  const { db, m } = await fs();
  const snap = await m.getDocs(m.query(m.collection(db, 'audit'), m.orderBy('at', 'desc'), m.limit(max)));
  return snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      atMs: x['at']?.toMillis?.() ?? null,
      email: String(x['email'] ?? ''),
      action: x['action'],
      batchId: String(x['batchId'] ?? ''),
      rowCount: Number(x['rowCount'] ?? 0),
    };
  });
}

/** 估算寫入後的文件大小（UTF-8 bytes） */
export function estimateDocBytes(batches: RawBatch[]): number {
  return new TextEncoder().encode(JSON.stringify({ version: 0, batches })).length + 200;
}

function rawBatches(data: Record<string, unknown> | undefined): RawBatch[] {
  const arr = Array.isArray(data?.['batches']) ? (data['batches'] as RawBatch[]) : [];
  return arr.map((b) => ({ batchId: b.batchId, title: b.title, publishedAt: b.publishedAt, rows: b.rows }));
}

export async function publishBatch(user: User, title: string, rows: WinnerRow[], fileName: string): Promise<void> {
  const { db, m } = await fs();
  const currentRef = m.doc(db, 'winners_published', 'current');
  const draftRef = m.doc(m.collection(db, 'winners_draft'));
  const auditRef = m.doc(m.collection(db, 'audit'));
  await m.runTransaction(db, async (tx) => {
    const cur = await tx.get(currentRef);
    const data = cur.exists() ? cur.data() : undefined;
    const batches = rawBatches(data);
    const batch: RawBatch = { batchId: draftRef.id, title, publishedAt: new Date().toISOString(), rows };
    const next = [...batches, batch];
    if (estimateDocBytes(next) > DOC_MAX_BYTES) throw new Error('名單文件將超過 Firestore 單一文件上限，請先匯出並撤回舊批次');
    tx.set(draftRef, { createdAt: m.serverTimestamp(), createdBy: user.uid, fileName, title, rows });
    tx.set(currentRef, {
      version: (typeof data?.['version'] === 'number' ? data['version'] : 0) + 1,
      publishedAt: m.serverTimestamp(),
      updatedBy: user.email ?? user.uid,
      batches: next,
    });
    tx.set(auditRef, { at: m.serverTimestamp(), uid: user.uid, email: user.email ?? '', action: 'publish', batchId: batch.batchId, rowCount: rows.length });
  });
}

export async function revokeBatch(user: User, batchId: string): Promise<void> {
  const { db, m } = await fs();
  const currentRef = m.doc(db, 'winners_published', 'current');
  const auditRef = m.doc(m.collection(db, 'audit'));
  await m.runTransaction(db, async (tx) => {
    const cur = await tx.get(currentRef);
    const data = cur.exists() ? cur.data() : undefined;
    const batches = rawBatches(data);
    const target = batches.find((b) => b.batchId === batchId);
    if (!target) throw new Error('找不到這個批次，可能已被撤回');
    tx.set(currentRef, {
      version: (typeof data?.['version'] === 'number' ? data['version'] : 0) + 1,
      publishedAt: m.serverTimestamp(),
      updatedBy: user.email ?? user.uid,
      batches: batches.filter((b) => b.batchId !== batchId),
    });
    tx.set(auditRef, { at: m.serverTimestamp(), uid: user.uid, email: user.email ?? '', action: 'revoke', batchId, rowCount: target.rows.length });
  });
}

export async function logExport(user: User, rowCount: number): Promise<void> {
  const { db, m } = await fs();
  await m.addDoc(m.collection(db, 'audit'), { at: m.serverTimestamp(), uid: user.uid, email: user.email ?? '', action: 'export', batchId: '', rowCount });
}
