#!/usr/bin/env python3
"""Create GitHub tags and releases from extension/CHANGELOG.md (run by .github/workflows/release.yml).

  python3 tools/github-release.py            # release the current manifest version if it has none yet
  python3 tools/github-release.py --backfill # also create releases for every older CHANGELOG version
  python3 tools/github-release.py --rebuild  # delete every release and tag, then backfill
                                             # (once, after the history rewrite in docs/PUBLISHING.md)

A version without a tag is tagged at the commit whose subject starts with that version
("2.0.0: …" or "v1.9.0: …"). The newest release gets the packaged zip attached.
Needs the gh CLI and GH_TOKEN.
"""
import json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
EXT = os.path.join(ROOT, 'extension')


def sh(*args, check=True):
    r = subprocess.run(args, cwd=ROOT, capture_output=True, text=True)
    if check and r.returncode:
        sys.exit(f"{' '.join(args)} failed:\n{r.stderr}")
    return r


def sections():
    text = open(os.path.join(EXT, 'CHANGELOG.md'), encoding='utf-8').read()
    parts = re.split(r'^## +', text, flags=re.M)[1:]
    out = []
    for p in parts:
        head, _, body = p.partition('\n')
        m = re.match(r'(\d+\.\d+\.\d+)(?:\s*-\s*(\S+))?', head.strip())
        if m:
            out.append((m.group(1), m.group(2) or '', body.strip()))
    return out


def notes_uk():
    try:
        return json.load(open(os.path.join(EXT, 'release-notes.json'), encoding='utf-8'))
    except FileNotFoundError:
        return {}


def commit_for(version):
    log = sh('git', 'log', '--format=%H%x09%s').stdout.splitlines()
    for line in reversed(log):                     # oldest first: the commit that introduced it
        sha, subj = line.split('\t', 1)
        if re.match(rf'v?{re.escape(version)}\b', subj):
            return sha
    return None


def touches_workflows(sha):
    files = sh('git', 'diff-tree', '--no-commit-id', '--name-only', '-r', sha).stdout.split()
    return any(f.startswith('.github/workflows/') for f in files)


def taggable(sha):
    """The workflow token may not create a tag on an old commit that changes a workflow file
    (GitHub answers 403). Use the next commit on main that doesn't: same release, one step later."""
    head = sh('git', 'rev-parse', 'HEAD').stdout.strip()
    if sha == head or not touches_workflows(sha):
        return sha
    later = sh('git', 'rev-list', '--reverse', '--first-parent', f'{sha}..HEAD').stdout.split()
    for c in later:
        if c == head or not touches_workflows(c):
            return c
    return head


def release_exists(tag):
    return sh('gh', 'release', 'view', tag, check=False).returncode == 0


def tag_exists(tag):
    return sh('git', 'rev-parse', '-q', '--verify', f'refs/tags/{tag}', check=False).returncode == 0


def package(version):
    tmp = tempfile.mkdtemp()
    shutil.copytree(EXT, os.path.join(tmp, 'Tsuzuki'))
    base = os.path.join(tmp, f'tsuzuki-{version}')
    return shutil.make_archive(base, 'zip', tmp, 'Tsuzuki')


def body(version, date, text):
    rn = notes_uk().get(version, {})
    parts = []
    if rn.get('uk'):
        parts.append('### Що нового\n' + '\n'.join(f'- {n}' for n in rn['uk']))
    parts.append('### Changes\n' + text)
    if version == current():
        parts.append('### Install\nDownload `tsuzuki-%s.zip`, unzip it, open `chrome://extensions`, turn on Developer mode, '
                     'click **Load unpacked** and pick the `Tsuzuki` folder. To update, unzip over the same folder and press ⟳.' % version)
    return '\n\n'.join(parts)


def current():
    return json.load(open(os.path.join(EXT, 'manifest.json')))['version']


def release(version, date, text, latest):
    tag = f'v{version}'
    if release_exists(tag):
        print(f'{tag}: release exists')
        return
    args = ['gh', 'release', 'create', tag, '--title', f'Tsuzuki {version}' if int(version.split('.')[0]) >= 2 else f'Anime Queue {version}',
            '--notes', body(version, date, text), f'--latest={"true" if latest else "false"}']
    if not tag_exists(tag):
        sha = commit_for(version) if not latest else sh('git', 'rev-parse', 'HEAD').stdout.strip()
        if not sha:
            print(f'{tag}: no matching commit, skipped')
            return
        args += ['--target', taggable(sha)]
    if latest:
        args.append(package(version))
    r = sh(*args, check=latest)          # an old version failing must not stop the others
    if r.returncode:
        print(f'{tag}: FAILED, skipped\n{r.stderr.strip()}')
        return
    print(f'{tag}: released')


def rebuild():
    """Delete all releases and v* tags: after a history rewrite they point at commits that no
    longer exist on main (and may still contain removed files)."""
    repo = os.environ['GITHUB_REPOSITORY']
    rels = json.loads(sh('gh', 'release', 'list', '--limit', '500', '--json', 'tagName').stdout or '[]')
    for r in rels:
        sh('gh', 'release', 'delete', r['tagName'], '--yes', check=False)
        print(f"{r['tagName']}: release deleted")
    for tag in sh('git', 'tag', '-l', 'v*').stdout.split():
        sh('gh', 'api', '-X', 'DELETE', f'repos/{repo}/git/refs/tags/{tag}', check=False)
        sh('git', 'tag', '-d', tag, check=False)
        print(f'{tag}: tag deleted')


def main():
    if '--rebuild' in sys.argv:
        rebuild()
        sys.argv.append('--backfill')
    cur = current()
    secs = sections()
    known = {v for v, _, _ in secs}
    if cur not in known:
        sys.exit(f'CHANGELOG.md has no section for {cur}')
    for v, date, text in reversed(secs):          # oldest first, so the newest ends up "latest"
        if v == cur:
            release(v, date, text, latest=True)
        elif '--backfill' in sys.argv:
            release(v, date, text, latest=False)


if __name__ == '__main__':
    main()
