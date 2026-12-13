/**
 * 手機端（窄螢幕 < 1024px）專屬全螢幕 App 質感懸浮介面（MobileOverlayHUD）。
 *
 * 支援：
 * - 動作模式切換、標準動作規格重開按鈕、本地影片上傳/切回即時鏡頭
 * - 前後鏡頭切換、語音教練、Before/After 分割滑桿、截圖與 CSV 錄製
 * - 最新動作紀錄與即時改善建議浮動卡片（可點擊展開完整紀錄列表）
 */

import React, { useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Flag,
  FlipHorizontal2,
  Lightbulb,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ExerciseFeedback,
  ExerciseKey,
  FrameMetrics,
  PreprocessConfig,
  RepRecord,
} from '../types/fitness';

interface MobileOverlayHUDProps {
  exerciseKey: ExerciseKey;
  feedback: ExerciseFeedback;
  metrics: FrameMetrics;
  repRecords: RepRecord[];
  preprocessConfig: PreprocessConfig;
  voiceEnabled: boolean;
  isLogging: boolean;
  loggedCount: number;
  hasUploadedVideo: boolean;
  onSelectExercise: (key: ExerciseKey) => void;
  onOpenSpecModal: () => void;
  onUploadVideo: (file: File) => void;
  onUseLiveCamera: () => void;
  onToggleCameraFacing: () => void;
  onToggleVoice: () => void;
  onToggleAllPreprocess: () => void;
  onToggleSplitView: () => void;
  onReset: () => void;
  onFinishWorkout: () => void;
  onSnapshot: () => void;
  onToggleLogging: () => void;
}

export const MobileOverlayHUD: React.FC<MobileOverlayHUDProps> = ({
  exerciseKey,
  feedback,
  metrics,
  repRecords,
  preprocessConfig,
  voiceEnabled,
  isLogging,
  loggedCount,
  hasUploadedVideo,
  onSelectExercise,
  onOpenSpecModal,
  onUploadVideo,
  onUseLiveCamera,
  onToggleCameraFacing,
  onToggleVoice,
  onToggleAllPreprocess,
  onToggleSplitView,
  onReset,
  onFinishWorkout,
  onSnapshot,
  onToggleLogging,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showAdviceHistory, setShowAdviceHistory] = useState(false);

  const isSquat = exerciseKey === 'squat';
  const isCurl = exerciseKey === 'curl';
  const isPress = exerciseKey === 'press';
  const preprocOn = preprocessConfig.enableGaussian || preprocessConfig.enableClahe;
  const primaryLabel = isSquat ? '膝角' : '肘角';
  const secondaryLabel = isSquat ? '軀幹' : isPress ? '軀幹' : '大臂';
  const latestRep = repRecords[0] ?? null;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3 pb-5 lg:hidden">
      {/* 頂部導覽與快捷操作列 */}
      <div className="pointer-events-auto flex flex-col gap-2 pt-7">
        <div className="flex items-center justify-between gap-2">
          <div className="flex rounded-full border border-slate-700/80 bg-slate-950/75 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => onSelectExercise('squat')}
              className={`rounded-full px-2.5 py-1.5 text-xs font-bold transition ${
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
              className={`rounded-full px-2.5 py-1.5 text-xs font-bold transition ${
                isCurl
                  ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              彎舉
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('press')}
              className={`rounded-full px-2.5 py-1.5 text-xs font-bold transition ${
                isPress
                  ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/30'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              肩推
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSpecModal}
              title="標準動作規格說明"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-cyan-400/60 bg-cyan-500/20 text-cyan-200 backdrop-blur-md active:scale-95"
            >
              <BookOpen className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={hasUploadedVideo ? onUseLiveCamera : () => fileInputRef.current?.click()}
              title={hasUploadedVideo ? '切回即時攝影機' : '載入本地測試影片'}
              className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md active:scale-95 ${
                hasUploadedVideo
                  ? 'border-amber-400/70 bg-amber-500/25 text-amber-200'
                  : 'border-slate-700 bg-slate-900/75 text-slate-200'
              }`}
            >
              {hasUploadedVideo ? <Video className="h-4 w-4" /> : <Film className="h-4 w-4" />}
            </button>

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

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadVideo(file);
            e.target.value = '';
          }}
        />

        {/* 次排輕量實驗工具列 */}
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
              {isLogging ? `匯出 (${loggedCount})` : 'CSV'}
            </button>

            <button
              type="button"
              onClick={onFinishWorkout}
              className="flex items-center gap-1 rounded-full border border-emerald-400/60 bg-emerald-500/20 px-2.5 py-1 font-semibold text-emerald-200 backdrop-blur-md active:scale-95"
            >
              <Flag className="h-3 w-3" />
              結束
            </button>
          </div>

          <span className="rounded-full bg-slate-950/75 px-2.5 py-1 font-mono text-slate-300 backdrop-blur-md">
            {metrics.fps.toFixed(0)} FPS
          </span>
        </div>
      </div>

      {/* 底部區域：最新動作改善建議膠囊 + 大字體計數卡片 */}
      <div className="pointer-events-auto flex flex-col gap-2">
        {latestRep && (
          <div className="rounded-2xl border border-cyan-500/35 bg-slate-950/85 px-3 py-2 text-xs backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setShowAdviceHistory((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <span className="flex items-center gap-1.5 font-bold text-cyan-300">
                <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                {latestRep.isCompleted ? `第 ${latestRep.repNumber} 下建議` : '半程未達標建議'}
              </span>
              <span className="flex items-center gap-1 text-[10px] text-slate-400">
                共 {repRecords.length} 筆
                {showAdviceHistory ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </span>
            </button>
            <p className="mt-1 text-[11px] leading-snug text-slate-200">{latestRep.adviceZh}</p>

            {showAdviceHistory && repRecords.length > 1 && (
              <div className="mt-2 max-h-28 space-y-1.5 overflow-y-auto border-t border-slate-800 pt-2">
                {repRecords.slice(1, 6).map((rec) => (
                  <div key={rec.id} className="text-[10px] text-slate-300">
                    <span className="font-bold text-cyan-300">
                      {rec.isCompleted ? `#${rec.repNumber}` : '半程'}
                    </span>{' '}
                    ({rec.peakPrimaryAngle.toFixed(0)}° / {rec.durationSec.toFixed(1)}s)：
                    {rec.adviceZh}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="rounded-3xl border border-slate-700/80 bg-slate-950/80 p-4 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between">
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
    </div>
  );
};
