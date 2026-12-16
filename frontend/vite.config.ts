import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Tesseract resolves its language, SIMD variant and WASM relative to the worker.
// Version the directory as a unit and use separate binaries to respect connect-src 'self'.
function localOcrAssets(): Plugin {
  const resolve = createRequire(import.meta.url).resolve;
  const assets = new Map<string, Buffer>();
  const add = (name: string, source: string) => assets.set(name, readFileSync(resolve(source)));
  add("worker.min.js", "tesseract.js/dist/worker.min.js");
  add("deu.traineddata.gz", "@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz");
  for (const core of ["tesseract-core-lstm", "tesseract-core-simd-lstm"]) {
    // The automatic core selector expects ".wasm.js", even for the external WASM loader.
    add(core + ".wasm.js", "tesseract.js-core/" + core + ".js");
    add(core + ".wasm", "tesseract.js-core/" + core + ".wasm");
  }
  const hash = createHash("sha256");
  for (const [name, data] of assets) hash.update(name).update(data);
  const dir = "assets/ocr-" + hash.digest("hex").slice(0, 12);
  return {
    name: "local-ocr-assets",
    config: () => ({ define: { "import.meta.env.OCR_DIR": JSON.stringify(dir) } }),
    generateBundle() {
      for (const [name, source] of assets) this.emitFile({ type: "asset", fileName: dir + "/" + name, source });
    },
    configureServer(server) {
      server.middlewares.use("/" + dir, (req, res, next) => {
        const path = req.url?.slice(1) ?? "";
        const file = assets.get(path);
        if (!file) return next();
        res.setHeader("Content-Type", path.endsWith(".js") ? "text/javascript" : path.endsWith(".wasm") ? "application/wasm" : "application/gzip");
        res.end(file);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localOcrAssets()],
  server: {
    port: 5173,
  },
});
