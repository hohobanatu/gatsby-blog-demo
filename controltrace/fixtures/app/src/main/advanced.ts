import { ipcMain } from 'electron';
import { config } from './persistence';
import { validateSender } from './security';

ipcMain.handle('planning:set-attachment-transfer', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.attachmentTransfer', value);
  return config.get('planning.attachmentTransfer', false);
});

ipcMain.handle('planning:get-attachment-transfer', async () => {
  return config.get('planning.attachmentTransfer', false);
});

ipcMain.handle('planning:set-offline-container', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.offlineContainer', value);
  return config.get('planning.offlineContainer', true);
});

ipcMain.handle('planning:get-offline-container', async () => {
  return config.get('planning.offlineContainer', true);
});

ipcMain.handle('planning:set-local-host-permission', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.localHostPermission', value);
  return config.get('planning.localHostPermission', false);
});

ipcMain.handle('planning:get-local-host-permission', async () => {
  return config.get('planning.localHostPermission', false);
});
