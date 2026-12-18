```
dompogo terrain follow: SPA history.pushState replacement and infinite scroll append
```

Both local fixtures answer yes: the collider set follows replaced DOM layout and appended content, and the player stays attached in document coordinates while scrolling. The extension change was debug observability only (`colliderRects` and `scrollY` in `#dompogo-overlay[data-dompogo-state]`); the existing `MutationObserver` + `requestAnimationFrame` rebuild and scroll-delta player shift already handled both cases.

## Method

Local test command:

```
PATH=/workspace/node-26/bin:$PATH pnpm test
```

Terrain latency measurement command:

```
PATH=/workspace/node-26/bin:$PATH pnpm build
PATH=/workspace/node-26/bin:$PATH node scripts/measure-terrain.mjs
```

Demo recording command:

```
PATH=/workspace/node-26/bin:$PATH pnpm build
PATH=/workspace/node-26/bin:$PATH node scripts/demo.mjs
```

Fixtures in `tests/dompogo.spec.ts`:

- SPA route `/spa`: `window.navigate()` calls `history.pushState({ page: "next" }, "", "/spa/next")` and replaces `#main` with a new platform at a different rect. The test waits for `colliderRects` to contain `#old-platform` and then, after navigation, to drop it, contain `#new-platform` once, and report the player grounded at the new platform's rest height (within `MAX_COMPRESSION_PX`).
- Infinite scroll route `/scroll`: a 900 px tall block sits at document top 100 px; scrolling near the bottom appends four 160 px blocks. The test scrolls to 220, 450, and 600 px. At 220 px `#block-1` is still below the viewport and absent from `colliderRects`; at 450 px `#block-1` is present; at 600 px `#block-1` and `#block-2` are present. Per-frame state samples check document Y (`playerY + scrollY` from the same debug state) across scroll transitions.

Latency fixture in `scripts/measure-terrain.mjs`: one absolutely positioned 640x48 platform; each of 30 changes sets `style.left` to the next 2 px offset. The page installs a main-world `MutationObserver` on `data-dompogo-state`; latency is `performance.now()` at the debug-state update containing the new collider rect minus `performance.now()` immediately after the `style.left` assignment. Frame cadence is sampled separately with 30 `requestAnimationFrame` intervals.

Watcher path under test (`src/terrain.ts`): `MutationObserver` observes `document.documentElement` (`childList`, `subtree`, `attributes` for `style`/`class`/`hidden`/`open`) and coalesces rebuilds into one animation frame; `collectTerrain` reads `getBoundingClientRect()` for visible body descendants; `ResizeObserver` and `IntersectionObserver` are synced to collected elements; window scroll reports `(-dx, -dy)` to `shiftPlayer` and schedules a rebuild. Rapier terrain colliders are rebuilt from the collected rects in `setTerrain`.

## Results

Local `pnpm test`: 6 passed (4 existing tests plus the SPA and infinite-scroll tests).

Latency data: `docs/data/terrain-follow.json` (`generatedAt`, 30 changes, Chromium `Chrome/160.0.8195.19`, viewport 1024x768).

| Measurement | Count | Min (ms) | Median (ms) | Mean (ms) | p95 (ms) | Max (ms) | Stdev (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DOM change to updated `colliderRects` | 30 | 16.7 | 33.3 | 32.71 | 33.5 | 33.5 | 2.98 |
| Animation frame interval (noise floor) | 30 | 1.2 | 16.65 | 15.92 | 19.2 | 20.7 | 3.26 |

29 of 30 latency samples were 33.0–33.5 ms (two animation frames); one sample was 16.7 ms (one frame). The limiter is animation-frame scheduling, not DOM work: `MutationObserver` schedules the rebuild with `requestAnimationFrame`, and the overlay publishes the debug state on the next render frame. The 16.65 ms median frame interval is the noise floor; the single 1.2 ms interval is a headless sampling outlier. Every change moved the platform to a new 2 px offset and waited for that new rect, so cached or skipped work is ruled out.

Demo script `scripts/demo.mjs`: headless Chromium at 1280x720 loads the extension, opens `https://github.com/`, scrolls to y=1000, respawns with `KeyR` on a visible platform, and plays 6 s of scripted `Space` charges with alternating `KeyA`/`KeyD` rotation. If the live page fails, it serves the local fixture instead. The latest run used `https://github.com/`.

- `/workspace/dompogo-artifacts/demo.gif`: 800x450, 12 fps, 86 frames, 7.16 s, 2,856,550 bytes (2.7 MiB, limit 8 MiB).
- `/workspace/dompogo-artifacts/demo.png`: still captured during playback.
- Frame check: extracted GIF frames 24 and 48 show the dark pogo body, cyan tip, and terrain outlines drawn over the GitHub page.

## Sources

- MDN `MutationObserver`: https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
- MDN `ResizeObserver`: https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver
- MDN `IntersectionObserver`: https://developer.mozilla.org/en-US/docs/Web/API/IntersectionObserver
- MDN `History.pushState()`: https://developer.mozilla.org/en-US/docs/Web/API/History/pushState
- MDN `requestAnimationFrame()`: https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame
