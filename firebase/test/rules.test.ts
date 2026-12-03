/**
 * Firestore 規則測試（規格 §6）：未登入、一般登入者、授權管理者分別讀寫各集合。
 * 執行：cd firebase && npm install && npm test（需要 Java 21+，由 firebase emulators:exec 啟動 Emulator）
 */
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const ADMIN_UID = 'admin-test-uid';
let env: RulesTestEnvironment;

beforeAll(async () => {
  // 測試時把 placeholder UID 換成測試用管理者
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8').replace('REPLACE_WITH_UID_1', ADMIN_UID);
  env = await initializeTestEnvironment({ projectId: 'demo-yearend', firestore: { rules } });
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'winners_published/current'), { version: 1, batches: [] });
    await setDoc(doc(db, 'winners_draft/d1'), { title: 'x', rows: [] });
    await setDoc(doc(db, 'audit/a1'), { action: 'publish' });
    await setDoc(doc(db, 'other/x'), { a: 1 });
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const user = () => env.authenticatedContext('someone-else').firestore();
const admin = () => env.authenticatedContext(ADMIN_UID).firestore();

describe('winners_published', () => {
  it('任何人可讀', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'winners_published/current')));
    await assertSucceeds(getDoc(doc(user(), 'winners_published/current')));
  });
  it('只有管理者可寫', async () => {
    await assertFails(setDoc(doc(anon(), 'winners_published/current'), { version: 2 }));
    await assertFails(setDoc(doc(user(), 'winners_published/current'), { version: 2 }));
    await assertSucceeds(setDoc(doc(admin(), 'winners_published/current'), { version: 2, batches: [] }));
  });
});

describe('winners_draft', () => {
  it('只有管理者可讀寫', async () => {
    await assertFails(getDoc(doc(anon(), 'winners_draft/d1')));
    await assertFails(getDoc(doc(user(), 'winners_draft/d1')));
    await assertFails(setDoc(doc(user(), 'winners_draft/d2'), { title: 'y' }));
    await assertSucceeds(getDoc(doc(admin(), 'winners_draft/d1')));
    await assertSucceeds(setDoc(doc(admin(), 'winners_draft/d2'), { title: 'y' }));
  });
});

describe('audit', () => {
  it('管理者可讀與新增，不可修改或刪除', async () => {
    await assertSucceeds(getDocs(collection(admin(), 'audit')));
    await assertSucceeds(addDoc(collection(admin(), 'audit'), { action: 'export' }));
    await assertFails(updateDoc(doc(admin(), 'audit/a1'), { action: 'revoke' }));
    await assertFails(deleteDoc(doc(admin(), 'audit/a1')));
  });
  it('非管理者不可讀寫', async () => {
    await assertFails(getDocs(collection(user(), 'audit')));
    await assertFails(addDoc(collection(user(), 'audit'), { action: 'export' }));
    await assertFails(getDocs(collection(anon(), 'audit')));
  });
});

describe('其他集合', () => {
  it('一律拒絕', async () => {
    await assertFails(getDoc(doc(admin(), 'other/x')));
    await assertFails(setDoc(doc(anon(), 'other/y'), { a: 1 }));
  });
});
