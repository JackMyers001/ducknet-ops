// Run with Node and an installed Renovate 45 (see README.md).
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(
  realpathSync(process.env.RENOVATE_ROOT ?? "node_modules/renovate") + "/",
);
const load = (path) => import(new URL("dist/" + path + "/index.js", root));
const { extractPackageFile } = await load("modules/manager/custom/jsonata");
const { CustomDatasource } = await load("modules/datasource/custom");
const { applyPackageRules } = await load("util/package-rules");
const { get: versioning } = await load("modules/versioning");
const json5 = createRequire(new URL("package.json", root))("json5");
const preset = json5.parse(readFileSync(new URL("../modrinth.json5", import.meta.url), "utf8"));

async function extract(projects, type = "FABRIC", version = "26.3") {
  const minecraftServer = { type, version, modrinth: { projects } };
  const file = await extractPackageFile(
    JSON.stringify({ spec: { values: { minecraftServer } } }),
    "helmrelease.yaml",
    preset.customManagers[0],
  );
  return file?.deps ?? [];
}

function release(
  version_number,
  version_type = "release",
  game_versions = ["26.3"],
  loaders = ["fabric"],
) {
  return {
    version_number,
    version_type,
    game_versions,
    loaders,
    project_id: "abc",
    id: "xyz",
    changelog: "Release notes",
  };
}

async function lookup(dep, rows) {
  const source = new CustomDatasource();
  source.http.getJsonUnchecked = async () => ({ body: rows });
  const result = await source.getReleases({
    ...dep,
    registryUrl: dep.registryUrls[0],
    customDatasources: preset.customDatasources,
  });
  return result.releases;
}

test("only manage version pins on configured servers", async () => {
  const projects = ["unversioned", "appleskin:PHjDtQay", "fabric-api:0.165.0+26.3"];
  assert.deepEqual(
    (await extract(projects)).map((dep) => dep.depName),
    ["fabric-api"],
  );
  assert.deepEqual(await extract(projects, null), []);
  assert.deepEqual(await extract(projects, "FABRIC", null), []);
});

test("use loader and game metadata even when a build name says otherwise", async () => {
  const [dep] = await extract(["incendium:6.0.0+26.4"]);
  const rows = [
    release("6.0.1+26.4", "release", ["26.4", "26.3"]),
    release("6.0.2+26.3", "release", ["26.4"]),
    release("6.0.3", "release", ["26.3"], ["neoforge"]),
  ];
  const [candidate, ...others] = await lookup(dep, rows);
  assert.deepEqual(others, []);
  assert.equal(candidate.version, "6.0.1+26.4");
  assert.equal(candidate.changelogContent, "Release notes");
  assert.equal(candidate.changelogUrl, "https://modrinth.com/project/abc/version/xyz");
});

for (const [channel, pin, expected] of [
  ["alpha", "1.0.0", ["1.0.0", "1.1.0", "1.2.0"]],
  ["beta", "1.1.0", ["1.1.0", "1.2.0"]],
  ["stable", "1.2.0", ["1.2.0"]],
  ["unknown", "0.9.0", ["1.2.0"]],
]) {
  test(`channel policy for ${channel} pins`, async () => {
    const [dep] = await extract([`example:${pin}`]);
    const rows = [release("1.0.0", "alpha"), release("1.1.0", "beta"), release("1.2.0")];
    assert.deepEqual(
      (await lookup(dep, rows)).map((row) => row.version),
      expected,
    );
  });
}

// Representative Modrinth pins. Each pair shares a game version, loader and channel.
const pairs = [
  ["fabric", "c2me-fabric", "26.3", "0.4.2-alpha.0.115+26.3", "0.4.2-alpha.0.134+26.3", "alpha"],
  ["fabric", "incendium-legacy", "26.3", "5.5.3+26.3", "5.5.4+26.3"],
  ["fabric", "lithium", "26.3", "mc26.3-0.26.2-fabric", "mc26.3-0.26.6-fabric"],
  ["fabric", "morechathistory", "1.19.1", "mc1.19.1-1.1.1", "1.3.0"],
  ["fabric", "no-chat-reports", "26.3", "Fabric-26.3-v2.21.0", "Fabric-MC26.3-v2.21.3"],
  ["fabric", "owo-lib", "1.21", "0.13.0-alpha.15+1.21", "0.13.0-alpha.15.1+1.21", "alpha"],
  ["fabric", "sodium-extra", "26.4", "mc26.4-0.9.8+fabric", "mc26.4-0.9.9+fabric"],
  ["forge", "farmers-delight", "1.20.1", "1.20.1-1.3.3", "1.20.1-1.3.4"],
  ["forge", "sound-physics-remastered", "26.4", "forge-1.5.4+26.4", "forge-1.5.5+26.4.1", "beta"],
  ["neoforge", "create", "1.21.1", "mc1.21.1-6.0.9", "6.0.10+mc1.21.1"],
  ["neoforge", "libipn", "26.3", "neoforge-26.3-6.9.0", "neoforge-26.3-6.10.0"],
  ["paper", "plasmo-voice", "26.4", "paper-2.2.1", "paper-2.2.2"],
  ["paper", "simple-voice-chat", "1.8.8", "bukkit-2.6.27", "bukkit-2.6.28", "beta"],
  ["paper", "worldedit", "1.21.4", "7.4.6-beta-02", "7.4.7-beta-01", "beta"],
];

for (const [loader, slug, game, pin, next, channel = "release"] of pairs) {
  test(`${loader} / ${slug} on ${game}`, async () => {
    const [dep] = await extract([`${slug}:${pin}`], loader.toUpperCase(), game);
    const url = new URL(dep.registryUrls[0]);
    assert.equal(url.pathname, `/v2/project/${slug}/version`);
    assert.deepEqual(JSON.parse(url.searchParams.get("loaders")), [loader]);
    assert.deepEqual(JSON.parse(url.searchParams.get("game_versions")), [game]);

    const rows = [next, pin].map((v) => release(v, channel, [game], [loader]));
    const candidates = await lookup(dep, rows);
    const rules = await applyPackageRules({ ...dep, packageRules: preset.packageRules });
    assert.equal(rules.ignoreUnstable, false);
    const api = versioning(rules.versioning);
    assert.ok(api.isVersion(pin));
    const upgrades = candidates.filter(
      ({ version }) =>
        api.isVersion(version) && api.isCompatible(version, pin) && api.isGreaterThan(version, pin),
    );
    assert.deepEqual(
      upgrades.map((row) => row.version),
      [next],
    );
    assert.equal(
      api.getNewValue({ currentValue: pin, currentVersion: pin, newVersion: next }),
      next,
    );
  });
}

test("a later upload alone does not establish an upgrade", async () => {
  for (const [pin, upload] of [
    ["1.1.8-fabric-mc26.4", "1.0.0-fabric-mc26.4"],
    ["fabric-2.6.28+26.4", "fabric-2.6.28+26.4.1"],
    ["0.13.0-alpha.15+1.21", "0.13.0-alpha.15+1.21.1"],
  ]) {
    const [dep] = await extract([`example:${pin}`]);
    const rules = await applyPackageRules({ ...dep, packageRules: preset.packageRules });
    const api = versioning(rules.versioning);
    assert.ok(api.isVersion(upload));
    assert.equal(api.isGreaterThan(upload, pin), false);
  }
});
