export function devStackRefusal(env?: NodeJS.ProcessEnv): string | undefined;

export function appendKeptCustomText<T extends { slug?: string; sourceType?: string }>(
  entries: T[],
  readExisting: () => Promise<string>,
): Promise<T[]>;
