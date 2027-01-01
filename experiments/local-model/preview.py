"""Repackage the reviewed Android preview-3 shell only. No key material in this script."""
import hashlib, json, struct, sys, zipfile
from pathlib import Path

def update_manifest(xml):
    data = bytearray(xml)
    pos = 8
    changed = 0
    old = '0.15.0-preview-3'.encode('utf-16le')
    new = '0.15.0-local-001'.encode('utf-16le')
    assert len(old) == len(new) and data.count(old) == 1
    while pos < len(data):
        kind, header, size = struct.unpack_from('<HHI',data,pos)
        assert size >= header >= 8
        if kind == 0x0180:
            ids = struct.unpack_from('<'+'I'*((size-header)//4),data,pos+header)
        if kind == 0x0102:
            start, stride, total = struct.unpack_from('<HHH',data,pos+24)
            for i in range(total):
                off = pos+16+start+i*stride
                name = struct.unpack_from('<I',data,off+4)[0]
                if name < len(ids) and ids[name] == 0x0101021b:
                    assert data[off+15] == 16 and struct.unpack_from('<I',data,off+16)[0] == 95
                    struct.pack_into('<I',data,off+16,96)
                    changed += 1
            break
        pos += size
    assert changed == 1
    return bytes(data.replace(old,new))

def digest(path):
    with open(path,'rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

if __name__ == '__main__':
    base, payload, hard, output = map(Path,sys.argv[1:])
    assert digest(base) == '9221747476205d709f8781c7d41f3797cd1bf12d0187d2599fa10681208b1edb'
    fingerprint = digest(payload)
    assert json.loads(hard.read_bytes())['fingerprint'] == fingerprint
    with zipfile.ZipFile(base) as src, zipfile.ZipFile(output,'w') as dst:
        for info in src.infolist():
            path = info.filename
            if path in ['META-INF/MANIFEST.MF','META-INF/ANDROIDD.SF','META-INF/ANDROIDD.RSA']:
                continue
            if path == 'assets/snapshot.tar.xz':
                dst.write(payload,path,compress_type=zipfile.ZIP_STORED)
                continue
            data = src.read(info)
            if path == 'AndroidManifest.xml':
                data = update_manifest(data)
            if path == 'assets/snapshot.sha256':
                data = fingerprint.encode('ascii')
            if path == 'assets/plugin-hard-manifest.json':
                data = hard.read_bytes()
            info.extra = b''
            dst.writestr(info,data)
