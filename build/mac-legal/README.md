# Experimental Mac package notices

This directory accompanies Electron 45.3.1 in Bookshelf. Both official Darwin distributions contain the same Chromium notices in `LICENSES.chromium.html`. The Electron MIT text is identical to the one in `../legal/electron/LICENSE` in the packaged application. Other notices, including those for the architecture-specific Canvas module, are indexed in `../legal/README.md`.

## FFmpeg source and build

The two libraries are identified separately in `source.json`. Archive names refer to the [Electron v45.3.1 release](https://github.com/electron/electron/releases/tag/v45.3.1). Each archive digest was checked against the checksum list in the pinned Electron npm package. The library digests are from the official binaries.

The matching FFmpeg source archive, LGPL text, credits and patch list are supplied offline under `Contents/Resources/legal/ffmpeg/`. In the source repository see `legal/ffmpeg/`. Electron pins Chromium 156.0.8078.96, whose DEPS pins the FFmpeg revision recorded here. The shared source archive contains the patched tree, the four original patches and the Electron build inputs. The two Chrome/mac configuration headers listed in the record both disable CONFIG_GPL, CONFIG_GPLV3, CONFIG_LGPLV3 and CONFIG_NONFREE. Electron uses Chrome branding and builds FFmpeg as a separate shared library.

For a developer rebuild on macOS, use the prerequisites and checkout procedure in the included Electron source archive under `docs/development/build-instructions-macos.md` and `docs/development/build-instructions-gn.md`. Sync `src/electron@v45.3.1` with its pinned DEPS. To edit FFmpeg, use the supplied patched `ffmpeg/` tree in `src/third_party/ffmpeg`. Its Electron patches are already applied.

From the Chromium `src` checkout, generate a separate output directory for the desired CPU, then build the shared library:

    gn gen out/BookshelfArm --args='import("//electron/build/args/release.gn") target_cpu="arm64"'
    autoninja -C out/BookshelfArm ffmpeg

For Intel use `target_cpu="x64"` and a separate output directory. To test a compatible modified library, quit Bookshelf and replace the library at the bundle-relative path in `source.json` in a working copy of the application. Preserve the architecture, install name and exported ABI. macOS code-signature validation may require locally signing the modified bundle and its changed nested code. Recipients may modify the LGPL library and debug their changes. These instructions identify the source and configuration; toolchain differences can change the resulting binary digest.
