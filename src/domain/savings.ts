import type { SavingsGoal } from './types.ts';

/** Enough for one box a day for a year. */
export const MAX_BOXES = 366;

/** Box 1 is worth one step, box 2 two steps, and so on. */
export const boxAmount = (boxStepMinor: number, boxNumber: number) => boxStepMinor * boxNumber;

/** What all boxes add up to. */
export const boxTarget = (boxStepMinor: number, boxCount: number) => boxStepMinor * ((boxCount * (boxCount + 1)) / 2);

/** What the user reads. Reaching the target changes nothing by itself: the user decides when it is completed. */
export function goalStatusLabel(goal: Pick<SavingsGoal, 'status' | 'targetMinor'> & { savedMinor: number }) {
  if (goal.status === 'completed') return 'Completed';
  const label = goal.status === 'active' ? 'Active' : 'Paused';
  return goal.savedMinor >= goal.targetMinor ? (`${label} · Reached` as const) : label;
}
