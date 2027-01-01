"""Write a permission-normalized archive for the app snapshot reader."""
from pathlib import Path
import json, shutil, sys, tarfile
repo = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(repo/'scripts'), str(repo/'scripts/source-build')]
from snapshot_archive import SnapshotEntry
from managed_snapshot import managed_profile
root = Path(sys.argv[1]).resolve()
def normalize(info):
    info.uid = info.gid = 0
    info.mtime = 1704067200
    info.uname = info.gname = ''
    if info.isfile():
        with (root/info.name).open('rb') as f:
            info.mode = 0o700 if f.read(4).startswith((b'\x7fELF',b'#!')) else 0o600
    elif info.isdir():
        info.mode = 0o700
    elif not info.issym():
        raise ValueError(info.name)
    return info
for kind in ('web','headless'):
    base = root/'home/.dsh/profiles'/kind
    (base/'cordis.patch.yml').write_bytes(managed_profile((repo/'scripts/profile-web.cordis.patch.yml').read_text()))
    for pkg in ['plugins/dsh-android-linux-env', 'dsh-client-ui-responsive']:
        source = repo/pkg
        target = base/'node_modules'/json.loads((source/'package.json').read_bytes())['name']
        shutil.copytree(source/'lib',target/'lib',ignore=shutil.ignore_patterns('*.map'),dirs_exist_ok=True)
with tarfile.open(fileobj=sys.stdout.buffer,mode='w|',tarinfo=SnapshotEntry,format=tarfile.PAX_FORMAT) as tar:
    for directory in ['usr','home']:
        tar.add(root/directory, directory, filter=normalize)
