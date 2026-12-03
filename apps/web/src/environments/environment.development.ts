import type { Environment } from './environment.model';
import { baseEnvironment } from './environment.base';

/** 本機開發：遊戲後端跑在 localhost:8787（npm run dev:server） */
export const environment: Environment = {
  ...baseEnvironment,
  production: false,
  gameHttpUrl: 'http://localhost:8787',
  gameWsUrl: 'ws://localhost:8787/ws',
};
