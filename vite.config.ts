import { defineConfig, lazyPlugins } from "vite-plus";

const generated = [
  "dist/**",
  "worker-configuration.d.ts",
  "src/react-app/routeTree.gen.ts",
  // Vendored agent skills, updated by the skills CLI.
  ".agents/**",
  ".claude/**",
];

export default defineConfig({
  resolve: { alias: { "@": new URL("./src/react-app", import.meta.url).pathname } },
  // better-auth trusts only BETTER_AUTH_URL's origin (.dev.vars), so dev must not drift to another port.
  server: { port: 5173, strictPort: true },
  plugins:
    lazyPlugins(async () => {
      const { tanstackRouter } = await import("@tanstack/router-plugin/vite");
      const { default: react } = await import("@vitejs/plugin-react");
      const { default: tailwindcss } = await import("@tailwindcss/vite");
      const { cloudflare } = await import("@cloudflare/vite-plugin");
      return [
        // Must come before react() (router-plugin skill).
        tanstackRouter({
          target: "react",
          routesDirectory: "./src/react-app/routes",
          generatedRouteTree: "./src/react-app/routeTree.gen.ts",
          autoCodeSplitting: true,
        }),
        react({ compiler: true }),
        tailwindcss(),
        cloudflare(),
      ];
      // lazyPlugins returns undefined when skipping; its type clashes with exactOptionalPropertyTypes.
    }) ?? [],
  fmt: { ignorePatterns: [...generated, "migrations/meta/**"] },
  lint: {
    ignorePatterns: generated,
    plugins: ["oxc", "typescript", "unicorn", "react", "import"],
    categories: { correctness: "error", suspicious: "error", perf: "error" },
    options: { typeAware: true, typeCheck: true },
    rules: {
      "typescript/no-deprecated": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "typescript/await-thenable": "error",
      "typescript/switch-exhaustiveness-check": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-non-null-assertion": "error",
      "typescript/no-unsafe-type-assertion": "error",
      "typescript/consistent-type-imports": "error",
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "error",
      // shadcn's button exports its variants next to the component.
      "react/only-export-components": ["error", { allowExportNames: ["buttonVariants"] }],
      // The automatic JSX runtime (tsconfig "jsx": "react-jsx") needs no React import.
      "react/react-in-jsx-scope": "off",
      "import/no-unassigned-import": ["error", { allow: ["**/*.css"] }],
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      {
        // File routes export Route; the router plugin splits their components out (autoCodeSplitting).
        files: ["src/react-app/routes/**"],
        rules: { "react/only-export-components": "off" },
      },
    ],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
  },
  test: {
    projects: [
      {
        // Integration tests run inside workerd against a real local D1 (Cloudflare Vitest plugin).
        plugins: [
          import("@cloudflare/vitest-plugin").then(({ cloudflareTest, readD1Migrations }) =>
            cloudflareTest(async () => ({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                bindings: {
                  BETTER_AUTH_URL: "http://localhost",
                  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
                  TEST_MIGRATIONS: await readD1Migrations("./migrations"),
                },
              },
            })),
          ),
        ],
        test: {
          name: "worker",
          include: ["src/worker/**/*.test.ts"],
          setupFiles: ["./src/worker/test/setup.ts"],
        },
      },
    ],
  },
  staged: { "*": "vp check --fix" },
  run: {
    tasks: {
      // tsc -b catches cross-project type errors (SPA importing Worker types) that vp check misses.
      verify: ["vp check", "vp exec tsc -b", "vp test"],
    },
  },
});
