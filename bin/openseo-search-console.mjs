#!/usr/bin/env node
import * as mod from "../src/commands/search-console.mjs";

try {
  await mod.run(process.argv.slice(2));
} catch (err) {
  if (typeof mod.onError === "function") mod.onError(err);
  else console.error("search-console failed:", err.message);
  process.exit(1);
}
