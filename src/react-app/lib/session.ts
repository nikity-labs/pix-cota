import { passkeyClient } from "@better-auth/passkey/client";
import { queryOptions } from "@tanstack/react-query";
import { anonymousClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({ plugins: [anonymousClient(), passkeyClient()] });

// The session lives in the query cache; invalidate this key after signing in or out.
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  // Infinity, not "static": query-core ignores invalidation of a "static" query (query.js isStaleByTime).
  staleTime: Infinity,
  queryFn: async () => {
    const { data, error } = await authClient.getSession();
    if (error) throw new Error(error.message ?? "Falha ao verificar a sessão.");
    return data;
  },
});
