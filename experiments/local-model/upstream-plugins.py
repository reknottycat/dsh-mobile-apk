"""Check the latest external npm builds in a clean DSH host, never the installed profile."""
from pathlib import Path
from tempfile import TemporaryDirectory
import sys, subprocess, json, hashlib, base64, tarfile, os

repo = Path(__file__).resolve().parents[2]
archives, engine = map(lambda p: Path(p).resolve(), sys.argv[1:])
pins = {
    'dsh-plugin-subscriptions-0.11.1': 'K1q08K5F+S58WmmAW3VZHBA09he/BTz48pBcSip6efA/bGmURxA5OU8awLw8XH4vjoXJ5PZvE4YwFpHFRM53Ww==',
    'dshmarketplace-plugin-0.3.1': 'ocsogx2GdwP8Z2UA/t54gRaT9hzctSZL5xg3ombH14pl6TBCSSBQQ+YMw+mm6AMiNy5iOIgPpYFERCegXYZx0Q==',
}
with TemporaryDirectory() as tmp:
    root = Path(tmp)
    (root/'node_modules').symlink_to(engine/'node_modules', target_is_directory=True)
    for key, digest in pins.items():
        archive = archives/(key+'.tgz')
        if hashlib.sha512(archive.read_bytes()).digest() != base64.b64decode(digest):
            raise ValueError(key)
        name, version = key.rsplit('-', 1)
        dest = root/'vendor'/name
        with tarfile.open(archive) as tf:
            tf.extractall(root, filter='data')
        dest.parent.mkdir(exist_ok=True)
        (root/'package').rename(dest)
        pkg = json.loads((dest/'package.json').read_bytes())
        assert pkg['version'] == version and pkg['name'] == name
        if 'dependencies' in pkg:
            assert list(pkg['dependencies']) == ['undici']
            del pkg['dependencies']
        pkg['peerDependencies'] = json.loads((repo/'vendor'/name/'package.json').read_bytes())['peerDependencies']
        (dest/'package.json').write_text(json.dumps(pkg))
    probe = (repo/'scripts/source-build/vendor-host-probe.mjs').read_text()
    before = "['claude', 'codex', 'copilot', 'grok']"
    assert probe.count(before) == 1
    after = "['claude', 'codex', 'copilot', 'glm', 'google-ai-ultra', 'grok', 'kimi', 'qwen']"
    (root/'probe.mjs').write_text(probe.replace(before,after))
    subprocess.run(['node','probe.mjs','0.4.0-rc.2'],cwd=root,env={'HOME':tmp,'PATH':os.environ['PATH']},check=True)
    print('Candidate host registration and teardown passed. Android patches still required.')
