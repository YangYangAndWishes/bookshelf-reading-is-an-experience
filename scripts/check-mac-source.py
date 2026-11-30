"""Check the two Darwin source configurations before building any Mac package."""

import hashlib
import json
import tarfile
from pathlib import Path


root = Path(__file__).resolve().parent.parent
notices = root / "build/mac-legal"
record = json.loads((notices / "source.json").read_bytes())
source_dir = root / "legal/ffmpeg"
source = json.loads((source_dir / "source.json").read_bytes())
electron = root / "node_modules/electron"
checksums = json.loads((electron / "checksums.json").read_bytes())


def check(actual, expected, description):
    if actual != expected:
        raise ValueError(description)


version = json.loads((electron / "package.json").read_bytes())["version"]
check(record["electronVersion"], version, "Unexpected Electron version")
check(source["electronVersion"], version, "FFmpeg source belongs to another release")
check(source["ffmpegRevision"], record["ffmpegRevision"], "FFmpeg source revision changed")
check(sorted(record["architectures"]), ["arm64", "x64"], "Expected both Mac CPU targets")
check(hashlib.sha256((notices / "LICENSES.chromium.html").read_bytes()).hexdigest(),
      record["chromiumNoticesSHA256"], "Mac Chromium notices changed")
archive = source_dir / source["sourceArchive"]
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
check(digest, source["sourceSHA256"], "FFmpeg source archive changed")
check(digest, record["ffmpegSourceSHA256"], "Mac source evidence needs review")

with tarfile.open(archive) as tar:
    for arch, entry in record["architectures"].items():
        name = f"electron-v{version}-darwin-{arch}.zip"
        check(entry["archive"], name, "Unexpected upstream archive")
        check(entry["archiveSHA256"], checksums[name], "Electron archive checksum changed")
        path = f"ffmpeg/chromium/config/Chrome/mac/{arch}/config.h"
        check(entry["configPath"], path, "Unexpected FFmpeg configuration path")
        config = tar.extractfile(path).read()
        check(hashlib.sha256(config).hexdigest(), entry["configSHA256"], path)
        for flag in ("GPL", "NONFREE", "GPLV3", "LGPLV3"):
            if f"#define CONFIG_{flag} 0".encode() not in config.splitlines():
                raise ValueError(f"Review {flag} for mac/{arch}")

print(f"Electron {version}: both Mac source configurations and license evidence verified")
