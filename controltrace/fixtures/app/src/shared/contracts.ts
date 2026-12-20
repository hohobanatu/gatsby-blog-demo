export interface PlanningRequest {
  mode?: 'plan-only' | 'execute';
}

export interface PlanningEffect {
  effect: string;
}
