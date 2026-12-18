# CSP and Rapier wasm initialization

Date: 2026-12-15 (UTC, from `docs/data/csp-live.json` `generatedAt`: 2026-12-15T15:05:25.043Z).

## Question

Does Rapier wasm initialize in the extension ISOLATED world regardless of the page CSP, and is it blocked in the MAIN world?

## Method

Local tests use Playwright Chromium in headless mode with the built extension in `dist/` and the probe extension in `tests/fixtures/main-world-probe/` loaded together. The strict fixture responds with:

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'
```

The no-CSP fixture responds without a `Content-Security-Policy` header. Both probe content scripts call `WebAssembly.instantiate` on the 8-byte wasm header `00 61 73 6d 01 00 00 00` and write `{ok}` or `{ok, name, message}` to a DOM attribute.

Local test command:

```
PATH=/workspace/node-26/bin:$PATH pnpm test
```

Live measurement command:

```
PATH=/workspace/node-26/bin:$PATH pnpm build
PATH=/workspace/node-26/bin:$PATH node scripts/measure-csp.mjs
```

The measurement script launches headless Chromium (`channel: "chromium"`) with both extensions loaded and a desktop Chrome user agent (`contextUserAgent` in the JSON; the default `HeadlessChrome` user agent received HTTP 403 from `https://x.com/`), visits each site, enables dompogo with `document.documentElement.dataset.dompogo = "1"` before the content script runs, samples `#dompogo-overlay[data-dompogo-state]` every 100 ms for 3000 ms after the overlay appears, and reads the main-world and isolated-world probe attributes. Raw output is in `docs/data/csp-live.json`; screenshots are in `/workspace/dompogo-artifacts/csp-<site>.png`. Stripe was selected after checking response headers: its `script-src` directive contains neither `'wasm-unsafe-eval'` nor `'unsafe-eval'`.

Chromium version from `Browser.getVersion`: `Chrome/160.0.8195.19` (revision `@5a8465c2f0d8a642643ed08b19b7070c354b5cad`). Browser user agent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/160.0.0.0 Safari/537.36`. Context user agent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`. Playwright `1.66.0`.

## Results

Generated from `docs/data/csp-live.json` (`sites[]`):

| Site | URL | HTTP | Final URL | script-src `wasm-unsafe-eval` | script-src `unsafe-eval` | dompogo `wasm` | colliders | grounded at ~3 s | grounded during 3 s | MAIN probe | ISOLATED probe |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| github | https://github.com/nyatinte | 200 | https://github.com/nyatinte | no | no | ready | 146 | false | true | CompileError | ok |
| x | https://x.com/ | 200 | https://x.com/ | yes | no | ready | 45 | false | true | ok | ok |
| stripe | https://stripe.com/ | 200 | https://stripe.com/en-jp | no | no | ready | 76 | false | true | CompileError | ok |

Full CSP headers, script-src directives, probe messages, dompogo timeline samples, and errors are stored in `docs/data/csp-live.json` under `sites[].csp`, `sites[].probes`, `sites[].dompogo`, and `sites[].errors`. All sites recorded HTTP 200, `wasm: "ready"` for the isolated-world dompogo state, `ok` for the isolated-world probe, and at least one grounded sample during the 3 s window. The exact snapshot at ~3 s was airborne on all three sites; the full per-sample timeline is in the JSON.

Local `pnpm test` result: 4 passed. The strict-CSP fixture reported dompogo `wasm: "ready"` and a grounded player; the main-world probe returned `CompileError` with the message:

`WebAssembly.instantiate(): Compiling or instantiating WebAssembly module violates the following Content Security policy directive because 'unsafe-eval' is not an allowed source of script in the following Content Security Policy directive: "script-src 'self'".`

On the no-CSP fixture, both the main-world and isolated-world probes returned `{ok: true}`.

## Sources

- Chrome content scripts, isolated worlds: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts#isolated_world
- Chrome manifest content scripts (`world`): https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts
- Chrome extension Content Security Policy: https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- MDN CSP `script-src`, Unsafe WebAssembly execution: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src#unsafe_webassembly_execution
- W3C CSP Level 3, `script-src` and `wasm-unsafe-eval`: https://www.w3.org/TR/CSP3/#directive-script-src and https://www.w3.org/TR/CSP3/#grammardef-wasm-unsafe-eval
- MDN WebAssembly: https://developer.mozilla.org/en-US/docs/WebAssembly
