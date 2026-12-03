/**
 * 客戶端訊息的 zod 驗證（僅後端使用；前端只匯入型別，避免把 zod 打包進手機端）。
 */
import { z } from 'zod';
import { NICKNAME_MAX, PROTOCOL_VERSION, TABLE_MAX } from './constants';
import type { ClientMsg } from './protocol';

const reqId = z.string().min(1).max(64);
const shortText = (max: number) => z.string().max(max * 4); // 暱稱等以字元計，先以寬鬆 byte 上限擋，再由 cleanText 截斷

const helloPlayer = z.object({
  t: z.literal('hello'),
  v: z.literal(PROTOCOL_VERSION),
  role: z.literal('player'),
  token: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  nickname: shortText(NICKNAME_MAX).optional(),
  table: shortText(TABLE_MAX).optional(),
});
const helloHost = z.object({
  t: z.literal('hello'),
  v: z.literal(PROTOCOL_VERSION),
  role: z.literal('host'),
  adminToken: z.string().min(1).max(256),
});
const helloDisplay = z.object({ t: z.literal('hello'), v: z.literal(PROTOCOL_VERSION), role: z.literal('display') });

const hostCmd = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('createRound'),
    title: z.string().min(1).max(40),
    prize: z.string().max(40).optional(),
    winnerLimit: z.number().int().min(1).max(500),
    linesRequired: z.number().int().min(1).max(12),
  }),
  z.object({ op: z.literal('startRound') }),
  z.object({ op: z.literal('spin') }),
  z.object({ op: z.literal('forceStop') }),
  z.object({ op: z.literal('closeRound') }),
  z.object({ op: z.literal('pause') }),
  z.object({ op: z.literal('resume') }),
  z.object({ op: z.literal('endSession') }),
  z.object({ op: z.literal('exportResults') }),
]);

export const clientMsgSchema = z.union([
  helloPlayer,
  helloHost,
  helloDisplay,
  z.object({ t: z.literal('claim'), reqId }),
  z.object({
    t: z.literal('stop'),
    reqId,
    spinId: z.string().min(1).max(64),
    index: z.number().int().min(0).max(1_000_000),
    lagMs: z.number().int().min(0).max(60_000).optional(),
  }),
  z.object({ t: z.literal('resync') }),
  z.object({ t: z.literal('ping') }),
  z.object({ t: z.literal('host'), reqId, cmd: hostCmd }),
]);

export type ParseResult = { ok: true; msg: ClientMsg } | { ok: false; error: string };

/** 解析並驗證一則原始文字訊息 */
export function parseClientMsg(raw: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid json' };
  }
  const r = clientMsgSchema.safeParse(data);
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? 'invalid message' };
  return { ok: true, msg: r.data as ClientMsg };
}
