/**
 * 訓練結算戰報彈窗（WorkoutSummaryModal）。
 *
 * 深色玻璃擬態（Glassmorphism）結算卡片，統計本次訓練：
 * 1. 各動作完成次數（深蹲 / 二頭肌彎舉 / 過頭肩推）與總完成次數
 * 2. 平均動作品質分數（0~100 分）與標準率
 * 3. 高頻錯誤姿勢提醒與對應改善建議
 * 4. 整合「匯出 CSV 實驗數據」按鈕與「重新開始訓練」控制。
 */

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  FileSpreadsheet,
  Flame,
  RotateCcw,
  Trophy,
  X,
} from 'lucide-react';
import { WARNINGS } from '../config/constants';
import type { ExerciseKey, RepQuality, RepRecord } from '../types/fitness';

interface WorkoutSummaryModalProps {
  isOpen: boolean;
  sessionRecords: RepRecord[];
  hasCsvFrames: boolean;
  csvFrameCount: number;
  onExportCsv: () => void;
  onClose: () => void;
  onRestartWorkout: () => void;
}

const QUALITY_SCORE_MAP: Record<RepQuality, number> = {
  excellent: 100,
  warning: 70,
  incomplete: 40,
};

const EXERCISE_ORDER: Array<{ key: ExerciseKey; label: string }> = [
  { key: 'squat', label: '深蹲 Squat' },
  { key: 'curl', label: '二頭肌彎舉 Curl' },
  { key: 'press', label: '過頭肩推 Press' },
];

