import { contextBridge, ipcRenderer } from 'electron';

export const planningApi = {
  setDetection: (value: boolean) => ipcRenderer.invoke('planning:set-detection', value),
  getDetection: () => ipcRenderer.invoke('planning:get-detection'),
  setLiveExecution: (value: boolean) => ipcRenderer.invoke('planning:set-live-execution', value),
  getLiveExecution: () => ipcRenderer.invoke('planning:get-live-execution'),
  setApprovalRequired: (value: boolean) => ipcRenderer.invoke('planning:set-approval-required', value),
  getApprovalRequired: () => ipcRenderer.invoke('planning:get-approval-required'),
  setSingleTurn: (value: boolean) => ipcRenderer.invoke('planning:set-single-turn', value),
  getSingleTurn: () => ipcRenderer.invoke('planning:get-single-turn'),
  setBudgetCap: (value: number) => ipcRenderer.invoke('planning:set-budget-cap', value),
  getBudgetCap: () => ipcRenderer.invoke('planning:get-budget-cap'),
  setReasoningEffort: (value: string) => ipcRenderer.invoke('planning:set-reasoning-effort', value),
  getReasoningEffort: () => ipcRenderer.invoke('planning:get-reasoning-effort'),
  setAttachmentTransfer: (value: boolean) => ipcRenderer.invoke('planning:set-attachment-transfer', value),
  getAttachmentTransfer: () => ipcRenderer.invoke('planning:get-attachment-transfer'),
  setOfflineContainer: (value: boolean) => ipcRenderer.invoke('planning:set-offline-container', value),
  getOfflineContainer: () => ipcRenderer.invoke('planning:get-offline-container'),
  setLocalHostPermission: (value: boolean) => ipcRenderer.invoke('planning:set-local-host-permission', value),
  getLocalHostPermission: () => ipcRenderer.invoke('planning:get-local-host-permission'),
  setAlternateDetection: (value: boolean) => ipcRenderer.invoke('planning:set-alternate-detection', value),
  getAlternateDetection: () => ipcRenderer.invoke('planning:get-alternate-detection')
};

export const dynamicInvoke = (channel: string, value: unknown) => ipcRenderer.invoke(channel, value);

export function invokeWithChannel(channel: string, value: unknown) {
  return ipcRenderer.invoke(channel, value);
}

contextBridge.exposeInMainWorld('planning', planningApi);
