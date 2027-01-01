"""Offline arm64 preview. Run on an isolated extraction of the pinned preview-3 snapshot."""
from pathlib import Path
import hashlib, json, shutil, sys, subprocess, tarfile
repo = Path(__file__).resolve().parents[2]
scripts = repo / 'scripts'
sys.path[:0] = [str(scripts), str(scripts/'source-build')]
from managed_snapshot import managed_profile, managed_package
from runtime_peers import runtime_manifest

root, managed, binaries = map(lambda p: Path(p).resolve(), sys.argv[1:])
engine = root / 'usr/lib/node_modules/@deepseek-ai/dsh'
cache = repo/'.deploy-tmp/engine-overlay'
pin = json.loads((scripts/'source-build/harness-040rc1.json').read_bytes())
version = pin['version']
assert version == '0.4.0-rc.2'
packages = json.loads((scripts/'snapshot-config/engine-overlay.json').read_bytes())['packages']
# Keep the reviewed Android filesystem layout and native payload. Replace the
# engine from published bytes, including changed frontend chunk names.
for name, v in {'@deepseek-ai/dsh': version, **packages}.items():
    if not name.startswith('@deepseek-ai/dsh') or v != version:
        continue
    dest = engine if name == '@deepseek-ai/dsh' else engine/'node_modules'/name
    archive = cache/(name[1:].replace('/', '-')+'-'+v+'.tgz')
    assert dest.is_dir() and not dest.is_symlink(), name
    if name == '@deepseek-ai/dsh-web-frontend':
        shutil.rmtree(dest/'dist')
    with tarfile.open(archive) as tf:
        for item in tf:
            if not item.isfile() or not item.name.startswith('package/'):
                continue
            rel = item.name[8:]
            out = dest/rel
            assert out.resolve().is_relative_to(dest) and not out.is_symlink()
            if not out.is_file() and not (rel.startswith('dist/') or (rel.startswith('lib/') and rel.endswith(('.js','.mjs','.css')))):
                continue
            out.parent.mkdir(exist_ok=True, parents=True)
            data = tf.extractfile(item).read()
            if data != (out.read_bytes() if out.exists() else None):
                out.write_bytes(data)
    assert json.loads((dest/'package.json').read_bytes())['version'] == v
subprocess.run(['node',scripts/'patches/apply-patches.mjs',root,'--scope','engine','--apply'],check=True,cwd=repo)
subprocess.run(['node','--input-type=module','-e',"""
import {patchManagedAgentLoop} from './plugins/dsh-android-phone-control/cua-rc2/stage.mjs'
patchManagedAgentLoop(process.argv[1])
""",root],cwd=repo,check=True)
entry = engine/'lib/bin.js'
body = entry.read_text().split('\n',1)[1]
entry.write_text('#!/data/user/0/com.dsharnessmobile.shell/files/usr/bin/env node\n'
                 'import { randomBytes as localRandom } from "node:crypto";\n'
                 'if (process.env.DSH_FILES_DIR) process.env.DSH_ANDROID_INFERENCE_KEY = localRandom(32).toString("hex");\n'+body)
for profile in ['web','headless']:
    home = root/'home/.dsh/profiles'/profile
    (home/'cordis.patch.yml').write_bytes(managed_profile((scripts/'profile-web.cordis.patch.yml').read_text()))
    layout = json.loads((scripts/'plugin-dirs.json').read_bytes())
    for directory in layout['dirs']+layout['externals']:
        phone = directory.endswith('/dsh-android-phone-control')
        src = (managed if phone else repo)/directory
        pkg = (src/'package.json').read_bytes()
        target = home/'node_modules'/json.loads(pkg)['name']
        assert target.is_dir() and not target.is_symlink(),target
        (target/'package.json').write_bytes(managed_package(json.loads(pkg)) if phone else runtime_manifest(pkg))
        if directory in layout['dirs']:
            assert (src/'lib').is_dir(), src
            shutil.copytree(src/'lib',target/'lib',dirs_exist_ok=True,ignore=shutil.ignore_patterns('*.map'))
out = root/'usr/lib/dsh-llama'
out.mkdir(exist_ok=True)
for name in ['LICENSE','llama-server','libllama-server-impl.so','libllama-common.so','libmtmd.so','libllama.so',
             'libggml.so','libggml-base.so','libggml-cpu-android_armv8.0_1.so']:
    shutil.copy2(binaries/name,out/name)
