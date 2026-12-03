/**
 * Firebase 只在 /winners、/staff 動態載入（規格 §5.1），不進首頁 bundle。
 * 參與者端讀名單用 firestore/lite；後台用完整 firestore + auth。
 */
import type { FirebaseApp } from 'firebase/app';
import { environment } from '../../environments/environment';
import { EMPTY_WINNERS, normalizeWinners, type WinnersDoc } from './winners';

export const firebaseConfigured = environment.firebaseConfig !== null;

export async function firebaseApp(): Promise<FirebaseApp> {
  const cfg = environment.firebaseConfig;
  if (!cfg) throw new Error('Firebase 尚未設定');
  const { getApps, initializeApp } = await import('firebase/app');
  return getApps()[0] ?? initializeApp(cfg);
}

/**
 * 讀取已發布名單（一次刷新＝一次 getDoc）。
 * Firebase 未設定時讀 assets/mock/winners.json 並回傳 demo = true。
 */
export async function fetchPublishedWinners(): Promise<{ doc: WinnersDoc; demo: boolean }> {
  if (!firebaseConfigured) {
    const res = await fetch('assets/mock/winners.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { doc: normalizeWinners(await res.json()), demo: true };
  }
  const app = await firebaseApp();
  const { doc, getDoc, getFirestore } = await import('firebase/firestore/lite');
  const snap = await getDoc(doc(getFirestore(app), 'winners_published', 'current'));
  return { doc: snap.exists() ? normalizeWinners(snap.data()) : EMPTY_WINNERS, demo: false };
}
