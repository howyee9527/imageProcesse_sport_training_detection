/**
 * 手機端（窄螢幕 < 1024px）專屬全螢幕運動 App 懸浮介面（MobileOverlayHUD）。
 *
 * 風格：霧面碳黑（#0A0A0B / #141416）+ 運動萊姆黃（#D4FF00）+ 珊瑚紅（#FF453A）
 * + Barlow Condensed 運動競技等寬數字。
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
  FlaskConical,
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

function getMobileStageText(feedback: ExerciseFeedback): string {
  const sideZh = feedback.activeSide === 'left' ? '左側' : '右側';
  if (feedback.stage === 'IDLE') return `準備就緒 · ${sideZh}`;
  if (feedback.exerciseKey === 'squat') {
    return feedback.stage === 'DOWN' ? `底部鎖定 · ${sideZh}` : `站立預備 · ${sideZh}`;
  }
  if (feedback.exerciseKey === 'press') {
    return feedback.stage === 'UP' ? `頂點鎖定 · ${sideZh}` : `肩部預備 · ${sideZh}`;
  }
  return feedback.stage === 'UP' ? `頂峰收縮 · ${sideZh}` : `伸直預備 · ${sideZh}`;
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
  const [showLabDrawer, setShowLabDrawer] = useState(false);

  const isSquat = exerciseKey === 'squat';
  const isCurl = exerciseKey === 'curl';
  const isPress = exerciseKey === 'press';
  const preprocOn = preprocessConfig.enableGaussian || preprocessConfig.enableClahe;
  const primaryLabel = isSquat ? '膝角' : '肘角';
  const secondaryLabel = isSquat ? '軀幹' : isPress ? '軀幹' : '大臂';
  const latestRep = repRecords[0] ?? null;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3 pb-5 lg:hidden">
      {/* 頂部導覽與精簡操作列 */}
      <div className="pointer-events-auto flex flex-col gap-2 pt-7">
        <div className="flex items-center justify-between gap-2">
          {/* 乾淨膠囊動作切換器 */}
          <div className="flex rounded-full bg-[#0A0A0B]/80 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => onSelectExercise('squat')}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                isSquat ? 'bg-[#D4FF00] text-[#0A0A0B]' : 'text-zinc-300 hover:text-white'
              }`}
            >
              深蹲
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('curl')}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                isCurl ? 'bg-[#D4FF00] text-[#0A0A0B]' : 'text-zinc-300 hover:text-white'
              }`}
            >
              彎舉
            </button>
            <button
              type="button"
              onClick={() => onSelectExercise('press')}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                isPress ? 'bg-[#D4FF00] text-[#0A0A0B]' : 'text-zinc-300 hover:text-white'
              }`}
            >
              肩推
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSpecModal}
              title="動作要領指南"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0A0A0B]/80 text-zinc-200 backdrop-blur-md active:scale-95"
            >
              <BookOpen className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onToggleVoice}
              title="切換中文語音教練"
              className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-md transition ${
                voiceEnabled ? 'bg-[#1C1C1F]/90 text-[#D4FF00]' : 'bg-[#0A0A0B]/80 text-zinc-500'
              }`}
            >
              {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={onToggleCameraFacing}
              title="切換前 / 後鏡頭"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0A0A0B]/80 text-white backdrop-blur-md active:scale-95"
            >
              <FlipHorizontal2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowLabDrawer((v) => !v)}
              title="展開 / 收合 CV Lab 實驗工具"
              className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-md transition ${
                showLabDrawer ? 'bg-[#D4FF00] text-[#0A0A0B]' : 'bg-[#0A0A0B]/80 text-zinc-200'
              }`}
            >
              <FlaskConical className="h-4 w-4" />
            </button>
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
        </div>

        {/* 可收合 CV Lab 輕量工具列 */}
        {showLabDrawer && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-2xl bg-[#141416]/90 p-2 text-[11px] backdrop-blur-xl">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleAllPreprocess}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
                  preprocOn ? 'bg-[#D4FF00] text-[#0A0A0B]' : 'bg-[#1C1C1F] text-zinc-400'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                {preprocOn ? 'CLAHE 開啟' : '原圖 RAW'}
              </button>

              <button
                type="button"
                onClick={onToggleSplitView}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
                  preprocessConfig.splitView
                    ? 'bg-white text-[#0A0A0B]'
                    : 'bg-[#1C1C1F] text-zinc-300'
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                對比滑桿
              </button>

              <button
                type="button"
                onClick={hasUploadedVideo ? onUseLiveCamera : () => fileInputRef.current?.click()}
                className="flex items-center gap-1 rounded-full bg-[#1C1C1F] px-2.5 py-1 font-semibold text-zinc-200"
              >
                {hasUploadedVideo ? <Video className="h-3 w-3" /> : <Film className="h-3 w-3" />}
                {hasUploadedVideo ? '切回鏡頭' : '測試影片'}
              </button>

              <button
                type="button"
                onClick={onSnapshot}
                className="flex items-center gap-1 rounded-full bg-[#1C1C1F] px-2.5 py-1 font-semibold text-zinc-200"
              >
                <Camera className="h-3 w-3" />
                截圖
              </button>

              <button
                type="button"
                onClick={onToggleLogging}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
                  isLogging ? 'bg-[#FF453A] text-white' : 'bg-[#1C1C1F] text-zinc-200'
                }`}
              >
                <Download className="h-3 w-3" />
                {isLogging ? `匯出 (${loggedCount})` : 'CSV'}
              </button>
            </div>

            <span className="font-display text-xs font-bold text-[#D4FF00]">
              {metrics.fps.toFixed(0)} FPS
            </span>
          </div>
        )}
      </div>

      {/* 底部區域：最新教練建議膠囊 + 大字體懸浮運動卡片 */}
      <div className="pointer-events-auto flex flex-col gap-2">
        {latestRep && (
          <div className="rounded-2xl bg-[#141416]/90 px-3.5 py-2.5 text-xs backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setShowAdviceHistory((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <span className="flex items-center gap-1.5 font-semibold text-white">
                <Lightbulb className="h-3.5 w-3.5 shrink-0 text-[#D4FF00]" />
                {latestRep.isCompleted ? `第 ${latestRep.repNumber} 下回饋` : '半程未達標'}
              </span>
              <span className="flex items-center gap-1 text-[10px] text-zinc-400">
                共 {repRecords.length} 筆
                {showAdviceHistory ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </span>
            </button>
            <p className="mt-1 text-[11px] leading-snug text-zinc-300">{latestRep.adviceZh}</p>

            {showAdviceHistory && repRecords.length > 1 && (
              <div className="mt-2 max-h-28 space-y-1.5 overflow-y-auto border-t border-white/5 pt-2">
                {repRecords.slice(1, 6).map((rec) => (
                  <div key={rec.id} className="text-[10px] text-zinc-400">
                    <span className="font-semibold text-[#D4FF00]">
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

        <div className="rounded-3xl bg-[#141416]/92 p-4 backdrop-blur-xl">
          <div className="flex items-center justify-between">
            <div className="flex items-baseline gap-2.5">
              <span className="font-display text-6xl font-extrabold leading-none tracking-tight text-white">
                {feedback.repCount}
              </span>
              <div className="flex flex-col">
                <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  REPS
                </span>
                <span
                  className={`mt-0.5 text-[11px] font-semibold ${
                    feedback.warnings.length > 0
                      ? 'text-[#FF453A]'
                      : feedback.stage === 'IDLE'
                        ? 'text-zinc-400'
                        : 'text-[#D4FF00]'
                  }`}
                >
                  {getMobileStageText(feedback)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 text-right">
              <div>
                <div className="text-[10px] text-zinc-500">{primaryLabel}</div>
                <div className="font-display text-2xl font-bold leading-tight text-white">
                  {feedback.primaryAngle !== null ? `${feedback.primaryAngle.toFixed(0)}°` : '--'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">{secondaryLabel}</div>
                <div className="font-display text-xl font-semibold leading-tight text-zinc-300">
                  {feedback.secondaryAngle !== null ? `${feedback.secondaryAngle.toFixed(0)}°` : '--'}
                </div>
              </div>
              <button
                type="button"
                onClick={onReset}
                title="次數歸零"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1C1C1F] text-zinc-300 active:scale-95"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onFinishWorkout}
                title="結束訓練並查看戰報"
                className="flex h-9 items-center gap-1 rounded-full bg-[#D4FF00] px-3 text-xs font-bold text-[#0A0A0B] active:scale-95"
              >
                <Flag className="h-3.5 w-3.5" />
                結束
              </button>
            </div>
          </div>

          {/* 帶達標區間標記的精緻刻度條 */}
          <div className="mt-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-medium">
              <span
                className={`truncate font-semibold ${
                  feedback.warnings.length > 0
                    ? 'text-[#FF453A]'
                    : feedback.stage === 'IDLE'
                      ? 'text-zinc-400'
                      : 'text-[#D4FF00]'
                }`}
              >
                {feedback.warnings.length > 0
                  ? feedback.warnings[0].messageZh
                  : feedback.stage === 'IDLE'
                    ? '就位預備中'
                    : '姿勢標準'}
              </span>
              <span className="shrink-0 font-display text-sm font-bold text-[#D4FF00]">
                {Math.round(feedback.progress)}%
              </span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-[#27272A]">
              {/* 右側達標區間微亮標記 */}
              <div className="absolute inset-y-0 right-0 w-[12%] bg-[#D4FF00]/25" />
              <div
                style={{ width: `${Math.round(feedback.progress)}%` }}
                className={`h-full rounded-full transition-all duration-75 ${
                  feedback.warnings.length > 0 ? 'bg-[#FF453A]' : 'bg-[#D4FF00]'
                }`}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
