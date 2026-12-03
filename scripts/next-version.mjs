// Prints the next CareRoster version: patch counts 1–9, then the minor
// version goes up and patch resets to 0 (1.0.9 -> 1.1.0 -> 1.1.1 ... 1.1.9 -> 1.2.0).
// Usage: npm run version:next            (prints the next version)
//        npm run version:next -- --write (also updates package.json)
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../package.json", import.meta.url);
const pkg = JSON.parse(readFileSync(file, "utf8"));
const [major, minor, patch] = pkg.version.split(".").map(Number);
const next = patch >= 9 ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
if (process.argv.includes("--write")) {
  pkg.version = next;
  writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
}
console.log(next);
