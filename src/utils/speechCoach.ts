/**
 * 互動式 AI 語音教練核心引擎（Web Speech API / speechSynthesis）。
 *
 * 技術規範與防打斷架構：
 * 1. 嚴格限制 `speechSynthesis.cancel()` 使用時機：
 *    僅於「高優先級（重大姿勢錯誤警告）」或「使用者手動切換運動模式 / 按下靜音」時呼叫；
 *    「計數播報」、「動作步驟引導」、「閒置鼓勵」之間絕不互相 `cancel()`。
 * 2. 單一最新狀態覆蓋佇列（Single-Slot Pending Queue）：
 *    說話中若有新語音進來，暫存於 `pendingUtterance`（新狀態覆蓋舊暫存），
 *    待 `onend` 自然結束後檢查是否超過 2 秒有效期限，未過期才接續播報。
 * 3. 全局最小語音間隔：連續兩句非緊急語音之間至少保留 1.2 秒呼吸空間。
 * 4. 高品質神經網路聲線評分排序：優先選用 Natural / Online / HsiaoChen / YunJhe / Google 國語（臺灣），
 *    避開舊版離線機械音（如 Hanhan），並搭配 pitch=1.05、rate=1.08 呈現真人教練帶動感。
 */

import {
  VOICE_COACH_CONFIG,
  VOICE_EXERCISE_INTRO,
  VOICE_TRAINING_START,
  formatRepCountSpeech,
} from '../config/constants';
import type { ExerciseKey } from '../types/fitness';

export enum VoicePriority {
  LOW = 1,
  MEDIUM = 2,
  HIGH = 3,
}

export type VoiceCategory = 'guidance' | 'rep' | 'error' | 'encourage';

export interface VoiceCaption {
  id: number;
  text: string;
  category: VoiceCategory;
  priority: VoicePriority;
  isSpeaking: boolean;
}

export interface SpeakOptions {
  priority: VoicePriority;
  category: VoiceCategory;
  /** 節流鍵值（用於同類訊息冷卻判斷） */
  key: string;
  /** 同鍵值冷卻時間（毫秒） */
  cooldownMs?: number;
  /** 是否為使用者主動操作（如手動切換模式），允許立即中斷並清除暫存 */
  forceInterrupt?: boolean;
  /** 語速，預設 1.08 */
  rate?: number;
  /** 語調，預設 1.05 */
  pitch?: number;
}

interface PendingUtterance {
  text: string;
  options: SpeakOptions;
  enqueuedAt: number;
}

type CaptionListener = (caption: VoiceCaption | null) => void;

/** 計算繁體中文語音聲線品質分數（越高代表越自然接近真人神經網路語音） */
function scoreChineseVoice(voice: SpeechSynthesisVoice): number {
  const lang = voice.lang.toLowerCase().replace('_', '-');
  if (!lang.startsWith('zh')) return -1;

  let score = 0;
  if (lang.startsWith('zh-tw')) {
    score += 100;
  } else if (lang.startsWith('zh-hk')) {
    score += 40;
  } else {
    score += 15;
  }

  const name = voice.name.toLowerCase();
  if (name.includes('natural')) score += 80;
  if (name.includes('online')) score += 60;
  if (name.includes('hsiaochen') || voice.name.includes('曉臻')) score += 70;
  if (name.includes('yunjhe') || voice.name.includes('雲哲')) score += 70;
  if (name.includes('hsiaoyu') || voice.name.includes('曉雨')) score += 60;
  if (name.includes('google') && (name.includes('國語') || name.includes('taiwan') || lang.startsWith('zh-tw'))) {
    score += 65;
  }

  // 避開舊版離線機械音
  if (
    name.includes('hanhan') ||
    name.includes('zhiwei') ||
    name.includes('tracy') ||
    name.includes('danny')
  ) {
    score -= 80;
  }

  if (voice.localService) {
    score += 10;
  }
  return score;
}

export class SpeechCoach {
  private _enabled = true;
  private cachedVoice: SpeechSynthesisVoice | null = null;
  private isUnlocked = false;

