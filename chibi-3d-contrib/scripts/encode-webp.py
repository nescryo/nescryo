#!/usr/bin/env python3
"""Encodes a sequence of transparent PNG frames into an optimized animated WebP."""

import argparse
import glob
import os
import sys

from PIL import Image, features

try:
    from PIL import _webp
except ImportError:
    _webp = None


def encode_with_per_frame_quality(
    frames: list[Image.Image],
    output_path: str,
    duration: int,
    quality: int,
    first_frame_quality: int,
    alpha_quality: int,
    method: int,
) -> None:
    """Encodes frames with a higher quality on frame 0 so static UI (pedestal/labels) stays crisp."""
    enc = _webp.WebPAnimEncoder(
        frames[0].size,
        0,      # transparent background RGBA (0, 0, 0, 0)
        0,      # loop forever
        True,   # minimize_size
        0,      # kmin=0 (disable periodic keyframes so static nameplate is encoded once)
        0,      # kmax=0
        False,  # allow_mixed
        False,  # verbose
    )

    timestamp = 0
    for idx, frame in enumerate(frames):
        frame.load()
        frame_quality = first_frame_quality if idx == 0 else quality
        enc.add(frame.getim(), timestamp, False, frame_quality, alpha_quality, method)
        timestamp += duration

    enc.add(None, timestamp, False, quality, alpha_quality, 0)
    data = enc.assemble("", "", "")
    if data is None:
        raise OSError("Failed to assemble animated WebP output.")

    with open(output_path, "wb") as fp:
        fp.write(data)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Encode PNG frames into an optimized transparent animated WebP."
    )
    parser.add_argument("--input-dir", required=True, help="Directory containing frame-*.png")
    parser.add_argument("--output", required=True, help="Output .webp file path")
    parser.add_argument("--duration", type=int, required=True, help="Frame duration in milliseconds")
    parser.add_argument("--quality", type=int, default=80, help="Lossy RGB quality (0-100)")
    parser.add_argument(
        "--first-frame-quality",
        type=int,
        default=None,
        help="Optional higher RGB quality for frame 0 (0-100) to keep static elements sharp",
    )
    parser.add_argument(
        "--alpha-quality", type=int, default=100, help="Alpha plane quality (0-100; 100=lossless)"
    )
    parser.add_argument("--method", type=int, default=5, help="WebP compression effort (0-6)")
    parser.add_argument(
        "--overlay",
        type=str,
        default=None,
        help="Optional static RGBA PNG overlay alpha-composited onto every frame (e.g., themed labels)",
    )
    args = parser.parse_args()

    if not features.check("webp"):
        print("Pillow was built without WebP support.", file=sys.stderr)
        return 1

    pattern = os.path.join(args.input_dir, "frame-*.png")
    frame_paths = sorted(glob.glob(pattern))
    if not frame_paths:
        print(f"No PNG frames found matching {pattern}", file=sys.stderr)
        return 1

    overlay_img = None
    if args.overlay:
        with Image.open(args.overlay) as ov:
            overlay_img = ov.convert("RGBA")

    frames = []
    for path in frame_paths:
        with Image.open(path) as img:
            rgba = img.convert("RGBA")
            if overlay_img is not None:
                rgba = Image.alpha_composite(rgba, overlay_img)
            frames.append(rgba)

    out_dir = os.path.dirname(os.path.abspath(args.output))
    os.makedirs(out_dir, exist_ok=True)

    first_q = args.first_frame_quality
    use_per_frame = (
        first_q is not None
        and first_q != args.quality
        and hasattr(_webp, "WebPAnimEncoder")
    )

    if use_per_frame:
        encode_with_per_frame_quality(
            frames=frames,
            output_path=args.output,
            duration=args.duration,
            quality=args.quality,
            first_frame_quality=first_q,
            alpha_quality=args.alpha_quality,
            method=args.method,
        )
    else:
        frames[0].save(
            args.output,
            format="WEBP",
            save_all=True,
            append_images=frames[1:],
            duration=args.duration,
            loop=0,
            background=(0, 0, 0, 0),
            lossless=False,
            quality=args.quality,
            alpha_quality=args.alpha_quality,
            method=args.method,
            minimize_size=True,
            kmin=0,
            kmax=0,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
