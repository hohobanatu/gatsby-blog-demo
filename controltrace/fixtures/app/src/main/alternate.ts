import { ipcMain } from 'electron';
import { config } from './persistence';

ipcMain.handle('planning:set-alternate-detection', async (_event, value: boolean) => {
  await config.set('planning.alternateDetection', value);
  return config.get('planning.alternateDetection', true);
});

ipcMain.handle('planning:get-alternate-detection', async () => {
  return config.get('planning.alternateDetection', true);
});
