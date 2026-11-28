import { hc } from "hono/client";
import type { AppType } from "../../worker";

// Types come from the Worker's routes; use with parseResponse() from "hono/client" in a queryFn.
export const api = hc<AppType>("/").api;
