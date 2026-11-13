# FFmpeg corresponding source for Bookshelf

This directory accompanies the unchanged Windows x64 FFmpeg DLL from Electron
45.3.1. It is delivered inside the installer at resources/legal/ffmpeg;
recipients do not need access to a separate website or a source-code request.

DLL SHA256: fadaac6d021d2141488ecffd1ddaf3088bb6c78f5e729ee8fd7964bdcef3930c
Chromium: 156.0.8078.96
Chromium FFmpeg revision: 9db86ce5b5b454dfc96c435f9f0723012980c37f

The source archive contains the complete FFmpeg tree with all four Electron
FFmpeg patches already applied, the ordered original patches, the full Electron
release source archive (including patch/build scripts and release configuration),
and fixed Chromium build support, Opus source, NASM source, generation scripts,
root GN files and dependency pins. Original copyright and license files remain.
The Chromium-specific modifications are part of the fixed fork; see
ffmpeg/chromium/patches/README. Bookshelf makes no further FFmpeg code changes.

The selected Chrome/win/x64 configuration is LGPL-2.1-or-later with CONFIG_GPL,
CONFIG_NONFREE, CONFIG_GPLV3 and CONFIG_LGPLV3 disabled. The complete source tree
also contains optional files under other licenses; those licenses remain intact
and inclusion in this source archive does not enable them in the shipped DLL.
Bookshelf's MIT license does not relicense this third-party source.

## Building and replacing the library

Use the Windows prerequisites described in the included Electron source's
docs/development/build-instructions-gn.md and build-instructions-windows.md.
In a separate developer checkout, using depot_tools:

    gclient config --name "src/electron" --unmanaged https://github.com/electron/electron
    gclient sync --with_branch_heads --with_tags --revision src/electron@v45.3.1

The pinned DEPS resolves Chromium 156.0.8078.96, FFmpeg 9db86ce5b5b454dfc96c435f9f0723012980c37f and the remaining
build dependencies. The Electron hooks apply the patches. Do not apply them
again to the already patched ffmpeg/ supplied here. For a modified library,
replace src/third_party/ffmpeg with the supplied ffmpeg/ and make your changes.

In src, create out/Release/args.gn containing:

    import("//electron/build/args/release.gn")
    target_cpu = "x64"

Then run gn gen out/Release, followed by autoninja -C out/Release ffmpeg.
Preserve the Windows x64 ABI and the exports specified by chromium/ffmpeg.sigs.
Official compiler/SDK and optimization profiles may affect binary hashes; this
delivery establishes the source version and patch/configuration correspondence,
not a claim that Bookshelf rebuilt the upstream DLL byte for byte.

Close Bookshelf, back up the installed ffmpeg.dll beside Bookshelf.exe, and
replace it with the compatible modified ffmpeg.dll. Bookshelf loads this external
library and imposes no application-level signature/hash restriction on it.
Build-time checks validate the official distribution input only. Recipients may
modify the library and debug those modifications under the applicable LGPL;
Bookshelf adds no prohibition on that activity. Keep the original DLL for rollback.

Normal Bookshelf development uses the supplied Electron binary; it does not
require rebuilding FFmpeg or downloading the entire Chromium checkout.
