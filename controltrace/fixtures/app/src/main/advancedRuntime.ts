import { config } from './persistence';

export function advancedRuntime() {
  const attachments = config.get('planning.attachmentTransfer', false);
  const offline = config.get('planning.offlineContainer', true);
  const localHost = config.get('planning.localHostPermission', false);

  if (!offline) {
    return { effect: 'offline-container-disabled' };
  }
  if (localHost) {
    return { effect: 'local-host-allowed' };
  }
  if (attachments) {
    return { effect: 'attachments-transferred' };
  }
  return { effect: 'advanced-plan-only' };
}
