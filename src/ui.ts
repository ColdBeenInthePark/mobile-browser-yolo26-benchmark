import type { AllStats } from './timer';

const $ = (id: string) => document.getElementById(id)!;

export function setStatus(msg: string): void {
  $('status').textContent = msg;
}

export function setBadge(ep: 'webgpu' | 'wasm' | 'unknown' | 'error'): void {
  const el = $('badge');
  el.className = '';
  if (ep === 'webgpu') {
    el.textContent = 'WebGPU: ON';
    el.classList.add('active');
  } else if (ep === 'wasm') {
    el.textContent = 'WebGPU: WASM fallback';
    el.classList.add('fallback');
  } else if (ep === 'error') {
    el.textContent = 'WebGPU: Error';
    el.classList.add('error');
  } else {
    el.textContent = 'WebGPU: —';
  }
}

export function setControlsRunning(running: boolean): void {
  ($('btn-start')  as HTMLButtonElement).disabled =  running;
  ($('btn-stop')   as HTMLButtonElement).disabled = !running;
  ($('btn-export') as HTMLButtonElement).disabled =  running;
  ($('model-select') as HTMLSelectElement).disabled = running;
  ($('device-select') as HTMLSelectElement).disabled = running;
}

export function updateHUD(stats: AllStats, last: {
  capture: number; preprocess: number; inference: number;
  postprocess: number; render: number; e2e: number;
} | null): void {
  if (!last) return;

  const fmt  = (v: number) => v.toFixed(1);
  const fmtP = (v: number) => `p95 ${v.toFixed(1)}ms`;

  ($('hud-fps') as HTMLElement).innerHTML  = `${stats.fps}<span>fps</span>`;
  ($('hud-e2e') as HTMLElement).textContent = `E2E ${fmt(last.e2e)}ms`;

  ($('hud-cap')     as HTMLElement).innerHTML  = `${fmt(last.capture)}<span>ms</span>`;
  ($('hud-cap-p95') as HTMLElement).textContent = fmtP(stats.capture.p95);

  ($('hud-pre')     as HTMLElement).innerHTML  = `${fmt(last.preprocess)}<span>ms</span>`;
  ($('hud-pre-p95') as HTMLElement).textContent = fmtP(stats.preprocess.p95);

  ($('hud-inf')     as HTMLElement).innerHTML  = `${fmt(last.inference)}<span>ms</span>`;
  ($('hud-inf-p95') as HTMLElement).textContent = fmtP(stats.inference.p95);

  ($('hud-post')     as HTMLElement).innerHTML  = `${fmt(last.postprocess)}<span>ms</span>`;
  ($('hud-post-p95') as HTMLElement).textContent = fmtP(stats.postprocess.p95);

  ($('hud-ren')     as HTMLElement).innerHTML  = `${fmt(last.render)}<span>ms</span>`;
  ($('hud-ren-p95') as HTMLElement).textContent = fmtP(stats.render.p95);
}

export function updateMemBar(usedMB: number, maxMB = 1200): void {
  const bar = $('mem-bar') as HTMLElement;
  if (!Number.isFinite(usedMB)) {
    bar.style.width = '0%';
    bar.className = '';
    return;
  }
  const pct = Math.min(100, (usedMB / maxMB) * 100);
  bar.style.width = `${pct}%`;
  bar.className = pct > 90 ? 'danger' : pct > 70 ? 'warn' : '';
}

export function downloadCSV(csv: string, modelKey: string, device: string): void {
  const blob = new Blob([csv], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `yolo26${modelKey}_${device}_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
