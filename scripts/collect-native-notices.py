"""Explicit upstream notice collection; never runs downloaded build scripts.

Keeps evidence and missing-material results separate. No audit command calls this.
"""
import base64, concurrent.futures, hashlib, io, json, pathlib, re, tarfile, time, tomllib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / '.tools/license-audit/http'
OUT = ROOT / 'scripts/license-inputs'
CACHE.mkdir(parents=True, exist_ok=True)
VERSIONS = {'1.0.8': '7219df0fb0ff64f26adad448f94e8c001b964e6a'}
NAME = re.compile(r'^(licen[cs]e|copying|copyright|notice|authors|patents)([._-].*)?$', re.I)

def fetch(url):
    cached = CACHE / hashlib.sha256(url.encode()).hexdigest()
    if cached.exists():
        return cached.read_bytes()
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Bookshelf-license-audit/1.0'})
            with urllib.request.urlopen(req, timeout=30) as response:
                data = response.read()
            cached.write_bytes(data)
            return data
        except Exception:
            if attempt == 2: raise
            time.sleep(1)

def js(url):
    data = fetch(url).decode('utf-8')
    if data.startswith(")]}'"): data = data.split('\n', 1)[1]
    return json.loads(data)

def save(relative, data, source):
    target = (OUT / relative).resolve()
    if not target.is_relative_to(OUT.resolve()): raise ValueError('Unsafe notice path')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return {'file': relative, 'sha256': hashlib.sha256(data).hexdigest(), 'source': source}

def gitiles_notices(job):
    name, repo, commit = job
    prefix = f'native-components/skia/{name}/{commit}'
    records, visited = [], set()
    def walk(folder, depth):
        if folder in visited: return
        visited.add(folder)
        tree = js(f'{repo}/+/{commit}/{folder}?format=JSON')
        for entry in tree['entries']:
            path = folder + entry['name']
            extra_paths = {'src/bdf/README','src/pcf/README','src/gzip/zlib.h','src/base/fthash.c','include/freetype/internal/fthash.h','src/autofit/ft-hb-ft.c','src/autofit/ft-hb-decls.h','src/autofit/ft-hb-types.h','src/autofit/hb-script-list.h'}
            if entry['type'] == 'blob' and (NAME.match(entry['name']) or entry['name'] in ['FTL.TXT', 'GPLv2.TXT', 'README.ijg', 'LEGAL', 'freetype.h'] or path in extra_paths):
                url = f'{repo}/+/{commit}/{path}?format=TEXT'
                records.append(save(prefix+'/'+path, base64.b64decode(fetch(url)), url))
            elif entry['type'] == 'tree' and depth > 0 and entry['name'] in ['docs','doc','licenses','LICENSES','third_party','src','freetype','lib','source','include','freetype2','bdf','pcf','gzip','base','internal','autofit']:
                walk(path+'/', depth-1)
    walk('', 3)
    return {'component': name, 'revision': commit, 'source': repo, 'basis': 'Pinned Skia DEPS and enabled Canvas build features; conservative notice collection, not a linker object inventory.', 'files': records}

def crate_notices(crate):
    name, version = crate.rsplit('-', 1)
    meta = js(f'https://crates.io/api/v1/crates/{name}/{version}')['version']
    url = f'https://static.crates.io/crates/{name}/{name}-{version}.crate'
    data = fetch(url)
    if hashlib.sha256(data).hexdigest() != meta['checksum']: raise ValueError('Crate checksum mismatch: '+crate)
    prefix = f'native-components/rust-crates/{crate}'
    records, metadata, vcs = [], {}, {}
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        for member in archive.getmembers():
            if not member.isfile(): continue
            rel = pathlib.PurePosixPath(member.name)
            if '..' in rel.parts: raise ValueError('Unsafe crate member')
            local = '/'.join(rel.parts[1:])
            if NAME.match(rel.name):
                records.append(save(prefix+'/'+local, archive.extractfile(member).read(), url+'#'+local))
            elif local == 'Cargo.toml': metadata = tomllib.loads(archive.extractfile(member).read().decode())
            elif local == '.cargo_vcs_info.json': vcs = json.load(archive.extractfile(member))
    repository = metadata.get('package',{}).get('repository')
    if not any('/' not in r['file'][len(prefix)+1:] for r in records) and repository and repository.startswith('https://github.com/') and vcs.get('git',{}).get('sha1'):
        commit = vcs['git']['sha1']; repo = repository.removesuffix('.git').split('github.com/',1)[1].rstrip('/')
        for filename in ['LICENSE','LICENSE-MIT','LICENSE-APACHE','LICENSE.txt']:
            source = f'https://raw.githubusercontent.com/{repo}/{commit}/{filename}'
            try: records.append(save(prefix+'/workspace-'+filename,fetch(source),source))
            except urllib.error.HTTPError as error:
                if error.code != 404: raise
    return {'component': name, 'version': version, 'license': meta.get('license'), 'archive': url,
            'archiveSHA256': meta['checksum'], 'repository': metadata.get('package',{}).get('repository'),
            'vcs': vcs, 'basis': 'Exact crate/version observed in the Windows build log or distributed native binary; includes build-time dependencies conservatively.', 'files': records}

def main():
    results, errors, jobs = [], [], set()
    selected = {'brotli','expat','freetype','harfbuzz','highway','icu','libjpeg-turbo','libjxl','libpng','libwebp','wuffs','zlib'}
    for version, commit in VERSIONS.items():
        url = f'https://raw.githubusercontent.com/google/skia/{commit}/DEPS'
        deps = fetch(url).decode()
        save(f'native-evidence/canvas-{version}/Skia-DEPS', deps.encode(), url)
        for name, source in re.findall(r'''["']third_party/externals/([^"']+)["']\s*:\s*["']([^"']+@[0-9a-f]{40})["']''', deps):
            if name in selected:
                repo, revision = source.rsplit('@', 1)
                jobs.add((name, repo.rstrip('/'), revision))
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        pending = {pool.submit(gitiles_notices, job): job[0]+'@'+job[2] for job in sorted(jobs)}
        for future in concurrent.futures.as_completed(pending):
            item = pending[future]
            try:
                result = future.result(); results.append(result)
                print(item+': '+str(len(result['files']))+' notices', flush=True)
            except Exception as error:
                errors.append({'component': item, 'error': str(error)})
                print(item+': '+str(error), flush=True)
    markers = json.loads((OUT/'native-evidence/binary-markers.json').read_text(encoding='utf-8-sig'))
    build = json.loads((OUT/'native-evidence/build-crates.json').read_text(encoding='utf-8-sig'))
    crates = sorted(set(build['crates']) | set(c for binary in markers for c in binary['crates']))
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        pending = {pool.submit(crate_notices, crate): crate for crate in crates}
        for future in concurrent.futures.as_completed(pending):
            try:
                result = future.result(); results.append(result)
                print(pending[future]+': '+str(len(result['files']))+' notices', flush=True)
            except Exception as error: errors.append({'component': pending[future], 'error': str(error)})
    result = {'schemaVersion': 1, 'scope': 'Windows x64; source-declared native dependencies and binary-observed crates',
              'components': sorted(results,key=lambda r:(r['component'],r.get('version',r.get('revision','')))), 'errors': errors,
              'limitations': ['Crate versions are taken from the official 1.0.8 Windows build log; binary strings provide corroborating evidence.',
                              'Skia DEPS/build flags identify source dependencies, not every final statically linked object.']}
    (OUT/'native-components.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('components',len(results),'errors',len(errors),flush=True)

if __name__ == '__main__': main()
