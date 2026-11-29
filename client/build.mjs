// Builds the standalone client bundle into ../public/.
//
//   node client/build.mjs          (from the project root)
//
// Steps:
//   1. Type-check the client (tsc --noEmit). A type error fails the build.
//   2. Tailwind CLI compiles client/src/theme.css (Tailwind v4 +
//      tailwindcss-safe-area) to a temp file.
//   3. The vendored SDK container styles (client/src/sdk-styles.css) are
//      appended after the Tailwind output.
//   4. esbuild bundles client/src/main.tsx (React, automatic JSX runtime)
//      with CSS imports stubbed out (CSS is handled in steps 2-3).
//   5. The hashed CSS/JS are written to public/assets/ (old hashed assets
//      removed first) and public/index.html is generated from
//      client/index.template.html with the new filenames.
//
// The admin panel is reachable ONLY at the /admin URL path (see App.tsx);
// the build does not need any special handling for it — server.js serves
// the same app shell for /admin via its SPA fallback.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const clientDir = join(root, "client");
const publicDir = join(root, "public");
const assetsDir = join(publicDir, "assets");

function run(cmd, args, opts = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(cmd, args, { cwd: root, ...opts }, (err, stdout, stderr) => {
      if (err) {
        rejectPromise(
          new Error(`\`${cmd} ${args.join(" ")}\` failed:\n${stderr || stdout}`),
        );
      } else {
        resolvePromise(stdout);
      }
    });
  });
}

function hashName(base, ext, content) {
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 8);
  return `${base}-${hash}${ext}`;
}

async function main() {
  // 1. Type-check.
  console.log("type-checking client…");
  await run(join(root, "node_modules", ".bin", "tsc"), [
    "--noEmit",
    "-p",
    join(clientDir, "tsconfig.json"),
  ]);

  // 2. Tailwind CSS.
  console.log("compiling tailwind css…");
  const tmpCss = join(clientDir, ".tmp-theme.css");
  await run(join(root, "node_modules", ".bin", "tailwindcss"), [
    "-i",
    join(clientDir, "src", "theme.css"),
    "-o",
    tmpCss,
    "--minify",
  ]);
  const tailwindCss = readFileSync(tmpCss, "utf8");
  rmSync(tmpCss);

  // 3. Append the vendored SDK container styles.
  const sdkCss = readFileSync(join(clientDir, "src", "sdk-styles.css"), "utf8");
  const finalCss = `${tailwindCss}\n${sdkCss}`;
  const cssName = hashName("index", ".css", finalCss);

  // 4. esbuild the JS (CSS imports are stubbed — CSS is built above).
  console.log("bundling client js…");
  const result = await esbuild.build({
    entryPoints: [join(clientDir, "src", "main.tsx")],
    bundle: true,
    minify: true,
    sourcemap: false,
    target: "es2022",
    jsx: "automatic",
    charset: "utf8", // keep Bengali strings readable in the bundle
    format: "esm",
    platform: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".css": "empty" },
    outdir: join(clientDir, ".tmp-js"),
    entryNames: "[name]-[hash]",
    metafile: true,
  });
  const jsOutputs = Object.keys(result.metafile.outputs).filter((f) =>
    f.endsWith(".js"),
  );
  if (jsOutputs.length !== 1) {
    throw new Error(`expected exactly 1 js output, got ${jsOutputs.join(", ")}`);
  }
  const jsTmpPath = jsOutputs[0];
  const jsContent = readFileSync(jsTmpPath);
  const jsName = hashName("index", ".js", jsContent);
  rmSync(join(clientDir, ".tmp-js"), { recursive: true, force: true });

  // 5. Write public/ assets + index.html.
  mkdirSync(assetsDir, { recursive: true });
  for (const f of readdirSync(assetsDir)) {
    // Remove stale hashed bundles from earlier builds (hashes may contain
    // non-hex characters, e.g. the v4 bundle's "6x0f2a79").
    if (/^index-[0-9a-z]+\.(js|css)$/.test(f)) rmSync(join(assetsDir, f));
  }
  writeFileSync(join(assetsDir, cssName), finalCss);
  writeFileSync(join(assetsDir, jsName), jsContent);

  let html = readFileSync(join(clientDir, "index.template.html"), "utf8");
  html = html.replace(
    /^ *<script src="\.\/src\/main\.tsx" type="module"><\/script>\n?/m,
    "",
  );
  if (html.includes("main.tsx")) {
    throw new Error("index.template.html still references src/main.tsx");
  }
  const tags = `    <link rel="stylesheet" crossorigin href="./assets/${cssName}">\n    <script type="module" crossorigin src="./assets/${jsName}"></script>\n`;
  html = html.replace("</head>", `${tags}</head>`);
  writeFileSync(join(publicDir, "index.html"), html);

  console.log(`built public/assets/${jsName}`);
  console.log(`built public/assets/${cssName}`);
  console.log("built public/index.html");
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
