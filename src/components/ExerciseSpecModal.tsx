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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-md sm:p-6">
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-cyan-500/35 bg-slate-900/95 shadow-2xl shadow-cyan-950/50">
        {/* 頂部標題列 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 bg-slate-950/70 px-5 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-cyan-400">
              <BookOpen className="h-4 w-4" />
              <span>偵測前標準動作規格說明（SDD 規範）</span>
              {isVideoMode && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">
                  <Film className="h-3 w-3" />
                  本地影片模式{videoFileName ? `：${videoFileName}` : ''}
                </span>
              )}
            </div>
            <h2 className="mt-1 text-xl font-black text-white">
              {spec.nameZh}{' '}
              <span className="text-sm font-semibold text-slate-400">{spec.nameEn}</span>
            </h2>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉規格說明"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-300 hover:border-cyan-400/60 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* 內容捲動區 */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {/* 快速切換動作預覽 */}
          <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 p-1.5">
            <button
              type="button"
              onClick={() => onSelectExercise('squat')}
              className={`rounded-xl py-2 text-xs font-bold transition ${
                exerciseKey === 'squat'
                  ? 'bg-cyan-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              [1] 深蹲 Squat
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('curl')}
              className={`rounded-xl py-2 text-xs font-bold transition ${
                exerciseKey === 'curl'
                  ? 'bg-cyan-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              [2] 彎舉 Curl
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('press')}
              className={`rounded-xl py-2 text-xs font-bold transition ${
                exerciseKey === 'press'
                  ? 'bg-cyan-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              [3] 肩推 Press
            </button>
          </div>

          <p className="leading-relaxed text-slate-300">{spec.summaryZh}</p>

          {/* 拍攝擺位與核心追蹤關節 */}
          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-300">
              <Camera className="h-4 w-4" />
              拍攝擺位與核心追蹤關節
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{spec.cameraSetupZh}</p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {spec.coreJointsZh.map((joint) => (
                <span
                  key={joint}
                  className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-200"
                >
                  {joint}
                </span>
              ))}
            </div>
          </div>

          {/* 標準角度與節奏規格 */}
          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-emerald-300">
              <Target className="h-4 w-4" />
              標準動作角度與判定規格
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {spec.angleSpecs.map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-slate-800/90 bg-slate-900/75 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">{item.label}</span>
                    <span className="font-mono text-xs font-bold text-emerald-300">
                      {item.target}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-slate-300">{item.detail}</p>
                </div>
              ))}
            </div>
            <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-[11px] text-amber-200">
              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{spec.tempoSpecZh}</span>
            </div>
          </div>

          {/* 自動偵測之常見錯誤姿勢 */}
          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-red-300">
              <AlertTriangle className="h-4 w-4" />
              系統自動偵測之常見錯誤與改善要點
            </div>
            <div className="space-y-1.5">
              {spec.commonFaults.map((fault) => (
                <div
                  key={fault.title}
                  className="flex flex-col gap-0.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <span className="font-bold text-red-300">{fault.title}</span>
                    <span className="ml-2 text-[11px] text-slate-400">({fault.trigger})</span>
                  </div>
                  <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-300">
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    {fault.fix}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 底部操作列 */}
        <div className="flex flex-col gap-3 border-t border-slate-800 bg-slate-950/80 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400 select-none">
            <input
              type="checkbox"
              checked={autoShowOnSwitch}
              onChange={(e) => onToggleAutoShow(e.target.checked)}
              className="h-4 w-4 rounded border-slate-600 accent-cyan-400"
            />
            切換動作或載入影片時自動顯示規格說明
          </label>

          <button
            type="button"
            onClick={onStartDetection}
            className="flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-6 py-2.5 text-sm font-black text-slate-950 shadow-lg shadow-cyan-500/25 transition hover:brightness-110 active:scale-[0.98]"
          >
            <Play className="h-4 w-4 fill-current" />
            {isVideoMode ? '我已了解，開始偵測本地影片' : '我已了解，開始偵測'}
          </button>
        </div>
      </div>
    </div>
  );
};
