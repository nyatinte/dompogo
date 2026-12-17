import type { Point2D } from "./pogo/coords";
import type { TerrainRect } from "./pogo/simulate-types";

export type TerrainExtractionMode = "aabb" | "obb";

type Linear2D = {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
};

const IDENTITY_LINEAR: Linear2D = { a: 1, b: 0, c: 0, d: 1 };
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

function multiplyLinear(left: Linear2D, right: Linear2D): Linear2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
  };
}

function parseLinear(transform: string): Linear2D | null {
  try {
    const matrix = new DOMMatrixReadOnly(transform);
    return { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d };
  } catch {
    return null;
  }
}

function linearMatrixFor(
  el: Element,
  style: CSSStyleDeclaration,
  cache: Map<Element, Linear2D>,
): Linear2D {
  const cached = cache.get(el);
  if (cached) {
    return cached;
  }
  const parent = el.parentElement;
  const parentLinear =
    parent && parent !== document.documentElement
      ? linearMatrixFor(parent, window.getComputedStyle(parent), cache)
      : IDENTITY_LINEAR;
  const own =
    style.transform && style.transform !== "none"
      ? (parseLinear(style.transform) ?? IDENTITY_LINEAR)
      : IDENTITY_LINEAR;
  const total = multiplyLinear(parentLinear, own);
  cache.set(el, total);
  return total;
}

function isLinearIdentity(linear: Linear2D): boolean {
  return (
    Math.abs(linear.a - 1) < 1e-4 &&
    Math.abs(linear.b) < 1e-4 &&
    Math.abs(linear.c) < 1e-4 &&
    Math.abs(linear.d - 1) < 1e-4
  );
}

function orientedRectFor(
  el: Element,
  style: CSSStyleDeclaration,
  aabb: DOMRect,
  mode: TerrainExtractionMode,
  linearCache: Map<Element, Linear2D>,
): TerrainRect {
  if (mode === "aabb" || !(el instanceof HTMLElement)) {
    return {
      height: aabb.height,
      left: aabb.left,
      top: aabb.top,
      width: aabb.width,
    };
  }
  const linear = linearMatrixFor(el, style, linearCache);
  if (isLinearIdentity(linear)) {
    return {
      height: aabb.height,
      left: aabb.left,
      top: aabb.top,
      width: aabb.width,
    };
  }
  const angleRad = Math.atan2(linear.b, linear.a);
  const rotated = Math.abs(linear.b) > 1e-4 || Math.abs(linear.c) > 1e-4;
  if (!rotated) {
    return {
      height: aabb.height,
      left: aabb.left,
      top: aabb.top,
      width: aabb.width,
    };
  }
  const scaleX = Math.max(1e-4, Math.hypot(linear.a, linear.b));
  const scaleY = Math.max(1e-4, Math.hypot(linear.c, linear.d));
  const width = Math.max(4, (el.offsetWidth || aabb.width) * scaleX);
  const height = Math.max(4, (el.offsetHeight || aabb.height) * scaleY);
  const centerX = aabb.left + aabb.width / 2;
  const centerY = aabb.top + aabb.height / 2;
  return {
    angleRad,
    height,
    left: centerX - width / 2,
    top: centerY - height / 2,
    width,
  };
}

function orientedTop(rect: TerrainRect): number {
  if (!rect.angleRad) {
    return rect.top;
  }
  const sin = Math.abs(Math.sin(rect.angleRad));
  const cos = Math.abs(Math.cos(rect.angleRad));
  const centerY = rect.top + rect.height / 2;
  return centerY - (rect.width * sin + rect.height * cos) / 2;
}

type Candidate = {
  readonly area: number;
  readonly element: Element;
  readonly rect: TerrainRect;
};

export function collectTerrain(
  ignoreRoot: Element | null,
  mode: TerrainExtractionMode = "obb",
): {
  elements: Array<Element>;
  rects: Array<TerrainRect>;
} {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const candidates: Array<Candidate> = [];
  const linearCache = new Map<Element, Linear2D>();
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
      rect: orientedRectFor(el, style, rect, mode, linearCache),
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
    const top = orientedTop(rect);
    if (top < SPAWN_CLEARANCE_PX || top > viewportHeight - 10) {
      continue;
    }
    const dx =
      centerX >= rect.left && centerX <= rect.left + rect.width
        ? 0
        : Math.min(
            Math.abs(centerX - rect.left),
            Math.abs(centerX - (rect.left + rect.width)),
          );
    const score = dx * 2 + top;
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
    y: Math.max(20, orientedTop(best) - SPAWN_CLEARANCE_PX),
  };
}

export type TerrainWatcherOptions = {
  readonly ignoreRoot: Element;
  readonly initialElements: ReadonlyArray<Element>;
  readonly getMode?: () => TerrainExtractionMode;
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
  rebuild(): void;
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
    const { elements, rects } = collectTerrain(
      options.ignoreRoot,
      options.getMode?.() ?? "obb",
    );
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
    rebuild(): void {
      rebuildNow();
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
