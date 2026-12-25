#!/usr/bin/env python3
"""Put the mobile site together: web/ at the root, the extension's shared code at ext/ (as tools/serve-web.py serves it),
and tell sw.js which files make up this version.

Usage: python3 tools/build-web.py <new folder>
"""
import hashlib, json, os, shutil, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FOLDERS = ['shared', 'background', 'assets']
DASHBOARD = ['schedule-view.mjs', 'ctx.mjs', 'recap-view.mjs']


def build(out):
    shutil.copytree(os.path.join(ROOT, 'web'), out)
    for d in FOLDERS:
        shutil.copytree(os.path.join(ROOT, 'extension', d), os.path.join(out, 'ext', d))
    os.makedirs(os.path.join(out, 'ext', 'dashboard'))
    for f in DASHBOARD:
        shutil.copy(os.path.join(ROOT, 'extension', 'dashboard', f), os.path.join(out, 'ext', 'dashboard', f))

    files = {}
    for base, _, names in os.walk(out):
        for n in names:
            p = os.path.join(base, n)
            path = os.path.relpath(p, out).replace(os.sep, '/')
            if path != 'sw.js' and not path.endswith('.txt'):
                with open(p, 'rb') as f:
                    files[path] = hashlib.sha256(f.read()).hexdigest()
    files = dict(sorted(files.items()))
    version = hashlib.sha256(json.dumps(files).encode()).hexdigest()[:12]
    sw = os.path.join(out, 'sw.js')
    with open(sw, encoding='utf-8', newline='') as f:
        code = f.read()
    empty = "const VERSION = '', FILES = {};"
    if code.count(empty) != 1:
        sys.exit('sw.js: the line for VERSION and FILES was not found')
    with open(sw, 'w', encoding='utf-8', newline='') as f:
        f.write(code.replace(empty, f"const VERSION = '{version}', FILES = {json.dumps(files, indent=1)};"))
    print(f'{len(files)} files, version {version}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    build(sys.argv[1])
