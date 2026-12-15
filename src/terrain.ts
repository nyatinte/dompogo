import type { Point2D } from "./pogo/coords";
import type { TerrainRect } from "./pogo/simulate-types";

const MAX_TERRAIN_RECTS = 300;
const MIN_ELEMENT_SIZE_PX = 4;
const FULL_VIEWPORT_RATIO = 0.85;

const SKIP_TAGS = new Set([
  "BASE",
  "BODY",
  "BR",
  "HEAD",
  "HTML",
  "LINK",
  "META",
  "NOSCRIPT",
  "SCRIPT",
  "STYLE",
  "TEMPLATE",
  "TITLE",
  "WBR",
]);

const CONTENT_TAGS = new Set([
  "A",
  "BLOCKQUOTE",
  "BUTTON",
  "CANVAS",
  "CODE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "IMG",
  "INPUT",
  "LI",
  "P",
  "PRE",
  "SELECT",
  "SVG",
  "TABLE",
  "TD",
  "TEXTAREA",
  "TH",
  "VIDEO",
]);

function isTransparentColor(color: string): boolean {
  if (!color || color === "transparent") {
    return true;
  }
  const match = color.match(
    /^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/,
  );
  if (match) {
    return Number.parseFloat(match[1]) <= 0.01;
  }
  return false;
}

function hasVisibleBox(style: CSSStyleDeclaration): boolean {
  if (!isTransparentColor(style.backgroundColor)) {
    return true;
  }
  if (style.backgroundImage && style.backgroundImage !== "none") {
    return true;
  }
  const borders: ReadonlyArray<[string, string, string]> = [
    [style.borderTopWidth, style.borderTopStyle, style.borderTopColor],
    [style.borderRightWidth, style.borderRightStyle, style.borderRightColor],
    [style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor],
    [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor],
  ];
  for (const [width, borderStyle, color] of borders) {
    if (
      borderStyle !== "none" &&
      Number.parseFloat(width) > 0 &&
      !isTransparentColor(color)
    ) {
      return true;
    }
  }
  return false;
}

function hasDirectText(el: Element): boolean {
  for (let node = el.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) {
      return true;
    }
  }
  return false;
}

type Candidate = {
  readonly area: number;
  readonly element: Element;
  readonly rect: TerrainRect;
};

export function collectTerrain(ignoreRoot: Element | null): {
  elements: Array<Element>;
  rects: Array<TerrainRect>;
} {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const candidates: Array<Candidate> = [];
  const all = document.body ? document.body.getElementsByTagName("*") : [];

  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (ignoreRoot && (el === ignoreRoot || ignoreRoot.contains(el))) {
      continue;
    }
    if (SKIP_TAGS.has(el.tagName)) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < MIN_ELEMENT_SIZE_PX || rect.height < MIN_ELEMENT_SIZE_PX) {
      continue;
    }
    if (
      rect.right <= 0 ||
      rect.left >= vw ||
      rect.bottom <= 0 ||
      rect.top >= vh
    ) {
      continue;
    }
    if (
      rect.width >= vw * FULL_VIEWPORT_RATIO &&
      rect.height >= vh * FULL_VIEWPORT_RATIO
    ) {
      continue;
    }
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      Number.parseFloat(style.opacity) <= 0
    ) {
      continue;
    }
    if (
      !CONTENT_TAGS.has(el.tagName) &&
      !hasVisibleBox(style) &&
      !hasDirectText(el)
    ) {
      continue;
    }

    const clippedW = Math.min(rect.right, vw) - Math.max(rect.left, 0);
    const clippedH = Math.min(rect.bottom, vh) - Math.max(rect.top, 0);
    candidates.push({
      area: clippedW * clippedH,
      element: el,
      rect: {
        height: rect.height,
        left: rect.left,
        top: rect.top,
        width: rect.width,
      },
    });
  }

  if (candidates.length > MAX_TERRAIN_RECTS) {
    candidates.sort((a, b) => b.area - a.area);
    candidates.length = MAX_TERRAIN_RECTS;
  }

  return {
    elements: candidates.map((c) => c.element),
    rects: candidates.map((c) => c.rect),
  };
}

export const SPAWN_CLEARANCE_PX = 24;

export function pickSpawnPoint(
  rects: ReadonlyArray<TerrainRect>,
  viewportWidth: number,
  viewportHeight: number,
): Point2D {
  const centerX = viewportWidth / 2;
  let best: TerrainRect | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const rect of rects) {
    if (rect.top < SPAWN_CLEARANCE_PX || rect.top > viewportHeight - 10) {
      continue;
    }
    const dx =
      centerX >= rect.left && centerX <= rect.left + rect.width
        ? 0
        : Math.min(
            Math.abs(centerX - rect.left),
            Math.abs(centerX - (rect.left + rect.width)),
          );
    const score = dx * 2 + rect.top;
    if (score < bestScore) {
      bestScore = score;
      best = rect;
    }
  }

  if (!best) {
    return { x: centerX, y: Math.min(viewportHeight * 0.25, 160) };
  }
  const margin = Math.min(16, best.width / 2);
  const spawnX = Math.min(
    best.left + best.width - margin,
    Math.max(best.left + margin, centerX),
  );
  return {
    x: spawnX,
    y: Math.max(20, best.top - SPAWN_CLEARANCE_PX),
  };
}

