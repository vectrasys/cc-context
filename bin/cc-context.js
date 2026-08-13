#!/usr/bin/env node

import { run } from "../src/cli.js";

run().catch((error) => {
  console.error(`\ncc-context: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
