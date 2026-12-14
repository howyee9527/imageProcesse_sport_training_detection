/**
 * 動作開始偵測前之標準動作規格說明元件（ExerciseSpecModal）。
 *
 * 於啟動偵測前、切換動作模式或載入本地測試影片時先行呈現：
 * - 鏡頭擺位與核心追蹤關節說明
 * - SDD 標準起始角度、達標閾值、安全上限與建議節奏規格
 * - 系統自動偵測之常見錯誤姿勢與糾正方式
 * 點擊「我已了解，開始偵測」後方正式啟動骨架分析與計數（本地影片亦同步開始播放偵測）。
 */

import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  Clock,
  Film,
  Play,
  Target,
  X,
} from 'lucide-react';
import { EXERCISE_SPECS } from '../config/constants';
import type { ExerciseKey } from '../types/fitness';

interface ExerciseSpecModalProps {
  exerciseKey: ExerciseKey;
  isOpen: boolean;
  isVideoMode: boolean;
  videoFileName: string | null;
  autoShowOnSwitch: boolean;
  onSelectExercise: (key: ExerciseKey) => void;
  onToggleAutoShow: (checked: boolean) => void;
  onStartDetection: () => void;
  onClose?: () => void;
}

export const ExerciseSpecModal: React.FC<ExerciseSpecModalProps> = ({
  exerciseKey,
  isOpen,
  isVideoMode,
  videoFileName,
  autoShowOnSwitch,
  onSelectExercise,
  onToggleAutoShow,
  onStartDetection,
  onClose,
}) => {
  if (!isOpen) return null;

  const spec = EXERCISE_SPECS[exerciseKey];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A0A0B]/85 p-3 backdrop-blur-md sm:p-6">
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-[#141416] shadow-2xl">
        {/* 頂部標題列 */}
        <div className="flex items-start justify-between gap-3 bg-[#1C1C1F]/70 px-6 py-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#D4FF00]">
              <BookOpen className="h-4 w-4" />
              <span>標準動作指南</span>
              {isVideoMode && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#D4FF00]/15 px-2.5 py-0.5 text-[10px] text-[#D4FF00]">
                  <Film className="h-3 w-3" />
                  本地影片{videoFileName ? `：${videoFileName}` : ''}
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-xl font-bold text-white">
              {spec.nameZh}{' '}
              <span className="text-sm font-medium text-zinc-400">{spec.nameEn}</span>
            </h2>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉規格說明"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#27272A] text-zinc-300 transition hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* 內容捲動區 */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
          {/* 乾淨膠囊動作切換器 */}
          <div className="grid grid-cols-3 gap-1 rounded-full bg-[#0A0A0B] p-1">
            <button
              type="button"
              onClick={() => onSelectExercise('squat')}
              className={`rounded-full py-2 text-xs font-semibold transition ${
                exerciseKey === 'squat'
                  ? 'bg-[#D4FF00] text-[#0A0A0B]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              深蹲 Squat
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('curl')}
              className={`rounded-full py-2 text-xs font-semibold transition ${
                exerciseKey === 'curl'
                  ? 'bg-[#D4FF00] text-[#0A0A0B]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              二頭彎舉 Curl
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('press')}
              className={`rounded-full py-2 text-xs font-semibold transition ${
                exerciseKey === 'press'
                  ? 'bg-[#D4FF00] text-[#0A0A0B]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              過頭肩推 Press
            </button>
          </div>

          <p className="leading-relaxed text-zinc-300">{spec.summaryZh}</p>

          {/* 拍攝擺位與核心追蹤關節 */}
          <div className="rounded-2xl bg-[#1C1C1F] p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Camera className="h-4 w-4 text-[#D4FF00]" />
              鏡頭擺位與追蹤關節
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{spec.cameraSetupZh}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {spec.coreJointsZh.map((joint) => (
                <span
                  key={joint}
                  className="rounded-full bg-[#141416] px-3 py-1 text-[11px] font-medium text-zinc-200"
                >
                  {joint}
                </span>
              ))}
            </div>
          </div>

          {/* 標準角度與節奏規格 */}
          <div className="rounded-2xl bg-[#1C1C1F] p-4">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-white">
              <Target className="h-4 w-4 text-[#D4FF00]" />
              達標角度與判定標準
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {spec.angleSpecs.map((item) => (
                <div key={item.label} className="rounded-xl bg-[#141416] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-400">{item.label}</span>
                    <span className="font-display text-sm font-bold text-[#D4FF00]">
                      {item.target}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-zinc-300">{item.detail}</p>
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-[#141416] px-3.5 py-2.5 text-[11px] text-zinc-300">
              <Clock className="h-3.5 w-3.5 shrink-0 text-[#D4FF00]" />
              <span>{spec.tempoSpecZh}</span>
            </div>
          </div>

          {/* 自動偵測之常見錯誤姿勢 */}
          <div className="rounded-2xl bg-[#1C1C1F] p-4">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-white">
              <AlertTriangle className="h-4 w-4 text-[#FF453A]" />
              常見姿勢提醒與修正要領
            </div>
            <div className="space-y-2">
              {spec.commonFaults.map((fault) => (
                <div
                  key={fault.title}
                  className="flex flex-col gap-1 rounded-xl bg-[#141416] px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <span className="font-semibold text-[#FF453A]">{fault.title}</span>
                    <span className="ml-2 text-[11px] text-zinc-500">({fault.trigger})</span>
                  </div>
                  <span className="flex items-center gap-1 text-[11px] font-medium text-zinc-200">
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[#D4FF00]" />
                    {fault.fix}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 底部操作列 */}
        <div className="flex flex-col gap-3 bg-[#1C1C1F]/70 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-400 select-none">
            <input
              type="checkbox"
              checked={autoShowOnSwitch}
              onChange={(e) => onToggleAutoShow(e.target.checked)}
              className="h-4 w-4 rounded accent-[#D4FF00]"
            />
            切換動作或載入影片時自動顯示指南
          </label>

          <button
            type="button"
            onClick={onStartDetection}
            className="flex items-center justify-center gap-2 rounded-full bg-[#D4FF00] px-7 py-2.5 text-sm font-bold text-[#0A0A0B] transition hover:brightness-95 active:scale-[0.98]"
          >
            <Play className="h-4 w-4 fill-current" />
            {isVideoMode ? '開始分析本地影片' : '開始訓練'}
          </button>
        </div>
      </div>
    </div>
  );
};
