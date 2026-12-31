# Release steps

How to make, sign and check a ccz release. Run everything from the repository root on a clean checkout of the release commit. You need Bun 1.3.14 (the version in the workflows) and Node 24.6 or newer.

Nothing here publishes by itself. Publishing and signing need the owner's yes.

## 1. Before you start

Update the version in `package.json` and `CHANGELOG.md`, then commit. Install exactly what the lock file says:

```bash
bun install --frozen-lockfile
```

If this stops because the lock file does not match `package.json`, run `bun install`, read the change in `bun.lock` and commit it. `bun.lock` is the only lock file in git.

## 2. Check for known vulnerabilities

```bash
bun run release:audit
```

It lists the high and critical problems and fails when there are any. It checks everything in the lock file, build tools included. Fix each one, or have the owner accept it in writing, before you go on. This check is not in the publish workflow yet, because it fails today and would block every release.

## 3. Test, build and pack

```bash
bun run precheck
bun run build
mkdir -p artifacts
npm pack --ignore-scripts --pack-destination artifacts
```

`artifacts/` is ignored by git.

## 4. Describe the release

```bash
bun run release:manifest artifacts/claude-code-zanii-<version>.tgz
```

This writes three files next to the tarball:

| File | Content |
|---|---|
| `.parts.cdx.json` | Parts list in CycloneDX 1.6: every package bundled into the build, every package npm installs with it, and the native files. Includes licences where they are known. |
| `.sha256` | SHA-256 checksums of the tarball and the parts list |
| `.manifest.json` | Version, git commit, Bun and Node versions, and the same checksums |

The command stops if the tarball was not made from the current `dist` folder. npm chooses the versions of the packages it installs on the user's computer, so those can be newer than the ones in the list.

## 5. Sign

The owner decides where the secret key lives and who can use it. It must never be in this repository, in a chat or in a log. Make it once:

```bash
bun run release:keygen <path chosen by the owner>
```

The command writes the secret key with owner-only permissions, prints the public key, and never overwrites a file. Keep a backup of the secret key offline. Publish the public key somewhere other than the release itself, so that a person who changes a release cannot change the key too.

For each release:

```bash
CCZ_RELEASE_KEY_FILE=<path> bun run release:sign artifacts/claude-code-zanii-<version>.manifest.json
```

This writes the ML-DSA-87 signature to `.manifest.json.sig`. It refuses to run without the key, or when the manifest was made with uncommitted changes.

## 6. Verify

```bash
node scripts/release/verify.mjs \
  --tarball artifacts/claude-code-zanii-<version>.tgz \
  --manifest artifacts/claude-code-zanii-<version>.manifest.json \
  --public-key <file with the public key, or the key itself>
```

It prints `OK` with the version and commit, or `FAILED` with the reason and exit code 1. The signature and the parts list must be in the same folder as the manifest. The script needs only Node, so users can run it too.

## 7. Publish

Publish the tarball that was signed, not the folder. Publishing the folder builds again and gives a file with another checksum.

```bash
npm publish artifacts/claude-code-zanii-<version>.tgz --ignore-scripts --access public
```

The tag workflow `publish-npm.yml` publishes the folder, so a release made that way does not match a signature made here. Use one way for each release.

Then download the package from npm and verify that file:

```bash
npm pack claude-code-zanii@<version> --pack-destination <empty folder>
```

Attach the manifest, the signature, the parts list and the checksums to the GitHub release.
