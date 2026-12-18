# Worker and OffscreenCanvas feasibility and frame cost

Date: 2026-12-15 (UTC, `generatedAt` in `docs/data/worker-bench.json`: 2026-12-15T15:55:27.444Z). Feasibility probe results were produced by the same harness and retained in the `feasibility` section of that file.

## Question

Can dompogo move Rapier physics and drawing to a Worker without `SharedArrayBuffer` under arbitrary page CSP, and how much main-thread time per frame does that save relative to the 16.7 ms frame budget?

## Facts

- The content script is an ISOLATED-world script on the page origin. `new Worker(chrome.runtime.getURL(...))` from that script fails with `SecurityError` in every tested target because the `chrome-extension://` script URL is cross-origin to the page.
- A `blob:` Worker works on a page with no CSP, including WebAssembly under the default extension CSP, but is blocked by a strict page `script-src 'self'` (fallback for `worker-src`) and by GitHub's `worker-src` allowlist.
- A Worker started inside an extension-hosted iframe or extension offscreen document starts on every tested page regardless of page CSP. Its script runs under the extension page CSP, not the page CSP.
- WebAssembly in the extension iframe or offscreen-document Worker fails with `CompileError` under the default extension CSP (`script-src 'self'; object-src 'self';`) and works when the manifest adds `'wasm-unsafe-eval'` to `content_security_policy.extension_pages`.
- `canvas.transferControlToOffscreen()` fails on the current overlay canvas because a 2D context was already created on it (`InvalidStateError`: "Cannot transfer control from a canvas that has a rendering context"). It works on a fresh canvas, and the resulting `OffscreenCanvas` can be transferred to the iframe-hosted Worker and drawn into.
- The frame-cost bench rerun completed all six runs with the Worker's OffscreenCanvas draw enabled, no page crash and zero captured console errors. The Worker draws into an `OffscreenCanvas` created inside the Worker; that canvas is not transferred from or presented to the page. The feasibility probe separately establishes that transferring a fresh page canvas to an iframe-hosted Worker works.

## Method

### Feasibility probe

Command:

```
PATH=/workspace/node-26/bin:$PATH node bench/feasibility.mjs
```

The probe extension in `bench/probe-extension/` is loaded together with the built extension in `dist/` in headless Chromium. It runs from an ISOLATED content script on three targets:

- local fixture without `Content-Security-Policy`
- local strict fixture with `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'`
- `https://github.com/nyatinte` with the live `worker-src`/`child-src` policy

Each target is tested with the default extension CSP and with a temporary copy of the probe manifest whose `extension_pages` policy is `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';`. Probes instantiate the 8-byte wasm header (`00 61 73 6d 01 00 00 00`) and transfer a fresh canvas to a Worker in an extension iframe.

### Frame-cost bench

Commands:

```
PATH=/workspace/node-26/bin:$PATH node bench/build.mjs
PATH=/workspace/node-26/bin:$PATH node bench/bench.mjs
```

`node bench/build.mjs` bundles `bench/harness.js` and `bench/sim-worker.js` with esbuild and copies the static extension files into `bench/bench-extension/` (gitignored). `node bench/bench.mjs` launches headless Chromium with the built extension and benchmark extension loaded, viewport 1024x768, fixture page with N absolutely positioned 14x14 blocks in an 18px grid, and simulates 600 measured `requestAnimationFrame` frames per run after 60 warm-up frames.

Each frame, `blocks[0].style.left` toggles by 1 px so terrain changes every frame. The fixture has 50, 300 or 1000 blocks. `collectTerrain` caps collected rects at 300, so at 1000 blocks `collectedColliders` is 300 while `simulatedColliders` is 1000 because the harness applies all fixture rects to the simulation. The 1000-block runs are therefore stress runs with 1000 simulated colliders, beyond the shipped `MAX_TERRAIN_RECTS = 300` cap; they do not measure the shipped design's 1000-element behavior directly. One run per mode/count is recorded.

- `current`: calls `collectTerrain(overlay.host)`, `sim.setTerrain(allRects)`, `sim.step(dtMs, input)`, `overlay.render` on the main thread each frame.
- `worker`: collects terrain on the main thread, diffs the rects, posts the diffs, dt and input over a `MessagePort` to a Worker hosted in an extension iframe, awaits the Worker reply containing the snapshot and Worker phase timings, then publishes debug state. The Worker runs Rapier, applies terrain diffs, steps physics and draws into an in-Worker `OffscreenCanvas`.

Phases are measured with `performance.now()` around the synchronous work. Frame interval (`requestAnimationFrame` timestamp delta) is the timing noise floor: median 16.7 ms, p95 16.7–16.8 ms, matching headless Chromium's 60 Hz vsync. The browser is Playwright 1.66.0 with Chromium `Chrome/160.0.8195.19` (revision `@5a8465c2f0d8a642643ed08b19b7070c354b5cad`, user agent `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/160.0.0.0 Safari/537.36`).

