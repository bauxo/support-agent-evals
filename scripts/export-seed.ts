/** Writes the seed DB as JSON for the Python grader tests: npm run export-seed */
import fs from "node:fs";
import { createSeedDb } from "../lib/store/seed";

fs.writeFileSync("evals/tests/fixtures/seed_db.json", JSON.stringify(createSeedDb(), null, 2) + "\n");
console.log("wrote evals/tests/fixtures/seed_db.json");
