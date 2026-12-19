import vm from "node:vm";

export interface TimedAlignWord {
  word: string;
  start: number;
  end: number;
}

export const alignmentMatchBrowserSource = `
const ABBREVIATIONS = { dr: "doctor", mr: "mister", mrs: "missus", ms: "miss", st: "saint", vs: "versus", etc: "etcetera" };
const ONES = ["zero","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen","eighteen","nineteen"];
const TENS = ["","","twenty","thirty","forty","fifty","sixty","seventy","eighty","ninety"];

function normalizeAlignToken(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function numberToWords(value) {
  if (!Number.isInteger(value) || value < 0 || value > 999) return "";
  if (value < 20) return ONES[value];
  if (value < 100) {
    const ten = TENS[Math.floor(value / 10)] || "";
    const one = value % 10;
    return one === 0 ? ten : ten + ONES[one];
  }
  const hundred = Math.floor(value / 100);
  const rest = value % 100;
  const head = ONES[hundred] + "hundred";
  if (rest === 0) return head;
  const tail = numberToWords(rest);
  return tail ? head + tail : head;
}

function expandAlignToken(value) {
  const normalized = normalizeAlignToken(value);
  if (!normalized) return "";
  if (ABBREVIATIONS[normalized]) return ABBREVIATIONS[normalized];
  if (/^\\d+$/.test(normalized)) {
    const spoken = numberToWords(Number(normalized));
    if (spoken) return spoken;
  }
  return normalized;
}

function tokensMatch(left, right) {
  const a = normalizeAlignToken(left);
  const b = normalizeAlignToken(right);
  if (!a || !b) return false;
  if (a === b) return true;
  return expandAlignToken(left) === expandAlignToken(right);
}

function range(start, count) {
  return Array.from({ length: count }, (_, offset) => start + offset);
}

function takeMatch(timedWords, domWords, timedIndex, domIndex) {
  if (tokensMatch(timedWords[timedIndex] || "", domWords[domIndex] || "")) {
    return { timedCount: 1, domCount: 1 };
  }
  for (let domCount = 2; domCount <= 4 && domIndex + domCount <= domWords.length; domCount += 1) {
    const joined = domWords.slice(domIndex, domIndex + domCount).join("");
    if (tokensMatch(timedWords[timedIndex] || "", joined)) return { timedCount: 1, domCount };
  }
  for (let timedCount = 2; timedCount <= 4 && timedIndex + timedCount <= timedWords.length; timedCount += 1) {
    const joined = timedWords.slice(timedIndex, timedIndex + timedCount).join("");
    if (tokensMatch(joined, domWords[domIndex] || "")) return { timedCount, domCount: 1 };
  }
  return undefined;
}

function findAhead(words, start, target) {
  const limit = Math.min(words.length, start + 6);
  for (let index = start; index < limit; index += 1) {
    if (tokensMatch(words[index] || "", target)) return index;
  }
  return -1;
}

function matchTimedWordsToDom(timedWords, domWords) {
  const matches = timedWords.map(() => []);
  let timedIndex = 0;
  let domIndex = 0;
  while (timedIndex < timedWords.length && domIndex < domWords.length) {
    if (!normalizeAlignToken(timedWords[timedIndex] || "")) {
      timedIndex += 1;
      continue;
    }
    if (!normalizeAlignToken(domWords[domIndex] || "")) {
      domIndex += 1;
      continue;
    }
    const direct = takeMatch(timedWords, domWords, timedIndex, domIndex);
    if (direct) {
      for (let offset = 0; offset < direct.timedCount; offset += 1) {
        matches[timedIndex + offset] = range(domIndex, direct.domCount);
      }
      timedIndex += direct.timedCount;
      domIndex += direct.domCount;
      continue;
    }
    const nextDom = findAhead(domWords, domIndex + 1, timedWords[timedIndex] || "");
    const nextTimed = findAhead(timedWords, timedIndex + 1, domWords[domIndex] || "");
    if (nextDom >= 0 && (nextTimed < 0 || nextDom - domIndex <= nextTimed - timedIndex)) {
      domIndex = nextDom;
      continue;
    }
    if (nextTimed >= 0) {
      timedIndex = nextTimed;
      continue;
    }
    timedIndex += 1;
  }
  return matches;
}

function findTimedWordIndex(words, time) {
  if (!words.length || !Number.isFinite(time)) return -1;
  let low = 0;
  let high = words.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const start = words[mid] && Number.isFinite(words[mid].start) ? words[mid].start : 0;
    if (start <= time) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

function spokenWordList(title, text) {
  return (String(title ?? "") + " " + String(text ?? "")).split(/\\s+/).filter(Boolean);
}
`;

interface AlignmentMatchApi {
  normalizeAlignToken: (value: string) => string;
  expandAlignToken: (value: string) => string;
  tokensMatch: (left: string, right: string) => boolean;
  matchTimedWordsToDom: (timedWords: string[], domWords: string[]) => number[][];
  findTimedWordIndex: (words: Array<{ start: number; end: number }>, time: number) => number;
  spokenWordList: (title: string, text: string) => string[];
}

const alignmentMatchApi = loadAlignmentMatchApi();

export const normalizeAlignToken = alignmentMatchApi.normalizeAlignToken;
export const expandAlignToken = alignmentMatchApi.expandAlignToken;
export const tokensMatch = alignmentMatchApi.tokensMatch;
export const matchTimedWordsToDom = alignmentMatchApi.matchTimedWordsToDom;
export const findTimedWordIndex = alignmentMatchApi.findTimedWordIndex;
export const spokenWordList = alignmentMatchApi.spokenWordList;

function loadAlignmentMatchApi(): AlignmentMatchApi {
  const context: { api?: AlignmentMatchApi } = {};
  vm.runInNewContext(
    `${alignmentMatchBrowserSource}
    api = {
      normalizeAlignToken,
      expandAlignToken,
      tokensMatch,
      matchTimedWordsToDom,
      findTimedWordIndex,
      spokenWordList,
    };`,
    context,
  );
  if (!context.api) {
    throw new Error("alignment match helpers failed to load");
  }
  return context.api;
}