export type TerrainWatcherOptions = {
  readonly ignoreRoot: Element;
  readonly initialElements: ReadonlyArray<Element>;
  readonly onRebuild: (
    rects: Array<TerrainRect>,
    elements: Array<Element>,
  ) => void;
  readonly onScrollDelta: (dxPx: number, dyPx: number) => void;
  readonly onDialogOpen?: () => void;
};

export type TerrainWatcher = {
  destroy(): void;
  flush(): void;
};

export function createTerrainWatcher(
  options: TerrainWatcherOptions,
): TerrainWatcher {
  let rafId = 0;
  let destroyed = false;
  let lastScrollX = window.scrollX;
  let lastScrollY = window.scrollY;
  let pendingScrollDx = 0;
  let pendingScrollDy = 0;
  let observedElements: Array<Element> = [];
  const pendingResizeInitial = new WeakSet<Element>();
  const pendingIntersectionInitial = new WeakSet<Element>();

  const resizeObserver = new ResizeObserver((entries) => {
    let changed = false;
    for (const entry of entries) {
      if (pendingResizeInitial.delete(entry.target)) {
        continue;
      }
      changed = true;
    }
    if (changed) {
      scheduleRebuild();
    }
  });

  const intersectionObserver = new IntersectionObserver((entries) => {
    let changed = false;
    for (const entry of entries) {
      if (pendingIntersectionInitial.delete(entry.target)) {
        continue;
      }
      changed = true;
    }
    if (changed) {
      scheduleRebuild();
    }
  });

  function syncElementObservers(
    elements: ReadonlyArray<Element>,
  ): void {
    const nextSet = new Set(elements);
    for (const el of observedElements) {
      if (!nextSet.has(el)) {
        resizeObserver.unobserve(el);
        intersectionObserver.unobserve(el);
        pendingResizeInitial.delete(el);
        pendingIntersectionInitial.delete(el);
      }
    }
    const prevSet = new Set(observedElements);
    for (const el of elements) {
      if (!prevSet.has(el)) {
        pendingResizeInitial.add(el);
        pendingIntersectionInitial.add(el);
        resizeObserver.observe(el);
        intersectionObserver.observe(el);
      }
    }
    observedElements = [...elements];
  }

  function rebuildNow(): void {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (destroyed) {
      return;
    }
    const { elements, rects } = collectTerrain(options.ignoreRoot);
    syncElementObservers(elements);
    const scrollDx = pendingScrollDx;
    const scrollDy = pendingScrollDy;
    pendingScrollDx = 0;
    pendingScrollDy = 0;
    if (scrollDx !== 0 || scrollDy !== 0) {
      options.onScrollDelta(-scrollDx, -scrollDy);
    }
    options.onRebuild(rects, elements);
  }

  function scheduleRebuild(): void {
    if (destroyed || rafId !== 0) {
      return;
    }
    rafId = requestAnimationFrame(rebuildNow);
  }

  function onScroll(): void {
    const nextX = window.scrollX;
    const nextY = window.scrollY;
    const dx = nextX - lastScrollX;
    const dy = nextY - lastScrollY;
    lastScrollX = nextX;
    lastScrollY = nextY;
    pendingScrollDx += dx;
    pendingScrollDy += dy;
    scheduleRebuild();
  }

  const mutationObserver = new MutationObserver((records) => {
    let shouldRebuild = false;
    for (const record of records) {
      const target = record.target;
      if (
        target instanceof Element &&
        (target === options.ignoreRoot || options.ignoreRoot.contains(target))
      ) {
        continue;
      }
      if (
        record.type === "attributes" &&
        record.attributeName === "open" &&
        target instanceof HTMLDialogElement &&
        target.open
      ) {
        options.onDialogOpen?.();
      }
      shouldRebuild = true;
    }
    if (shouldRebuild) {
      scheduleRebuild();
    }
  });

  mutationObserver.observe(document.documentElement, {
    attributeFilter: ["style", "class", "hidden", "open"],
    attributes: true,
    childList: true,
    subtree: true,
  });

  syncElementObservers(options.initialElements);

  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", scheduleRebuild, { passive: true });

  return {
    flush(): void {
      if (rafId !== 0) {
        rebuildNow();
      }
    },
    destroy(): void {
      destroyed = true;
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", scheduleRebuild);
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      observedElements = [];
    },
  };
}
