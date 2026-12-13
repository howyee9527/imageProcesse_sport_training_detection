/**
 * 期末報告實驗數據 CSV 匯出與骨架對比截圖 PNG 下載模組（Experiment Exporter）。
 *
 * - CSV 檔案開頭寫入 UTF-8 BOM (\uFEFF)，確保 Microsoft Excel 直接開啟繁體中文不亂碼。
 * - PNG 截圖將底層影像 Canvas（含 Before/After 分割畫面）與頂層骨架 HUD Canvas 合併為單張高畫質圖片下載。
 */

import type { CsvLogRecord, RepRecord } from '../types/fitness';

function formatTimestampForFilename(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function escapeCsvCell(value: string | number | boolean | null): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * 將實驗記錄陣列匯出為 .csv 並觸發瀏覽器自動下載。
 */
export function exportExperimentCsv(records: CsvLogRecord[], tag = 'fitness'): void {
  if (records.length === 0) return;

  const headers = [
    'frame_idx',
    'timestamp',
    'exercise',
    'active_side',
    'stage',
    'rep_count',
    'preprocess_mode',
    'fps',
    'preprocess_ms',
    'inference_ms',
    'raw_core_visibility',
    'preproc_core_visibility',
    'all_visibility',
    'raw_jitter_px',
    'jitter_px',
    'low_conf_ratio_pct',
    'primary_angle',
    'secondary_angle',
    'is_form_valid',
    'warnings',
    'latest_advice',
  ];

  const rows = records.map((r) =>
    [
      r.frameIdx,
      r.timestamp,
      r.exercise,
      r.activeSide,
      r.stage,
      r.repCount,
      r.preprocessMode,
      r.fps.toFixed(2),
      r.preprocessMs.toFixed(2),
      r.inferenceMs.toFixed(2),
      r.rawCoreVisibility.toFixed(4),
      r.preprocCoreVisibility.toFixed(4),
      r.allVisibility.toFixed(4),
      r.rawJitterPx.toFixed(3),
      r.jitterPx.toFixed(3),
      r.lowConfRatioPct.toFixed(2),
      r.primaryAngle !== null ? r.primaryAngle.toFixed(2) : '',
      r.secondaryAngle !== null ? r.secondaryAngle.toFixed(2) : '',
      r.isFormValid ? 1 : 0,
      r.warnings,
      r.latestAdvice,
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `metrics_${tag}_${formatTimestampForFilename()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * 若未啟用逐幀 CSV 錄製，可將本次訓練各次動作評分紀錄匯出為結算摘要 CSV。
 */
export function exportWorkoutSummaryCsv(records: RepRecord[]): void {
  if (records.length === 0) return;

  const headers = [
    'timestamp',
    'exercise',
    'active_side',
    'rep_number',
    'is_completed',
    'quality',
    'duration_sec',
    'peak_primary_angle',
    'max_secondary_angle',
    'issue_codes',
    'advice',
  ];

  const rows = records.map((r) =>
    [
      r.timestamp,
      r.exerciseNameZh,
      r.activeSide,
      r.repNumber ?? '',
      r.isCompleted ? 1 : 0,
      r.quality,
      r.durationSec.toFixed(2),
      r.peakPrimaryAngle.toFixed(1),
      r.maxSecondaryAngle.toFixed(1),
      r.issueCodes.join(' | '),
      r.adviceZh,
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `workout_summary_${formatTimestampForFilename()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * 合併前處理影像 Canvas 與骨架標註 HUD Canvas，並繪製實驗資訊浮水印後下載為 .png。
 */
export function downloadSnapshotPng(
  displayCanvas: HTMLCanvasElement,
  overlayCanvas: HTMLCanvasElement,
  metaLabel: string,
): void {
  const width = displayCanvas.width;
  const height = displayCanvas.height;
  if (width === 0 || height === 0) return;

  const merged = document.createElement('canvas');
  merged.width = width;
  merged.height = height;
  const ctx = merged.getContext('2d');
  if (!ctx) return;

  // 1. 繪製底層影像（含 Before/After Split-View 分割畫面）
  ctx.drawImage(displayCanvas, 0, 0, width, height);
  // 2. 疊加頂層骨架、違規紅線與角度標籤
  ctx.drawImage(overlayCanvas, 0, 0, width, height);

  // 3. 左下角加上簡潔半透明實驗標籤浮水印，方便期末報告直接貼圖引用
  ctx.save();
  const badgeText = `AI 居家健身教練 | ${metaLabel}`;
  ctx.font = '600 13px system-ui, -apple-system, "Microsoft JhengHei", sans-serif';
  const textWidth = ctx.measureText(badgeText).width;
  const padX = 12;
  const boxH = 28;
  const boxY = height - boxH - 10;

  ctx.fillStyle = 'rgba(9, 13, 22, 0.78)';
  ctx.beginPath();
  ctx.roundRect(10, boxY, textWidth + padX * 2, boxH, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(badgeText, 10 + padX, boxY + 18);
  ctx.restore();

  const dataUrl = merged.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `snapshot_${formatTimestampForFilename()}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
