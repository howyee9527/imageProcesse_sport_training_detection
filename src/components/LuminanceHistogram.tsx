/**
 * 即時亮度直方圖對比元件（LuminanceHistogram）。
 *
 * 使用輕量 HTML5 <canvas> 即時繪製「原始畫面 (RAW)」與「YUV-CLAHE 前處理後」之 0~255 亮度分布曲線，
 * 讓期末專題演示時能直觀觀察暗部像素峰值如何被自適應直方圖均衡化拉開以提升骨架辨識度。
 */

import React, { useEffect, useRef } from 'react';
import { BarChart3 } from 'lucide-react';
import type { LuminanceHistogramData } from '../types/fitness';

interface LuminanceHistogramProps {
  data: LuminanceHistogramData | null;
  claheEnabled: boolean;
}

export const LuminanceHistogram: React.FC<LuminanceHistogramProps> = ({
  data,
  claheEnabled,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const padX = 4;
    const padTop = 8;
    const padBottom = 16;
    const plotW = w - padX * 2;
    const plotH = h - padTop - padBottom;

    ctx.clearRect(0, 0, w, h);

    // 繪製背景水平參考格線
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75, 1]) {
      const y = padTop + plotH * (1 - frac);
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(w - padX, y);
      ctx.stroke();
    }

    // 繪製 X 軸暗部/中間調/亮部標籤
    ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('0 暗部', padX, h - 3);
    ctx.textAlign = 'center';
    ctx.fillText('128', w / 2, h - 3);
    ctx.textAlign = 'right';
    ctx.fillText('255 亮部', w - padX, h - 3);

    if (!data || data.rawBins.length < 2) return;

    const drawCurve = (
      bins: number[],
      strokeStyle: string,
      fillStyle: string | CanvasGradient,
      dashed: boolean,
    ) => {
      const n = bins.length;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(padX, padTop + plotH);
      for (let i = 0; i < n; i++) {
        const x = padX + (i / (n - 1)) * plotW;
        const y = padTop + plotH * (1 - Math.min(1, Math.max(0, bins[i])));
        ctx.lineTo(x, y);
      }
      ctx.lineTo(padX + plotW, padTop + plotH);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = padX + (i / (n - 1)) * plotW;
        const y = padTop + plotH * (1 - Math.min(1, Math.max(0, bins[i])));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = dashed ? 1.5 : 2;
      ctx.stroke();
      ctx.restore();
    };

    // 1. 原始畫面亮度分布（灰白色虛線 + 半透明底）
    drawCurve(
      data.rawBins,
      'rgba(203, 213, 225, 0.85)',
      'rgba(148, 163, 184, 0.16)',
      true,
    );

    // 2. 前處理後（CLAHE）亮度分布（亮青色實線 + 漸層底）
    const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    grad.addColorStop(0, 'rgba(34, 211, 238, 0.36)');
    grad.addColorStop(1, 'rgba(34, 211, 238, 0.03)');
    drawCurve(data.procBins, '#22d3ee', grad, false);
  }, [data]);

  return (
    <div className="mt-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="flex items-center gap-1.5 font-semibold text-slate-200">
          <BarChart3 className="h-3.5 w-3.5 text-cyan-400" />
          即時亮度直方圖 (Luminance)
        </span>
        <div className="flex items-center gap-2.5 text-[10px]">
          <span className="flex items-center gap-1 text-slate-300">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-slate-300" />
            RAW
          </span>
          <span className="flex items-center gap-1 text-cyan-300">
            <span className="inline-block h-0.5 w-3 bg-cyan-400" />
            {claheEnabled ? 'YUV-CLAHE' : '當前'}
          </span>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        width={380}
        height={102}
        className="h-24 w-full rounded-lg bg-slate-900/50"
      />
    </div>
  );
};
