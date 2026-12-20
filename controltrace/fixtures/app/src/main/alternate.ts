import { ipcMain } from 'electron';
import { config } from './persistence';
import { validateSender } from './security';

ipcMain.handle('planning:set-alternate-detection', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.alternateDetection', value);
  return config.get('planning.alternateDetection', true);
});

ipcMain.handle('planning:get-alternate-detection', async () => {
  return config.get('planning.alternateDetection', true);
});
