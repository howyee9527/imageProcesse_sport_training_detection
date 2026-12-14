/**
 * 手刻傳統數位影像前處理演算法模組（Canvas ImageData Preprocessing）。
 *
 * 針對居家室內低光源、逆光與高 ISO 感測器雜訊場景，純 TypeScript 手刻實作：
 * 1. 5x5 分離式高斯濾波降噪（Separable Gaussian Blur, Kernel = [1, 4, 6, 4, 1] / 16）：
 *    先行抑制高頻影像雜訊，防止後續對比度增強時將暗部雜訊一併放大。
 * 2. YUV 色彩空間亮度通道（Y）8x8 限制對比度自適應直方圖均衡化（CLAHE）：
 *    局部增強暗部肢體輪廓對比，透過 ClipLimit 裁切並重分配超額像素，搭配雙線性插值（Bilinear Interpolation）
 *    消除網格區塊邊界效應，且保留原 U/V 色度通道不產生色偏。
 * 3. 左右滑動分割對比視圖（Before / After Split-View）像素合成。
 *
 * 效能設計：採用預配置 TypedArray 緩衝池（Zero-GC Allocation），確保手機與筆電瀏覽器維持流暢高 FPS。
 */

import type { LuminanceHistogramData, PreprocessConfig } from '../types/fitness';

function clampByte(val: number): number {
  return val < 0 ? 0 : val > 255 ? 255 : val | 0;
}

export class CanvasImagePreprocessor {
  private width = 0;
  private height = 0;

  // 預配置緩衝區與輸出 ImageData 池，僅在畫面尺寸改變時重新分配記憶體（真正 Zero-GC）
  private tempRgba = new Uint8ClampedArray(0);
  private yChannel = new Uint8Array(0);
  private uChannel = new Float32Array(0);
  private vChannel = new Float32Array(0);
  private luts = new Uint8Array(0); // (gridX * gridY * 256) 映射查找表
  private outImageData: ImageData | null = null;
  private splitImageData: ImageData | null = null;

  private ensureBuffers(width: number, height: number, gridSize: number): void {
    const numPixels = width * height;
    if (this.width !== width || this.height !== height) {
      this.width = width;
      this.height = height;
      this.tempRgba = new Uint8ClampedArray(numPixels * 4);
      this.yChannel = new Uint8Array(numPixels);
      this.uChannel = new Float32Array(numPixels);
      this.vChannel = new Float32Array(numPixels);
      this.outImageData = new ImageData(width, height);
      this.splitImageData = new ImageData(width, height);
    }
    const lutSize = gridSize * gridSize * 256;
    if (this.luts.length !== lutSize) {
      this.luts = new Uint8Array(lutSize);
    }
  }

  /**
   * 執行影像前處理管線：先 5x5 分離式高斯濾波 -> 再 YUV-Y 通道 CLAHE。
   * 回傳處理後之預配置 ImageData 與單幀前處理耗時（ms）。
   */
  public process(
    rawImageData: ImageData,
    config: PreprocessConfig,
  ): { processed: ImageData; elapsedMs: number } {
    const { width, height, data: src } = rawImageData;
    const gridSize = Math.max(2, Math.min(16, Math.round(config.claheGridSize)));
    this.ensureBuffers(width, height, gridSize);
    const outImageData = this.outImageData!;
    const dst = outImageData.data;

    if (!config.enableGaussian && !config.enableClahe) {
      dst.set(src);
      return { processed: outImageData, elapsedMs: 0 };
    }

    const t0 = performance.now();

    let workingSrc: Uint8ClampedArray = src;

    // 階段 1：5x5 分離式高斯濾波（1D 水平卷積 -> 1D 垂直卷積，權重 [1, 4, 6, 4, 1] / 16）
    if (config.enableGaussian) {
      this.applySeparableGaussian5x5(src, dst, width, height);
      workingSrc = dst;
    }

    // 階段 2：YUV 亮度通道（Y）CLAHE 限制對比度自適應直方圖均衡化
    if (config.enableClahe) {
      this.applyYuvClahe(workingSrc, dst, width, height, config.claheClipLimit, gridSize);
    }

    const elapsedMs = performance.now() - t0;
    return { processed: outImageData, elapsedMs };
  }

