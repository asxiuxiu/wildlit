import type { RunBudget, RunUsage } from '@inkframe/shared';

export interface BudgetState {
  budget: RunBudget;
  used: RunUsage;
}

export function createBudget(budget: RunBudget): BudgetState {
  return {
    budget,
    used: {
      steps: 0,
      chars: 0,
      tokensIn: 0,
      tokensOut: 0,
    },
  };
}

export function checkBudget(state: BudgetState): { exceeded: boolean; reason?: string } {
  if (state.used.steps >= state.budget.maxSteps) {
    return { exceeded: true, reason: 'steps' };
  }
  if (state.used.chars >= state.budget.maxChars) {
    return { exceeded: true, reason: 'chars' };
  }
  if (state.used.tokensOut >= state.budget.maxTokensOut) {
    return { exceeded: true, reason: 'tokens' };
  }
  return { exceeded: false };
}

export function addStep(state: BudgetState): void {
  state.used.steps += 1;
}

export function addChars(state: BudgetState, chars: number): void {
  state.used.chars += chars;
}

export function addTokens(state: BudgetState, tokensIn: number, tokensOut: number): void {
  state.used.tokensIn += tokensIn;
  state.used.tokensOut += tokensOut;
}

export function getUsage(state: BudgetState): RunUsage {
  return { ...state.used };
}
