import { ipcMain } from 'electron';
import { config } from './persistence';
import { validateSender } from './security';

ipcMain.handle('planning:set-detection', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.detection', value);
  return config.get('planning.detection', true);
});

ipcMain.handle('planning:get-detection', async () => {
  return config.get('planning.detection', true);
});

ipcMain.handle('planning:set-live-execution', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.liveExecution', value);
  return config.get('planning.liveExecution', false);
});

ipcMain.handle('planning:get-live-execution', async () => {
  return config.get('planning.liveExecution', false);
});

ipcMain.handle('planning:set-approval-required', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.approvalRequired', value);
  return config.get('planning.approvalRequired', true);
});

ipcMain.handle('planning:get-approval-required', async () => {
  return config.get('planning.approvalRequired', true);
});

ipcMain.handle('planning:set-single-turn', async (_event, value: boolean) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.singleTurn', value);
  return config.get('planning.singleTurn', true);
});

ipcMain.handle('planning:get-single-turn', async () => {
  return config.get('planning.singleTurn', true);
});

ipcMain.handle('planning:set-budget-cap', async (_event, value: number) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.budgetCap', value);
  return config.get('planning.budgetCap', 128);
});

ipcMain.handle('planning:get-budget-cap', async () => {
  return config.get('planning.budgetCap', 128);
});

ipcMain.handle('planning:set-reasoning-effort', async (_event, value: string) => {
  if (!validateSender(_event)) return null;
  await config.set('planning.reasoningEffort', value);
  return config.get('planning.reasoningEffort', 'medium');
});

ipcMain.handle('planning:get-reasoning-effort', async () => {
  return config.get('planning.reasoningEffort', 'medium');
});
