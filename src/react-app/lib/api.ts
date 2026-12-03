import { hc, parseResponse } from "hono/client";
import { z } from "zod";
import type { AppType } from "../../worker";

// Types come from the Worker's routes; read every call with parse() below, in a queryFn or mutationFn.
export const api = hc<AppType>("/").api;

// Hono's DetailedError keeps the response body in detail.data; ours is { error } (see app.onError).
const workerError = z.object({ detail: z.object({ data: z.object({ error: z.string() }) }) });

// Keep the Worker's Portuguese messages and use plain language when no message came back.
export const parse: typeof parseResponse = (res) =>
  parseResponse(res).catch((e: unknown): never => {
    const parsed = workerError.safeParse(e);
    throw new Error(
      parsed.success
        ? parsed.data.detail.data.error
        : "Não foi possível concluir. Tente novamente.",
      { cause: e },
    );
  });
