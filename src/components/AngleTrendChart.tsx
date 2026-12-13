/**
 * 即時關節角度折線圖元件（AngleTrendChart）。
 *
 * 專為電腦演示雙欄儀表板設計之零外部相依 SVG 向量動態圖表：
 * - 主曲線（亮青色）：深蹲膝關節夾角 / 二頭肌彎舉肘關節夾角
 * - 輔曲線（琥珀橘）：深蹲軀幹前傾角 / 彎舉大臂晃動角
 * - 水平參考虛線：標示該動作之起始站立/伸直角度與達標收縮/下蹲底部閾值，上台投影一目了然。
 */

import React from 'react';
import {
  CURL_EXTEND_ANGLE,
  CURL_FLEX_ANGLE,
  PRESS_READY_ELBOW_ANGLE,
  PRESS_TOP_ELBOW_ANGLE,
  SQUAT_BOTTOM_ANGLE,
  SQUAT_STAND_ANGLE,
} from '../config/constants';
import type { AnglePoint, ExerciseKey } from '../types/fitness';

interface AngleTrendChartProps {
  exerciseKey: ExerciseKey;
  history: AnglePoint[];
}

export const AngleTrendChart: React.FC<AngleTrendChartProps> = ({
  exerciseKey,
  history,
}) => {
  const width = 420;
  const height = 165;
  const padLeft = 34;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const isSquat = exerciseKey === 'squat';
  const isPress = exerciseKey === 'press';
  const highThresh = isSquat
    ? SQUAT_STAND_ANGLE
    : isPress
      ? PRESS_TOP_ELBOW_ANGLE
      : CURL_EXTEND_ANGLE;
  const lowThresh = isSquat
    ? SQUAT_BOTTOM_ANGLE
    : isPress
      ? PRESS_READY_ELBOW_ANGLE
      : CURL_FLEX_ANGLE;
  const highLabel = isSquat
    ? `站立 ${highThresh}°`
    : isPress
      ? `推直達標 ${highThresh}°`
      : `伸直 ${highThresh}°`;
  const lowLabel = isSquat
    ? `達標閾值 ${lowThresh}°`
    : isPress
      ? `起始預備 ${lowThresh}°`
      : `達標閾值 ${lowThresh}°`;
  const primaryLabel = isSquat ? '膝關節角' : '肘關節角';
  const secondaryLabel = isSquat ? '軀幹傾角' : isPress ? '軀幹傾角' : '大臂擺角';

  const toY = (deg: number) => {
    const clamped = Math.max(0, Math.min(180, deg));
    return padTop + plotH - (clamped / 180) * plotH;
  };

  const maxPoints = Math.max(2, history.length);
  const buildPath = (selector: (pt: AnglePoint) => number | null): string => {
    const cmds: string[] = [];
    let penDown = false;
    history.forEach((pt, idx) => {
      const val = selector(pt);
      if (val === null || Number.isNaN(val)) {
        penDown = false;
        return;
      }
      const x = padLeft + (idx / (maxPoints - 1)) * plotW;
      const y = toY(val);
      cmds.push(`${penDown ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`);
      penDown = true;
    });
    return cmds.join(' ');
  };

  const primaryPath = buildPath((p) => p.primary);
  const secondaryPath = buildPath((p) => p.secondary);

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-3.5 shadow-inner">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-200">即時關節角度軌跡（最近 90 幀）</span>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-cyan-300">
            <span className="inline-block h-2 w-2 rounded-full bg-cyan-400" />
            {primaryLabel}
          </span>
          <span className="flex items-center gap-1.5 text-amber-300">
            <span className="inline-block h-2 w-2 rounded-full bg-amber-400" />
            {secondaryLabel}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-40 w-full overflow-visible select-none"
      >
        {/* 背景水平刻度線 */}
        {[0, 45, 90, 135, 180].map((deg) => {
          const y = toY(deg);
          return (
            <g key={deg}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(148, 163, 184, 0.14)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-500 text-[9px]"
              >
                {deg}°
              </text>
            </g>
          );
        })}

        {/* 動作起始與達標角度閾值虛線 */}
        <line
          x1={padLeft}
          y1={toY(highThresh)}
          x2={width - padRight}
          y2={toY(highThresh)}
          stroke="rgba(52, 211, 153, 0.45)"
          strokeDasharray="4 3"
          strokeWidth="1"
        />
        <text
          x={width - padRight - 2}
          y={toY(highThresh) - 3}
          textAnchor="end"
          className="fill-emerald-400/80 text-[9px]"
        >
          {highLabel}
        </text>

        <line
          x1={padLeft}
          y1={toY(lowThresh)}
          x2={width - padRight}
          y2={toY(lowThresh)}
          stroke="rgba(34, 211, 238, 0.5)"
          strokeDasharray="4 3"
          strokeWidth="1"
        />
        <text
          x={width - padRight - 2}
          y={toY(lowThresh) + 10}
          textAnchor="end"
          className="fill-cyan-400/90 text-[9px]"
        >
          {lowLabel}
        </text>

        {/* 輔助角曲線 */}
        {secondaryPath && (
          <path
            d={secondaryPath}
            fill="none"
            stroke="#fbbf24"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.85"
          />
        )}

        {/* 主要角曲線 */}
        {primaryPath && (
          <path
            d={primaryPath}
            fill="none"
            stroke="#22d3ee"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </div>
  );
};
