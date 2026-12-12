/**
 * Web Speech API（speechSynthesis）繁體中文語音教練模組（SpeechCoach）。
 *
 * 功能：
 * 1. 有效完成一下動作時即時播報中文計數（如「1 下」、「5 下，繼續保持！」）。
 * 2. 觸發姿勢糾正或鏡頭調整警告時，以冷卻節流機制（預設 3.8 秒）播報簡短中文提醒，防止語音佇列塞車。
 * 3. 支援隨時靜音開關與行動裝置首次點擊解鎖音訊限制。
 */

export class SpeechCoach {
  public enabled = true;
  private lastWarningSpokenAt = 0;
  private lastWarningCode = '';
  private readonly warningCooldownMs = 3800;

  private get isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  private pickChineseVoice(): SpeechSynthesisVoice | null {
    if (!this.isSupported) return null;
    const voices = window.speechSynthesis.getVoices();
    return (
      voices.find((v) => v.lang.toLowerCase().includes('zh-tw')) ??
      voices.find((v) => v.lang.toLowerCase().includes('zh-hk')) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ??
      null
    );
  }

  /** 於使用者點擊互動時呼叫，確保 iOS / Android 行動瀏覽器解鎖語音合成權限 */
  public unlock(): void {
    if (!this.isSupported || !this.enabled) return;
    try {
      const utter = new SpeechSynthesisUtterance('');
      utter.volume = 0;
      window.speechSynthesis.speak(utter);
    } catch {
      // 忽略部分瀏覽器安全性例外
    }
  }

  public speakRepCount(repCount: number): void {
    if (!this.isSupported || !this.enabled || repCount <= 0) return;
    try {
      window.speechSynthesis.cancel();
      const text =
        repCount % 5 === 0 ? `${repCount} 下，動作很棒，繼續保持！` : `${repCount} 下`;
      this.speakText(text, 1.15);
    } catch {
      // 安全降級
    }
  }

  public speakWarning(code: string, speechZh: string): void {
    if (!this.isSupported || !this.enabled || !speechZh) return;
    const now = performance.now();
    const cooldown = code === this.lastWarningCode ? this.warningCooldownMs : 2500;
    if (now - this.lastWarningSpokenAt < cooldown) return;

    // 若正在播報計數則不打斷計數
    if (window.speechSynthesis.speaking) return;

    this.lastWarningSpokenAt = now;
    this.lastWarningCode = code;
    this.speakText(speechZh, 1.08);
  }

  public announceModeSwitch(exerciseNameZh: string): void {
    if (!this.isSupported || !this.enabled) return;
    try {
      window.speechSynthesis.cancel();
      this.speakText(`切換為${exerciseNameZh}模式`, 1.12);
    } catch {
      // 安全降級
    }
  }

  private speakText(text: string, rate = 1.1): void {
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'zh-TW';
    utter.rate = rate;
    utter.pitch = 1.0;
    const voice = this.pickChineseVoice();
    if (voice) {
      utter.voice = voice;
    }
    window.speechSynthesis.speak(utter);
  }
}
