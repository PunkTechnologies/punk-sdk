import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const packageDir = path.resolve(import.meta.dir, "..");
const generatedDir = await mkdtemp(path.join(os.tmpdir(), "punk-sdk-dist-"));
const entries = ["index", "openai", "anthropic", "vercel", "langchain", "openrouter"];

function run(command: string[]): void {
  const result = Bun.spawnSync(command, { cwd: packageDir, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${command.join(" ")} failed with ${result.exitCode}`);
}

async function filesUnder(root: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) found.push(...await filesUnder(root, relative));
    else found.push(relative);
  }
  return found.sort();
}

try {
  run(["bun", "build", ...entries.map((entry) => `src/${entry}.ts`), "--outdir", generatedDir, "--target", "node", "--format", "esm"]);
  run(["bunx", "tsc", "-p", "tsconfig.build.json", "--outDir", generatedDir]);
  const generatedFiles = await filesUnder(generatedDir);
  const mismatches: string[] = [];
  for (const relative of generatedFiles) {
    const [expected, actual] = await Promise.all([
      readFile(path.join(generatedDir, relative)),
      readFile(path.join(packageDir, "dist", relative)).catch(() => null),
    ]);
    if (actual === null || !expected.equals(actual)) mismatches.push(relative);
  }
  if (mismatches.length > 0) {
    throw new Error(`SDK dist is stale or incomplete: ${mismatches.join(", ")}. Run bun run build.`);
  }
  console.log(`SDK dist matches a clean build (${generatedFiles.length} files)`);
} finally {
  await rm(generatedDir, { recursive: true, force: true });
}
