import type { BinarizeMode, ContourParams } from "../contour/types";
import type { PogoConfig } from "./pogo";
import type { LayerState } from "./render";
import type { SourceKind } from "./stage-source";

export type TerrainToggles = {
  oriented: boolean;
  guards: boolean;
};

export type ScanStats = {
  captureMs: number;
  binarizeMs: number;
  marchingMs: number;
  chainMs: number;
  simplifyMs: number;
  rapierMs: number;
  contourCount: number;
  segmentCount: number;
};

export type PanelState = {
  source: SourceKind;
  params: ContourParams;
  terrain: TerrainToggles;
  pogo: PogoConfig;
  layers: LayerState;
};

export type PanelHandlers = {
  onSource(kind: SourceKind): void;
  onParams(patch: Partial<ContourParams>): void;
  onTerrain(patch: Partial<TerrainToggles>): void;
  onPogo(patch: Partial<PogoConfig>): void;
  onLayers(patch: Partial<LayerState>): void;
  onRescan(): void;
};

export type Panel = {
  updateStats(stats: ScanStats): void;
  setMessage(text: string, isError: boolean): void;
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function section(title: string): HTMLElement {
  const wrapper = element("section", "panel-section");
  wrapper.append(element("h3", undefined, title));
  return wrapper;
}

function row(labelText: string, control: HTMLElement): HTMLElement {
  const wrapper = element("label", "panel-row");
  wrapper.append(element("span", "panel-label", labelText), control);
  return wrapper;
}

function checkbox(
  labelText: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
): HTMLElement {
  const input = element("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  return row(labelText, input);
}

function select<T extends string>(
  labelText: string,
  options: ReadonlyArray<readonly [T, string]>,
  value: T,
  onChange: (next: T) => void,
): HTMLElement {
  const node = element("select");
  for (const [optionValue, optionLabel] of options) {
    const option = element("option", undefined, optionLabel);
    option.value = optionValue;
    node.append(option);
  }
  node.value = value;
  node.addEventListener("change", () => onChange(node.value as T));
  return row(labelText, node);
}

function slider(
  labelText: string,
  min: number,
  max: number,
  step: number,
  value: number,
  format: (value: number) => string,
  onInput: (value: number) => void,
): HTMLElement {
  const input = element("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const output = element("span", "panel-value", format(value));
  input.addEventListener("input", () => {
    const next = Number(input.value);
    output.textContent = format(next);
    onInput(next);
  });
  const wrapper = element("label", "panel-row panel-row-slider");
  wrapper.append(
    element("span", "panel-label", labelText),
    input,
    output,
  );
  return wrapper;
}

const LAYER_LABELS: ReadonlyArray<readonly [keyof LayerState, string]> = [
  ["image", "image"],
  ["mask", "mask"],
  ["raw", "raw polylines"],
  ["simplified", "simplified polylines"],
  ["debugRender", "rapier debugRender"],
  ["normals", "outward normals"],
  ["playerDebug", "player debug"],
];

export function createPanel(
  root: HTMLElement,
  state: PanelState,
  handlers: PanelHandlers,
): Panel {
  root.textContent = "";
  const header = element("div", "panel-header");
  header.append(element("strong", undefined, "contour pogo"));
  const collapse = element("button", "panel-collapse", "hide");
  collapse.type = "button";
  collapse.addEventListener("click", () => {
    const collapsed = root.classList.toggle("collapsed");
    collapse.textContent = collapsed ? "show" : "hide";
  });
  header.append(collapse);
  root.append(header);

  const body = element("div", "panel-body");
  root.append(body);

  const sourceSection = section("source");
  sourceSection.append(
    select(
      "stage",
      [
        ["builtin", "built-in stage"],
        ["image", "image file"],
        ["screen", "screen snapshot"],
      ],
      state.source,
      (value) => handlers.onSource(value as SourceKind),
    ),
  );
  body.append(sourceSection);

  const contourSection = section("contours");
  contourSection.append(
    select(
      "grid",
      [
        ["640x360", "640 x 360"],
        ["320x180", "320 x 180"],
      ],
      `${state.params.gridWidth}x${state.params.gridHeight}`,
      (value) => {
        const [width, height] = value.split("x").map(Number);
        handlers.onParams({ gridHeight: height, gridWidth: width });
      },
    ),
    select(
      "mode",
      [
        ["luminance", "luminance"],
        ["sobel", "sobel"],
      ],
      state.params.mode,
      (value) => handlers.onParams({ mode: value as BinarizeMode }),
    ),
    slider("threshold", 0, 255, 1, state.params.threshold, String, (value) =>
      handlers.onParams({ threshold: value }),
    ),
    checkbox("invert", state.params.invert, (checked) =>
      handlers.onParams({ invert: checked }),
    ),
    slider("blurRadius", 0, 4, 1, state.params.blurRadius, String, (value) =>
      handlers.onParams({ blurRadius: value }),
    ),
    slider("dilateRadius", 0, 4, 1, state.params.dilateRadius, String, (value) =>
      handlers.onParams({ dilateRadius: value }),
    ),
    slider(
      "simplifyEpsilon",
      0,
      12,
      0.5,
      state.params.simplifyEpsilon,
      (value) => value.toFixed(1),
      (value) => handlers.onParams({ simplifyEpsilon: value }),
    ),
    slider(
      "minPerimeter",
      0,
      200,
      2,
      state.params.minPerimeter,
      String,
      (value) => handlers.onParams({ minPerimeter: value }),
    ),
    checkbox("oriented polylines", state.terrain.oriented, (checked) =>
      handlers.onTerrain({ oriented: checked }),
    ),
    checkbox("guards", state.terrain.guards, (checked) =>
      handlers.onTerrain({ guards: checked }),
    ),
    checkbox("manualOnly (Space to charge)", state.pogo.manualOnly, (checked) =>
      handlers.onPogo({ manualOnly: checked }),
    ),
    checkbox("freeRotation", state.pogo.freeRotation, (checked) =>
      handlers.onPogo({ freeRotation: checked }),
    ),
  );
  const rescan = element("button", "panel-button", "re-scan");
  rescan.type = "button";
  rescan.addEventListener("click", () => handlers.onRescan());
  contourSection.append(rescan);
  body.append(contourSection);

  const pogoSection = section("pogo");
  pogoSection.append(
    slider("gravity", 400, 2200, 50, state.pogo.gravity, String, (value) =>
      handlers.onPogo({ gravity: value }),
    ),
    slider("minJump", 200, 700, 10, state.pogo.minJumpSpeed, String, (value) =>
      handlers.onPogo({ minJumpSpeed: value }),
    ),
    slider("maxJump", 500, 1300, 10, state.pogo.maxJumpSpeed, String, (value) =>
      handlers.onPogo({ maxJumpSpeed: value }),
    ),
    slider(
      "maxGripAngle",
      10,
      85,
      1,
      Math.round((state.pogo.maxGripAngle * 180) / Math.PI),
      (value) => `${value}deg`,
      (value) => handlers.onPogo({ maxGripAngle: (value * Math.PI) / 180 }),
    ),
    slider(
      "stickDirWeight",
      0,
      1,
      0.05,
      state.pogo.stickDirWeight,
      (value) => value.toFixed(2),
      (value) => handlers.onPogo({ stickDirWeight: value }),
    ),
  );
  body.append(pogoSection);

  const layerSection = section("layers");
  for (const [key, label] of LAYER_LABELS) {
    layerSection.append(
      checkbox(label, state.layers[key], (checked) =>
        handlers.onLayers({ [key]: checked }),
      ),
    );
  }
  body.append(layerSection);

  const statsSection = section("scan");
  const statLabels: ReadonlyArray<readonly [keyof ScanStats, string]> = [
    ["captureMs", "capture"],
    ["binarizeMs", "binarize"],
    ["marchingMs", "marching"],
    ["chainMs", "chain"],
    ["simplifyMs", "simplify"],
    ["rapierMs", "rapier"],
    ["contourCount", "contours"],
    ["segmentCount", "segments"],
  ];
  const statValues = new Map<keyof ScanStats, HTMLElement>();
  for (const [key, label] of statLabels) {
    const line = element("div", "stat-row");
    const value = element("span", "stat-value", "-");
    statValues.set(key, value);
    line.append(element("span", undefined, label), value);
    statsSection.append(line);
  }
  const message = element("div", "panel-message", "");
  statsSection.append(message);
  body.append(statsSection);

  return {
    setMessage(text: string, isError: boolean): void {
      message.textContent = text;
      message.className = isError ? "panel-message error" : "panel-message";
    },
    updateStats(stats: ScanStats): void {
      for (const [key] of statLabels) {
        const target = statValues.get(key);
        if (!target) {
          continue;
        }
        const value = stats[key];
        target.textContent = key.endsWith("Ms")
          ? `${value.toFixed(1)} ms`
          : String(value);
      }
    },
  };
}
