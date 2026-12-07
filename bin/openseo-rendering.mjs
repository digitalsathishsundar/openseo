#!/usr/bin/env node
import * as mod from "../src/commands/rendering.mjs";

try {
  await mod.run(process.argv.slice(2));
} catch (err) {
  if (typeof mod.onError === "function") mod.onError(err);
  else console.error("rendering failed:", err.message);
  process.exit(1);
}
