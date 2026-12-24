import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, any>;

test("manifest is valid Chrome Manifest V3 with WTJSE identity", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "WTJSE");
  assert.equal(manifest.short_name, "WTJSE");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(typeof manifest.description, "string");
  assert.ok(manifest.description.length > 10);
  assert.equal(manifest.minimum_chrome_version, "116");
  assert.equal(manifest.background?.type, "module");
  assert.equal(manifest.background?.service_worker, "background/service-worker.js");
  assert.equal(manifest.action?.default_popup, "popup/popup.html");
  assert.equal(manifest.side_panel?.default_path, "sidepanel/sidepanel.html");
});

test("required permissions are exact and website plus local bridge host access is optional", () => {
  assert.deepEqual(manifest.permissions, [
    "tabs",
    "storage",
    "sidePanel",
    "scripting",
    "activeTab",
  ]);
  assert.equal("host_permissions" in manifest, false);
  assert.deepEqual(manifest.optional_host_permissions, [
    "http://127.0.0.1/*",
    "http://localhost/*",
    "http://*/*",
    "https://*/*",
  ]);
  assert.equal(manifest.optional_permissions, undefined);
  assert.equal(new Set(manifest.permissions).size, manifest.permissions.length);
});

test("incognito stays disabled and no content script is declared or web resources exposed", () => {
  assert.equal(manifest.incognito, "not_allowed");
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.equal(manifest.externally_connectable, undefined);
  assert.equal(manifest.options_page, undefined);
  assert.equal(manifest.chrome_url_overrides, undefined);
  assert.equal(
    manifest.content_security_policy?.extension_pages,
    "script-src 'self'; object-src 'self'",
  );
});

test("manifest icons are declared at all required sizes", () => {
  assert.deepEqual(Object.keys(manifest.icons).sort(), ["128", "16", "32", "48"]);
  assert.deepEqual(Object.keys(manifest.action.default_icon).sort(), ["16", "32"]);
  for (const size of ["16", "32", "48", "128"]) {
    assert.equal(manifest.icons[size], `assets/icons/icon${size}.png`);
  }
});

test("dist manifest matches the source manifest and every referenced file exists", () => {
  const dist = join(root, "dist");
  const distManifestPath = join(dist, "manifest.json");
  assert.ok(existsSync(distManifestPath), "dist/manifest.json must exist; run bun run build");
  assert.deepEqual(
    JSON.parse(readFileSync(distManifestPath, "utf8")),
    manifest,
  );
  const referenced = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.side_panel.default_path,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ];
  for (const path of referenced) {
    assert.ok(existsSync(join(dist, path as string)), `missing dist/${path}`);
  }
});
