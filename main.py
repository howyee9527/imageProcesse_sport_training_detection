"""AI 居家健身教練 - 主程式入口（Main Entrypoint）。

整合六階段逐幀處理管線：
1. 影像擷取（VideoSource：筆電/虛擬攝影機、手機 IP Webcam 串流或本地 .mp4 測試影片）
2. 傳統數位影像前處理（ImagePreprocessor：先 Gaussian Blur 降噪，再 LAB L 通道 CLAHE 增強）
3. 輕量級人體姿態估測（MediaPipe Pose 33 關鍵點推論）
4. 關節點平滑濾波（EMASmoother 指數移動平均降抖動）
5. 健身動作幾何與狀態機判定（深蹲 Squat / 二頭肌彎舉 Bicep Curl）
6. OpenCV HUD 視覺化渲染、實驗對比截圖與 CSV 指標匯出
"""

import argparse
import sys
import time
from typing import Dict, Optional

import cv2
import numpy as np

import config
from exercises.base import BaseExercise
from exercises.bicep_curl import BicepCurlAnalyzer
from exercises.squat import SquatAnalyzer
from utils.geometry import EMASmoother
from utils.metrics_logger import MetricsLogger
from utils.pose_estimator import PoseEstimator
from utils.preprocessing import ImagePreprocessor
from utils.types import PerformanceMetrics, PreprocessConfig, SideMode
from utils.video_source import VideoSource
from utils.visualizer import HUDVisualizer


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    """解析命令列參數。"""
    parser = argparse.ArgumentParser(
        description="AI 居家健身教練（影像處理導論期末專題）- 即時動作計數、姿勢糾正與前處理對比系統"
    )
    parser.add_argument(
        "--source",
        type=str,
        default=str(config.DEFAULT_SOURCE),
        help="影像來源：攝影機索引（如 0, 1）、手機 IP Webcam 網址（http://.../video）或本地 .mp4 影片路徑",
    )
    parser.add_argument(
        "--exercise",
        type=str,
        choices=["squat", "curl"],
        default="squat",
        help="初始健身動作模式：squat（深蹲）或 curl（二頭肌彎舉）",
    )
    parser.add_argument(
        "--side",
        type=str,
        choices=["auto", "left", "right"],
        default=config.ACTIVE_SIDE_DEFAULT,
        help="採計之身體活動側：auto（依可見度自動選擇）、left 或 right",
    )
    parser.add_argument(
        "--width",
        type=int,
        default=config.FRAME_TARGET_WIDTH,
        help=f"處理與顯示目標寬度（預設 {config.FRAME_TARGET_WIDTH}px，自動維持長寬比）",
    )
    parser.add_argument(
        "--no-gaussian",
        action="store_true",
        help="啟動時預設關閉高斯濾波降噪",
    )
    parser.add_argument(
        "--no-clahe",
        action="store_true",
        help="啟動時預設關閉 LAB-CLAHE 對比度增強",
    )
    parser.add_argument(
        "--split-view",
        action="store_true",
        help="啟動時預設開啟「左半 Raw / 右半 Preprocessed」同框對比模式",
    )
    parser.add_argument(
        "--chinese-ui",
        action="store_true",
        help="啟用 Pillow 載入系統字型顯示繁體中文 HUD（預設採用原生英文 HUD 以維持最高 FPS）",
    )
    return parser.parse_args(argv)


def build_analyzers(side_mode: SideMode) -> Dict[str, BaseExercise]:
    """建立支援的所有健身動作狀態機實例。"""
    return {
        "squat": SquatAnalyzer(side_mode=side_mode),
        "curl": BicepCurlAnalyzer(side_mode=side_mode),
    }


def print_session_summary(summary: Dict[str, float], csv_path: Optional[str]) -> None:
    """於終端機印出實驗數據記錄區間之定量彙總表（方便填入期末報告）。"""
    print("\n" + "=" * 62)
    print("📊 實驗數據記錄彙總（Experiment Session Summary）")
    if csv_path:
        print(f"   儲存路徑：{csv_path}")
    print("-" * 62)
    print(f"   總記錄幀數 (Total Frames)       : {int(summary['total_frames'])}")
    print(f"   平均畫面更新率 (Avg FPS)        : {summary['avg_fps']:.2f} FPS")
    print(f"   平均前處理耗時 (Preprocess)     : {summary['avg_preprocess_ms']:.2f} ms")
    print(f"   平均姿態推論耗時 (Inference)    : {summary['avg_inference_ms']:.2f} ms")
    print(f"   核心關節平均可見度 (Core Vis)   : {summary['avg_core_visibility']:.4f}")
    print(f"   全身關節平均可見度 (All Vis)    : {summary['avg_all_visibility']:.4f}")
    print(f"   低信心幀比例 (Core Vis < 0.6)   : {summary['low_conf_ratio_pct']:.2f} %")
    print(f"   平均關節位移量 (Avg Jitter)     : {summary['avg_jitter_px']:.2f} px")
    print("=" * 62 + "\n")


