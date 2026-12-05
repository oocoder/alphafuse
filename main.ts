/** AlphaFuse demo entrypoint — Hono app on the process-wide demo session. */

import { DemoState } from "./src/http/state.ts";
import { createApp } from "./src/http/app.ts";
import { configFromEnv } from "./src/config.ts";

const state = await DemoState.load(configFromEnv(Deno.env.toObject()));
const app = createApp(state);

const port = Number(Deno.env.get("PORT") ?? 8787);
Deno.serve({ port }, app.fetch);
console.log(`AlphaFuse guardian demo listening on http://localhost:${port}`);
