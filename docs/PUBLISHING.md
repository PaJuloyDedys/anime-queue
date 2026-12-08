# Making the repository public

A one-time checklist. The owner does the GitHub settings; Claude prepares the history.

## 1. Move private notes out

`CLAUDE.md` (context for Claude sessions) and `docs/BACKLOG.md` (the task list) move to the
private repository `PaJuloyDedys/anime-queue-notes`. They are removed from every commit of this
repository with `git filter-repo --invert-paths --path CLAUDE.md --path docs/BACKLOG.md`
and are ignored here from then on (`.gitignore`).

## 2. Replace the history

1. Force-push the rewritten `main` (all commits keep their messages and dates).
2. Actions → **Release** → *Run workflow* with **rebuild** ticked. It deletes every release and
   `v*` tag (they point at the old commits) and creates them again from `CHANGELOG.md`; the
   newest release gets the zip.
3. On every computer with a clone: `git fetch && git reset --hard origin/main`.
   A plain `git pull` would merge the old history back.

GitHub can keep serving an old commit by its hash for a while after a force push. Nothing in
those files is a secret (no keys or passwords were ever committed), so this is acceptable.

## 3. Settings (github.com → the repository → Settings)

- **About** (gear on the main page): description and topics
  `chrome-extension anime manifest-v3 watchlist yummyanime supabase anime-tracker`.
- **Collaborators**: nobody but the owner.
- **Actions → General**:
  - *Fork pull request workflows from outside collaborators*: **Require approval for all external contributors**.
  - *Workflow permissions*: **Read repository contents and packages permissions**
    (the Release workflow asks for write access itself).
  - Leave *Allow GitHub Actions to create and approve pull requests* off.
- **Rules → Rulesets → New branch ruleset** for `main`: *Restrict deletions* and
  *Block force pushes* (after step 2 — the rewrite needs one force push).
- **Code security**: *Private vulnerability reporting* on, *Dependabot alerts* on.
- **Account**: two-factor authentication on GitHub and on Supabase.

## 4. Go public

Settings → General → Danger zone → *Change visibility* → Public.

## Who can publish what

- **GitHub releases** are created only by the Release workflow, which runs only on pushes to
  `main` of `PaJuloyDedys/anime-queue` or when the owner starts it by hand. Forks and pull
  requests can't trigger it, and only the owner can push to `main`.
- **Extension updates** (the in-app banner and the Update button) don't come from GitHub at all:
  they come from the `releases` table and bucket in Supabase, which only the `admin` role can
  write (row-level security and storage policies in `supabase/schema.sql`). The updater also
  refuses a package whose manifest key or version doesn't match.
