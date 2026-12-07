#!/usr/bin/env node
/**
 * Rebuilds the website's copies from the figure sources: `node build-embed.mjs [skill folder]`, run in hairline/.
 *   ../assets/vendor/hairline-kernel.js   the skill's kernel.js, byte for byte
 *   ../assets/js/hairline-figures.js      the three figures, each unchanged inside a function of its own
 *                                         (their top-level names, `mount` and what they take from HL, would collide in one classic script)
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const skill = process.argv[2] ?? join(homedir(), ".claude/skills/hairline-create");
const NAMES = ["parzelle", "geschosse", "quartier"];

mkdirSync("../assets/vendor", { recursive: true });
mkdirSync("../assets/js", { recursive: true });
copyFileSync(join(skill, "kernel.js"), "../assets/vendor/hairline-kernel.js");
const out = "/* Built by hairline/build-embed.mjs from hairline/{" + NAMES.join(",") + "}.js. Edit the sources, not this file. */\n" +
  NAMES.map((n) => `\n/* ---- ${n} ---- */\n(() => {\n${readFileSync(n + ".js", "utf8").trimEnd()}\n})();\n`).join("");
writeFileSync("../assets/js/hairline-figures.js", out);
console.log("wrote ../assets/vendor/hairline-kernel.js and ../assets/js/hairline-figures.js");
