#!/usr/bin/env python3
"""Encode and inspect the MaWall Blender loop without system-wide dependencies.

Run this with a Python environment containing Pillow and numpy, and pass the
FFmpeg executable explicitly. The original PNGs are never modified.

Example (after both Blender renders have completed)::

    /path/to/venv/bin/python export.py \
      --frames-dir /path/to/master-frames \
      --mobile-frames-dir /path/to/mobile-frames \
      --out-dir /path/to/export --ffmpeg /path/to/ffmpeg

By default each input directory contains f_0001.png through f_0480.png at
60 fps, giving an 8-second master at its native resolution (2160x2160 for the
final render). For a 30 fps / 240-frame animatic, pass --input-fps 30
--frame-count 240. Desktop and mobile delivery versions always use 30 fps.
The desktop source is square; the optional mobile source has an independently framed 3:2
composition. Without mobile frames the whole square is fitted on a cream
720x480 canvas, never cropped. Reports measure the seam; they do not certify
that the animation is artistically seamless.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import struct
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, BinaryIO

import numpy as np
from PIL import Image, ImageDraw, ImageFont, features


DELIVERY_FPS = 30
DURATION_SECONDS = 8
BACKGROUND = "#f5efe4"
BASE_MOMENTS_30FPS = (1, 31, 61, 91, 121, 151, 181, 240)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def write_json(path: Path, data: dict[str, Any]) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def relative(path: Path, output: Path) -> str:
    return path.relative_to(output).as_posix()


def validate_sequence(directory: Path, mobile: bool, frame_count: int, fps: int) -> dict[str, Any]:
    if not directory.is_dir():
        raise ValueError(f"Diretório de frames ausente: {directory}")
    expected = [directory / f"f_{number:04d}.png" for number in range(1, frame_count + 1)]
    missing = [path.name for path in expected if not path.is_file()]
    if missing:
        raise ValueError(f"Render incompleto em {directory}: faltam {', '.join(missing)}")
    dimensions: tuple[int, int] | None = None
    manifest = []
    print(f"Validando {frame_count} PNGs a {fps} fps: {directory}", flush=True)
    for number, path in enumerate(expected, 1):
        with Image.open(path) as frame:
            if frame.format != "PNG":
                raise ValueError(f"Arquivo não é PNG: {path}")
            frame.load()
            if dimensions is None:
                dimensions = frame.size
            if frame.size != dimensions:
                raise ValueError(f"Resolução mudou no frame {number}: {frame.size} != {dimensions}")
            if frame.mode not in ("RGB", "RGBA"):
                raise ValueError(f"Use frames RGB/RGBA de 8 bits, recebido {frame.mode}: {path}")
            if frame.mode == "RGBA" and frame.getchannel("A").getextrema() != (255, 255):
                raise ValueError(f"Frame tem transparência; componha o fundo no Blender: {path}")
        manifest.append({"frame": number, "file": path.name, "bytes": path.stat().st_size, "sha256": sha256(path)})
    assert dimensions is not None
    width, height = dimensions
    if mobile and width * 2 != height * 3:
        raise ValueError(f"A composição mobile precisa ser 3:2, recebido {width}x{height}")
    if not mobile and width != height:
        raise ValueError(f"O master precisa ser quadrado, recebido {width}x{height}")
    if width % 2 or height % 2:
        raise ValueError(f"H.264 YUV420p exige dimensões pares: {width}x{height}")
    expected_names = {path.name for path in expected}
    extras = sorted(path.name for path in directory.glob("f_*.png") if path.name not in expected_names)
    warnings = []
    if not mobile and width < 1080:
        warnings.append("Fonte menor que 1080: a versão desktop será ampliada; não é um master de qualidade final.")
    if mobile and width < 720:
        warnings.append("Fonte mobile menor que 720x480: a versão mobile será ampliada.")
    if extras:
        warnings.append(f"Frames adicionais foram ignorados; somente 1..{frame_count} entram no loop.")
    manifest_hash = hashlib.sha256("\n".join(item["sha256"] for item in manifest).encode("ascii")).hexdigest()
    return {
        "directory": str(directory), "pattern": "f_%04d.png", "width": width,
        "height": height, "frameCount": frame_count, "fps": fps, "sequenceSHA256": manifest_hash,
        "frames": manifest, "ignoredExtraFrames": extras, "warnings": warnings,
    }


def run_logged(command: list[str], log: Path) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False)
    log.write_text(result.stdout, encoding="utf-8")
    if result.returncode:
        tail = "\n".join(result.stdout.splitlines()[-20:])
        raise RuntimeError(f"FFmpeg terminou com código {result.returncode}. Log: {log}\n{tail}")
    return result


def encode(
    ffmpeg: Path, source: Path, destination: Path, width: int, height: int,
    crf: int, padded: bool, log: Path, input_fps: int, output_fps: int,
    output_frame_count: int,
) -> list[str]:
    # Pad in RGB before the BT.709 conversion so the cream color is expressed
    # as RGB #f5efe4, without relying on the pad filter's default YUV matrix.
    if padded:
        video_filter = (
            f"scale={height}:{height}:flags=lanczos,format=rgb24,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=0xf5efe4,"
            "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p"
        )
    else:
        video_filter = (
            f"scale={width}:{height}:flags=lanczos:in_range=pc:"
            "out_range=tv:out_color_matrix=bt709,format=yuv420p"
        )
    if output_fps != input_fps:
        # Select frames on the delivery timeline before spatial resampling.
        # Master timing remains untouched; playback speed stays exactly 1x.
        video_filter = f"fps=fps={output_fps}:start_time=0:round=near," + video_filter
    # A Blender loop-closing proof frame may exist after the delivery range.
    # It must never be included, including when fps needs input lookahead.
    video_filter = f"trim=end_frame={input_fps * DURATION_SECONDS}," + video_filter
    command = [
        str(ffmpeg), "-hide_banner", "-nostdin", "-y", "-framerate", str(input_fps),
        "-start_number", "1", "-i", str(source / "f_%04d.png"),
        "-map", "0:v:0", "-an", "-frames:v", str(output_frame_count),
        "-vf", video_filter, "-c:v", "libx264", "-preset", "slow",
        "-crf", str(crf), "-profile:v", "high", "-pix_fmt", "yuv420p",
        "-r", str(output_fps), "-fps_mode", "cfr", "-g", str(output_fps * 2),
        "-color_primaries", "bt709", "-color_trc", "bt709",
        "-colorspace", "bt709", "-color_range", "tv",
        "-movflags", "+faststart", "-map_metadata", "-1", str(destination),
    ]
    print(f"Codificando {destination.name}: {width}x{height}, {output_fps} fps, {output_frame_count} frames, CRF {crf}", flush=True)
    run_logged(command, log)
    return command


def mp4_atoms(path: Path) -> list[dict[str, Any]]:
    atoms = []
    total = path.stat().st_size
    with path.open("rb") as handle:
        while handle.tell() + 8 <= total:
            offset = handle.tell()
            size, kind = struct.unpack(">I4s", handle.read(8))
            header_size = 8
            if size == 1:
                extended = handle.read(8)
                if len(extended) != 8:
                    raise ValueError(f"Cabeçalho MP4 incompleto: {path}")
                size = struct.unpack(">Q", extended)[0]
                header_size = 16
            elif size == 0:
                size = total - offset
            if size < header_size or offset + size > total:
                raise ValueError(f"Átomo MP4 inválido em {offset}: {path}")
            atoms.append({"type": kind.decode("ascii", errors="replace"), "offset": offset, "bytes": size})
            handle.seek(offset + size)
    return atoms


def inspect_video(ffmpeg: Path, path: Path, log: Path) -> dict[str, Any]:
    # FFmpeg alone is sufficient: imageio-ffmpeg bundles do not ship ffprobe.
    command = [str(ffmpeg), "-hide_banner", "-nostdin", "-i", str(path), "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"]
    result = run_logged(command, log)
    stream_line = next((line.strip() for line in result.stdout.splitlines() if "Stream #0:" in line and "Video:" in line), "")
    dimensions = re.search(r"\b(\d{2,5})x(\d{2,5})\b", stream_line)
    rate = re.search(r"\b([\d.]+) fps\b", stream_line)
    duration_match = re.search(r"Duration: (\d+):(\d+):([\d.]+)", result.stdout)
    if not dimensions or not rate or not duration_match:
        raise RuntimeError(f"Não foi possível verificar os metadados de {path}; consulte {log}")
    duration = int(duration_match[1]) * 3600 + int(duration_match[2]) * 60 + float(duration_match[3])
    atoms = mp4_atoms(path)
    atom_positions = {atom["type"]: atom["offset"] for atom in atoms}
    return {
        "streamDescription": stream_line,
        "codecH264": "Video: h264" in stream_line,
        "pixelFormatYUV420p": "yuv420p" in stream_line,
        "bt709Tagged": "bt709" in stream_line,
        "limitedRangeTagged": bool(re.search(r"yuv420p\(tv[,)]", stream_line)),
        "width": int(dimensions[1]), "height": int(dimensions[2]),
        "fps": float(rate[1]), "durationSeconds": duration,
        "audioStreamPresent": bool(re.search(r"Stream #0:.*Audio:", result.stdout)),
        "faststart": "moov" in atom_positions and "mdat" in atom_positions and atom_positions["moov"] < atom_positions["mdat"],
        "mp4Atoms": atoms,
    }


def difference(before: np.ndarray, after: np.ndarray) -> dict[str, float]:
    delta = np.abs(after.astype(np.float32) - before.astype(np.float32))
    pixel_delta = delta.mean(axis=2)
    return {
        "meanAbsoluteRGB0to255": round(float(delta.mean()), 6),
        "rootMeanSquaredRGB0to255": round(float(np.sqrt(np.mean(delta * delta))), 6),
        "p95MeanPixelDifference0to255": round(float(np.percentile(pixel_delta, 95)), 6),
        "changedPixelFractionAbove2of255": round(float(np.mean(np.max(delta, axis=2) > 2)), 6),
        "maximumChannelDifference0to255": float(delta.max()),
    }


def read_exact(handle: BinaryIO, count: int) -> bytes:
    parts = []
    remaining = count
    while remaining:
        part = handle.read(remaining)
        if not part:
            break
        parts.append(part)
        remaining -= len(part)
    return b"".join(parts)


def save_contact_sheet(
    samples: dict[int, np.ndarray], moments: tuple[int, ...], path: Path,
    title: str, fps: int, columns: int = 4,
) -> None:
    width = 320
    height = round(width * samples[moments[0]].shape[0] / samples[moments[0]].shape[1])
    gap, header, footer = 12, 40, 26
    rows = math.ceil(len(moments) / columns)
    canvas = Image.new("RGB", (columns * (width + gap) + gap, header + rows * (height + footer + gap) + gap), BACKGROUND)
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default()
    draw.text((gap, 13), title, fill="#4f3427", font=font)
    for index, moment in enumerate(moments):
        x = gap + (index % columns) * (width + gap)
        y = header + gap + (index // columns) * (height + footer + gap)
        thumbnail = Image.fromarray(samples[moment]).resize((width, height), Image.Resampling.LANCZOS)
        canvas.paste(thumbnail, (x, y))
        draw.text((x, y + height + 7), f"Frame {moment:03d} | {(moment - 1) / fps:.3f} s", fill="#4f3427", font=font)
    canvas.save(path, compress_level=6)


def poster_files(
    frame: np.ndarray, png: Path, webp: Path, output: Path,
) -> dict[str, Any]:
    image = Image.fromarray(frame)
    image.save(png, compress_level=9)
    image.save(webp, format="WEBP", lossless=True, quality=100, method=6, exact=True)
    checks = {}
    for kind, path in (("png", png), ("webp", webp)):
        with Image.open(path) as reopened:
            pixels = np.array(reopened.convert("RGB"))
        equal = pixels.shape == frame.shape and np.array_equal(pixels, frame)
        if not equal:
            raise RuntimeError(f"O poster {path} mudou pixels ao ser reaberto.")
        checks[kind] = {
            "file": relative(path, output), "bytes": path.stat().st_size,
            "sha256": sha256(path), "reopenedPixelEqualityToDecodedFrame1": equal,
            "maximumChannelDifference": 0,
        }
    return {"sourceFrame": 1, "sourceTimestampSeconds": 0, "width": frame.shape[1], "height": frame.shape[0], **checks}


def decode_and_review(
    ffmpeg: Path, video: Path, width: int, height: int, output: Path,
    label: str, poster_basename: str, fps: int, frame_count: int,
) -> dict[str, Any]:
    qa_directory = output / "qa" / label
    qa_directory.mkdir(parents=True, exist_ok=True)
    log = output / "logs" / f"{label}-decode.log"
    command = [
        str(ffmpeg), "-hide_banner", "-nostdin", "-v", "error", "-xerror",
        "-i", str(video), "-map", "0:v:0", "-an", "-vsync", "0",
        "-vf", "scale=in_color_matrix=bt709:in_range=tv:out_range=pc",
        "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ]
    frame_bytes = width * height * 3
    previous: np.ndarray | None = None
    first: np.ndarray | None = None
    samples: dict[int, np.ndarray] = {}
    transitions = []
    count = 0
    moments = tuple(round((number - 1) * fps / DELIVERY_FPS) + 1 for number in BASE_MOMENTS_30FPS)
    seam_moments = (frame_count - 1, frame_count, 1, 2)
    wanted = set(moments + seam_moments)
    print(f"Decodificando e medindo os {frame_count} frames: {video.name}", flush=True)
    with log.open("wb") as error_log:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=error_log)
        assert process.stdout is not None
        try:
            while True:
                payload = read_exact(process.stdout, frame_bytes)
                if not payload:
                    break
                if len(payload) != frame_bytes:
                    raise RuntimeError(f"Frame parcial ao decodificar {video}")
                count += 1
                if count > frame_count:
                    raise RuntimeError(f"Vídeo contém mais de {frame_count} frames: {video}")
                frame = np.frombuffer(payload, dtype=np.uint8).reshape(height, width, 3)
                if first is None:
                    first = frame.copy()
                if previous is not None:
                    transitions.append({"fromFrame": count - 1, "toFrame": count, **difference(previous, frame)})
                if count in wanted:
                    samples[count] = frame.copy()
                previous = frame
            code = process.wait()
            if code:
                raise RuntimeError(f"Falha na decodificação de {video}; consulte {log}")
        except BaseException:
            process.kill()
            process.wait()
            raise
        finally:
            process.stdout.close()
    if count != frame_count or first is None or previous is None:
        raise RuntimeError(f"Esperados {frame_count} frames, decodificados {count}: {video}")
    seam = {"fromFrame": frame_count, "toFrame": 1, **difference(previous, first)}
    normal_means = np.array([item["meanAbsoluteRGB0to255"] for item in transitions])
    adjacent_median = float(np.median(normal_means))
    local_mean = (transitions[-1]["meanAbsoluteRGB0to255"] + transitions[0]["meanAbsoluteRGB0to255"]) / 2
    seam_mean = seam["meanAbsoluteRGB0to255"]
    posters = poster_files(first, output / f"{poster_basename}.png", output / f"{poster_basename}.webp", output)
    native_frames = []
    thumbnails = []
    for moment in sorted(wanted):
        native = qa_directory / f"frame-{moment:03d}-native.png"
        thumbnail = qa_directory / f"frame-{moment:03d}-thumbnail.png"
        image = Image.fromarray(samples[moment])
        image.save(native, compress_level=6)
        thumb_width = min(360, width)
        image.resize((thumb_width, round(thumb_width * height / width)), Image.Resampling.LANCZOS).save(thumbnail, compress_level=6)
        native_frames.append(relative(native, output))
        thumbnails.append(relative(thumbnail, output))
    contact_sheet = qa_directory / "contact-sheet-8-moments.png"
    seam_sheet = qa_directory / f"seam-{frame_count - 1:03d}-{frame_count:03d}-001-002.png"
    save_contact_sheet(samples, moments, contact_sheet, f"MaWall | {label} | 8 moments | decoded final H.264 | {fps} fps", fps)
    save_contact_sheet(samples, seam_moments, seam_sheet, f"MaWall | {label} | loop seam: {frame_count - 1} > {frame_count} > 1 > 2", fps)
    return {
        "fullDecodePassed": True, "decodedFrames": count, "decodeCommand": command,
        "posters": posters,
        "loopReview": {
            "assessment": "manual_review_required",
            "reason": "Pixel differences measure motion and compression together. Small differences do not prove natural movement, matching velocity, absence of pops, or artistic continuity.",
            "seamLastToFirst": seam,
            "neighborBeforeSeam": transitions[-1],
            "neighborAfterSeam": transitions[0],
            "adjacentTransitionMean": round(float(normal_means.mean()), 6),
            "adjacentTransitionMedian": round(adjacent_median, 6),
            "adjacentTransitionP95": round(float(np.percentile(normal_means, 95)), 6),
            "adjacentTransitionMaximum": round(float(normal_means.max()), 6),
            "seamToAdjacentMedianRatio": round(seam_mean / adjacent_median, 6) if adjacent_median > 0 else None,
            "seamToImmediateNeighborsMeanRatio": round(seam_mean / local_mean, 6) if local_mean > 0 else None,
            "allAdjacentTransitions": transitions,
        },
        "contactSheet": relative(contact_sheet, output), "contactSheetFrames": list(moments),
        "seamSheet": relative(seam_sheet, output), "nativeDecodedFrames": native_frames,
        "thumbnails": thumbnails,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--frames-dir", type=Path, required=True, help="PNGs quadrados f_0001.png em diante, na resolução nativa do master")
    parser.add_argument("--input-fps", type=int, default=60, help="Cadência dos PNGs e do master; padrão: 60 (animatic: 30)")
    parser.add_argument("--frame-count", type=int, default=480, help="Quantidade de PNGs em cada entrada; padrão: 480 (animatic: 240)")
    parser.add_argument("--out-dir", type=Path, required=True, help="Diretório dos MP4, posters, QA e relatório; resultados com os mesmos nomes serão substituídos")
    parser.add_argument("--ffmpeg", type=Path, required=True, help="Caminho explícito do executável FFmpeg com libx264")
    parser.add_argument("--mobile-frames-dir", type=Path, help="PNGs opcionais da câmera mobile 3:2, com mesma cadência e quantidade do master; sem eles, usa padding")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    ffmpeg = args.ffmpeg.expanduser().resolve()
    source = args.frames_dir.expanduser().resolve()
    output = args.out_dir.expanduser().resolve()
    mobile_source = args.mobile_frames_dir.expanduser().resolve() if args.mobile_frames_dir else None
    if args.input_fps not in (30, 60):
        raise ValueError("--input-fps deve ser 60 para o master final ou 30 para o animatic.")
    if args.frame_count != args.input_fps * DURATION_SECONDS:
        raise ValueError(f"O loop deve ter 8 segundos: use {args.input_fps * DURATION_SECONDS} frames a {args.input_fps} fps.")
    if not ffmpeg.is_file() or not os.access(ffmpeg, os.X_OK):
        raise ValueError(f"FFmpeg não é um executável acessível: {ffmpeg}")
    if not features.check("webp"):
        raise RuntimeError("Este ambiente Pillow não tem suporte a WebP; instale Pillow no ambiente Python da tarefa.")
    if output in (source, mobile_source):
        raise ValueError("Use um diretório de saída diferente dos diretórios de frames.")
    output.mkdir(parents=True, exist_ok=True)
    (output / "logs").mkdir(exist_ok=True)
    report_path = output / "export-report.json"
    report: dict[str, Any] = {
        "status": "running", "startedAt": utc_now(), "inputFps": args.input_fps,
        "inputFrames": args.frame_count, "durationSeconds": DURATION_SECONDS,
        "deliveryFps": DELIVERY_FPS, "deliveryFrames": DELIVERY_FPS * DURATION_SECONDS,
        "backgroundRGB": BACKGROUND, "scriptSHA256": sha256(Path(__file__).resolve()),
        "pythonVersion": sys.version, "numpyVersion": np.__version__,
        "pillowVersion": Image.__version__, "ffmpeg": str(ffmpeg),
        "colorPolicy": "RGB PNG values converted to BT.709 limited-range YUV420p; H.264 primaries, transfer and matrix tagged BT.709. No separate creative grading or crop is applied.",
        "outputs": [], "warnings": [],
    }
    write_json(report_path, report)
    try:
        version = run_logged([str(ffmpeg), "-hide_banner", "-version"], output / "logs" / "ffmpeg-version.log")
        report["ffmpegVersion"] = version.stdout.splitlines()[0]
        master_manifest = validate_sequence(source, mobile=False, frame_count=args.frame_count, fps=args.input_fps)
        mobile_manifest = validate_sequence(mobile_source, mobile=True, frame_count=args.frame_count, fps=args.input_fps) if mobile_source else None
        report["sources"] = {"master": master_manifest, "mobile": mobile_manifest}
        report["warnings"].extend(master_manifest["warnings"])
        if mobile_manifest:
            report["warnings"].extend(mobile_manifest["warnings"])
        report["mobileComposition"] = {
            "mode": "dedicated_3_to_2_camera" if mobile_source else "full_square_with_cream_padding",
            "cropApplied": False,
            "source": str(mobile_source or source),
            "contentRectangle": [0, 0, 720, 480] if mobile_source else [120, 0, 480, 480],
        }
        write_json(report_path, report)
        variants = (
            ("master", "login-motion-master.mp4", "login-motion-master-poster", source, master_manifest["width"], master_manifest["height"], 16, False, args.input_fps),
            ("desktop", "login-motion.mp4", "login-motion-poster", source, 1080, 1080, 19, False, DELIVERY_FPS),
            ("mobile", "login-motion-mobile.mp4", "login-motion-poster-720w", mobile_source or source, 720, 480, 19, not bool(mobile_source), DELIVERY_FPS),
        )
        for label, filename, poster_name, frames_dir, width, height, crf, padded, fps in variants:
            video = output / filename
            frame_count = fps * DURATION_SECONDS
            command = encode(ffmpeg, frames_dir, video, width, height, crf, padded, output / "logs" / f"{label}-encode.log", args.input_fps, fps, frame_count)
            metadata = inspect_video(ffmpeg, video, output / "logs" / f"{label}-inspect.log")
            if not (
                metadata["codecH264"] and metadata["pixelFormatYUV420p"] and metadata["bt709Tagged"]
                and metadata["limitedRangeTagged"] and metadata["faststart"] and not metadata["audioStreamPresent"]
                and metadata["width"] == width and metadata["height"] == height
                and metadata["fps"] == fps and abs(metadata["durationSeconds"] - DURATION_SECONDS) < 0.011
            ):
                raise RuntimeError(f"Metadados da versão {label} divergem do contrato: {metadata}")
            qa = decode_and_review(ffmpeg, video, width, height, output, label, poster_name, fps, frame_count)
            report["outputs"].append({
                "variant": label, "file": filename, "bytes": video.stat().st_size,
                "fps": fps, "frames": frame_count,
                "sha256": sha256(video), "crf": crf, "preset": "slow", "encodeCommand": command,
                "metadata": metadata, **qa,
            })
            write_json(report_path, report)
        report["status"] = "complete"
        report["completedAt"] = utc_now()
        report["technicalChecksPassed"] = True
        report["artisticLoopApproval"] = "pending_visual_review"
        write_json(report_path, report)
        print(f"Exportação concluída. Revise movimento e emenda visualmente: {report_path}", flush=True)
        return 0
    except BaseException as error:
        report["status"] = "failed"
        report["failedAt"] = utc_now()
        report["error"] = f"{type(error).__name__}: {error}"
        report["technicalChecksPassed"] = False
        write_json(report_path, report)
        raise


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Erro: {error}", file=sys.stderr)
        sys.exit(1)
