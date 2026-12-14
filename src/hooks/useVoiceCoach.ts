/**
 * 互動式 AI 語音教練自訂 Hook（useVoiceCoach）。
 *
 * 負責將 SpeechCoach 語音引擎串接到 React 訓練生命週期與逐幀動作狀態機：
 * - 情境 A：手動切換模式 / 開始訓練預備教學、偶爾觸發之階段節奏引導與輪流變化計數
 * - 情境 B：姿勢錯誤須連續維持超過 15 幀（約 0.5 秒）才觸發即時糾正，避免單幀抖動誤報
 * - 情境 C：處於準備就緒（非 IDLE）但超過 8 秒未進行下一次動作時觸發親切鼓勵
 * - 防打斷保證：計數、步驟引導、閒置鼓勵之間絕不互相 cancel()
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  VOICE_COACH_CONFIG,
  VOICE_IDLE_ENCOURAGEMENTS,
  VOICE_STAGE_CUES,
} from '../config/constants';
import type { ExerciseFeedback, ExerciseKey, ExerciseStage } from '../types/fitness';
import { SpeechCoach, type VoiceCaption } from '../utils/speechCoach';

export function useVoiceCoach(initialEnabled = true) {
  const coachRef = useRef<SpeechCoach | null>(null);
  if (!coachRef.current) {
    coachRef.current = new SpeechCoach();
    coachRef.current.enabled = initialEnabled;
  }

  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(initialEnabled);
  const [caption, setCaption] = useState<VoiceCaption | null>(null);

  // 狀態機追蹤參考值（使用 ref 避免逐幀觸發多餘 re-render）
  const prevRepCountRef = useRef<number>(0);
  const prevStageRef = useRef<ExerciseStage>('IDLE');
  const lastProgressRef = useRef<number>(0);
  const lastActivityAtRef = useRef<number>(performance.now());
  const lastEncourageIdxRef = useRef<number>(-1);
  const errorHoldRef = useRef<{ code: string; frames: number }>({ code: '', frames: 0 });

  useEffect(() => {
    const coach = coachRef.current;
    if (!coach) return;
    const unsubscribe = coach.subscribeCaption((nextCaption) => {
      setCaption(nextCaption);
    });
    return () => {
      unsubscribe();
      coach.dispose();
    };
  }, []);

  /** 使用者互動解鎖手機端（iOS Safari / Android Chrome PWA）語音限制 */
  const unlockVoice = useCallback(() => {
    coachRef.current?.unlock();
  }, []);

  /** 切換語音教練靜音 / 開啟 */
  const toggleVoice = useCallback(() => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      const coach = coachRef.current;
      if (coach) {
        coach.enabled = next;
        if (next) {
          coach.unlock();
        }
      }
      return next;
    });
  }, []);

  /** 重置狀態機追蹤、錯誤連續幀計數與閒置計時器 */
  const resetTracking = useCallback(() => {
    prevRepCountRef.current = 0;
    prevStageRef.current = 'IDLE';
    lastProgressRef.current = 0;
    lastActivityAtRef.current = performance.now();
    errorHoldRef.current = { code: '', frames: 0 };
  }, []);

  /** 停止目前所有語音（僅用於按下靜音、暫停或開啟結算視窗） */
  const stopAllVoice = useCallback(() => {
    coachRef.current?.stopAll();
  }, []);

  /**
   * 事件 A：於選擇頁面切換運動項目時播報動作介紹與要領（不含「準備」、「開始」指令，
   * 不啟動 8 秒閒置計時器；快速連點切換時直接 cancel 上一句介紹）。
   */
  const speakExerciseIntro = useCallback((exerciseKey: ExerciseKey) => {
    const coach = coachRef.current;
    if (!coach) return;
    coach.unlock();
    prevRepCountRef.current = 0;
    prevStageRef.current = 'IDLE';
    lastProgressRef.current = 0;
    errorHoldRef.current = { code: '', frames: 0 };
    coach.speakExerciseIntro(exerciseKey);
  }, []);

  /**
   * 事件 B：使用者確定動作並點擊「開始訓練」進入正式訓練時播報預備姿勢與起跑指令，
   * 立即中斷尚未唸完的介紹語音，並於此時正式啟動 8 秒閒置鼓勵計時器。
   */
  const speakTrainingStart = useCallback((exerciseKey: ExerciseKey) => {
    const coach = coachRef.current;
    if (!coach) return;
    coach.unlock();
    lastActivityAtRef.current = performance.now();
    errorHoldRef.current = { code: '', frames: 0 };
    coach.speakTrainingStart(exerciseKey);
  }, []);

  /**
   * 逐幀串接動作狀態機結果：
   * - 姿勢錯誤須連續維持 >= 15 幀才觸發高優先級糾正
   * - 計數播報、步驟引導、閒置鼓勵之間絕不互相 cancel()，交由 Single-Slot Pending Queue 平順銜接
   */
  const processFrameFeedback = useCallback(
    (feedback: ExerciseFeedback, isTrainingActive: boolean) => {
      const coach = coachRef.current;
      if (!coach) return;

      const now = performance.now();
      if (!isTrainingActive) {
        lastActivityAtRef.current = now;
        prevStageRef.current = feedback.stage;
        prevRepCountRef.current = feedback.repCount;
        errorHoldRef.current = { code: '', frames: 0 };
        return;
      }

      const prevStage = prevStageRef.current;
      const prevRepCount = prevRepCountRef.current;
      const stageChanged = feedback.stage !== prevStage;
      const repIncreased = feedback.repCount > prevRepCount;
      const progressMovedSignificantly =
        Math.abs(feedback.progress - lastProgressRef.current) >= 18;

      // 偵測到使用者有有效活動時，重設閒置計時（不中斷正在講的鼓勵語音）
      if (stageChanged || repIncreased || progressMovedSignificantly) {
        lastActivityAtRef.current = now;
        lastProgressRef.current = feedback.progress;
      }

      // 1. 優先級 HIGH：連續 15 幀以上維持相同錯誤才觸發即時糾正
      if (feedback.warnings.length > 0) {
        const topWarn = feedback.warnings[0];
        if (errorHoldRef.current.code === topWarn.code) {
          errorHoldRef.current.frames += 1;
        } else {
          errorHoldRef.current = { code: topWarn.code, frames: 1 };
        }

        if (errorHoldRef.current.frames >= VOICE_COACH_CONFIG.ERROR_MIN_HOLD_FRAMES) {
          coach.speakWarning(topWarn.code, topWarn.speechZh);
        }
      } else {
        errorHoldRef.current = { code: '', frames: 0 };
      }

      // 2. 優先級 MEDIUM：完成計數播報（輪流變化短句，不打斷前句）
      if (repIncreased) {
        coach.speakRepCount(feedback.repCount);
      } else if (stageChanged && feedback.warnings.length === 0) {
        // 3. 優先級 MEDIUM：偶爾於達到深蹲底部或彎舉頂點時給予節奏提示
        const stageCue = VOICE_STAGE_CUES[feedback.exerciseKey];
        if (stageCue && feedback.stage === stageCue.targetStage) {
          coach.speakGuidance(
            `stage_${feedback.exerciseKey}_${stageCue.targetStage}`,
            stageCue.text,
            VOICE_COACH_CONFIG.STAGE_CUE_COOLDOWN_MS,
            false,
          );
        }
      }

      // 4. 優先級 LOW：情境 C 閒置超時鼓勵（非 IDLE 遺失狀態、無警告、且超過 8 秒無狀態變化）
      if (feedback.stage === 'IDLE') {
        lastActivityAtRef.current = now;
      } else if (
        feedback.warnings.length === 0 &&
        now - lastActivityAtRef.current >= VOICE_COACH_CONFIG.IDLE_ENCOURAGE_TIMEOUT_MS
      ) {
        const pool = VOICE_IDLE_ENCOURAGEMENTS;
        let idx = Math.floor(Math.random() * pool.length);
        if (pool.length > 1 && idx === lastEncourageIdxRef.current) {
          idx = (idx + 1) % pool.length;
        }
        lastEncourageIdxRef.current = idx;
        const spoken = coach.speakEncouragement(pool[idx]);
        if (spoken) {
          // 觸發後重設計時器，避免每幀重複觸發
          lastActivityAtRef.current = now;
        }
      }

      prevStageRef.current = feedback.stage;
      prevRepCountRef.current = feedback.repCount;
    },
    [],
  );

  return {
    voiceEnabled,
    caption,
    unlockVoice,
    toggleVoice,
    resetTracking,
    stopAllVoice,
    speakExerciseIntro,
    speakTrainingStart,
    processFrameFeedback,
  };
}