Raw per-frame samples (600 samples per run) are outside the repo in `/workspace/dompogo-artifacts/worker-bench-raw.json`. `docs/data/worker-bench.json` contains summaries only.

## Results

### Feasibility

`default CSP` is the extension default `script-src 'self'; object-src 'self';`; `wasm-unsafe-eval` adds that source to `content_security_policy.extension_pages`.

| Hosting / operation | no-CSP page | strict page CSP (`script-src 'self'`) | GitHub (`worker-src` allowlist) |
| --- | --- | --- | --- |
| `new Worker(chrome-extension URL)` from ISOLATED content script | blocked: `SecurityError` cross-origin | blocked: `SecurityError` cross-origin | blocked: `SecurityError` cross-origin |
| `blob:` Worker from content script | script ok; wasm ok under both extension CSPs | blocked: `ErrorEvent`, page `script-src 'self'` | blocked: `ErrorEvent`, page `worker-src` allowlist |
| Worker inside extension iframe, default CSP | starts; wasm `CompileError` | starts; wasm `CompileError` | starts; wasm `CompileError` |
| Worker inside extension iframe, `wasm-unsafe-eval` | starts; wasm ok | starts; wasm ok | starts; wasm ok |
| Worker inside extension offscreen document, default CSP | starts; wasm `CompileError` | starts; wasm `CompileError` | starts; wasm `CompileError` |
| Worker inside extension offscreen document, `wasm-unsafe-eval` | starts; wasm ok | starts; wasm ok | starts; wasm ok |
| `transferControlToOffscreen()` fresh canvas to iframe Worker | works, red pixel read back | works, red pixel read back | works, red pixel read back |
| `transferControlToOffscreen()` on current overlay canvas | fails: `InvalidStateError` (already has 2D context) | same | same |

Verbatim Worker URL error:

```
Failed to construct 'Worker': Script at 'chrome-extension://.../worker-probe.js' cannot be accessed from origin 'http://127.0.0.1:9300'.
```

Verbatim strict-CSP blob Worker console error:

```
Creating a worker from 'blob:http://127.0.0.1:9300/...' violates the following Content Security Policy directive: "script-src 'self'". Note that 'worker-src' was not explicitly set, so 'script-src' is used as a fallback. The action has been blocked.
```

Verbatim wasm error under default extension CSP:

```
WebAssembly.instantiate(): Compiling or instantiating WebAssembly module violates the following Content Security policy directive because neither 'wasm-eval' nor 'unsafe-eval' is an allowed source of script in the following Content Security Policy directive: "script-src 'self'".
```

### Current design: main-thread phases per frame

600 measured frames after 60 warm-up frames; values are milliseconds (median / p95).

| Colliders (fixture / simulated / collected) | Terrain collect | Terrain apply | Terrain sync total | Physics step | Draw | Frame work total | Frame interval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 50 / 50 / 50 | 0.4 / 0.5 | 0.1 / 0.2 | 0.5 / 0.7 | 0.2 / 0.3 | 0.1 / 0.2 | 0.7 / 1.0 | 16.7 / 16.7 |
| 300 / 300 / 300 | 1.3 / 2.1 | 0.4 / 0.7 | 1.8 / 2.6 | 0.4 / 0.6 | 0.2 / 0.3 | 2.3 / 3.3 | 16.7 / 16.7 |
| 1000 / 1000 / 300 (stress: 1000 simulated, beyond 300 cap) | 3.9 / 5.9 | 1.3 / 1.9 | 5.3 / 7.7 | 0.8 / 1.2 | 0.4 / 0.6 | 6.5 / 9.4 | 16.7 / 16.8 |

Max frame-work values were 2.9, 7.3 and 13.1 ms for 50, 300 and the 1000-block stress run. At 1000 blocks, terrain collection (including scanning all 1000 DOM elements even though only 300 rects are returned) is the limiter: 3.9 ms median of the 6.5 ms median frame work in the stress run.

The `1000 / 1000 / 300` row is a stress run of 1000 simulated colliders, beyond the shipped 300-collider cap (`MAX_TERRAIN_RECTS = 300`). For a 1000-element page under the shipped design, `collectTerrain` returns 300 rects (still scanning 1000 DOM elements); apply, physics and draw only run on 300 colliders. `docs/data/worker-bench.json` has no run with 1000 fixture blocks capped to 300 simulated colliders, so the shipped-design 1000-element total cannot be read directly from one row. Combining the measured 1000-block collect with the measured 300-collider apply/physics/draw gives 4.9 ms median (3.9 + 0.4 + 0.4 + 0.2) and 7.5 ms p95 (5.9 + 0.7 + 0.6 + 0.3); this component sum is an estimate, not a direct measurement.

### Worker path: remaining main-thread cost and round trip

Values are milliseconds (median / p95). `Main work` is collect + diff/post + receive debug state. `Round trip` is post time to Worker reply arrival. Worker phases are measured inside the Worker.

