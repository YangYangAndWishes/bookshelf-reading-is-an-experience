"""Explicit maintenance: build pinned PDF codecs and a reviewed local npm artifact.

Preparation downloads fixed sources only. Compilation runs in a pinned container
with networking disabled. Never invoked by ordinary install, checks or packaging.
"""
import hashlib, io, json, pathlib, shutil, subprocess, sys, tarfile, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = ROOT / '.tools/pdf-codecs'
PINS = {
    'openjpeg': ('uclouvain/openjpeg', '6e92b398dc8e0bf1c2d39dc01f4e9f94b15e75f7'),
    'pdf.js.openjpeg': ('mozilla/pdf.js.openjpeg', '154e3b397c5b4f22d4f93e3cd8bacde090d6e453'),
    'quickjs': ('bellard/quickjs', '3f81070e573e3592728dbbbd04c84c498b20d6dc'),
    'pdf.js.quickjs': ('mozilla/pdf.js.quickjs', '3ca8f480cd32240378d5e53b759c5e14b76a3549'),
}

def prepare():
    WORK.mkdir(parents=True, exist_ok=True)
    records=[]
    for name,(repo,rev) in PINS.items():
        url=f'https://codeload.github.com/{repo}/tar.gz/{rev}'
        archive=WORK/(name+'.tgz')
        if not archive.exists():
            archive.write_bytes(urllib.request.urlopen(url, timeout=90).read())
        data=archive.read_bytes()
        baseline=ROOT/'third_party/pdfjs-dist/provenance.json'
        if baseline.exists():
            record=next(r for r in json.loads(baseline.read_text(encoding='utf-8'))['sources'] if r['name']==name)
            assert record['revision']==rev and hashlib.sha256(data).hexdigest()==record['sha256'], 'Source hash changed: '+name
        dest=WORK/'sources'/name
        assert dest.resolve().is_relative_to((WORK/'sources').resolve())
        if dest.exists(): shutil.rmtree(dest)
        dest.mkdir(parents=True)
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tf:
            for m in tf:
                rel=pathlib.PurePosixPath(m.name)
                if len(rel.parts)<2: continue
                m.name='/'.join(rel.parts[1:])
                tf.extract(m,dest,filter='data')
        records.append({'name':name,'repository':repo,'revision':rev,'source':url,'sha256':hashlib.sha256(data).hexdigest()})
        print(name, records[-1]['sha256'], flush=True)
    (WORK/'source-records.json').write_text(json.dumps(records,indent=2)+'\n',encoding='utf-8')
    script='''#!/bin/sh
set -eu
cd /work
mkdir -p output
emcc --version > output/toolchain.txt
for name in openjpeg quickjs; do
  if [ ! -f sources/$name/.bookshelf-patched ]; then
    cd /work/sources/$name
    git apply /work/sources/pdf.js.$name/*.patch
    touch .bookshelf-patched
  fi
done
cd /work/sources/openjpeg
emcmake cmake -S . -B /work/build-openjpeg -DCMAKE_C_FLAGS="-O3 -msimd128 -msse" -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON -DOPJ_USE_THREAD=OFF -DCMAKE_BUILD_TYPE=Release
cmake --build /work/build-openjpeg --target openjp2 -j 4
cd /work/sources/pdf.js.openjpeg
INPUT=/work/sources/pdf.js.openjpeg/src OPENJPEG=/work/sources/openjpeg OPENJPEG_BUILD=/work/build-openjpeg OUTPUT=/work/output sh compile.sh
cd /work/sources/pdf.js.quickjs
INPUT=/work/sources/pdf.js.quickjs/src QUICKJS=/work/sources/quickjs OUTPUT=/work/output sh compile.sh
'''
    script += '''cd /emsdk/upstream/emscripten
mkdir -p /work/output/toolchain-notices
for file in LICENSE AUTHORS system/lib/libc/musl/COPYRIGHT system/lib/compiler-rt/LICENSE.TXT system/lib/libcxx/LICENSE.TXT system/lib/libcxxabi/LICENSE.TXT system/lib/libunwind/LICENSE.TXT system/lib/dlmalloc.c system/lib/emmalloc.c; do
  mkdir -p /work/output/toolchain-notices/$(dirname "$file")
  cp "$file" /work/output/toolchain-notices/"$file"
done
'''
    (WORK/'build.sh').write_text(script,encoding='utf-8',newline='\n')

if __name__=='__main__':
    prepare()
    if '--build' in sys.argv:
        build=WORK/'build-openjpeg'
        assert build.resolve().is_relative_to(WORK.resolve())
        if build.exists(): shutil.rmtree(build)
        image='emscripten/emsdk@sha256:af45409f3199d88db4b1b03af0098532c8fb33a375ac257463eeb0a622870d06'
        subprocess.run(['docker','run','--rm','--platform','linux/amd64','--network','none','--mount',f'type=bind,source={WORK.as_posix()},target=/work','--workdir','/work',image,'sh','build.sh'],check=True)
