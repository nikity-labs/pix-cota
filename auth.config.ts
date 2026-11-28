// Read only by the better-auth schema generator; the Worker builds its instance in src/worker/auth.ts.
import { betterAuth } from "better-auth";
import { authOptions } from "./src/worker/auth";

export const auth = betterAuth(authOptions);