  /**
   * 合成「左半原始畫面（Before / RAW）、右半前處理畫面（After / Preprocessed）」之同框對比影像。
   */
  public composeSplitView(
    rawImageData: ImageData,
    procImageData: ImageData,
    splitRatio: number,
  ): ImageData {
    const { width, height } = rawImageData;
    this.ensureBuffers(width, height, 8);
    const composed = this.splitImageData!;
    const rawBuf = rawImageData.data;
    const procBuf = procImageData.data;
    const outBuf = composed.data;

    const splitX = Math.max(0, Math.min(width, Math.round(width * splitRatio)));
    const rowBytes = width * 4;
    const splitBytes = splitX * 4;

    for (let y = 0; y < height; y++) {
      const rowOffset = y * rowBytes;
      if (splitBytes > 0) {
        outBuf.set(rawBuf.subarray(rowOffset, rowOffset + splitBytes), rowOffset);
      }
      if (splitBytes < rowBytes) {
        outBuf.set(procBuf.subarray(rowOffset + splitBytes, rowOffset + rowBytes), rowOffset + splitBytes);
      }
    }

    return composed;
  }

  /**
   * 回傳當前前處理模式簡稱（供實驗面板、截圖檔名與 CSV 記錄使用）。
   */
  public static describeMode(config: PreprocessConfig): string {
    if (config.enableGaussian && config.enableClahe) return 'Gaussian+CLAHE';
    if (config.enableGaussian) return 'Gaussian_Only';
    if (config.enableClahe) return 'CLAHE_Only';
    return 'RAW';
  }

  /**
   * 計算原始畫面（Raw）與前處理後（YUV-CLAHE）之即時亮度直方圖對比資料。
   * 採 4 像素步進取樣與 64 個亮度區間（每區間 4 灰階），兼顧 0.1ms 級極低耗時與曲線平滑度。
   */
  public static computeLuminanceHistograms(
    rawImageData: ImageData,
    procImageData: ImageData,
    binCount = 64,
  ): LuminanceHistogramData {
    const rawHist = new Float32Array(binCount);
    const procHist = new Float32Array(binCount);
    const rawData = rawImageData.data;
    const procData = procImageData.data;
    const len = Math.min(rawData.length, procData.length);
    const binScale = binCount / 256;

    // 每 4 個像素取樣一次（step = 16 bytes），大幅降低瀏覽器 CPU 開銷
    for (let i = 0; i < len; i += 16) {
      const rY = 0.299 * rawData[i] + 0.587 * rawData[i + 1] + 0.114 * rawData[i + 2];
      const pY = 0.299 * procData[i] + 0.587 * procData[i + 1] + 0.114 * procData[i + 2];

      const rBin = Math.min(binCount - 1, Math.max(0, (rY * binScale) | 0));
      const pBin = Math.min(binCount - 1, Math.max(0, (pY * binScale) | 0));
      rawHist[rBin] += 1;
      procHist[pBin] += 1;
    }

    let maxVal = 1;
    for (let b = 0; b < binCount; b++) {
      if (rawHist[b] > maxVal) maxVal = rawHist[b];
      if (procHist[b] > maxVal) maxVal = procHist[b];
    }

    const rawBins = new Array<number>(binCount);
    const procBins = new Array<number>(binCount);
    for (let b = 0; b < binCount; b++) {
      rawBins[b] = rawHist[b] / maxVal;
      procBins[b] = procHist[b] / maxVal;
    }

    return { rawBins, procBins };
  }

