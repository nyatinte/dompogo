# dompogo

Chrome MV3 extension prototype: Pogostuck-style pogo hopping (Rapier 2D wasm) on top of any web page, using visible DOM elements as terrain.

Feasibility study for a year-end LT. Physics parameters come from nyatinte/nyatinte.com PR #202 (`/pogo`).

## Install (local unpacked)

Requires Node.js 24+ and pnpm.

```sh
git clone git@github.com:nyatinte/dompogo.git
cd dompogo
pnpm install
pnpm build
```

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `dist/` directory created by `pnpm build`.
4. Open any page and click the **dompogo** extension icon (or press `Alt+Shift+P` on Windows/Linux, `Option+Shift+P` on macOS) to start.

`pnpm test` runs `pnpm build` first and then the Playwright tests. After changing the source, run `pnpm build`, press **Reload** on the dompogo card in `chrome://extensions`, and reload the target page (Chrome keeps the old content script in existing tabs).

If pnpm reports `ERR_PNPM_IGNORED_BUILDS` for `esbuild`, run `pnpm approve-builds esbuild` and then `pnpm build`.

The contour mode lives on `feat/contour-pogo` (PR #2); the base DOM mode is on `feat/extension` (PR #1).

## Controls

- Extension action icon: start session (if inactive) and enter click-to-place spawn mode, or toggle placement mode while active
- `Alt+Shift+P`: toggle session on/off
- `P`: toggle click-to-place spawn mode while active
- Click (in placement mode): place spawn on the clicked element (or coordinate) and respawn there
- `Esc`: cancel placement mode without changing spawn
- `1` / `2`: switch terrain extraction between naive AABB and oriented OBB (default)
- `3`: toggle the AABB trap and normal debug overlay
- `A` / `D` / `Space`: lean left, lean right, charge/jump
- `R`: respawn at current spawn

Physics follows the original Pogostuck behavior report; see [docs/physics-report.md](docs/physics-report.md) for the constant mapping, discrepancy log, rotation derivation and out-of-scope list.

Not published to the Chrome Web Store.
