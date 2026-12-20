import { config } from './persistence';

export function alternateRuntime() {
  const alternate = config.get('planning.alternateDetection', true);
  if (!alternate) {
    return { effect: 'alternate-disabled' };
  }
  return { effect: 'alternate-executed' };
}
