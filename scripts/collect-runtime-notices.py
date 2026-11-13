"""Retrieve pinned runtime/codec evidence and license material without executing it."""
import base64, concurrent.futures, hashlib, importlib.util, io, json, pathlib, re, tarfile
spec=importlib.util.spec_from_file_location('collector',pathlib.Path(__file__).with_name('collect-native-notices.py'))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
results=[]

def rust(version):
    url=f'https://static.rust-lang.org/dist/rustc-{version}-x86_64-pc-windows-msvc.tar.xz'
    data=c.fetch(url);expected=c.fetch(url+'.sha256').decode().split()[0]
    assert hashlib.sha256(data).hexdigest()==expected
    files=[]
    with tarfile.open(fileobj=io.BytesIO(data),mode='r:xz') as archive:
        for m in archive:
            if m.isfile() and pathlib.PurePosixPath(m.name).name in ['COPYRIGHT.html','COPYRIGHT-library.html','LICENSE-APACHE','LICENSE-MIT','COPYRIGHT']:
                files.append(c.save(f'native-components/rust-runtime/{version}/'+pathlib.PurePosixPath(m.name).name,archive.extractfile(m).read(),url+'#'+m.name))
    return {'component':'Rust runtime notices','version':version,'archive':url,'archiveSHA256':expected,'basis':'Compiler version identified by rustc commit embedded in distributed .node; unmodified official compiler distribution notices retained conservatively.', 'files':files}

with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    for r in pool.map(rust,['1.98.0']):
        results.append(r);print(r['version'],len(r['files']),'Rust notice files',flush=True)

for version,commit in c.VERSIONS.items():
    records=[]
    for file in ['third_party/etc1/LICENSE','third_party/expat/LICENSE','third_party/harfbuzz/LICENSE','third_party/wuffs/LICENSE','modules/skcms/skcms.h','modules/skcms/skcms.cc']:
        url=f'https://raw.githubusercontent.com/google/skia/{commit}/{file}'
        data=c.fetch(url)
        if file.endswith(('.h','.cc')):
            match=re.match(rb'\s*/\*.*?\*/',data,re.S)
            assert match and b'Copyright' in match[0]
            data=match[0]+b'\n'
        records.append(c.save(f'native-components/skia-internal/{version}/'+file+'.txt',data,url))
    results.append({'component':'Skia in-tree notices','revision':commit,'files':records,'basis':'Pinned Canvas Skia source; original notice files and leading skcms copyright headers.'})

pdf_build=json.loads((c.ROOT/'third_party/pdfjs-dist/provenance.json').read_text(encoding='utf-8'))
assert hashlib.sha256((c.ROOT/'third_party/pdfjs-dist'/ (pdf_build['version']+'.tgz')).read_bytes()).hexdigest()==pdf_build['artifactSHA256']
pdf_evidence=[]
for item in pdf_build['changes']:
    packed='node_modules/pdfjs-dist/'+item['file']
    actual=(c.ROOT/packed).read_bytes()
    assert hashlib.sha256(actual).hexdigest()==item['sha256'], 'Installed rebuilt PDF artifact differs: '+packed
    pdf_evidence.append({'packedFile':packed,'packedSHA256':item['sha256'],'basis':'Fixed toolchain rebuild; see pdfBuild provenance'})
records=[]
notice_root=c.ROOT/'.tools/pdf-codecs/output/toolchain-notices'
for file in sorted(notice_root.rglob('*')):
    if file.is_file():
        relative=file.relative_to(notice_root).as_posix()
        records.append(c.save('native-components/emscripten/3.1.74/'+relative,file.read_bytes(),pdf_build['toolchain']['image']+'#/emsdk/upstream/emscripten/'+relative))
assert len(records)==9
results.append({'component':'Emscripten and linked system runtimes','version':'3.1.74','image':pdf_build['toolchain']['image'],'files':records,'basis':'Original texts from the actual immutable build image; covers Emscripten, musl, compiler-rt, libc++, libc++abi, libunwind, dlmalloc and emmalloc. Some notices retained conservatively.'})

pins=[
 ('pdf-codecs/uclouvain__openjpeg/LICENSE','https://raw.githubusercontent.com/uclouvain/openjpeg/v2.5.3/LICENSE',False),
 ('pdf-codecs/bellard__quickjs/LICENSE','https://raw.githubusercontent.com/bellard/quickjs/3f81070e573e3592728dbbbd04c84c498b20d6dc/LICENSE',False),
 ('pdf-codecs/mozilla__pdf.js.quickjs/LICENSE','https://raw.githubusercontent.com/mozilla/pdf.js.quickjs/3ca8f480cd32240378d5e53b759c5e14b76a3549/src/exports.c',True),
 ('pdf-codecs/mozilla__pdf.js.openjpeg/LICENSE','https://raw.githubusercontent.com/mozilla/pdf.js.openjpeg/154e3b397c5b4f22d4f93e3cd8bacde090d6e453/LICENSE',False),
]
supplemental=[]
for file,url,header in pins:
    data=c.fetch(url)
    if header:
        data=re.match(rb'\s*/\*.*?\*/',data,re.S)[0]+b'\n'
        assert b'Permission is hereby granted' in data
    record=c.save(file,data,url)
    record['basis']='Pinned PDF codec source used by the local rebuild; original wrapper license header retained where no standalone LICENSE existed.'
    record['extraction']='original leading comment' if header else 'whole upstream license file'
    supplemental.append(record)

(c.OUT/'supplemental.json').write_text(json.dumps(supplemental,indent=2)+'\n',encoding='utf-8')
(c.OUT/'native-extra.json').write_text(json.dumps({'components':results,'pdfEvidence':pdf_evidence,'pdfBuild':pdf_build},indent=2)+'\n',encoding='utf-8')
print('Pinned codec notice texts and WASM evidence saved',flush=True)
