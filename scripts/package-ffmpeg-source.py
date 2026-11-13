"""Prepare the fixed Electron FFmpeg corresponding-source distribution.

Explicit maintenance command; normal builds use the reviewed local archive.
Downloads are fixed upstream revisions, never executed. Electron's four
FFmpeg patches are applied to a private source tree before archiving it.
"""
from pathlib import Path, PurePosixPath
import base64
import hashlib
import io
import json
import subprocess
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'scripts/license-inputs/ffmpeg'
ELECTRON = '45.3.1'
WORK = ROOT / '.tools' / ('ffmpeg-delivery-' + ELECTRON)
CHROMIUM = '156.0.8078.96'
FFMPEG = '9db86ce5b5b454dfc96c435f9f0723012980c37f'
NASM = '525a09a813be0f75b646ee93fc2a31c27b87d722'
DLL_HASH = 'fadaac6d021d2141488ecffd1ddaf3088bb6c78f5e729ee8fd7964bdcef3930c'
WORK.mkdir(parents=True, exist_ok=True)
DEST.mkdir(parents=True, exist_ok=True)
sources = []

def digest(data):
    return hashlib.sha256(data).hexdigest()

def fetch(name, url, encoded=False):
    target = WORK / name
    if not target.exists():
        request = urllib.request.Request(url, headers={'User-Agent': 'Bookshelf-source-delivery/1'})
        with urllib.request.urlopen(request, timeout=120) as response:
            data = response.read()
        target.write_bytes(base64.b64decode(data) if encoded else data)
    data = target.read_bytes()
    sources.append({'name': name, 'url': url, 'bytes': len(data), 'sha256': digest(data)})
    print('SOURCE', name, len(data), flush=True)
    return data

ffmpeg = fetch('ffmpeg-upstream.tar.gz', f'https://chromium.googlesource.com/chromium/third_party/ffmpeg/+archive/{FFMPEG}.tar.gz')
electron = fetch(f'electron-v{ELECTRON}.tar.gz', f'https://codeload.github.com/electron/electron/tar.gz/refs/tags/v{ELECTRON}')
chromium_base = f'https://chromium.googlesource.com/chromium/src/+/{CHROMIUM}/'
deps = fetch('chromium-DEPS', chromium_base + 'DEPS?format=TEXT', True)
assert FFMPEG in deps.decode() and NASM in deps.decode()
support = {}
for directory in ['build', 'buildtools', 'third_party/opus', 'media/ffmpeg', 'tools/generate_stubs', 'tools/clang']:
    name = directory.replace('/', '-') + '.tar.gz'
    support[name] = fetch(name, f'https://chromium.googlesource.com/chromium/src/+archive/{CHROMIUM}/{directory}.tar.gz')
support['nasm.tar.gz'] = fetch('nasm.tar.gz', f'https://chromium.googlesource.com/chromium/deps/nasm/+archive/{NASM}.tar.gz')
for name in ['.gn', 'BUILD.gn', 'LICENSE', 'build_overrides/build.gni']:
    support[name] = fetch('chromium-' + name.replace('/', '-'), chromium_base + name + '?format=TEXT', True)