| Colliders (fixture / simulated / collected) | Collect rects | Diff and post | Receive state | Main work total | Round trip | Worker terrain | Worker physics | Worker draw | Worker total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 50 / 50 / 50 | 0.3 / 0.5 | 0.0 / 0.1 | 0.0 / 0.1 | 0.4 / 0.6 | 0.6 / 1.0 | 0.1 / 0.2 | 0.2 / 0.3 | 0.1 / 0.1 | 0.4 / 0.6 |
| 300 / 300 / 300 | 1.3 / 2.0 | 0.0 / 0.1 | 0.0 / 0.1 | 1.4 / 2.1 | 1.2 / 1.8 | 0.4 / 0.6 | 0.4 / 0.6 | 0.1 / 0.2 | 0.9 / 1.3 |
| 1000 / 1000 / 300 (stress: 1000 simulated, beyond 300 cap) | 3.9 / 6.2 | 0.05 / 0.1 | 0.1 / 0.2 | 4.1 / 6.4 | 3.3 / 4.4 | 1.6 / 2.1 | 0.9 / 1.3 | 0.3 / 0.5 | 2.9 / 3.7 |

Post-message transport (round trip minus Worker total) was 0.3 / 0.5, 0.3 / 0.5 and 0.3 / 1.1 ms (median / p95). For the 50- and 300-collider runs (both within the shipped cap), the main-thread saving versus the current design was 0.3 and 0.9 ms at the median and 0.4 and 1.2 ms at p95. For the 1000-block stress run the 1000-simulated current row is 6.5 ms median versus 4.1 ms Worker main work, a 2.4 ms difference, but that compares against 1000 simulated colliders beyond the shipped cap; against the shipped-design 1000-element estimate of 4.9 ms median / 7.5 ms p95, the measured Worker main work of 4.1 ms median / 6.4 ms p95 saves about 0.8 ms median and 1.1 ms p95 (the p95 saving is likewise component-level because no direct capped 300-simulated 1000-block Worker run exists). In the Worker path the remaining main-thread limiter is `collectTerrain` (3.9 ms median, 6.2 ms p95 at 1000 blocks), not physics, drawing or messaging.

## Conclusion

At the tested counts the current design stays under the 16.7 ms frame budget: median total main-thread work is 0.7 and 2.3 ms (p95 1.0 and 3.3 ms) for 50 and 300 blocks, both within the shipped 300-collider cap, and 6.5 ms median / 9.4 ms p95 for the 1000-block stress run with 1000 simulated colliders beyond that cap. For a 1000-element page under the shipped 300-collider cap, the component estimate from the measured phases is 4.9 ms median / 7.5 ms p95 (no direct capped run exists in the JSON). Moving physics and drawing to a Worker reduces measured main-thread work to 0.4, 1.4 and 4.1 ms median (0.6, 2.1 and 6.4 ms p95) for 50, 300 and the 1000-block stress fixture, a saving of 0.3 and 0.9 ms median (0.4 and 1.2 ms p95) for 50 and 300 colliders, and about 0.8 ms median (1.1 ms p95 component estimate) on a 1000-element page capped at 300 colliders; the 2.4 ms median difference at 1000 blocks is only against the uncapped 1000-simulated stress row. Terrain collection remains on the main thread and dominates the Worker path's remaining cost. The Worker round trip across the six measured runs is 0.6–3.3 ms median and 1.0–4.4 ms p95, well below one frame interval.

Worker hosting is constrained by CSP: a Worker loaded from a `chrome-extension://` URL is rejected from the content script as cross-origin; a `blob:` Worker is blocked on pages whose `worker-src` (or fallback `script-src`) does not allow `blob:`; a Worker hosted in an extension iframe or offscreen document is not subject to page CSP but runs under the extension page CSP, where wasm is blocked unless the manifest adds `'wasm-unsafe-eval'` to `content_security_policy.extension_pages`. `SharedArrayBuffer` would require cross-origin isolation (`COOP`/`COEP`), which cannot be assumed on arbitrary pages, so the measured Worker path uses `postMessage` diffs. Drawing in a Worker additionally requires transferring a fresh canvas before a 2D context is created; the current overlay creates its 2D context on mount, so the feasibility probe's transfer works only for a fresh canvas.

## Sources

- MDN `Worker`: https://developer.mozilla.org/en-US/docs/Web/API/Worker
- MDN `OffscreenCanvas`: https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas
- MDN `HTMLCanvasElement.transferControlToOffscreen()`: https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/transferControlToOffscreen
- MDN `SharedArrayBuffer` and cross-origin isolation: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer and https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated
- MDN CSP `worker-src`: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/worker-src
- MDN CSP `script-src`, `wasm-unsafe-eval`: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src#unsafe_webassembly_execution
- Chrome content scripts and isolated worlds: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts#isolated_world
- Chrome offscreen documents: https://developer.chrome.com/docs/extensions/reference/api/offscreen
- Chrome extension Content Security Policy: https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
