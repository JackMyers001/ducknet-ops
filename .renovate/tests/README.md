# Renovate regression tests

## Running the tests

Run from the repository root with Node and Renovate 45. The tests use Renovate's
internal modules, so a major upgrade may require adjusting imports.

With Mise and jq, select the latest installed Renovate 45 release and run all suites offline.

```sh
install_dir=$(~/.local/bin/mise ls --installed --json npm:renovate |
  jq -er '[.[] | select(.version | startswith("45."))] | max_by(.version | split(".") | map(tonumber)) | .install_path')
export RENOVATE_ROOT="$install_dir/node_modules/renovate"
node --test .renovate/tests/*.test.mjs
```

For another installation, set `RENOVATE_ROOT` to the package directory containing
`package.json` and `dist`. It defaults to `node_modules/renovate`. To run one
suite, replace the glob with its filename.

## Modrinth

[modrinth.test.mjs](modrinth.test.mjs) tests the [Modrinth preset](../modrinth.json5)
with stubbed API responses. It checks pin extraction, Minecraft and loader
compatibility, release channels, changelogs and version ordering.

The fixtures include DuckCraft examples and a selection from the top 100 projects
by downloads per loader. Add a pair to `pairs` when it exercises a new version
format. Keep entries sorted by loader, then project slug. Both pins should share
a game version, loader and release channel. Verify the second pin is an upgrade
because a later upload can be a backport or change only build metadata.
