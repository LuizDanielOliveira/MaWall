"""Render the saved MaWall motion without rewriting its .blend or preferences.

  blender --background PROJECT.blend --python-exit-code 1 \
    --python render-login-motion.py -- --review

Without --review, every saved animation frame is rendered again. GPU preferences
are initialized in this process because Blender does not store them in .blend.
"""

from __future__ import annotations

import argparse
import ctypes
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import bpy


SCRIPT_STARTED = time.perf_counter()


def startup_seconds():
    """Include Blender/file-loading time before this Python script started."""
    try:
        if os.name == "nt":
            from ctypes import wintypes

            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.GetCurrentProcess.restype = wintypes.HANDLE
            kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [
                ctypes.POINTER(wintypes.FILETIME)
            ] * 4
            kernel.GetProcessTimes.restype = wintypes.BOOL
            created, exited, system, user = (wintypes.FILETIME() for _ in range(4))
            if not kernel.GetProcessTimes(
                kernel.GetCurrentProcess(), ctypes.byref(created),
                ctypes.byref(exited), ctypes.byref(system), ctypes.byref(user),
            ):
                raise ctypes.WinError(ctypes.get_last_error())
            ticks = (created.dwHighDateTime << 32) | created.dwLowDateTime
            process_started = ticks / 10_000_000 - 11_644_473_600
            return max(0.0, time.time() - process_started)
        elapsed = subprocess.check_output(
            ["ps", "-o", "etime=", "-p", str(os.getpid())],
            text=True, timeout=3,
        ).strip()
        days, clock = elapsed.split("-", 1) if "-" in elapsed else ("0", elapsed)
        fields = [int(value) for value in clock.split(":")]
        seconds = sum(value * 60 ** index for index, value in enumerate(reversed(fields)))
        return int(days) * 86_400 + seconds
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


STARTUP_SECONDS = startup_seconds()


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def configure_device(scene, gpu_denoise=False):
    scene.render.use_persistent_data = True
    if scene.render.engine != "CYCLES":
        return {
            "backend": scene.render.engine,
            "device": "GPU (engine default)",
            "cpuFallback": False,
            "note": "Saved render engine preserved; Cycles settings do not apply.",
        }
    scene.cycles.use_denoising = True
    preferences = bpy.context.preferences.addons["cycles"].preferences
    attempts = []
    backends = ("METAL", "OPTIX", "CUDA", "HIP", "ONEAPI") if sys.platform == "darwin" else (
        "OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"
    )
    for backend in backends:
        try:
            preferences.compute_device_type = backend
            if hasattr(preferences, "refresh_devices"):
                preferences.refresh_devices()
            else:
                preferences.get_devices()
            devices = [device for device in preferences.devices if device.type == backend]
            for device in preferences.devices:
                device.use = device in devices  # Explicitly excludes CPU rendering.
            if not devices:
                attempts.append({"backend": backend, "result": "no GPU found"})
                continue
            scene.cycles.device = "GPU"
            # Keep the project's chosen denoiser; GPU tracing and denoising
            # are separate choices and should not change its reviewed finish.
            oidn_gpu_supported = bool(preferences.has_oidn_gpu_devices())
            if gpu_denoise and scene.cycles.denoiser == "OPENIMAGEDENOISE" and oidn_gpu_supported:
                scene.cycles.denoising_use_gpu = True
            return {
                "backend": backend,
                "device": "GPU",
                "devices": [{"name": device.name, "type": device.type} for device in devices],
                "cpuFallback": False,
                "denoiser": scene.cycles.denoiser,
                "denoiserGPURequested": gpu_denoise,
                "denoiserGPUSupported": oidn_gpu_supported,
                "denoiserGPU": bool(scene.cycles.denoising_use_gpu and oidn_gpu_supported),
                "denoisingQuality": scene.cycles.denoising_quality,
                "denoisingPrefilter": scene.cycles.denoising_prefilter,
                "denoisingInputPasses": scene.cycles.denoising_input_passes,
                "attempts": attempts,
            }
        except (RuntimeError, TypeError, ValueError, AttributeError) as error:
            attempts.append({"backend": backend, "result": str(error)})
    scene.cycles.device = "CPU"
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.denoising_use_gpu = False
    for device in preferences.devices:
        device.use = device.type == "CPU"
    return {
        "backend": "CPU",
        "device": "CPU",
        "cpuFallback": True,
        "reason": "No supported GPU backend initialized in this process.",
        "denoiser": scene.cycles.denoiser,
        "denoiserGPURequested": gpu_denoise,
        "denoiserGPUSupported": False,
        "denoiserGPU": False,
        "attempts": attempts,
    }


