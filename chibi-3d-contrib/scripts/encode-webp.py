#!/usr/bin/env python3
"""Encodes a sequence of transparent PNG frames into an optimized animated WebP."""

import argparse
import glob
import os
import sys

from PIL import Image, features


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Encode PNG frames into an optimized transparent animated WebP."
    )
    parser.add_argument("--input-dir", required=True, help="Directory containing frame-*.png")
    parser.add_argument("--output", required=True, help="Output .webp file path")
    parser.add_argument("--duration", type=int, required=True, help="Frame duration in milliseconds")
    parser.add_argument("--quality", type=int, default=58, help="Lossy RGB quality (0-100)")
    parser.add_argument(
        "--alpha-quality", type=int, default=35, help="Alpha plane quality (0-100)"
    )
    parser.add_argument("--method", type=int, default=6, help="WebP compression effort (0-6)")
    args = parser.parse_args()

    if not features.check("webp"):
        print("Pillow was built without WebP support.", file=sys.stderr)
        return 1

    pattern = os.path.join(args.input_dir, "frame-*.png")
    frame_paths = sorted(glob.glob(pattern))
    if not frame_paths:
        print(f"No PNG frames found matching {pattern}", file=sys.stderr)
        return 1

    frames = []
    for path in frame_paths:
        with Image.open(path) as img:
            frames.append(img.convert("RGBA"))

    out_dir = os.path.dirname(os.path.abspath(args.output))
    os.makedirs(out_dir, exist_ok=True)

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