  /**
   * 5x5 分離式高斯濾波：以鏡像邊界延拓（Clamp-to-Edge）執行水平與垂直一維卷積。
   */
  private applySeparableGaussian5x5(
    src: Uint8ClampedArray,
    dst: Uint8ClampedArray,
    width: number,
    height: number,
  ): void {
    const tmp = this.tempRgba;
    const maxX = width - 1;
    const maxY = height - 1;

    // 水平方向 1D 卷積 [1, 4, 6, 4, 1] >> 4
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x++) {
        const xm2 = (x > 1 ? x - 2 : 0) * 4 + rowOffset;
        const xm1 = (x > 0 ? x - 1 : 0) * 4 + rowOffset;
        const x0 = x * 4 + rowOffset;
        const xp1 = (x < maxX ? x + 1 : maxX) * 4 + rowOffset;
        const xp2 = (x < maxX - 1 ? x + 2 : maxX) * 4 + rowOffset;

        tmp[x0] = (src[xm2] + (src[xm1] << 2) + src[x0] * 6 + (src[xp1] << 2) + src[xp2] + 8) >> 4;
        tmp[x0 + 1] =
          (src[xm2 + 1] + (src[xm1 + 1] << 2) + src[x0 + 1] * 6 + (src[xp1 + 1] << 2) + src[xp2 + 1] + 8) >> 4;
        tmp[x0 + 2] =
          (src[xm2 + 2] + (src[xm1 + 2] << 2) + src[x0 + 2] * 6 + (src[xp1 + 2] << 2) + src[xp2 + 2] + 8) >> 4;
        tmp[x0 + 3] = 255;
      }
    }

    // 垂直方向 1D 卷積 [1, 4, 6, 4, 1] >> 4
    const stride = width * 4;
    for (let y = 0; y < height; y++) {
      const ym2 = (y > 1 ? y - 2 : 0) * stride;
      const ym1 = (y > 0 ? y - 1 : 0) * stride;
      const y0 = y * stride;
      const yp1 = (y < maxY ? y + 1 : maxY) * stride;
      const yp2 = (y < maxY - 1 ? y + 2 : maxY) * stride;

      for (let i = 0; i < stride; i += 4) {
        dst[y0 + i] =
          (tmp[ym2 + i] + (tmp[ym1 + i] << 2) + tmp[y0 + i] * 6 + (tmp[yp1 + i] << 2) + tmp[yp2 + i] + 8) >> 4;
        dst[y0 + i + 1] =
          (tmp[ym2 + i + 1] +
            (tmp[ym1 + i + 1] << 2) +
            tmp[y0 + i + 1] * 6 +
            (tmp[yp1 + i + 1] << 2) +
            tmp[yp2 + i + 1] +
            8) >>
          4;
        dst[y0 + i + 2] =
          (tmp[ym2 + i + 2] +
            (tmp[ym1 + i + 2] << 2) +
            tmp[y0 + i + 2] * 6 +
            (tmp[yp1 + i + 2] << 2) +
            tmp[yp2 + i + 2] +
            8) >>
          4;
        dst[y0 + i + 3] = 255;
      }
    }
  }

  /**
   * YUV 亮度通道（Y）CLAHE 演算法：
   * 1. RGB 轉換至 ITU-R BT.601 YUV，分離亮度 Y 與色度 U、V。
   * 2. 將影像切分為 gridSize x gridSize 個局部區塊（Tiles），計算各區塊直方圖。
   * 3. 依 clipLimit 裁切峰值並將超額計數均勻重分配至 0~255 各灰階，建立累積分佈 LUT。
   * 4. 對每個像素依據相鄰四個區塊中心進行雙線性插值（Bilinear Interpolation），平滑還原 RGB。
   */
  private applyYuvClahe(
    src: Uint8ClampedArray,
    dst: Uint8ClampedArray,
    width: number,
    height: number,
    clipLimitFactor: number,
    gridSize: number,
  ): void {
    const numPixels = width * height;
    const yChan = this.yChannel;
    const uChan = this.uChannel;
    const vChan = this.vChannel;
    const luts = this.luts;

    // 1. RGB -> YUV 轉換
    for (let i = 0, p = 0; i < numPixels; i++, p += 4) {
      const r = src[p];
      const g = src[p + 1];
      const b = src[p + 2];

      const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
      yChan[i] = clampByte(Math.round(yVal));
      uChan[i] = b - yVal;
      vChan[i] = r - yVal;
    }

    // 2. 針對每個局部網格計算限制對比度直方圖與 CDF 映射表
    const hist = new Int32Array(256);
    const tileW = width / gridSize;
    const tileH = height / gridSize;

    for (let ty = 0; ty < gridSize; ty++) {
      const yStart = Math.floor(ty * tileH);
      const yEnd = ty === gridSize - 1 ? height : Math.floor((ty + 1) * tileH);

      for (let tx = 0; tx < gridSize; tx++) {
        const xStart = Math.floor(tx * tileW);
        const xEnd = tx === gridSize - 1 ? width : Math.floor((tx + 1) * tileW);

        hist.fill(0);
        let tilePixels = 0;

        for (let py = yStart; py < yEnd; py++) {
          const rowBase = py * width;
          for (let px = xStart; px < xEnd; px++) {
            hist[yChan[rowBase + px]]++;
            tilePixels++;
          }
        }

        if (tilePixels === 0) continue;

        // 計算局部直方圖裁切上限（Clip Limit）並重分配超額像素
        const limit = Math.max(1, Math.floor((clipLimitFactor * tilePixels) / 256));
        let excess = 0;
        for (let k = 0; k < 256; k++) {
          if (hist[k] > limit) {
            excess += hist[k] - limit;
            hist[k] = limit;
          }
        }

        const redistBatch = (excess / 256) | 0;
        const residual = excess - redistBatch * 256;
        for (let k = 0; k < 256; k++) {
          hist[k] += redistBatch;
        }
        if (residual > 0) {
          const step = Math.max(1, (256 / residual) | 0);
          let rem = residual;
          for (let k = 0; k < 256 && rem > 0; k += step) {
            hist[k]++;
            rem--;
          }
        }

        // 建立累積分佈函數（CDF）查找表
        const lutOffset = (ty * gridSize + tx) * 256;
        let cdf = 0;
        const scale = 255 / tilePixels;
        for (let k = 0; k < 256; k++) {
          cdf += hist[k];
          luts[lutOffset + k] = clampByte(Math.round(cdf * scale));
        }
      }
    }

    // 3. 雙線性插值合成增強後亮度 Y'，並結合原 U/V 還原為 RGB
    const invTileW = 1 / tileW;
    const invTileH = 1 / tileH;
    const maxGridIdx = gridSize - 1;

    for (let py = 0; py < height; py++) {
      const gy = (py + 0.5) * invTileH - 0.5;
      let ty0 = Math.floor(gy);
      let fy = gy - ty0;
      let ty1 = ty0 + 1;
      if (ty0 < 0) {
        ty0 = 0;
        ty1 = 0;
        fy = 0;
      } else if (ty1 > maxGridIdx) {
        ty0 = maxGridIdx;
        ty1 = maxGridIdx;
        fy = 0;
      }
      const oneMinusFy = 1 - fy;
      const rowBase = py * width;

      for (let px = 0; px < width; px++) {
        const gx = (px + 0.5) * invTileW - 0.5;
        let tx0 = Math.floor(gx);
        let fx = gx - tx0;
        let tx1 = tx0 + 1;
        if (tx0 < 0) {
          tx0 = 0;
          tx1 = 0;
          fx = 0;
        } else if (tx1 > maxGridIdx) {
          tx0 = maxGridIdx;
          tx1 = maxGridIdx;
          fx = 0;
        }
        const oneMinusFx = 1 - fx;

        const idx = rowBase + px;
        const lum = yChan[idx];

        const v00 = luts[(ty0 * gridSize + tx0) * 256 + lum];
        const v10 = luts[(ty0 * gridSize + tx1) * 256 + lum];
        const v01 = luts[(ty1 * gridSize + tx0) * 256 + lum];
        const v11 = luts[(ty1 * gridSize + tx1) * 256 + lum];

        const top = oneMinusFx * v00 + fx * v10;
        const bottom = oneMinusFx * v01 + fx * v11;
        const yEnhanced = oneMinusFy * top + fy * bottom;

        // Y'UV -> RGB 還原（固定色度偏移 u = B - Y, v = R - Y，由 Y = 0.299R + 0.587G + 0.114B 推得 G）
        const u = uChan[idx];
        const v = vChan[idx];
        const rOut = yEnhanced + v;
        const bOut = yEnhanced + u;
        const gOut = yEnhanced - 0.50936968 * v - 0.19420784 * u;

        const p = idx * 4;
        dst[p] = clampByte(Math.round(rOut));
        dst[p + 1] = clampByte(Math.round(gOut));
        dst[p + 2] = clampByte(Math.round(bOut));
        dst[p + 3] = 255;
      }
    }
  }
}
