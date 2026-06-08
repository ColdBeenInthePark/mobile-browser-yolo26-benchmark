import type * as ort from 'onnxruntime-web';
import type { PadInfo } from './preprocess';
import { MODEL_INPUT_SIZE } from './preprocess';

export interface Detection {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  score: number;
  classId: number;
  label: string;
}

// COCO 80 클래스 레이블
export const COCO_LABELS = [
  'person','bicycle','car','motorcycle','airplane','bus','train','truck','boat',
  'traffic light','fire hydrant','stop sign','parking meter','bench','bird','cat',
  'dog','horse','sheep','cow','elephant','bear','zebra','giraffe','backpack',
  'umbrella','handbag','tie','suitcase','frisbee','skis','snowboard','sports ball',
  'kite','baseball bat','baseball glove','skateboard','surfboard','tennis racket',
  'bottle','wine glass','cup','fork','knife','spoon','bowl','banana','apple',
  'sandwich','orange','broccoli','carrot','hot dog','pizza','donut','cake',
  'chair','couch','potted plant','bed','dining table','toilet','tv','laptop',
  'mouse','remote','keyboard','cell phone','microwave','oven','toaster','sink',
  'refrigerator','book','clock','vase','scissors','teddy bear','hair drier','toothbrush',
];

const CONF_THRESHOLD = 0.25;

/**
 * NMS 내장형 YOLO ONNX 출력 디코딩
 *
 * 출력 형태: [1, N, 6]
 *   - N    : 최대 탐지 수 (예: 300), 빈 슬롯은 confidence=0
 *   - 6    : [x1, y1, x2, y2, confidence, class_id]
 *   - 좌표 : letterbox 적용된 640×640 입력 기준 픽셀
 *   - NMS  : 모델 내부에서 이미 처리됨 → 별도 NMS 불필요
 */
export function postprocess(
  outputTensor: ort.Tensor,
  padInfo: PadInfo,
  confThreshold = CONF_THRESHOLD,
): Detection[] {
  const data = outputTensor.data as Float32Array;
  // dims: [1, num_detections, 6]
  const numDetections = outputTensor.dims[1] as number;

  const detections: Detection[] = [];

  for (let i = 0; i < numDetections; i++) {
    const base = i * 6;
    const conf    = data[base + 4];

    // confidence가 임계치 미만이거나 0이면 빈 슬롯
    if (conf < confThreshold) continue;

    // 640×640 letterbox 기준 좌표
    const x1_inp = data[base + 0];
    const y1_inp = data[base + 1];
    const x2_inp = data[base + 2];
    const y2_inp = data[base + 3];
    const classId = Math.round(data[base + 5]);

    // letterbox → 원본 이미지 좌표로 역변환
    const x1 = Math.max(0,          (x1_inp - padInfo.pad_x) / padInfo.scale);
    const y1 = Math.max(0,          (y1_inp - padInfo.pad_y) / padInfo.scale);
    const x2 = Math.min(padInfo.src_w, (x2_inp - padInfo.pad_x) / padInfo.scale);
    const y2 = Math.min(padInfo.src_h, (y2_inp - padInfo.pad_y) / padInfo.scale);

    if (x2 <= x1 || y2 <= y1) continue;

    detections.push({
      x1, y1, x2, y2,
      score: conf,
      classId,
      label: COCO_LABELS[classId] ?? `cls_${classId}`,
    });
  }

  return detections;
}

/** 출력 텐서 형상 로깅 (디버그용) */
export function logOutputShape(t: ort.Tensor): void {
  console.info('[postprocess] output shape:', t.dims, 'type:', t.type, `(input size: ${MODEL_INPUT_SIZE})`);
}
