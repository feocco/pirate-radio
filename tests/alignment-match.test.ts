import { describe, expect, test } from "vitest";
import {
  alignmentMatchBrowserSource,
  findTimedWordIndex,
  matchTimedWordsToDom,
  spokenWordList,
  tokensMatch,
} from "../src/alignmentMatch.js";
import vm from "node:vm";

function mappedDomWords(timed: string[], dom: string[]): string[] {
  const matches = matchTimedWordsToDom(timed, dom);
  return matches.map((indexes) => indexes.map((index) => dom[index]).join(" "));
}

describe("alignment match", () => {
  test("maps spoken title words onto the title before the body", () => {
    const title = "The Quiet Return";
    const body = "For a decade the industry rewarded specialization.";
    const timed = spokenWordList(title, body);
    const dom = spokenWordList(title, body);
    const mapped = mappedDomWords(timed, dom);

    expect(mapped[0]).toBe("The");
    expect(mapped[1]).toBe("Quiet");
    expect(mapped[3]).toBe("For");
    expect(mapped.at(-1)).toBe("specialization.");
  });

  test("does not shift body highlights by the title length", () => {
    const timed = spokenWordList("The Quiet Return", "For a decade");
    const bodyOnly = spokenWordList("", "For a decade");
    const matches = matchTimedWordsToDom(timed, bodyOnly);

    expect(matches[0]).toEqual([]);
    expect(matches[3]).toEqual([0]);
    expect(bodyOnly[matches[3]?.[0] ?? -1]).toBe("For");
  });

  test("keeps heading words in order between title and body", () => {
    const timed = ["The", "Quiet", "Return", "The", "tide", "turns", "That", "tide", "is"];
    const dom = ["The", "Quiet", "Return", "The", "tide", "turns", "That", "tide", "is"];
    const mapped = mappedDomWords(timed, dom);

    expect(mapped[4]).toBe("tide");
    expect(mapped[7]).toBe("tide");
  });

  test("matches punctuation, numbers, and abbreviations", () => {
    expect(tokensMatch("specialization.", "specialization")).toBe(true);
    expect(tokensMatch("21", "twenty-one")).toBe(true);
    expect(tokensMatch("Dr.", "Doctor")).toBe(true);

    const timed = ["See", "Dr.", "Smith", "in", "twenty-one", "days."];
    const dom = ["See", "Dr.", "Smith", "in", "21", "days."];
    expect(mappedDomWords(timed, dom)).toEqual(["See", "Dr.", "Smith", "in", "21", "days."]);
  });

  test("joins split hyphen tokens and splits merged tokens", () => {
    expect(mappedDomWords(["well-known"], ["well-known"])).toEqual(["well-known"]);
    expect(mappedDomWords(["well", "known"], ["well-known"])).toEqual(["well-known", "well-known"]);
    expect(mappedDomWords(["well-known"], ["well", "known"])).toEqual(["well known"]);
  });

  test("resyncs after an unmatched timed token without drifting later words", () => {
    const timed = ["Hello", "uh", "world", "again"];
    const dom = ["Hello", "world", "again"];
    expect(mappedDomWords(timed, dom)).toEqual(["Hello", "", "world", "again"]);
  });

  test("browser matcher source stays aligned with the module", () => {
    const context: { matchTimedWordsToDom?: typeof matchTimedWordsToDom } = {};
    vm.runInNewContext(`${alignmentMatchBrowserSource}\nthis.matchTimedWordsToDom = matchTimedWordsToDom;`, context);
    const timed = spokenWordList("The Quiet Return", "See Dr. Smith in 21 days.");
    const dom = spokenWordList("The Quiet Return", "See Dr. Smith in twenty-one days.");
    expect(context.matchTimedWordsToDom?.(timed, dom)).toEqual(matchTimedWordsToDom(timed, dom));
  });

  test("finds the active timed word with a binary search", () => {
    const words = [
      { start: 0, end: 0.4 },
      { start: 0.4, end: 0.9 },
      { start: 1.2, end: 1.6 },
    ];
    expect(findTimedWordIndex(words, 0)).toBe(0);
    expect(findTimedWordIndex(words, 0.4)).toBe(1);
    expect(findTimedWordIndex(words, 1.0)).toBe(1);
    expect(findTimedWordIndex(words, 1.2)).toBe(2);
    expect(findTimedWordIndex(words, -0.1)).toBe(-1);
  });
});
