// Copies the PDF.js worker and the data it loads at runtime (character maps,
// standard fonts, colour profiles and the non-WebAssembly image decoders)
// into public/pdfjs/<version>/, so the viewer loads them from CareRoster's own
// origin under the existing Content-Security-Policy. Runs before dev and
// build; the output is generated, not committed.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const { version } = JSON.parse(readFileSync(join(src, "package.json"), "utf8"));
const outRoot = join(root, "public", "pdfjs");
const out = join(outRoot, version);

if (!existsSync(join(out, "pdf.worker.min.mjs"))) {
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(src, "build", "pdf.worker.min.mjs"), join(out, "pdf.worker.min.mjs"));
  for (const dir of ["cmaps", "standard_fonts", "iccs"]) cpSync(join(src, dir), join(out, dir), { recursive: true });
  // Only the JavaScript fallbacks: WebAssembly is switched off (useWasm: false)
  // so the policy doesn't need 'wasm-unsafe-eval'.
  mkdirSync(join(out, "wasm"), { recursive: true });
  for (const f of ["openjpeg_nowasm_fallback.js", "jbig2_nowasm_fallback.js"]) cpSync(join(src, "wasm", f), join(out, "wasm", f));
  console.log(`PDF.js ${version} assets copied to public/pdfjs/${version}`);
}
