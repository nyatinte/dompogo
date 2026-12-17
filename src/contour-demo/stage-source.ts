import { WORLD_HEIGHT, WORLD_WIDTH } from "../contour/types";

export type SourceKind = "builtin" | "image" | "screen";

export type StageLoadResult =
  | { readonly ok: true; readonly source: CanvasImageSource }
  | { readonly ok: false; readonly message: string };

export const STAGE_BACKGROUND = "#edf1f6";
export const STAGE_SOLID = "#16202c";

function requireContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("2d canvas context unavailable");
  }
  return context;
}

function solidPolygon(
  context: CanvasRenderingContext2D,
  points: ReadonlyArray<readonly [number, number]>,
): void {
  context.beginPath();
  context.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) {
    context.lineTo(points[i][0], points[i][1]);
  }
  context.closePath();
  context.fill();
}

function solidRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  context.fillRect(x, y, width, height);
}

export function drawBuiltinStage(canvas: HTMLCanvasElement): void {
  const context = requireContext(canvas);
  context.fillStyle = STAGE_BACKGROUND;
  context.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  context.fillStyle = STAGE_SOLID;

  solidRect(context, 20, 660, WORLD_WIDTH - 40, 44);

  const ramp20 = (300 * Math.tan((20 * Math.PI) / 180)).toFixed(1);
  solidPolygon(context, [
    [120, 660],
    [420, 660 - Number(ramp20)],
    [420, 660],
  ]);

  const ramp40 = (180 * Math.tan((40 * Math.PI) / 180)).toFixed(1);
  solidPolygon(context, [
    [440, 660],
    [620, 660 - Number(ramp40)],
    [620, 660],
  ]);

  context.beginPath();
  context.arc(800, 660, 130, 0, Math.PI * 2);
  context.fill();

  const steps: Array<readonly [number, number, number, number]> = [
    [930, 630, 70, 30],
    [1000, 600, 70, 30],
    [1070, 570, 70, 30],
    [1140, 540, 70, 30],
  ];
  steps.forEach(([x, y, width, height]) => solidRect(context, x, y, width, height));

  const wallRise = (100 * Math.tan((60 * Math.PI) / 180)).toFixed(1);
  solidPolygon(context, [
    [1180, 660],
    [1280, 660 - Number(wallRise)],
    [1280, 660],
  ]);

  solidRect(context, 160, 380, 200, 26);
  solidRect(context, 500, 300, 180, 26);
  solidRect(context, 860, 250, 200, 26);

  const letters: Array<readonly [number, number, number, number]> = [
    [380, 70, 26, 100],
    [380, 70, 64, 24],
    [380, 108, 64, 22],
    [418, 70, 26, 60],
    [470, 70, 26, 100],
    [534, 70, 26, 100],
    [470, 70, 90, 24],
    [470, 146, 90, 24],
    [600, 70, 90, 24],
    [600, 70, 26, 100],
    [600, 146, 90, 24],
    [664, 112, 26, 58],
    [730, 70, 26, 100],
    [794, 70, 26, 100],
    [730, 70, 90, 24],
    [730, 146, 90, 24],
  ];
  letters.forEach(([x, y, width, height]) =>
    solidRect(context, x, y, width, height),
  );
}

function sourceSize(source: CanvasImageSource): { width: number; height: number } {
  if (source instanceof HTMLVideoElement) {
    return { height: source.videoHeight, width: source.videoWidth };
  }
  if (source instanceof HTMLImageElement) {
    return { height: source.naturalHeight, width: source.naturalWidth };
  }
  if (source instanceof HTMLCanvasElement) {
    return { height: source.height, width: source.width };
  }
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) {
    return { height: source.height, width: source.width };
  }
  return { height: WORLD_HEIGHT, width: WORLD_WIDTH };
}

export function drawSourceToStage(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  width?: number,
  height?: number,
): void {
  const context = requireContext(canvas);
  const size = sourceSize(source);
  const sourceWidth = width && width > 0 ? width : size.width;
  const sourceHeight = height && height > 0 ? height : size.height;
  const safeWidth = sourceWidth > 0 ? sourceWidth : WORLD_WIDTH;
  const safeHeight = sourceHeight > 0 ? sourceHeight : WORLD_HEIGHT;
  context.fillStyle = STAGE_BACKGROUND;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(WORLD_WIDTH / safeWidth, WORLD_HEIGHT / safeHeight);
  const drawWidth = safeWidth * scale;
  const drawHeight = safeHeight * scale;
  context.drawImage(
    source,
    (WORLD_WIDTH - drawWidth) / 2,
    (WORLD_HEIGHT - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function loadImageFile(file: File): Promise<StageLoadResult> {
  if (!file.type.startsWith("image/")) {
    return {
      message: `Unsupported file type: ${file.type || file.name} (PNG, JPEG or WebP)`,
      ok: false,
    };
  }
  try {
    const bitmap = await createImageBitmap(file);
    return { ok: true, source: bitmap };
  } catch (error) {
    return { message: `Could not decode image: ${errorMessage(error)}`, ok: false };
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

export async function captureScreenFrame(): Promise<StageLoadResult> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return { message: "Screen capture is not available in this browser.", ok: false };
  }
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      audio: false,
      video: true,
    });
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    if (video.videoWidth === 0) {
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error("video metadata failed"));
      });
    }
    await nextFrame();
    const canvas = document.createElement("canvas");
    canvas.width = WORLD_WIDTH;
    canvas.height = WORLD_HEIGHT;
    drawSourceToStage(canvas, video, video.videoWidth, video.videoHeight);
    video.pause();
    video.srcObject = null;
    return { ok: true, source: canvas };
  } catch (error) {
    return {
      message: `Screen capture failed: ${errorMessage(error)}`,
      ok: false,
    };
  } finally {
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
    }
  }
}
