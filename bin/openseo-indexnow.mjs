#!/usr/bin/env node
import * as mod from "../src/commands/indexnow.mjs";

try {
  await mod.run(process.argv.slice(2));
} catch (err) {
  if (typeof mod.onError === "function") mod.onError(err);
  else console.error("indexnow failed:", err.message);
  process.exit(1);
}
