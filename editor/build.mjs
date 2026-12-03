import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.resolve(process.argv[2] || path.join(root, "../ui/vendor"));
const result = await build({
  absWorkingDir: root,
  entryPoints: ["library.mjs"],
  bundle: true,
  minify: true,
  format: "iife",
  globalName: "NexoTiptap",
  target: "chrome130",
  outfile: path.join(output, "tiptap.js"),
  metafile: true,
  legalComments: "inline",
});
const notices = new Map();
for (const file of Object.keys(result.metafile.inputs).filter((f) =>
  f.includes("node_modules/"),
)) {
  let folder = path.dirname(path.resolve(root, file));
  while (!fs.existsSync(path.join(folder, "package.json")))
    folder = path.dirname(folder);
  let pkg = JSON.parse(
    fs.readFileSync(path.join(folder, "package.json"), "utf8"),
  );
  while (!pkg.name) {
    folder = path.dirname(folder);
    if (fs.existsSync(path.join(folder, "package.json")))
      pkg = JSON.parse(
        fs.readFileSync(path.join(folder, "package.json"), "utf8"),
      );
  }
  if (notices.has(pkg.name)) continue;
  const license = fs
    .readdirSync(folder)
    .find((f) => /^licen[cs]e(?:\..*)?$/i.test(f));
  if (!license) throw Error("Licença ausente em " + pkg.name);
  notices.set(
    pkg.name,
    pkg.name +
      " " +
      pkg.version +
      "\n" +
      fs.readFileSync(path.join(folder, license), "utf8"),
  );
}
fs.writeFileSync(
  path.join(output, "tiptap.LICENSE"),
  [...notices.keys()]
    .sort()
    .map((k) => notices.get(k))
    .join("\n\n"),
);
