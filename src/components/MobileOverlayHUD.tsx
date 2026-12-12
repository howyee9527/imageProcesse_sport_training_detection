/**
 * 手機端（窄螢幕 < 1024px）專屬全螢幕 App 質感懸浮介面（MobileOverlayHUD）。
 *
 * 設計重點：
 * 1. 頂部毛玻璃控制列：深蹲 / 二頭肌彎舉一鍵切換、前後鏡頭切換（facingMode）、語音教練開關、Before/After 對比視圖與截圖。
 * 2. 底部大字體懸浮運動卡片：超大計數數字、流暢漸層角度進度條、當前階段與主/輔關節角度即時顯示，單手操作直覺順手。
 */

import React from 'react';
import {
  Camera,
  Download,
  FlipHorizontal2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ExerciseFeedback,
  ExerciseKey,
  FrameMetrics,
  PreprocessConfig,
} from '../types/fitness';

interface MobileOverlayHUDProps {
  exerciseKey: ExerciseKey;
  feedback: ExerciseFeedback;
  metrics: FrameMetrics;
  preprocessConfig: PreprocessConfig;
  voiceEnabled: boolean;
  isLogging: boolean;
  loggedCount: number;
  onSelectExercise: (key: ExerciseKey) => void;
  onToggleCameraFacing: () => void;
  onToggleVoice: () => void;
  onToggleAllPreprocess: () => void;
  onToggleSplitView: () => void;
  onReset: () => void;
  onSnapshot: () => void;
  onToggleLogging: () => void;
}

export const MobileOverlayHUD: React.FC<MobileOverlayHUDProps> = ({
  exerciseKey,
  feedback,
  metrics,
  preprocessConfig,
  voiceEnabled,
  isLogging,
  loggedCount,
  onSelectExercise,
  onToggleCameraFacing,
  onToggleVoice,
  onToggleAllPreprocess,
  onToggleSplitView,
  onReset,
  onSnapshot,
  onToggleLogging,
}) => {
  const isSquat = exerciseKey === 'squat';
  const preprocOn = preprocessConfig.enableGaussian || preprocessConfig.enableClahe;
  const primaryLabel = isSquat ? '膝角' : '肘角';
  const secondaryLabel = isSquat ? '軀幹' : '大臂';

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3 pb-5 lg:hidden">
      {/* 頂部導覽與快捷操作列 */}
      <div className="pointer-events-auto flex flex-col gap-2 pt-7">
        <div className="flex items-center justify-between gap-2">
          {/* 動作模式切換膠囊 */}
          <div className="flex rounded-full border border-slate-700/80 bg-slate-950/75 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => onSelectExercise('squat')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                isSquat
                  ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              深蹲
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('curl')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                !isSquat
                  ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              二頭肌彎舉
            </button>
          </div>

          {/* 右上功能圓鈕群：語音、前後鏡頭切換、截圖 */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleVoice}
              title="切換中文語音教練"
              className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition ${
                voiceEnabled
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                  : 'border-slate-700 bg-slate-900/75 text-slate-400'
              }`}
            >
              {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={onToggleCameraFacing}
              title="切換前 / 後鏡頭"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-700 bg-slate-900/75 text-slate-100 backdrop-blur-md active:scale-95"
            >
              <FlipHorizontal2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onSnapshot}
              title="下載當前骨架對比截圖"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-700 bg-slate-900/75 text-cyan-300 backdrop-blur-md active:scale-95"
            >
              <Camera className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 次排輕量實驗工具列：CLAHE+高斯開關、左右對比滑桿、CSV 錄製與 FPS */}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleAllPreprocess}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold backdrop-blur-md transition ${
                preprocOn
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                  : 'border-slate-700 bg-slate-900/70 text-slate-400'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              {preprocOn ? '前處理 ON' : '原圖 RAW'}
            </button>

            <button
              type="button"
              onClick={onToggleSplitView}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold backdrop-blur-md transition ${
                preprocessConfig.splitView
                  ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                  : 'border-slate-700 bg-slate-900/70 text-slate-300'
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              對比滑桿
            </button>

            <button
              type="button"
              onClick={onToggleLogging}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold backdrop-blur-md transition ${
                isLogging
                  ? 'border-red-400 bg-red-500/30 text-red-100'
                  : 'border-slate-700 bg-slate-900/70 text-slate-300'
              }`}
            >
              <Download className="h-3 w-3" />
              {isLogging ? `匯出 CSV (${loggedCount})` : '記錄 CSV'}
            </button>
          </div>

          <span className="rounded-full bg-slate-950/75 px-2.5 py-1 font-mono text-slate-300 backdrop-blur-md">
            {metrics.fps.toFixed(0)} FPS
          </span>
        </div>
      </div>

      {/* 底部懸浮大字體計數器與角度進度卡 */}
      <div className="pointer-events-auto rounded-3xl border border-slate-700/80 bg-slate-950/80 p-4 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between">
          {/* 左：超大計數器 */}
          <div className="flex items-baseline gap-2.5">
            <span className="text-5xl font-black tracking-tight text-white tabular-nums">
              {feedback.repCount}
            </span>
            <div className="flex flex-col">
              <span className="text-xs font-bold text-cyan-300">完成次數</span>
              <span
                className={`text-[11px] font-semibold ${
                  feedback.stage === 'IDLE'
                    ? 'text-amber-300'
                    : feedback.isFormValid
                      ? 'text-emerald-400'
                      : 'text-red-400'
                }`}
              >
                狀態：{feedback.stage}
              </span>
            </div>
          </div>

          {/* 中：主/輔即時角度 */}
          <div className="flex items-center gap-3 text-right">
            <div>
              <div className="text-[11px] text-slate-400">{primaryLabel}</div>
              <div className="font-mono text-lg font-bold text-slate-100 tabular-nums">
                {feedback.primaryAngle !== null ? `${feedback.primaryAngle.toFixed(0)}°` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">{secondaryLabel}</div>
              <div className="font-mono text-base font-semibold text-slate-300 tabular-nums">
                {feedback.secondaryAngle !== null ? `${feedback.secondaryAngle.toFixed(0)}°` : '--'}
              </div>
            </div>
            <button
              type="button"
              onClick={onReset}
              title="次數歸零"
              className="flex h-10 w-10 items-center justify-center rounded-2xl border border-slate-700 bg-slate-800/80 text-slate-200 active:scale-95"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 底部動作行程進度條與即時姿勢狀態標籤 */}
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium">
            <span
              className={`truncate font-semibold ${
                feedback.warnings.length > 0
                  ? 'text-red-300'
                  : feedback.stage === 'IDLE'
                    ? 'text-amber-300'
                    : 'text-emerald-300'
              }`}
            >
              {feedback.warnings.length > 0
                ? `⚠ ${feedback.warnings[0].messageZh}`
                : feedback.stage === 'IDLE'
                  ? '就位預備中'
                  : '✓ 姿勢標準'}
            </span>
            <span className="shrink-0 font-mono text-cyan-300">
              {Math.round(feedback.progress)}%
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              style={{ width: `${Math.round(feedback.progress)}%` }}
              className={`h-full rounded-full transition-all duration-75 ${
                feedback.progress >= 95
                  ? 'bg-gradient-to-r from-emerald-400 to-cyan-300'
                  : 'bg-gradient-to-r from-cyan-500 to-sky-400'
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
