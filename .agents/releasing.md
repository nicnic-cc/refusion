# Releasing

How to cut a release, and the gotchas behind it.

## Cut a release

```shell
git tag vX.Y.Z          # on main, after its checks pass
git push origin vX.Y.Z
```

`.github/workflows/release.yml` tests, builds the image for amd64 and arm64 without pushing it, then opens a draft release with no assets. A failed build leaves no draft. Read the draft, then publish it.

**Version.** Before 1.0: patch (`0.1.x`) for fixes only; minor (`0.x.0`) for new features or anything a user must act on when upgrading.

**Notes.** The draft's generated notes are empty (no PRs). Before publishing, write them from `git log vPREV..vX.Y.Z`: what users notice, not code, under **Fixes**, **Changes** and **Upgrade notes** (only sections with content; Upgrade notes only when someone must act). They live only on the GitHub release, no CHANGELOG. Put them on the draft and show the user; publish on their OK:

```shell
gh release edit vX.Y.Z -R nicnic-cc/refusion --notes-file <file>
``` Publishing triggers `docker.yml`, which builds the image from the tag's source and pushes `ghcr.io/nicnic-cc/refusion` with the semver tag (`X.Y.Z`) and `latest`. Images exist only for published releases; there is no `:main` image.

## Upstream tags stay out

`remote.upstream.tagOpt` is `--no-tags`. The image takes its shown version from the release tag (`APP_VERSION`). Local builds fall back to `git describe --tags` in `frontend/vite.config.ts` and `scripts.sh`, so upstream's tags would put Fusion version numbers in a local build.

Upstream also used `v0.4.0` to `v0.9.x`, so its tags clash with the fork's own versions. A stray upstream `vX.Y.Z` makes `git tag vX.Y.Z` fail with "already exists", or gets pushed in place of the fork's tag.

`--no-tags` only stops automatic tag fetching. An explicit `--tags`, as in `git fetch --all --tags`, still brings upstream's tags in. To merge an upstream release, fetch it without creating a tag: `git fetch upstream refs/tags/vX.Y.Z`, then merge `FETCH_HEAD`.

Before tagging, list local tags that aren't on GitHub. Anything listed is a stray, removed with `git tag -d`:

```shell
git tag | grep -vxFf <(git ls-remote --tags origin | grep -v '\^{}' | sed 's|.*refs/tags/||')
```

## Gotchas

- **Actions on a fork.** The GitHub repo is a fork, and GitHub keeps Actions off on forks until someone clicks "enable" in the repo's Actions tab, even though the API reports Actions enabled. A tag pushed before that never runs. After enabling, delete and re-push the remote tag:

  ```shell
  git push origin :refs/tags/vX.Y.Z
  git push origin vX.Y.Z
  ```

- **GHCR visibility.** A new package may start private. After the first image push, check its visibility on the package settings page and make it public.
- **`gh` defaults to upstream** in this clone. Pass `-R nicnic-cc/refusion`.