  private isSpeaking = false;
  private currentPriority: VoicePriority | null = null;
  private lastNonUrgentEndedAt = 0;
  private lastSpokenByKey = new Map<string, number>();
  private lastErrorSpokenAt = 0;

  /** 單一最新狀態覆蓋佇列（Single-Slot Pending Queue） */
  private pendingUtterance: PendingUtterance | null = null;
  private pendingFlushTimer: number | null = null;

  private captionIdSeq = 0;
  private activeCaption: VoiceCaption | null = null;
  private captionListeners = new Set<CaptionListener>();
  private captionClearTimer: number | null = null;
  private speakingSafetyTimer: number | null = null;
  private boundVoicesChanged: (() => void) | null = null;

  constructor() {
    this.initVoiceLoader();
  }

  public get enabled(): boolean {
    return this._enabled;
  }

  public set enabled(value: boolean) {
    this._enabled = value;
    if (!value) {
      this.stopAll();
    }
  }

  private get isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  /** 初始化語音清單載入與 voiceschanged 非同步監聽 */
  private initVoiceLoader(): void {
    if (!this.isSupported) return;
    this.refreshVoiceCache();

    const synth = window.speechSynthesis;
    this.boundVoicesChanged = () => {
      this.refreshVoiceCache();
    };
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', this.boundVoicesChanged);
    } else {
      synth.onvoiceschanged = this.boundVoicesChanged;
    }
  }

  public dispose(): void {
    this.stopAll();
    if (!this.isSupported || !this.boundVoicesChanged) return;
    const synth = window.speechSynthesis;
    if (typeof synth.removeEventListener === 'function') {
      synth.removeEventListener('voiceschanged', this.boundVoicesChanged);
    } else if (synth.onvoiceschanged === this.boundVoicesChanged) {
      synth.onvoiceschanged = null;
    }
  }

  /** 依據評分排序選出最自然流暢的繁體中文語音引擎 */
  private refreshVoiceCache(): void {
    if (!this.isSupported) return;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return;

    let bestVoice: SpeechSynthesisVoice | null = null;
    let bestScore = -1;
    for (const v of voices) {
      const s = scoreChineseVoice(v);
      if (s > bestScore) {
        bestScore = s;
        bestVoice = v;
      }
    }
    this.cachedVoice = bestVoice;
  }

  /** 訂閱即時字幕氣泡狀態 */
  public subscribeCaption(listener: CaptionListener): () => void {
    this.captionListeners.add(listener);
    listener(this.activeCaption);
    return () => {
      this.captionListeners.delete(listener);
    };
  }

  private emitCaption(caption: VoiceCaption | null): void {
    this.activeCaption = caption;
    for (const listener of this.captionListeners) {
      listener(caption);
    }
  }

  private clearTimers(): void {
    if (this.captionClearTimer !== null) {
      window.clearTimeout(this.captionClearTimer);
      this.captionClearTimer = null;
    }
    if (this.speakingSafetyTimer !== null) {
      window.clearTimeout(this.speakingSafetyTimer);
      this.speakingSafetyTimer = null;
    }
    if (this.pendingFlushTimer !== null) {
      window.clearTimeout(this.pendingFlushTimer);
      this.pendingFlushTimer = null;
    }
  }

  /**
   * 於使用者點擊互動（User Gesture）時呼叫，
   * 解鎖 iOS Safari / Android Chrome PWA 的 speechSynthesis 音訊限制。
   */
  public unlock(): void {
    if (!this.isSupported || !this._enabled) return;
    this.refreshVoiceCache();
    if (this.isUnlocked) {
      if (window.speechSynthesis.paused) {
        try {
          window.speechSynthesis.resume();
        } catch {
          // 忽略部分瀏覽器例外
        }
      }
      return;
    }

    try {
      const utter = new SpeechSynthesisUtterance('');
      utter.volume = 0;
      utter.lang = 'zh-TW';
      if (this.cachedVoice) {
        utter.voice = this.cachedVoice;
      }
      window.speechSynthesis.speak(utter);
      this.isUnlocked = true;
    } catch {
      // 安全降級，不阻斷主流程
    }
  }

  /** 立即停止所有語音、清空暫存佇列與字幕（僅用於靜音、暫停或結束訓練） */
  public stopAll(): void {
    this.clearTimers();
    this.pendingUtterance = null;
    this.isSpeaking = false;
    this.currentPriority = null;
    this.emitCaption(null);
    if (!this.isSupported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // 安全降級
    }
  }

  /**
   * 語音播報請求入口：
   * - 僅高優先級錯誤（打斷低/中級）或使用者手動切換模式（forceInterrupt）才呼叫 cancel()。
   * - 其餘同級或低級語音在說話中或呼吸間隔內時，一律進入 Single-Slot Pending Queue 覆蓋暫存。
   */
  public speak(text: string, options: SpeakOptions): boolean {
    if (!this._enabled || !text.trim()) return false;

    const now = performance.now();
    const { priority, category, key, cooldownMs = 0, forceInterrupt = false } = options;

    // 1. 同鍵值冷卻檢查
    if (cooldownMs > 0) {
      const lastKeyAt = this.lastSpokenByKey.get(key) ?? 0;
      if (now - lastKeyAt < cooldownMs) {
        return false;
      }
    }

    // 2. 錯誤糾正額外全域防抖，避免不同錯誤碼在極短時間內連續轟炸
    if (
      category === 'error' &&
      now - this.lastErrorSpokenAt < VOICE_COACH_CONFIG.ANY_ERROR_COOLDOWN_MS
    ) {
      return false;
    }

    const synthSpeaking = this.isSupported && window.speechSynthesis.speaking;
    const currentlySpeaking = this.isSpeaking || synthSpeaking;

    // 3. 判斷是否允許立即強行 cancel() 中斷
    const canHardInterrupt =
      forceInterrupt ||
      (priority === VoicePriority.HIGH &&
        (!currentlySpeaking || (this.currentPriority ?? VoicePriority.LOW) < VoicePriority.HIGH));

    if (currentlySpeaking) {
      if (canHardInterrupt) {
        this.hardCancelForUrgent();
        this.executeUtterance(text, options, now);
        return true;
      }

      // 不打斷當前語音，改寫入單一最新狀態覆蓋佇列（Single-Slot Pending Queue）
      if (
        !this.pendingUtterance ||
        priority >= this.pendingUtterance.options.priority
      ) {
        this.pendingUtterance = { text, options, enqueuedAt: now };
      }
      return true;
    }

    // 4. 非緊急語音須遵守全局最小呼吸空間（1.2 秒）
    if (priority < VoicePriority.HIGH && !forceInterrupt) {
      const elapsedSinceLast = now - this.lastNonUrgentEndedAt;
      if (
        this.lastNonUrgentEndedAt > 0 &&
        elapsedSinceLast < VOICE_COACH_CONFIG.MIN_NON_URGENT_GAP_MS
      ) {
        if (
          !this.pendingUtterance ||
          priority >= this.pendingUtterance.options.priority
        ) {
          this.pendingUtterance = { text, options, enqueuedAt: now };
          this.schedulePendingFlush(
            VOICE_COACH_CONFIG.MIN_NON_URGENT_GAP_MS - elapsedSinceLast,
          );
        }
        return true;
      }
    }

    this.executeUtterance(text, options, now);
    return true;
  }

  /** 僅於重大姿勢錯誤或使用者手動切換模式時呼叫 cancel() */
  private hardCancelForUrgent(): void {
    this.clearTimers();
    this.pendingUtterance = null;
    this.isSpeaking = false;
    this.currentPriority = null;
    if (!this.isSupported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // 忽略 cancel 例外
    }
  }

  /** 排程檢查並消耗 Single-Slot Pending Queue */
  private schedulePendingFlush(delayMs: number): void {
    if (this.pendingFlushTimer !== null) {
      window.clearTimeout(this.pendingFlushTimer);
    }
    this.pendingFlushTimer = window.setTimeout(() => {
      this.pendingFlushTimer = null;
      this.flushPendingIfValid();
    }, Math.max(20, delayMs));
  }

  /** 檢查暫存語音是否仍在 2 秒有效期內，有效則播報，過期則丟棄 */
  private flushPendingIfValid(): void {
    if (!this._enabled || !this.pendingUtterance) return;
    if (this.isSpeaking || (this.isSupported && window.speechSynthesis.speaking)) {
      return;
    }

    const pending = this.pendingUtterance;
    const now = performance.now();
    if (now - pending.enqueuedAt > VOICE_COACH_CONFIG.PENDING_MAX_AGE_MS) {
      this.pendingUtterance = null;
      return;
    }

    if (pending.options.priority < VoicePriority.HIGH) {
      const elapsed = now - this.lastNonUrgentEndedAt;
      if (
        this.lastNonUrgentEndedAt > 0 &&
        elapsed < VOICE_COACH_CONFIG.MIN_NON_URGENT_GAP_MS
      ) {
        this.schedulePendingFlush(VOICE_COACH_CONFIG.MIN_NON_URGENT_GAP_MS - elapsed);
        return;
      }
    }

    this.pendingUtterance = null;
    this.executeUtterance(pending.text, pending.options, now);
  }

  /** 實際建立並送出 SpeechSynthesisUtterance */
  private executeUtterance(text: string, options: SpeakOptions, now: number): void {
    const {
      priority,
      category,
      key,
      rate = VOICE_COACH_CONFIG.DEFAULT_RATE,
      pitch = VOICE_COACH_CONFIG.DEFAULT_PITCH,
    } = options;

    if (this.captionClearTimer !== null) {
      window.clearTimeout(this.captionClearTimer);
      this.captionClearTimer = null;
    }
    if (this.speakingSafetyTimer !== null) {
      window.clearTimeout(this.speakingSafetyTimer);
      this.speakingSafetyTimer = null;
    }

    this.lastSpokenByKey.set(key, now);
    if (category === 'error') {
      this.lastErrorSpokenAt = now;
    }

    const captionId = ++this.captionIdSeq;
    this.currentPriority = priority;
    this.isSpeaking = true;

    this.emitCaption({
      id: captionId,
      text,
      category,
      priority,
      isSpeaking: true,
    });

    const handleFinish = () => {
      if (this.captionIdSeq !== captionId) return;
      const finishedPriority = this.currentPriority;
      this.isSpeaking = false;
      this.currentPriority = null;
      if (this.speakingSafetyTimer !== null) {
        window.clearTimeout(this.speakingSafetyTimer);
        this.speakingSafetyTimer = null;
      }

      if (finishedPriority !== null && finishedPriority < VoicePriority.HIGH) {
        this.lastNonUrgentEndedAt = performance.now();
      }

      this.emitCaption({
        id: captionId,
        text,
        category,
        priority,
        isSpeaking: false,
      });

      this.captionClearTimer = window.setTimeout(() => {
        if (this.captionIdSeq === captionId) {
          this.emitCaption(null);
        }
      }, VOICE_COACH_CONFIG.CAPTION_LINGER_MS);

      // 若暫存佇列有尚未過期的新狀態，依呼吸間隔接續播報
      if (this.pendingUtterance) {
        const delay =
          this.pendingUtterance.options.priority < VoicePriority.HIGH
            ? VOICE_COACH_CONFIG.MIN_NON_URGENT_GAP_MS
            : 50;
        this.schedulePendingFlush(delay);
      }
    };

    if (!this.isSupported) {
      this.speakingSafetyTimer = window.setTimeout(
        handleFinish,
        Math.max(1800, text.length * 160),
      );
      return;
    }

    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      if (!this.cachedVoice) {
        this.refreshVoiceCache();
      }

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-TW';
      utter.rate = rate;
      utter.pitch = pitch;
      if (this.cachedVoice) {
        utter.voice = this.cachedVoice;
      }

      utter.onend = handleFinish;
      utter.onerror = handleFinish;

      // 安全超時保護：避免部分行動瀏覽器未觸發 onend 導致狀態鎖死
      const estimatedMs = Math.max(2600, Math.round((text.length * 300) / rate) + 1000);
      this.speakingSafetyTimer = window.setTimeout(handleFinish, estimatedMs);

      window.speechSynthesis.speak(utter);
    } catch {
      this.speakingSafetyTimer = window.setTimeout(handleFinish, 2000);
    }
  }

  /** 事件 A：選擇頁面切換運動項目時播報動作介紹與要領（快速切換時直接 cancel 上一句） */
  public speakExerciseIntro(exerciseKey: ExerciseKey): boolean {
    const text = VOICE_EXERCISE_INTRO[exerciseKey];
    if (!text) return false;
    return this.speak(text, {
      priority: VoicePriority.MEDIUM,
      category: 'guidance',
      key: `intro:${exerciseKey}`,
      cooldownMs: 0,
      forceInterrupt: true,
      rate: VOICE_COACH_CONFIG.DEFAULT_RATE,
      pitch: VOICE_COACH_CONFIG.DEFAULT_PITCH,
    });
  }

  /** 事件 B：點擊「開始訓練」進入正式訓練時播報預備姿勢與起跑指令（立即打斷介紹語音） */
  public speakTrainingStart(exerciseKey: ExerciseKey): boolean {
    const text = VOICE_TRAINING_START[exerciseKey];
    if (!text) return false;
    return this.speak(text, {
      priority: VoicePriority.MEDIUM,
      category: 'guidance',
      key: `start:${exerciseKey}`,
      cooldownMs: 0,
      forceInterrupt: true,
      rate: VOICE_COACH_CONFIG.DEFAULT_RATE,
      pitch: VOICE_COACH_CONFIG.DEFAULT_PITCH,
    });
  }

  /** 情境 A：訓練進行中之動作階段節奏引導 */
  public speakGuidance(
    key: string,
    text: string,
    cooldownMs = 0,
    forceInterrupt = false,
  ): boolean {
    return this.speak(text, {
      priority: VoicePriority.MEDIUM,
      category: 'guidance',
      key: `guide:${key}`,
      cooldownMs,
      forceInterrupt,
      rate: VOICE_COACH_CONFIG.DEFAULT_RATE,
      pitch: VOICE_COACH_CONFIG.DEFAULT_PITCH,
    });
  }

  /** 情境 A：播報完成次數（自然排隊不打斷前句，結合真人教練輪流鼓勵短句） */
  public speakRepCount(repCount: number): boolean {
    if (repCount <= 0) return false;
    return this.speak(formatRepCountSpeech(repCount), {
      priority: VoicePriority.MEDIUM,
      category: 'rep',
      key: `rep:${repCount}`,
      forceInterrupt: false,
      rate: VOICE_COACH_CONFIG.REP_RATE,
      pitch: VOICE_COACH_CONFIG.DEFAULT_PITCH,
    });
  }

  /** 情境 B：播報重大姿勢錯誤或關節遺失糾正（唯一可自動打斷低/中級語音之高優先級） */
  public speakWarning(code: string, speechZh: string): boolean {
    if (!speechZh) return false;
    return this.speak(speechZh, {
      priority: VoicePriority.HIGH,
      category: 'error',
      key: `error:${code}`,
      cooldownMs: VOICE_COACH_CONFIG.SAME_ERROR_COOLDOWN_MS,
      forceInterrupt: false,
      rate: VOICE_COACH_CONFIG.ERROR_RATE,
      pitch: VOICE_COACH_CONFIG.DEFAULT_PITCH,
    });
  }

  /** 情境 C：播報閒置超時鼓勵（最低優先級，絕不打斷其他語音） */
  public speakEncouragement(text: string): boolean {
    return this.speak(text, {
      priority: VoicePriority.LOW,
      category: 'encourage',
      key: 'idle:encourage',
      cooldownMs: VOICE_COACH_CONFIG.IDLE_ENCOURAGE_TIMEOUT_MS,
      forceInterrupt: false,
      rate: VOICE_COACH_CONFIG.DEFAULT_RATE,
      pitch: VOICE_COACH_CONFIG.DEFAULT_PITCH,
    });
  }
}
