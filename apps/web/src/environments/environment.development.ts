import type { Environment } from './environment.model';
import { baseEnvironment } from './environment.base';

/** 本機開發：與正式環境相同，只是不壓縮、不啟用 Service Worker。 */
export const environment: Environment = {
  ...baseEnvironment,
  production: false,
};
