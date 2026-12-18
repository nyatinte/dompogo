import type { PogoInputState } from "./simulate-types";

export type PogoControl = "left" | "right" | "jump";

export function idlePogoInputState(): PogoInputState {
  return { jump: false, left: false, right: false };
}

export function applyPogoControl(
  state: PogoInputState,
  control: PogoControl,
  pressed: boolean,
): PogoInputState {
  if (state[control] === pressed) {
    return state;
  }
  return { ...state, [control]: pressed };
}

export function controlFromKeyboard(code: string): PogoControl | null {
  switch (code) {
    case "KeyA":
      return "left";
    case "KeyD":
      return "right";
    case "Space":
    case " ":
      return "jump";
    default:
      return null;
  }
}
