import vm from "node:vm";

export const FOLLOW_DEAD_ZONE_RATIO = 0.4;
export const FOLLOW_TARGET_RATIO = 0.42;

export const readAlongScrollBrowserSource = `
const FOLLOW_DEAD_ZONE_RATIO = ${FOLLOW_DEAD_ZONE_RATIO};
const FOLLOW_TARGET_RATIO = ${FOLLOW_TARGET_RATIO};

function followDeadZone(viewportHeight) {
  const inset = (1 - FOLLOW_DEAD_ZONE_RATIO) / 2;
  return { top: viewportHeight * inset, bottom: viewportHeight * (1 - inset) };
}

function followScrollTarget(input) {
  const zone = followDeadZone(input.viewportHeight);
  if (input.elementCenter >= zone.top && input.elementCenter <= zone.bottom) return null;
  const next = input.scrollY + (input.elementCenter - input.viewportHeight * FOLLOW_TARGET_RATIO);
  return Math.max(0, Math.min(input.maxScrollY, next));
}
`;

interface ReadAlongScrollApi {
  FOLLOW_DEAD_ZONE_RATIO: number;
  FOLLOW_TARGET_RATIO: number;
  followDeadZone: (viewportHeight: number) => { top: number; bottom: number };
  followScrollTarget: (input: {
    elementCenter: number;
    viewportHeight: number;
    scrollY: number;
    maxScrollY: number;
  }) => number | null;
}

const readAlongScrollApi = loadReadAlongScrollApi();

export const followDeadZone = readAlongScrollApi.followDeadZone;
export const followScrollTarget = readAlongScrollApi.followScrollTarget;

function loadReadAlongScrollApi(): ReadAlongScrollApi {
  const context: { api?: ReadAlongScrollApi } = {};
  vm.runInNewContext(
    `${readAlongScrollBrowserSource}
    api = {
      FOLLOW_DEAD_ZONE_RATIO,
      FOLLOW_TARGET_RATIO,
      followDeadZone,
      followScrollTarget,
    };`,
    context,
  );
  if (!context.api) {
    throw new Error("read-along scroll helpers failed to load");
  }
  return context.api;
}