def write_report(path, report):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    temporary.replace(path)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", action="store_true", help="Render the saved frames at 0, 2 and 5 seconds only, using the scene's actual fps.")
    parser.add_argument("--gpu-denoise", action="store_true", help="Use the same OpenImageDenoise algorithm on a supported GPU without saving the project.")
    args = parser.parse_args(argv)
    if not bpy.data.filepath:
        parser.error("Load the saved .blend before this script; it never creates a new scene.")
    project = Path(bpy.data.filepath).resolve()
    if not project.is_file():
        parser.error(f"Saved project does not exist: {project}")
    scene = bpy.context.scene
    fps = scene.render.fps / scene.render.fps_base
    frames = [scene.frame_start + round(seconds * fps) for seconds in (0, 2, 5)] if args.review else list(range(scene.frame_start, scene.frame_end + 1))
    if not frames or any(frame < scene.frame_start or frame > scene.frame_end for frame in frames):
        parser.error("Requested review frames must exist in the saved animation range.")
    work = project.parent
    output = work / ("review" if args.review else "frames")
    output.mkdir(parents=True, exist_ok=True)
    receipt = work / ("review-timings.json" if args.review else "render-report.json")
    device = configure_device(scene, args.gpu_denoise)
    scene.render.image_settings.file_format = "PNG"
    scene.render.use_file_extension = True
    percentage = scene.render.resolution_percentage / 100
    report = {
        "status": "rendering",
        "mode": "review" if args.review else "animation",
        "startedAt": utc_now(),
        "source": str(project),
        "sourceSHA256": sha256(project),
        "helperSHA256": sha256(Path(__file__).resolve()),
        "blenderVersion": bpy.app.version_string,
        "renderEngine": scene.render.engine,
        "samples": scene.cycles.samples if scene.render.engine == "CYCLES" else None,
        "device": device,
        "persistentData": scene.render.use_persistent_data,
        "resolution": [int(scene.render.resolution_x * percentage), int(scene.render.resolution_y * percentage)],
        "resolutionPercentage": scene.render.resolution_percentage,
        "fps": scene.render.fps / scene.render.fps_base,
        "fpsBase": scene.render.fps_base,
        "frameStart": scene.frame_start,
        "frameEnd": scene.frame_end,
        "framesRequested": frames,
        "frames": [],
        "startupSeconds": None if STARTUP_SECONDS is None else round(STARTUP_SECONDS, 3),
        "elapsedIncludesStartup": STARTUP_SECONDS is not None,
        "overwritesExistingFrames": True,
        "outputDirectory": str(output),
    }
    write_report(receipt, report)
    print(json.dumps({"event": "render-start", "mode": report["mode"], "device": device,
                      "frames": len(frames), "startupSeconds": report["startupSeconds"]}), flush=True)
    render_started = time.perf_counter()
    try:
        for frame in frames:
            name = f"frame-{frame:03d}.png" if args.review else f"frame_{frame:04d}.png"
            target = output / name
            frame_started = time.perf_counter()
            scene.frame_set(frame)
            scene.render.filepath = str(target)
            result = bpy.ops.render.render(write_still=True)
            if result != {"FINISHED"}:
                raise RuntimeError(f"Renderer did not finish frame {frame}: {result}")
            if not target.is_file() or target.stat().st_size == 0:
                raise RuntimeError(f"Renderer did not create a nonempty PNG: {target}")
            timing = {
                "frame": frame,
                "file": str(target),
                "bytes": target.stat().st_size,
                "seconds": round(time.perf_counter() - frame_started, 3),
            }
            report["frames"].append(timing)
            report["renderElapsedSeconds"] = round(time.perf_counter() - render_started, 3)
            report["scriptElapsedSeconds"] = round(time.perf_counter() - SCRIPT_STARTED, 3)
            report["elapsedSeconds"] = round((STARTUP_SECONDS or 0) + time.perf_counter() - SCRIPT_STARTED, 3)
            write_report(receipt, report)
            print(json.dumps({"event": "frame-rendered", "frame": frame, "completed": len(report["frames"]),
                              "total": len(frames), "seconds": timing["seconds"],
                              "elapsedSeconds": report["elapsedSeconds"], "backend": device["backend"]}), flush=True)
        report["status"] = "complete"
        report["completedAt"] = utc_now()
        report["sourceUnchanged"] = sha256(project) == report["sourceSHA256"]
        write_report(receipt, report)
        print(json.dumps({"event": "render-complete", "receipt": str(receipt),
                          "elapsedSeconds": report["elapsedSeconds"], "sourceUnchanged": report["sourceUnchanged"]}), flush=True)
    except Exception as error:
        report["status"] = "failed"
        report["error"] = f"{type(error).__name__}: {error}"
        report["failedAt"] = utc_now()
        report["elapsedSeconds"] = round((STARTUP_SECONDS or 0) + time.perf_counter() - SCRIPT_STARTED, 3)
        write_report(receipt, report)
        raise


if __name__ == "__main__":
    main()
