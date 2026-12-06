/**
 * Thin CLI wrapper for the Clearpath engine demo (E7).
 *
 * Performs only argument parsing, file reading and stdout/stderr output; all
 * validation, simulation and formatting live in the pure `renderReport()`.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";
import { renderReport, validateFixture, type ReportOptions } from "./report.js";

const USAGE = "Usage: pnpm demo <fixture.json> [--all] [--math] [--math-depth <n>]";

interface CliArgs {
  fixturePath: string;
  options: ReportOptions;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let fixturePath: string | undefined;
  const options: ReportOptions = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (arg === "--all") {
      options.all = true;
      continue;
    }
    if (arg === "--math") {
      options.math = true;
      continue;
    }
    if (arg === "--math-depth") {
      const next = argv[++i];
      if (next === undefined || !/^\d+$/.test(next)) {
        throw new Error(`--math-depth requires a non-negative integer\n${USAGE}`);
      }
      options.mathMaxDepth = Number(next);
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown flag "${arg}"\n${USAGE}`);
    }
    if (fixturePath !== undefined) {
      throw new Error(`Unexpected extra argument "${arg}"\n${USAGE}`);
    }
    fixturePath = arg;
  }

  if (fixturePath === undefined) {
    throw new Error(`Missing fixture file path\n${USAGE}`);
  }
  return { fixturePath, options };
}

function resolveFixturePath(rawPath: string): string {
  const fromCwd = resolve(process.cwd(), rawPath);
  if (existsSync(fromCwd)) return fromCwd;
  const initCwd = process.env.INIT_CWD;
  if (initCwd && !isAbsolute(rawPath)) {
    const fromInit = resolve(initCwd, rawPath);
    if (existsSync(fromInit)) return fromInit;
  }
  return fromCwd;
}

function main(): void {
  try {
    const { fixturePath, options } = parseArgs(process.argv.slice(2));
    const resolved = resolveFixturePath(fixturePath);
    if (!existsSync(resolved)) {
      throw new Error(`Fixture file not found: ${fixturePath}`);
    }
    if (statSync(resolved).isDirectory()) {
      throw new Error(`Fixture path is a directory, expected a JSON file: ${fixturePath}`);
    }

    const text = readFileSync(resolved, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid JSON in ${fixturePath}: ${msg}`);
    }

    const fixture = validateFixture(parsed);
    const report = renderReport(fixture, options);
    process.stdout.write(`${report}\n`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${msg}\n`);
    process.exit(1);
  }
}

main();
