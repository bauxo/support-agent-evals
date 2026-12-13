import fs from "node:fs";
import { expect, it } from "vitest";
import { createSeedDb } from "@/lib/store/seed";

it("the Python grader fixture matches the TypeScript seed (run npm run export-seed if this fails)", () => {
  const fixture = JSON.parse(fs.readFileSync("evals/tests/fixtures/seed_db.json", "utf8"));
  expect(fixture).toEqual(createSeedDb());
});
