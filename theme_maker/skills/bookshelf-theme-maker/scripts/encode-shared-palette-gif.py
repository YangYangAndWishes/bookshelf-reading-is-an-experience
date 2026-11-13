#!/usr/bin/env python3
"""Encode existing full PNG frames; verify decoded GIF motion boundaries."""
import argparse
import json
from io import BytesIO
from pathlib import Path
try:
    from PIL import Image, ImageChops
except ImportError:
    raise SystemExit('GIF helper needs Python 3 + Pillow. Install Pillow in your chosen Python environment.')


def difference_bounds(left, right):
    difference = ImageChops.difference(left, right)
    boxes = [channel.getbbox() for channel in difference.split()]
    boxes = [box for box in boxes if box]
    if not boxes:
        return None
    return [min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--category', choices=('decorations', 'crossLayer', 'foreground'), required=True,
                        help='Use decorations for span=1, crossLayer for span>=2, or foreground')
    parser.add_argument('--toolkit', type=Path,
                        help='Directory containing compatibility.json when the skill is installed separately')
    parser.add_argument('--motion-roi', type=int, nargs=4, metavar=('X', 'Y', 'W', 'H'))
    args = parser.parse_args()
    policy_path = (args.toolkit.resolve() if args.toolkit else Path(__file__).resolve().parents[3]) / 'compatibility.json'
    if not policy_path.is_file():
        raise ValueError('Matching toolkit policy not found; pass --toolkit with the exported theme_maker directory')
    policy = json.loads(policy_path.read_text(encoding='utf-8-sig'))['resourcePolicy']
    root = args.root.resolve(strict=True)
    output = args.output.resolve()
    report_path = output.with_suffix('.qa.json')
    if output.suffix.lower() != '.gif':
        raise ValueError('Output must use the .gif extension')
    if output.exists() or report_path.exists():
        raise ValueError('Output or QA report already exists; choose a new filename')
    entries = json.loads(args.manifest.read_text(encoding='utf-8-sig'))['frames']
    animation = policy['animation']
    limit = policy['images'][args.category]
    if not isinstance(entries, list) or not 2 <= len(entries) <= animation['maxFrames']:
        raise ValueError(f'Use 2–{animation["maxFrames"]} full frames')
    images, durations, pixels = [], [], 0
    for entry in entries:
        ref = Path(entry['file'])
        if ref.is_absolute():
            raise ValueError('Frame paths must be relative to root')
        path = (root / ref).resolve(strict=True)
        if not path.is_relative_to(root):
            raise ValueError('Frame path escapes root')
        if path.suffix.lower() != '.png':
            raise ValueError('Inputs must be complete PNG frames')
        if path.stat().st_size > policy['maxImageBytes']:
            raise ValueError('Frame exceeds the App single-image byte budget')
        with Image.open(path) as source:
            if source.format != 'PNG':
                raise ValueError('Inputs must be PNG files')
            if source.width * source.height > policy['maxSourcePixels']:
                raise ValueError('Frame exceeds the App source-pixel budget')
            if source.width > limit[0] or source.height > limit[1]:
                raise ValueError(f'Frame {source.width}x{source.height} exceeds {args.category} '
                                 f'{limit[0]}x{limit[1]}; prepare category-sized PNG frames first')
            pixels += source.width * source.height
            if pixels > policy['animation']['maxPixels']:
                raise ValueError('Full-frame pixel budget exceeds the App limit; reduce frames or explicitly resize before encoding')
            images.append(source.convert('RGBA'))
        duration = entry['duration']
        if (isinstance(duration, bool) or not isinstance(duration, int)
                or not animation['minFrameDuration'] <= duration <= animation['maxFrameDuration']
                or duration % 10):
            raise ValueError('Use integer durations within the App limits and multiples of 10ms for GIF timing')
        durations.append(duration)
        if sum(durations) > animation['maxDuration']:
            raise ValueError('Timeline exceeds the App duration limit')
    size = images[0].size
    if any(image.size != size for image in images):
        raise ValueError('All frames must share one canvas')
    region = None
    if args.motion_roi:
        x, y, width, height = args.motion_roi
        if min(x, y) < 0 or min(width, height) <= 0 or x+width > size[0] or y+height > size[1]:
            raise ValueError('Motion ROI is outside the frame')
        region = (x, y, x+width, y+height)

    # Palette comes from all frames; no per-frame palette or temporal dithering.
    # Sample every frame for the shared palette without allocating another
    # full-resolution atlas on top of all the retained source frames.
    sample_size = (min(128, size[0]), min(128, size[1]))
    atlas = Image.new('RGB', (sample_size[0], sample_size[1]*len(images)))
    for index, image in enumerate(images):
        sample = image.resize(sample_size).convert('RGB')
        atlas.paste(sample, (0, sample_size[1]*index))
    palette = atlas.quantize(colors=255, method=Image.Quantize.MEDIANCUT)
    palette.putpalette(palette.getpalette()[:765] + [255, 0, 255])
    encoded = []
    for image in images:
        frame = image.convert('RGB').quantize(palette=palette, dither=Image.Dither.NONE)
        frame.paste(255, mask=image.getchannel('A').point(lambda a: 255 if a < 128 else 0))
        frame.info['transparency'] = 255
        encoded.append(frame)
    buffer = BytesIO()
    encoded[0].save(buffer, format='GIF', save_all=True, append_images=encoded[1:],
                    duration=durations, loop=0, disposal=2, transparency=255, optimize=False)

    decoded, actual_durations = [], []
    with Image.open(BytesIO(buffer.getvalue())) as gif:
        loop = gif.info.get('loop')
        for index in range(gif.n_frames):
            gif.seek(index)
            decoded.append(gif.convert('RGBA'))
            actual_durations.append(gif.info.get('duration', 0))
    # Encoders may merge identical adjacent frames; compare cumulative duration.
    if sum(actual_durations) != sum(durations):
        raise AssertionError('Decoded GIF duration differs from PNG timeline')
    static_changes = []
    if region:
        first = decoded[0].copy()
        first.paste((0, 0, 0, 0), region)
        for index, image in enumerate(decoded):
            image = image.copy()
            image.paste((0, 0, 0, 0), region)
            box = difference_bounds(first, image)
            if box:
                static_changes.append({'frame': index, 'bounds': box})
        if static_changes:
            raise AssertionError(f'GIF body changes outside motion ROI: {static_changes}')
    report = {'passed': True, 'inputFrames': len(images), 'decodedFrames': len(decoded),
              'category': args.category, 'categoryLimit': limit,
              'dimensions': size, 'duration': sum(actual_durations), 'loop': loop,
              'sharedPalette': True, 'motionROI': args.motion_roi,
              'outsideMotionDifferenceFrames': len(static_changes) if region else None,
              'firstEqualsLast': difference_bounds(decoded[0], decoded[-1]) is None,
              'alphaMode': 'binary GIF transparency; input PNG alpha unchanged'}
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('xb') as target:
        target.write(buffer.getvalue())
    with report_path.open('x', encoding='utf-8') as target:
        json.dump(report, target, indent=2)
    print(json.dumps(report))


if __name__ == '__main__':
    main()
