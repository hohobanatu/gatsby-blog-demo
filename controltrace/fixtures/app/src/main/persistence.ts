import { promises as fs } from 'node:fs';

export interface ConfigValues {
  [key: string]: unknown;
}

export class ConfigStore {
  private values: ConfigValues;

  constructor(private readonly file: string, defaults: ConfigValues) {
    this.values = { ...defaults };
  }

  async load(): Promise<void> {
    const raw = await fs.readFile(this.file, 'utf8');
    this.values = JSON.parse(raw) as ConfigValues;
  }

  async set(key: string, value: unknown): Promise<void> {
    this.values[key] = value;
    await fs.writeFile(this.file, JSON.stringify(this.values));
  }

  async get(key: string, fallback?: unknown): Promise<unknown> {
    return this.values[key] ?? fallback;
  }
}

export const config = new ConfigStore('/tmp/controltrace-fixture.json', {
  'planning.detection': true,
  'planning.liveExecution': false,
  'planning.approvalRequired': true,
  'planning.singleTurn': true,
  'planning.budgetCap': 128,
  'planning.reasoningEffort': 'medium',
  'planning.attachmentTransfer': false,
  'planning.offlineContainer': true,
  'planning.localHostPermission': false,
  'planning.alternateDetection': true
});
