/**
 * 半圓角度儀表弧線元件（AngleRadialGauge）。
 *
 * 採用 Whoop / Apple Fitness+ 風格之極簡 180° 弧形儀表，
 * 以 Barlow Condensed 等寬大數字呈現即時關節角度與動作完成進度，
 * 並以運動萊姆黃（#D4FF00）與達標區間刻度讓使用者一眼判讀距離標準深度/高度的差距。
 */

import React from 'react';
import {
  CURL_FLEX_ANGLE,
  PRESS_TOP_ELBOW_ANGLE,
  SQUAT_BOTTOM_ANGLE,
} from '../config/constants';
import type { ExerciseKey } from '../types/fitness';

interface AngleRadialGaugeProps {
  exerciseKey: ExerciseKey;
  primaryAngle: number | null;
  progress: number;
  isFormValid: boolean;
}

export const AngleRadialGauge: React.FC<AngleRadialGaugeProps> = ({
  exerciseKey,
  primaryAngle,
  progress,
  isFormValid,
}) => {
  const clampedProgress = Math.max(0, Math.min(100, progress));

  // 半圓弧幾何參數（半徑 72，圓心 (90, 86)）
  const radius = 72;
  const cx = 90;
  const cy = 86;
  const arcLength = Math.PI * radius;
  const dashOffset = arcLength * (1 - clampedProgress / 100);

  const isSquat = exerciseKey === 'squat';
  const isPress = exerciseKey === 'press';

  const jointLabel = isSquat ? '膝關節角度' : '肘關節角度';
  const targetHint = isSquat
    ? `達標 ≤ ${SQUAT_BOTTOM_ANGLE}°`
    : isPress
      ? `達標 > ${PRESS_TOP_ELBOW_ANGLE}°`
      : `達標 ≤ ${CURL_FLEX_ANGLE}°`;

  const strokeColor = !isFormValid
    ? '#FF453A'
    : clampedProgress >= 95
      ? '#D4FF00'
      : '#D4FF00';

  return (
    <div className="relative flex flex-col items-center justify-center rounded-2xl bg-[#1C1C1F] px-4 pt-4 pb-3">
      <svg
        viewBox="0 0 180 102"
        className="w-full max-w-[210px] overflow-visible select-none"
        aria-label={jointLabel}
      >
        {/* 儀表底軌弧線 */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke="#2A2A2E"
          strokeWidth="11"
          strokeLinecap="round"
        />

        {/* 右端 90%~100% 達標區間微亮標記 */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke="rgba(212, 255, 0, 0.22)"
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={`${arcLength * 0.12} ${arcLength}`}
          strokeDashoffset={-arcLength * 0.88}
        />

        {/* 動態進度弧線 */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke={strokeColor}
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={arcLength}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 80ms linear, stroke 180ms ease' }}
        />

        {/* 0% / 100% 兩端極簡刻度點 */}
        <text
          x={cx - radius}
          y={cy + 15}
          textAnchor="middle"
          className="fill-zinc-500 text-[9px] font-medium"
        >
          起始
        </text>
        <text
          x={cx + radius}
          y={cy + 15}
          textAnchor="middle"
          className="fill-[#D4FF00]/80 text-[9px] font-semibold"
        >
          達標
        </text>
      </svg>

      {/* 中央運動競技大數字 */}
      <div className="pointer-events-none -mt-[62px] flex flex-col items-center">
        <span className="font-display text-5xl font-bold leading-none tracking-tight text-white">
          {primaryAngle !== null ? `${Math.round(primaryAngle)}°` : '--°'}
        </span>
        <span className="mt-1 text-[11px] font-medium text-zinc-400">{jointLabel}</span>
      </div>

      {/* 底部達標進度與目標角提示 */}
      <div className="mt-4 flex w-full items-center justify-between text-[11px]">
        <span className="text-zinc-400">{targetHint}</span>
        <span className="font-display text-sm font-bold tracking-wide text-[#D4FF00]">
          {Math.round(clampedProgress)}%
        </span>
      </div>
    </div>
  );
};
