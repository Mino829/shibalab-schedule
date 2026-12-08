import { spawnSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";

const [target, flag, ...extra] = process.argv.slice(2);
if ((target !== "staging" && target !== "production") || (flag && flag !== "--strict") || extra.length) {
  console.error("Usage: pnpm release:check <staging|production> [--strict]");
  process.exit(1);
}

const output = resolve("build", target);
const configFile = resolve(output, "server/wrangler.json");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
delete env.CLOUDFLARE_ENV;
delete env.WRANGLER_ENV;

function run(file, args, commandEnv = env) {
  const result = spawnSync(process.execPath, [resolve(file), ...args], { env: commandEnv, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("node_modules/@react-router/dev/bin.cjs", ["build"], { ...env, CLOUDFLARE_ENV: target });
// Vite may emit local preview variables alongside its Worker bundle. Release output uses hosted secrets.
await rm(resolve(output, "server/.dev.vars"), { force: true });
const config = JSON.parse(await readFile(configFile, "utf8"));
const name = target === "production" ? "shibalab-schedule" : "shibalab-schedule-staging";
const staging = target === "staging";
const db = config.d1_databases?.filter(binding => binding.binding === "DB") ?? [];
if (config.name !== name || config.vars?.APP_ENV !== target || config.workers_dev !== staging || config.preview_urls !== false
  || (staging && config.vars.APP_ORIGIN !== "https://shibalab-schedule-staging.sk42.workers.dev")
  || config.observability?.logs?.invocation_logs !== false || config.observability?.traces?.enabled !== false
  || db.length !== 1 || db[0].database_name !== `shibalab-schedule-${target}`
  || config.triggers?.crons?.length !== 1 || !config.secrets?.required?.includes("GOOGLE_CLIENT_SECRET")) {
  throw new Error(`Generated Worker configuration does not match the ${target} release settings.`);
}

const databaseId = db[0].database_id;
const missing = [];
if (typeof databaseId !== "string" || !databaseId.trim() || databaseId === "00000000-0000-4000-8000-000000000001") {
  missing.push(`set the ${target} DB binding's database_id`);
}
const routes = [config.route, ...(config.routes ?? [])];
if (!staging && !routes.some(route => (typeof route === "string" ? route : route?.pattern)?.trim())) {
  missing.push("configure a production custom domain or public Worker route");
}
if (missing.length) {
  const message = `${target} is not ready for release. Update wrangler.jsonc to ${missing.join(" and ")}.`;
  if (staging || flag === "--strict") throw new Error(message);
  console.warn(`${message} Continuing the CI dry run. Require release settings with --strict.`);
}

run("node_modules/wrangler/bin/wrangler.js", ["deploy", "--dry-run", "--config", configFile, "--outdir", resolve(output, "dry-run")]);