def main(argv: Optional[list[str]] = None) -> int:
    """啟動 AI 居家健身教練主迴圈。"""
    args = parse_args(argv)
    side_mode: SideMode = args.side  # type: ignore[assignment]

    pre_cfg = PreprocessConfig(
        enable_gaussian=not args.no_gaussian,
        enable_clahe=not args.no_clahe,
        gaussian_ksize=config.GAUSSIAN_KSIZE,
        gaussian_sigma_x=config.GAUSSIAN_SIGMA_X,
        clahe_clip_limit=config.CLAHE_CLIP_LIMIT,
        clahe_tile_grid_size=config.CLAHE_TILE_GRID_SIZE,
        split_view=args.split_view,
    )

    preprocessor = ImagePreprocessor(pre_cfg)
    smoother = EMASmoother(
        alpha=config.EMA_ALPHA,
        min_visibility=config.MIN_LANDMARK_VISIBILITY,
        max_missing_frames=config.MAX_MISSING_FRAMES,
    )
    analyzers = build_analyzers(side_mode=side_mode)
    current_key = args.exercise
    analyzer = analyzers[current_key]

    visualizer = HUDVisualizer(use_chinese=args.chinese_ui)
    logger = MetricsLogger()

    video_source: Optional[VideoSource] = None
    pose_estimator: Optional[PoseEstimator] = None
    active_csv_path: Optional[str] = None

    try:
        print(f"[啟動] 正在連線至影像來源：{args.source} ...")
        pose_estimator = PoseEstimator(
            model_complexity=config.MP_MODEL_COMPLEXITY,
            min_detection_conf=config.MP_MIN_DETECTION_CONF,
            min_tracking_conf=config.MP_MIN_TRACKING_CONF,
        )
        video_source = VideoSource(source=args.source, target_width=args.width, loop_video=True)

        print("[就緒] 系統已啟動！視窗快捷鍵：")
        print("  [1] 深蹲 Squat   [2] 二頭肌彎舉 Bicep Curl   [R] 重置計數")
        print("  [P] 前處理總開關 [C] 切換 CLAHE  [G] 切換高斯濾波  [V] 左右對比視圖")
        print("  [S] 儲存對比截圖 [L] 開始/停止 CSV 實驗記錄  [Space] 暫停  [Q/ESC] 離開")

        is_paused = False
        cached_raw_frame: Optional[np.ndarray] = None
        last_feedback = analyzer.update(None)
        frame_idx = 0
        prev_loop_ts = time.perf_counter()

        while True:
            loop_start_ts = time.perf_counter()

            # 1. 影像擷取（暫停時重用當前原始幀，方便於同一幀切換開關觀察前處理差異）
            if not is_paused or cached_raw_frame is None:
                ok, raw_frame = video_source.read()
                if not ok or raw_frame is None:
                    print("[結束] 無法讀取更多影像幀，結束執行。")
                    break
                cached_raw_frame = raw_frame
                frame_idx += 1
            else:
                raw_frame = cached_raw_frame

            # 2. 影像前處理（Gaussian Blur -> LAB-CLAHE）
            proc_frame, pre_ms = preprocessor.process(raw_frame)

            # 3. MediaPipe Pose 骨架推論（自動轉換為影像像素座標）
            inf_start_ts = time.perf_counter()
            raw_landmarks = pose_estimator.infer(proc_frame)
            inf_ms = (time.perf_counter() - inf_start_ts) * 1000.0

            # 4. 關節座標平滑濾波與動作狀態機（暫停時凍結計數狀態更新，僅重繪前處理效果）
            if not is_paused:
                smoothed_landmarks, jitter_px = smoother.update(raw_landmarks)
                feedback = analyzer.update(smoothed_landmarks)
                last_feedback = feedback
            else:
                smoothed_landmarks = raw_landmarks
                jitter_px = 0.0
                feedback = last_feedback

            # 5. 計算可見度與 FPS 效能指標
            core_vis, all_vis = logger.compute_visibility_stats(
                raw_landmarks, feedback.core_landmark_ids
            )
            now_ts = time.perf_counter()
            fps = logger.update_fps(now_ts - prev_loop_ts)
            prev_loop_ts = now_ts
            total_ms = (now_ts - loop_start_ts) * 1000.0

            metrics = PerformanceMetrics(
                fps=fps,
                preprocess_ms=pre_ms,
                inference_ms=inf_ms,
                total_ms=total_ms,
                core_visibility=core_vis,
                all_visibility=all_vis,
                jitter_px=jitter_px,
                is_logging=logger.is_logging,
            )

            if logger.is_logging and not is_paused:
                logger.log_frame(frame_idx, feedback, metrics, preprocessor.config)

            # 6. 選擇顯示基底畫面（一般前處理畫面 或 左 Raw / 右 Preprocessed 分割對比視圖）
            display_base = (
                preprocessor.compose_split_view(raw_frame, proc_frame)
                if preprocessor.config.split_view
                else proc_frame
            )
            hud_frame = visualizer.render(
                display_base,
                smoothed_landmarks,
                feedback,
                metrics,
                preprocessor.config,
                is_paused=is_paused,
            )

            cv2.imshow(config.WINDOW_NAME, hud_frame)

            # 7. 監聽並分發快捷鍵事件（統一轉小寫處理大小寫按鍵）
            raw_key = cv2.waitKey(1) & 0xFF
            if raw_key == 255:
                continue

            if raw_key == 27 or chr(raw_key).lower() == "q":
                print("[離開] 收到結束指令，正在關閉系統...")
                break

            key_char = chr(raw_key).lower()

            if key_char == "1":
                if current_key != "squat":
                    current_key = "squat"
                    analyzer = analyzers[current_key]
                    analyzer.reset()
                    smoother.reset()
                    last_feedback = analyzer.update(None)
                    print("[切換] 已切換至：深蹲（Squat）模式")

            elif key_char == "2":
                if current_key != "curl":
                    current_key = "curl"
                    analyzer = analyzers[current_key]
                    analyzer.reset()
                    smoother.reset()
                    last_feedback = analyzer.update(None)
                    print("[切換] 已切換至：二頭肌彎舉（Bicep Curl）模式")

            elif key_char == "p":
                state = preprocessor.toggle_all()
                print(f"[前處理] 總開關已切換為：{'開啟 (Gaussian + CLAHE)' if state else '全部關閉 (RAW)'}")

            elif key_char == "c":
                state = preprocessor.toggle_clahe()
                print(f"[前處理] LAB-CLAHE 對比增強：{'開啟' if state else '關閉'}")

            elif key_char == "g":
                state = preprocessor.toggle_gaussian()
                print(f"[前處理] 高斯濾波降噪：{'開啟' if state else '關閉'}")

            elif key_char == "v":
                state = preprocessor.toggle_split_view()
                print(f"[顯示] 左右分割對比視圖（Split-View）：{'開啟' if state else '關閉'}")

            elif key_char == "r":
                analyzer.reset()
                smoother.reset()
                last_feedback = analyzer.update(None)
                print(f"[重置] 已將 {analyzer.name} 次數歸零並重置狀態機與濾波器。")

            elif raw_key == ord(" "):
                is_paused = not is_paused
                print(f"[播放] 畫面已{'暫停（可按 P/C/G/V 比較單幀前處理差異）' if is_paused else '繼續播放'}。")

            elif key_char == "s":
                tag = f"{analyzer.name}_{preprocessor.describe_mode()}"
                prefix = logger.save_snapshot(raw_frame, proc_frame, hud_frame, tag=tag)
                print(f"[截圖] 已儲存 Raw / Preprocessed / HUD 三組實驗圖至：{prefix}_*.png")

            elif key_char == "l":
                if not logger.is_logging:
                    active_csv_path = logger.start_session(analyzer.name, preprocessor.config)
                    print(f"[記錄] 開始記錄 CSV 實驗數據：{active_csv_path}")
                else:
                    summary = logger.stop_session()
                    print_session_summary(summary, active_csv_path)
                    active_csv_path = None

    except RuntimeError as err:
        print(f"\n[啟動或執行錯誤] {err}\n", file=sys.stderr, flush=True)
        # 若處於 IDE 除錯器（如 VS Code / debugpy F5）中，直接拋出原始例外以顯示明確中文原因，避免被遮蔽為 SystemExit: 1
        if sys.gettrace() is not None or "debugpy" in sys.modules:
            raise
        return 1
    except KeyboardInterrupt:
        print("\n[中斷] 使用者中斷執行。")
    finally:
        if logger.is_logging:
            summary = logger.stop_session()
            print_session_summary(summary, active_csv_path)
        if pose_estimator is not None:
            pose_estimator.close()
        if video_source is not None:
            video_source.release()
        cv2.destroyAllWindows()

    return 0


if __name__ == "__main__":
    exit_code = main()
    if exit_code != 0:
        sys.exit(exit_code)
