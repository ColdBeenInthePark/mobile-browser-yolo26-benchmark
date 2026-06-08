// YOLO 입력 크기 (정사각형)
export const MODEL_INPUT_SIZE = 640;

/**
 * HTMLVideoElement → Float32Array (NCHW: 1×3×640×640)
 * OffscreenCanvas(미지원 시 일반 Canvas)로 리사이즈 후 정규화한다.
 * 픽셀 값을 [0, 255] → [0, 1.0] 으로 정규화.
 */
type Canvas2DTarget = OffscreenCanvas | HTMLCanvasElement;
type Canvas2DContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

interface PreprocessState {
  canvas: Canvas2DTarget;
  ctx: Canvas2DContext;
  tensor: Float32Array;
}

let state: PreprocessState | null = null;

function createCanvas(size: number): Canvas2DTarget {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(size, size);
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function getState(): PreprocessState {
  if (state) return state;

  const canvas = createCanvas(MODEL_INPUT_SIZE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as Canvas2DContext | null;
  if (!ctx) {
    throw new Error('2D Canvas context를 생성할 수 없습니다.');
  }

  state = {
    canvas,
    ctx,
    tensor: new Float32Array(3 * MODEL_INPUT_SIZE * MODEL_INPUT_SIZE),
  };
  return state;
}

export function releasePreprocessResources(): void {
  if (!state) return;

  // 세션 사이에는 640x640 backing store와 Float32Array 참조를 내려놓는다.
  state.canvas.width = 0;
  state.canvas.height = 0;
  state = null;
}

export function preprocess(video: HTMLVideoElement): { tensor: Float32Array; padInfo: PadInfo } {
  const src_w = video.videoWidth;
  const src_h = video.videoHeight;

  // letterbox 패딩 계산 (비율 유지 리사이즈)
  const scale  = Math.min(MODEL_INPUT_SIZE / src_w, MODEL_INPUT_SIZE / src_h);
  const new_w  = Math.round(src_w * scale);
  const new_h  = Math.round(src_h * scale);
  const pad_x  = Math.floor((MODEL_INPUT_SIZE - new_w) / 2);
  const pad_y  = Math.floor((MODEL_INPUT_SIZE - new_h) / 2);

  const { canvas, ctx, tensor } = getState();

  // fallback canvas는 크기 변경이 가능한 요소이므로 방어적으로 고정한다.
  if (canvas.width !== MODEL_INPUT_SIZE || canvas.height !== MODEL_INPUT_SIZE) {
    canvas.width = MODEL_INPUT_SIZE;
    canvas.height = MODEL_INPUT_SIZE;
  }

  // 배경을 회색(114)으로 채운 뒤 리사이즈된 프레임을 letterbox 위치에 그린다
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE);
  ctx.drawImage(video, pad_x, pad_y, new_w, new_h);

  const imgData = ctx.getImageData(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE);
  const { data } = imgData; // RGBA interleaved

  const pixels   = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;

  for (let i = 0; i < pixels; i++) {
    tensor[0 * pixels + i] = data[i * 4 + 0] / 255.0; // R
    tensor[1 * pixels + i] = data[i * 4 + 1] / 255.0; // G
    tensor[2 * pixels + i] = data[i * 4 + 2] / 255.0; // B
  }

  return {
    tensor,
    padInfo: { scale, pad_x, pad_y, new_w, new_h, src_w, src_h },
  };
}

export interface PadInfo {
  scale: number;
  pad_x: number;
  pad_y: number;
  new_w: number;
  new_h: number;
  src_w: number;
  src_h: number;
}
