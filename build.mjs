import { copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { argv, exit } from "node:process";
import { fileURLToPath } from "node:url";
import dts from "unplugin-dts-bundle-generator/vite";
import { build, normalizePath } from "vite";
import pkg from "./package.json" with { type: "json" };

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = resolve(__dirname, "src");

/**
 * Resolves bare imports like "scene/Node" against src/, mirroring the
 * tsconfig "baseUrl": "./src" setting that esbuild used to pick up.
 */
const baseUrlPlugin = {
	name: "frak-base-url",
	enforce: "pre",
	resolveId(source) {
		if (source.startsWith(".") || source.startsWith("/") || source.includes(":") || source.includes("?")) {
			return null;
		}

		// Like TypeScript, let "foo.js" refer to "foo.ts"
		const base = source.replace(/\.[jt]s$/, "");

		for (const ext of [".ts", ".js", "/index.ts"]) {
			const candidate = resolve(SRC_DIR, base + ext);
			if (existsSync(candidate)) {
				// Normalize so IDs match Vite's own resolution (forward slashes on
				// Windows), otherwise modules imported both ways get bundled twice
				return normalizePath(candidate);
			}
		}

		return null;
	},
};

const module = argv.includes("--module");

async function buildVariant(v) {
	const minify = v === "min";
	const moduleString = minify ? "" : ".debug";
	const fileName = `frak${module ? moduleString : `-${pkg.version}.${v}`}.js`;
	const OUTPUT_PATH = `builds/${fileName}`;
	const plugins = [baseUrlPlugin];

	if (module && minify) { // Output types only once
		const dtsName = fileName.replace(/\.js$/, ".d.ts");

		console.log(`Generating type definitions for builds/${dtsName}`);

		plugins.push(dts({
			fileName: dtsName,
			output: {
				exportReferencedTypes: false,
				noBanner: true,
			},
		}));
	}

	await build({
		configFile: false,
		logLevel: "warn",
		publicDir: false,
		plugins,
		build: {
			outDir: "builds",
			emptyOutDir: false,
			minify,
			sourcemap: false,
			target: "esnext",
			lib: {
				entry: resolve(__dirname, module ? "src/entry.ts" : "src/entry.legacy.ts"),
				formats: [module ? "es" : "iife"],

				// IIFE needs a global name; the legacy entry registers the classes as globals
				// (FRAK, etc.) so this one is just a namespace for the exports
				name: "FrakExports",
				fileName: () => fileName,
			},
			rolldownOptions: {
				// dts generation is slow by nature; skip the timing warning
				checks: { pluginTimings: false },
				output: {
					// IIFE exposes named exports + default on FrakExports
					exports: "named",

					// Keep everything in one file, like the esbuild build did
					codeSplitting: false,
				},
			},
		},
	});

	console.log(`Build written to ${OUTPUT_PATH}`);

	if (!module) {
		const latest = OUTPUT_PATH.replace(`-${pkg.version}`, "-latest");

		await copyFile(OUTPUT_PATH, latest);
		console.log(`Latest build written to ${latest}`);
	}
}

try {
	for (const v of ["debug", "min"]) {
		await buildVariant(v);
	}
} catch (e) {
	console.error(e);
	exit(1);
}