tree = Path(tempfile.mkdtemp(prefix='patched-ffmpeg-', dir=WORK))
# Extract only ordinary files; validate every archive path before writing.
with tarfile.open(fileobj=io.BytesIO(ffmpeg), mode='r:gz') as archive:
    for member in archive:
        path = PurePosixPath(member.name)
        if path.is_absolute() or '..' in path.parts:
            raise ValueError('Unsafe source path')
        if member.isdir():
            continue
        if not member.isfile():
            raise ValueError('Unexpected source link: ' + member.name)
        target = tree.joinpath(*path.parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(archive.extractfile(member).read())

patches = {}
with tarfile.open(fileobj=io.BytesIO(electron), mode='r:gz') as archive:
    prefix = archive.getmembers()[0].name + '/'
    electron_deps = archive.extractfile(prefix + 'DEPS').read()
    assert CHROMIUM in electron_deps.decode()
    order = archive.extractfile(prefix + 'patches/ffmpeg/.patches').read().decode().splitlines()
    assert len(order) == 4
    for name in order:
        data = archive.extractfile(prefix + 'patches/ffmpeg/' + name).read()
        patches[name] = data
        target = WORK / name
        target.write_bytes(data)
    release_args = archive.extractfile(prefix + 'build/args/release.gn').read()
    all_args = archive.extractfile(prefix + 'build/args/all.gn').read()
    assert b'is_component_ffmpeg = true' in release_args
    assert b'ffmpeg_branding = "Chrome"' in all_args

# A private repository makes patch paths independent of the host repository.
subprocess.run(['git', '-C', str(tree), 'init', '-q'], check=True)
for name in order:
    subprocess.run(['git', '-C', str(tree), 'apply', '--check', str(WORK / name)], check=True)
    subprocess.run(['git', '-C', str(tree), 'apply', str(WORK / name)], check=True)
configuration = (tree / 'chromium/config/Chrome/win/x64/config.h').read_text()
for key in ['CONFIG_GPL', 'CONFIG_NONFREE', 'CONFIG_GPLV3', 'CONFIG_LGPLV3']:
    assert f'#define {key} 0' in configuration
assert digest((ROOT / 'node_modules/electron/dist/ffmpeg.dll').read_bytes()) == DLL_HASH

readme = f'''# FFmpeg corresponding source for Bookshelf

This directory accompanies the unchanged Windows x64 FFmpeg DLL from Electron
{ELECTRON}. It is delivered inside the installer at resources/legal/ffmpeg;
recipients do not need access to a separate website or a source-code request.

DLL SHA256: {DLL_HASH}
Chromium: {CHROMIUM}
Chromium FFmpeg revision: {FFMPEG}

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
    gclient sync --with_branch_heads --with_tags --revision src/electron@v{ELECTRON}

The pinned DEPS resolves Chromium {CHROMIUM}, FFmpeg {FFMPEG} and the remaining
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
'''
archive_name = f'ffmpeg-electron-{ELECTRON}-source.tar.xz'
with tarfile.open(DEST / archive_name, 'w:xz', preset=6) as output:
    def add(name, data, mode=0o644):
        info = tarfile.TarInfo(name)
        info.size = len(data); info.mode = mode; info.mtime = 0
        output.addfile(info, io.BytesIO(data))
    for file in sorted(tree.rglob('*')):
        rel = file.relative_to(tree)
        if file.is_file() and '.git' not in rel.parts:
            add('ffmpeg/' + rel.as_posix(), file.read_bytes(), 0o755 if file.suffix in ['.sh', '.py'] or file.name == 'configure' else 0o644)
    for name in order:
        add('electron-ffmpeg-patches/' + name, patches[name])
    add('electron-ffmpeg-patches/.patches', ('\n'.join(order)+'\n').encode())
    add(f'electron-source/electron-v{ELECTRON}.tar.gz', electron)
    add('chromium-support/DEPS', deps)
    for name, data in support.items():
        add('chromium-support/' + name, data)
    add('README.md', readme.encode())

metadata = {'schemaVersion': 1, 'electronVersion': ELECTRON, 'chromiumVersion': CHROMIUM,
            'ffmpegRevision': FFMPEG, 'platform': 'win32', 'arch': 'x64',
            'binarySHA256': DLL_HASH, 'sourceArchive': archive_name,
            'sourceSHA256': digest((DEST / archive_name).read_bytes()),
            'patches': [{'file': name, 'sha256': digest(patches[name])} for name in order],
            'sources': sources, 'license': 'LGPL-2.1-or-later and retained per-file licenses',
            'delivery': 'Bundled offline at resources/legal/ffmpeg; same source included in public source snapshot',
            'rebuiltBinary': False}
(DEST / 'README.md').write_text(readme, encoding='utf-8', newline='\n')
(DEST / 'source.json').write_text(json.dumps(metadata, indent=2)+'\n', encoding='utf-8')
for name in ['COPYING.LGPLv2.1', 'CREDITS.chromium']:
    (DEST / name).write_bytes((tree / name).read_bytes())
supplemental_path = ROOT / 'scripts/license-inputs/supplemental.json'
supplemental = [item for item in json.loads(supplemental_path.read_text()) if not item['file'].startswith('ffmpeg/')]
for name in sorted([archive_name, 'README.md', 'source.json', 'COPYING.LGPLv2.1', 'CREDITS.chromium']):
    file = DEST / name
    supplemental.append({'component': 'Electron FFmpeg corresponding source', 'file': 'ffmpeg/'+file.name, 'sha256': digest(file.read_bytes())})
supplemental_path.write_text(json.dumps(supplemental, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'archive': str(DEST / archive_name), 'bytes': (DEST / archive_name).stat().st_size, 'sha256': metadata['sourceSHA256'], 'patchesApplied': len(order)}, indent=2))