export const WorkoutSummaryModal: React.FC<WorkoutSummaryModalProps> = ({
  isOpen,
  sessionRecords,
  hasCsvFrames,
  csvFrameCount,
  onExportCsv,
  onClose,
  onRestartWorkout,
}) => {
  const stats = useMemo(() => {
    const countsByExercise: Record<ExerciseKey, number> = {
      squat: 0,
      curl: 0,
      press: 0,
    };
    const issueCounter = new Map<string, number>();

    let scoreSum = 0;
    let completedCount = 0;
    let excellentCount = 0;

    for (const rec of sessionRecords) {
      scoreSum += QUALITY_SCORE_MAP[rec.quality];
      if (rec.isCompleted) {
        completedCount += 1;
        countsByExercise[rec.exerciseKey] += 1;
        if (rec.quality === 'excellent') {
          excellentCount += 1;
        }
      }
      for (const code of rec.issueCodes) {
        issueCounter.set(code, (issueCounter.get(code) ?? 0) + 1);
      }
    }

    const avgScore =
      sessionRecords.length > 0 ? Math.round(scoreSum / sessionRecords.length) : 0;
    const standardRate =
      completedCount > 0 ? Math.round((excellentCount / completedCount) * 100) : 0;

    const topIssues = Array.from(issueCounter.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([code, count]) => ({
        code,
        count,
        messageZh: WARNINGS[code]?.messageZh ?? code,
        adviceZh: WARNINGS[code]?.adviceZh ?? '請注意動作控制與核心穩定。',
      }));

    const grade =
      sessionRecords.length === 0
        ? '尚無紀錄'
        : avgScore >= 90
          ? 'S 級・完美控制'
          : avgScore >= 75
            ? 'A 級・穩定表現'
            : 'B 級・持續優化';

    return {
      countsByExercise,
      completedCount,
      avgScore,
      standardRate,
      topIssues,
      grade,
    };
  }, [sessionRecords]);

  if (!isOpen) return null;

  const canExportCsv = hasCsvFrames || sessionRecords.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A0A0B]/80 p-3 backdrop-blur-md sm:p-6">
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-[#141416]/95 shadow-2xl backdrop-blur-2xl">
        {/* 頂部結算標題列 */}
        <div className="flex items-center justify-between bg-[#1C1C1F]/70 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#D4FF00]/15 text-[#D4FF00]">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">訓練結算戰報</h2>
              <p className="text-[11px] text-zinc-400">
                FORMFLOW · 本次訓練次數、品質評分與高頻錯誤彙總
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="關閉戰報"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#27272A] text-zinc-300 transition hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 內容區 */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* 總完成數與平均動作品質分數 */}
          <div className="grid grid-cols-2 gap-3.5">
            <div className="rounded-2xl bg-[#1C1C1F] p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-400">
                <Flame className="h-4 w-4 text-[#D4FF00]" />
                總有效完成次數
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-5xl font-extrabold leading-none text-white">
                  {stats.completedCount}
                </span>
                <span className="text-xs text-zinc-400">下</span>
              </div>
              <div className="mt-1.5 text-[11px] text-zinc-500">
                標準動作佔比 {stats.standardRate}%
              </div>
            </div>

            <div className="rounded-2xl bg-[#1C1C1F] p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-400">
                <Award className="h-4 w-4 text-[#D4FF00]" />
                平均動作品質分數
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-5xl font-extrabold leading-none text-[#D4FF00]">
                  {stats.avgScore}
                </span>
                <span className="text-xs text-zinc-500">/ 100</span>
              </div>
              <div className="mt-1.5 text-[11px] font-semibold text-zinc-300">{stats.grade}</div>
            </div>
          </div>

          {/* 各動作完成次數明細 */}
          <div className="rounded-2xl bg-[#1C1C1F] p-4">
            <div className="mb-3 text-xs font-semibold text-zinc-300">各動作完成次數統計</div>
            <div className="grid grid-cols-3 gap-2.5">
              {EXERCISE_ORDER.map((item) => (
                <div key={item.key} className="rounded-xl bg-[#141416] px-3 py-3 text-center">
                  <div className="text-[11px] text-zinc-400">{item.label}</div>
                  <div className="mt-1 font-display text-3xl font-extrabold text-white">
                    {stats.countsByExercise[item.key]}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 高頻錯誤提醒 */}
          <div className="rounded-2xl bg-[#1C1C1F] p-4">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
              <AlertTriangle className="h-4 w-4 text-[#FF453A]" />
              高頻錯誤姿勢提醒
            </div>
            {stats.topIssues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl bg-[#141416] px-3.5 py-3 text-xs text-zinc-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#D4FF00]" />
                <span>
                  {sessionRecords.length === 0
                    ? '本次尚未累積完整動作次數，建議完成數下後再檢視戰報。'
                    : '太棒了！本次訓練全程動作標準，無高頻姿勢錯誤。'}
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                {stats.topIssues.map((issue) => (
                  <div
                    key={issue.code}
                    className="relative overflow-hidden rounded-xl bg-[#141416] py-2.5 pr-3.5 pl-4 text-xs"
                  >
                    <span className="absolute inset-y-2 left-1.5 w-1 rounded-full bg-[#FF453A]" />
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#FF453A]">{issue.messageZh}</span>
                      <span className="rounded-full bg-[#FF453A]/15 px-2.5 py-0.5 font-display text-xs font-bold text-[#FF453A]">
                        {issue.count} 次
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">{issue.adviceZh}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 底部操作列 */}
        <div className="flex flex-col gap-2.5 bg-[#1C1C1F]/70 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={!canExportCsv}
            onClick={onExportCsv}
            className="flex items-center justify-center gap-1.5 rounded-full bg-[#27272A] px-4 py-2.5 text-xs font-semibold text-zinc-200 transition hover:bg-[#323238] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileSpreadsheet className="h-4 w-4 text-[#D4FF00]" />
            {hasCsvFrames
              ? `匯出 CSV 實驗數據 (${csvFrameCount} 幀)`
              : '匯出 CSV 實驗數據'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRestartWorkout}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#27272A] px-4 py-2.5 text-xs font-semibold text-zinc-200 transition hover:text-white sm:flex-initial"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              新訓練
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-full bg-[#D4FF00] px-6 py-2.5 text-xs font-bold text-[#0A0A0B] transition hover:brightness-95 sm:flex-initial"
            >
              繼續訓練
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
