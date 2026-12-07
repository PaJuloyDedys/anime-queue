#!/usr/bin/env python3
"""Regenerate extension/files.json: the list of files the admin panel packs into a release zip.

Run after adding, moving or deleting a file in extension/. CI checks that the list is current.
Usage: python3 tools/build-files.py [--check]
"""
import json, os, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'extension')
SKIP = {'.DS_Store'}

files = []
for d, dirs, names in os.walk(ROOT):
    dirs[:] = sorted(x for x in dirs if not x.startswith('.'))
    for n in sorted(names):
        if n.startswith('.') or n in SKIP:
            continue
        files.append(os.path.relpath(os.path.join(d, n), ROOT).replace(os.sep, '/'))
files = sorted(set(files) | {'files.json'})
out = json.dumps(files, indent=1) + '\n'
path = os.path.join(ROOT, 'files.json')
if '--check' in sys.argv:
    cur = open(path).read() if os.path.exists(path) else ''
    if cur != out:
        sys.exit('extension/files.json is out of date: run python3 tools/build-files.py')
    print('files.json is current')
else:
    open(path, 'w').write(out)
    print(f'{len(files)} files')
