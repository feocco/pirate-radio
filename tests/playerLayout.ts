export interface PlayerRowLayout {
  basicNames: string[];
  extraNames: string[];
  basicOverlaps: string[];
  extraOverlaps: string[];
  basicOutside: string[];
  extraOutside: string[];
  dotsTappable: boolean;
  extraOpen: boolean;
}

// One function: Playwright serializes the source it evaluates and drops helpers.
export function readPlayerRows(section: Element): PlayerRowLayout {
  const nameOf = (element: Element) => element.getAttribute("aria-label") || element.getAttribute("title") || element.className;
  const shown = (element: Element) => {
    if ((element as HTMLElement).hidden) return false;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      if (node === section) break;
    }
    const box = element.getBoundingClientRect();
    return box.width >= 1 && box.height >= 1;
  };
  const boxes = (selector: string) =>
    [...section.querySelectorAll(selector)].filter(shown).map((element) => {
      const box = element.getBoundingClientRect();
      return { name: nameOf(element), left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    });
  const overlaps = (items: Array<{ name: string; left: number; top: number; right: number; bottom: number }>) => {
    const hits: string[] = [];
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (width > 0.5 && height > 0.5) hits.push(`${a.name} overlaps ${b.name} by ${Math.round(width)}x${Math.round(height)}`);
      }
    }
    return hits;
  };
  const outside = (items: Array<{ name: string; left: number; top: number; right: number; bottom: number }>, card: DOMRect) =>
    items
      .filter((item) => item.left < card.left - 1 || item.right > card.right + 1 || item.top < card.top - 1 || item.bottom > card.bottom + 1)
      .map((item) => item.name);

  const card = section.getBoundingClientRect();
  const basic = boxes(".shk-controls_basic .shk-btn");
  const extra = boxes(".shk-controls_extra .shk-btn").concat(boxes(".shk-btn_more"));
  const more = section.querySelector(".shk-btn_more");
  let dotsTappable = false;
  if (more) {
    const scrollY = window.scrollY;
    const rect = more.getBoundingClientRect();
    const fab = document.querySelector(".add-fab");
    if (fab) {
      const fabBox = fab.getBoundingClientRect();
      window.scrollBy(0, rect.top - (fabBox.top + fabBox.height / 2 - rect.height / 2));
    }
    const next = more.getBoundingClientRect();
    const hit = document.elementFromPoint(next.left + next.width / 2, next.top + next.height / 2);
    dotsTappable = Boolean(hit && more.contains(hit));
    window.scrollTo(0, scrollY);
  }
  return {
    basicNames: basic.map((item) => item.name),
    extraNames: extra.map((item) => item.name),
    basicOverlaps: overlaps(basic),
    extraOverlaps: overlaps(extra),
    basicOutside: outside(basic, card),
    extraOutside: outside(extra, card),
    dotsTappable,
    extraOpen: Boolean(section.querySelector(".shk")?.hasAttribute("data-extra")),
  };
}
