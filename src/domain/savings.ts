import type { GoalStatus, SavingsGoal } from './types.ts';

/** Enough for one box a day for a year. */
export const MAX_BOXES = 366;

/** Box 1 is worth one step, box 2 two steps, and so on. */
export const boxAmount = (boxStepMinor: number, boxNumber: number) => boxStepMinor * boxNumber;

/** What all boxes add up to. */
export const boxTarget = (boxStepMinor: number, boxCount: number) => boxStepMinor * ((boxCount * (boxCount + 1)) / 2);

/** Rounded down, so that 100 always means that the target is reached. Can be more than 100. */
export const percentSaved = (savedMinor: number, targetMinor: number) =>
  Number((BigInt(savedMinor) * 100n) / BigInt(targetMinor));

/** What the user reads. Reaching the target changes nothing by itself: the user decides when it is completed. */
export function goalStatusLabel(goal: Pick<SavingsGoal, 'status' | 'targetMinor'> & { savedMinor: number }): string {
  const labels: Record<GoalStatus, string> = { active: 'Active', paused: 'Paused', completed: 'Completed' };
  const isReached = goal.status !== 'completed' && goal.savedMinor >= goal.targetMinor;
  return isReached ? `${labels[goal.status]} · Reached` : labels[goal.status];
}
