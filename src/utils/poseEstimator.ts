/**
 * MediaPipe Tasks Vision PoseLandmarker Web 推論封裝層（PoseEstimatorService）。
 *
 * 特色：
 * 1. 優先載入同源 public/wasm 與 public/models/pose_landmarker_full.task，零跨域失敗風險；
 *    若本地檔案因故無法讀取，自動降級使用官方 CDN 備援。
 * 2. 支援主推論（VIDEO 模式，維持連續幀骨架追蹤流暢度）與實驗對照單張推論（IMAGE 模式），
 *    供期末報告同步量化「原始畫面（Raw） vs 前處理畫面（Preprocessed）」之核心關節平均可見度差異。
 * 3. 自動將正規化 (0~1) 座標轉換為真實影像像素座標 (x * width, y * height)，消除 16:9 長寬比角度失真。
 */

import {
  FilesetResolver,
  PoseLandmarker,
  type Landmark,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import type { LandmarksMap } from '../types/fitness';

const LOCAL_WASM_BASE = '/wasm';
const CDN_WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm';

const LOCAL_MODEL_URL = '/models/pose_landmarker_full.task';
const CDN_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';

export class PoseEstimatorService {
  private videoLandmarker: PoseLandmarker | null = null;
  private compareImageLandmarker: PoseLandmarker | null = null;
  private lastVideoTimestampMs = 0;
  private isInitializing = false;

  public async init(): Promise<void> {
    if (this.videoLandmarker || this.isInitializing) return;
    this.isInitializing = true;

    try {
      let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
      try {
        vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_BASE);
      } catch {
        vision = await FilesetResolver.forVisionTasks(CDN_WASM_BASE);
      }

      this.videoLandmarker = await this.createLandmarkerWithFallback(vision, 'VIDEO');
      // 建立輕量 IMAGE 模式實例供定時量測原始未處理影像（Raw）之關節可見度，不干擾主追蹤軌跡狀態
      try {
        this.compareImageLandmarker = await this.createLandmarkerWithFallback(vision, 'IMAGE');
      } catch {
        this.compareImageLandmarker = null;
      }
    } finally {
      this.isInitializing = false;
    }
  }

  private async createLandmarkerWithFallback(
    vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
    runningMode: 'VIDEO' | 'IMAGE',
  ): Promise<PoseLandmarker> {
    const tryCreate = async (modelAssetPath: string, delegate: 'GPU' | 'CPU') =>
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath,
          delegate,
        },
        runningMode,
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });

    // 優先嘗試本地模型 + GPU 硬體加速 -> 本地模型 + CPU -> 官方 CDN 備援
    try {
      return await tryCreate(LOCAL_MODEL_URL, 'GPU');
    } catch {
      try {
        return await tryCreate(LOCAL_MODEL_URL, 'CPU');
      } catch {
        return await tryCreate(CDN_MODEL_URL, 'CPU');
      }
    }
  }

  public get isReady(): boolean {
    return this.videoLandmarker !== null;
  }

  /**
   * 針對前處理後之 Canvas 執行連續視訊骨架推論，回傳融合 2D 像素與 3D 世界座標（公尺）之 33 關節點與耗時（ms）。
   */
  public inferVideoFrame(
    sourceCanvas: HTMLCanvasElement,
  ): { landmarks: LandmarksMap | null; inferenceMs: number; hasWorldLandmarks: boolean } {
    if (!this.videoLandmarker) {
      return { landmarks: null, inferenceMs: 0, hasWorldLandmarks: false };
    }

    const t0 = performance.now();
    let nowMs = Math.floor(t0);
    if (nowMs <= this.lastVideoTimestampMs) {
      nowMs = this.lastVideoTimestampMs + 1;
    }
    this.lastVideoTimestampMs = nowMs;

    const result = this.videoLandmarker.detectForVideo(sourceCanvas, nowMs);
    const inferenceMs = performance.now() - t0;

    if (!result.landmarks || result.landmarks.length === 0) {
      return { landmarks: null, inferenceMs, hasWorldLandmarks: false };
    }

    const worldList =
      result.worldLandmarks && result.worldLandmarks.length > 0
        ? result.worldLandmarks[0]
        : undefined;

    const landmarks = PoseEstimatorService.convertToPixelMap(
      result.landmarks[0],
      sourceCanvas.width,
      sourceCanvas.height,
      worldList,
    );
    return { landmarks, inferenceMs, hasWorldLandmarks: Boolean(worldList) };
  }

  /**
   * 針對原始未前處理（Raw）之 Canvas 進行對照推論，用於實驗量化 Raw vs Preprocessed 之關節可見度差異。
   */
  public inferRawComparison(rawCanvas: HTMLCanvasElement): LandmarksMap | null {
    if (!this.compareImageLandmarker) return null;
    try {
      const result = this.compareImageLandmarker.detect(rawCanvas);
      if (!result.landmarks || result.landmarks.length === 0) return null;
      return PoseEstimatorService.convertToPixelMap(
        result.landmarks[0],
        rawCanvas.width,
        rawCanvas.height,
        result.worldLandmarks?.[0],
      );
    } catch {
      return null;
    }
  }

  public static convertToPixelMap(
    rawList: NormalizedLandmark[],
    width: number,
    height: number,
    worldList?: Landmark[],
  ): LandmarksMap {
    const map: LandmarksMap = {};
    for (let idx = 0; idx < rawList.length; idx++) {
      const lm = rawList[idx];
      const wlm = worldList?.[idx];
      map[idx] = {
        x: lm.x * width,
        y: lm.y * height,
        z: lm.z * width,
        visibility: typeof lm.visibility === 'number' ? lm.visibility : 1.0,
        ...(wlm
          ? {
              wx: wlm.x,
              wy: wlm.y,
              wz: wlm.z,
            }
          : {}),
      };
    }
    return map;
  }

  public close(): void {
    this.videoLandmarker?.close();
    this.videoLandmarker = null;
    this.compareImageLandmarker?.close();
    this.compareImageLandmarker = null;
  }
}
