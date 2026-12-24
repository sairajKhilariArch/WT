// Lightweight WTJSE build: Bun transpiles/bundles TypeScript, static files are copied.
// No framework and no runtime dependencies are required.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = new Set(process.argv.slice(2));
const production = args.has("--production") || !args.has("--dev");
const dist = join(root, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const entries = [
  {
    entry: join(root, "src/background/service-worker.ts"),
    outdir: join(dist, "background"),
  },
  {
    entry: join(root, "src/content/content-script.ts"),
    outdir: join(dist, "content"),
    format: "iife",
  },
  {
    entry: join(root, "src/popup/popup.ts"),
    outdir: join(dist, "popup"),
  },
  {
    entry: join(root, "src/sidepanel/sidepanel.ts"),
    outdir: join(dist, "sidepanel"),
  },
];

for (const item of entries) {
  const result = await Bun.build({
    entrypoints: [item.entry],
    outdir: item.outdir,
    target: "browser",
    format: item.format ?? "esm",
    minify: production,
    sourcemap: production ? "none" : "linked",
  });
  if (!result.success) {
    for (const log of result.logs) {
      console.error(log);
    }
    console.error(`Build failed for ${relative(root, item.entry)}`);
    process.exit(1);
  }
}

function copy(sourceRelative, targetRelative) {
  const source = join(root, sourceRelative);
  const target = join(dist, targetRelative);
  if (!existsSync(source)) {
    throw new Error(`Missing build input: ${sourceRelative}`);
  }
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
}

copy("manifest.json", "manifest.json");
copy("assets/icons/icon16.png", "assets/icons/icon16.png");
copy("assets/icons/icon32.png", "assets/icons/icon32.png");
copy("assets/icons/icon48.png", "assets/icons/icon48.png");
copy("assets/icons/icon128.png", "assets/icons/icon128.png");

copy("src/shared/theme.css", "shared/theme.css");
copy("src/shared/components.css", "shared/components.css");
copy("src/popup/popup.html", "popup/popup.html");
copy("src/popup/popup.css", "popup/popup.css");
copy("src/sidepanel/sidepanel.html", "sidepanel/sidepanel.html");
copy("src/sidepanel/sidepanel.css", "sidepanel/sidepanel.css");

const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const referenced = new Set([
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.side_panel?.default_path,
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
]);
for (const path of referenced) {
  if (typeof path !== "string" || path.length === 0) {
    throw new Error("Manifest references an empty path.");
  }
  if (!existsSync(join(dist, path))) {
    throw new Error(`Manifest-referenced file is missing from dist: ${path}`);
  }
}

for (const required of [
  "background/service-worker.js",
  "popup/popup.js",
  "popup/popup.html",
  "sidepanel/sidepanel.js",
  "sidepanel/sidepanel.html",
  "shared/theme.css",
  "shared/components.css",
]) {
  if (!existsSync(join(dist, required))) {
    throw new Error(`Expected build output is missing: ${required}`);
  }
}

const bytes = statSync(join(dist, "background/service-worker.js")).size;
console.log(
  `WTJSE build complete (${production ? "production" : "development"}): dist/ ` +
    `(service worker ${bytes} bytes, icons, popup, side panel)`,
);
