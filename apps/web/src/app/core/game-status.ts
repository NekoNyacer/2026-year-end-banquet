import type { SessionPhase, StatusResponse } from '@yearend/shared';
import { environment } from '../../environments/environment';

export type BingoStatus = SessionPhase | 'offline';

export const BINGO_STATUS_LABEL: Record<BingoStatus, string> = {
  idle: '未開放',
  waiting: '等待中',
  running: '進行中',
  ended: '已結束',
  offline: '目前未連線',
};

/**
 * 首頁賓果狀態：GET {gameHttpUrl}/status，逾時 3 秒。
 * 取不到時回傳 offline，不丟例外、不阻擋其他功能（規格 §5.3）。
 */
export async function fetchBingoStatus(timeoutMs = 3000): Promise<{ status: BingoStatus; roundTitle?: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${environment.gameHttpUrl}/status`, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return { status: 'offline' };
    const body = (await res.json()) as StatusResponse;
    const phases: SessionPhase[] = ['idle', 'waiting', 'running', 'ended'];
    if (!phases.includes(body.phase)) return { status: 'offline' };
    return body.roundTitle ? { status: body.phase, roundTitle: body.roundTitle } : { status: body.phase };
  } catch {
    return { status: 'offline' };
  } finally {
    clearTimeout(timer);
  }
}
