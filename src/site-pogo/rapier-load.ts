import { loadRapier as loadRapierFrom, type RapierApi } from "../contour-demo/rapier";

export type { RapierApi };

export function loadRapier(): Promise<RapierApi> {
  return loadRapierFrom("./rapier_wasm2d_bg.wasm");
}
