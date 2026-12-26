export interface ContinueProgress {
  positionSeconds: number;
  durationSeconds?: number;
  updatedAt: string;
  completedAt?: string;
}

export interface ContinueItem {
  slug: string;
  title: string;
  durationSeconds?: number;
  imageUrl?: string;
}

export interface ContinueListeningChoice<T extends ContinueItem> {
  item: T;
  positionSeconds: number;
  durationSeconds: number;
  secondsLeft: number;
  minutesLeft: number;
}

export function minutesLeftFromSavedProgress(
  progress: ContinueProgress | undefined,
  fallbackDurationSeconds?: number,
): number | undefined {
  if (!progress || progress.completedAt) return undefined;
  const durationSeconds = progress.durationSeconds ?? fallbackDurationSeconds;
  if (!durationSeconds || durationSeconds <= 0 || progress.positionSeconds <= 0) return undefined;
  if (progress.positionSeconds / durationSeconds >= 0.95) return undefined;
  const secondsLeft = Math.max(0, durationSeconds - progress.positionSeconds);
  return Math.max(1, Math.round(secondsLeft / 60));
}

export function continueListeningChoice<T extends ContinueItem>(
  items: T[],
  progressBySlug: Record<string, ContinueProgress | undefined>,
): ContinueListeningChoice<T> | undefined {
  let best: ContinueListeningChoice<T> | undefined;
  let bestUpdated = "";
  for (const item of items) {
    const progress = progressBySlug[item.slug];
    const minutesLeft = minutesLeftFromSavedProgress(progress, item.durationSeconds);
    if (!progress || minutesLeft === undefined) continue;
    const durationSeconds = progress.durationSeconds ?? item.durationSeconds;
    if (!durationSeconds) continue;
    if (best && progress.updatedAt <= bestUpdated) continue;
    const secondsLeft = Math.max(0, durationSeconds - progress.positionSeconds);
    best = {
      item,
      positionSeconds: progress.positionSeconds,
      durationSeconds,
      secondsLeft,
      minutesLeft,
    };
    bestUpdated = progress.updatedAt;
  }
  return best;
}

export const continueListeningBrowserSource = `
function minutesLeftFromSavedProgress(progress, fallbackDurationSeconds) {
  if (!progress || progress.completedAt) return undefined;
  const durationSeconds = progress.durationSeconds ?? fallbackDurationSeconds;
  if (!durationSeconds || durationSeconds <= 0 || progress.positionSeconds <= 0) return undefined;
  if (progress.positionSeconds / durationSeconds >= 0.95) return undefined;
  const secondsLeft = Math.max(0, durationSeconds - progress.positionSeconds);
  return Math.max(1, Math.round(secondsLeft / 60));
}
function continueListeningChoice(items, progressBySlug) {
  let best = null;
  let bestUpdated = "";
  for (const item of items) {
    const progress = progressBySlug[item.slug];
    const minutesLeft = minutesLeftFromSavedProgress(progress, item.durationSeconds);
    if (!progress || minutesLeft === undefined) continue;
    const durationSeconds = progress.durationSeconds ?? item.durationSeconds;
    if (!durationSeconds) continue;
    if (best && progress.updatedAt <= bestUpdated) continue;
    const secondsLeft = Math.max(0, durationSeconds - progress.positionSeconds);
    best = {
      item,
      positionSeconds: progress.positionSeconds,
      durationSeconds,
      secondsLeft,
      minutesLeft,
    };
    bestUpdated = progress.updatedAt;
  }
  return best;
}
`;
