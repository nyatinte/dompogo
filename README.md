# dompogo

Chrome MV3 extension prototype: Pogostuck-style pogo hopping (Rapier 2D wasm) on top of any web page, using visible DOM elements as terrain.

Feasibility study for a year-end LT. Physics parameters come from nyatinte/nyatinte.com PR #202 (`/pogo`).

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
