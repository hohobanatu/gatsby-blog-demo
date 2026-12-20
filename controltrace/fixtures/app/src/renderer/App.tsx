import React, { useState } from 'react';
import type { PlanningApi } from '../preload';

declare global {
  interface Window {
    planning: PlanningApi;
  }
}

export function PlanningControls() {
  const [detection, setDetection] = useState(true);
  const [liveExecution, setLiveExecution] = useState(false);
  const [approvalRequired, setApprovalRequired] = useState(true);
  const [singleTurn, setSingleTurn] = useState(true);
  const [budgetCap, setBudgetCap] = useState(128);
  const [reasoningEffort, setReasoningEffort] = useState('medium');

  const onDetectionChange = async (value: boolean) => {
    setDetection(value);
    try {
      await window.planning.setDetection(value);
      setDetection(await window.planning.getDetection());
    } catch {
      setDetection(await window.planning.getDetection());
    }
  };

  const onLiveExecutionChange = async (value: boolean) => {
    setLiveExecution(value);
    try {
      await window.planning.setLiveExecution(value);
      setLiveExecution(await window.planning.getLiveExecution());
    } catch {
      setLiveExecution(await window.planning.getLiveExecution());
    }
  };

  const onApprovalRequiredChange = async (value: boolean) => {
    setApprovalRequired(value);
    try {
      await window.planning.setApprovalRequired(value);
      setApprovalRequired(await window.planning.getApprovalRequired());
    } catch {
      setApprovalRequired(await window.planning.getApprovalRequired());
    }
  };

  const onSingleTurnChange = async (value: boolean) => {
    setSingleTurn(value);
    try {
      await window.planning.setSingleTurn(value);
      setSingleTurn(await window.planning.getSingleTurn());
    } catch {
      setSingleTurn(await window.planning.getSingleTurn());
    }
  };

  const onBudgetChange = async (value: number) => {
    setBudgetCap(value);
    await window.planning.setBudgetCap(value);
  };

  const onReasoningChange = async (value: string) => {
    setReasoningEffort(value);
    await window.planning.setReasoningEffort(value);
  };

  return (
    <div>
      <input aria-label="detection" type="checkbox" checked={detection} onChange={(event) => onDetectionChange(event.target.checked)} />
      <input aria-label="live execution" type="checkbox" checked={liveExecution} onChange={(event) => onLiveExecutionChange(event.target.checked)} />
      <input aria-label="approval" type="checkbox" checked={approvalRequired} onChange={(event) => onApprovalRequiredChange(event.target.checked)} />
      <input aria-label="single turn" type="checkbox" checked={singleTurn} onChange={(event) => onSingleTurnChange(event.target.checked)} />
      <input aria-label="budget" type="number" value={budgetCap} onChange={(event) => onBudgetChange(Number(event.target.value))} />
      <select aria-label="reasoning" value={reasoningEffort} onChange={(event) => onReasoningChange(event.target.value)}>
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
    </div>
  );
}
