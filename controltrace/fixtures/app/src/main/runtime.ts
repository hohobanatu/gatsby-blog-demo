import { config } from './persistence';
import type { PlanningRequest } from '../shared/contracts';

export interface PlanningDeps {
  approval: { request: () => Promise<string> };
  execute: (effort: string) => Promise<void>;
}

export async function runPlanning(request: PlanningRequest, deps: PlanningDeps) {
  const detection = config.get('planning.detection', true);
  const live = config.get('planning.liveExecution', false);
  const approval = config.get('planning.approvalRequired', true);
  const single = config.get('planning.singleTurn', true);
  const budget = config.get('planning.budgetCap', 128);
  const effort = config.get('planning.reasoningEffort', 'medium');

  if (request.mode === 'plan-only') {
    return { effect: 'plan-only' };
  }
  if (!detection) {
    return { effect: 'detection-disabled' };
  }
  if (!live) {
    return { effect: 'execution-disabled' };
  }
  if (approval) {
    const decision = await deps.approval.request();
    if (decision === 'refused') {
      return { effect: 'approval-refused' };
    }
    if (decision === 'timeout') {
      return { effect: 'approval-timeout' };
    }
  }
  if (!single) {
    return { effect: 'continuation' };
  }
  if (budget <= 0) {
    return { effect: 'budget-capped' };
  }
  await deps.execute(String(effort));
  return { effect: 'executed' };
}
