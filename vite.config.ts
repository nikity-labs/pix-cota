import { defineConfig, lazyPlugins } from "vite-plus";

const generated = [
  "dist/**",
  "worker-configuration.d.ts",
  "src/react-app/routeTree.gen.ts",
  "src/worker/db/auth-schema.ts", // `vp run db:generate`
  // Vendored agent skills, updated by the skills CLI.
  ".agents/**",
  ".claude/**",
];

export default defineConfig({
  resolve: { alias: { "@": new URL("./src/react-app", import.meta.url).pathname } },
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
  fmt: {
    endOfLine: process.platform === "win32" ? "crlf" : "lf",
    // On Windows Git may check out the CLAUDE.md symlink as a plain-text path.
    ignorePatterns: [...generated, "migrations/meta/**", "CLAUDE.md"],
  },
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
        // Playwright fixtures must destructure their first argument and name the callback `use`.
        files: ["e2e/**"],
        rules: { "no-empty-pattern": "off", "react/rules-of-hooks": "off" },
      },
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
                  BETTER_AUTH_SECRET: "test-Zk3Qp9sLx2Vb7Nw4Rt8Yc1Hd6Gm5Jf0A",
                  PIMLICO_API_KEY: "test-pimlico",
                  ISSUER_PRIVATE_KEY: "",
                  FUND_SHARE_ADDRESS: "",
                  WALLET_KEY_SECRET: "dGVzdC13YWxsZXQta2V5LTMyLWJ5dGVzLWxvbmchISE=",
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
          // With the module cache on, a worker started after others finish gets every warm module
          // in one WebSocket message; past 1 MB workerd drops it (1009) and the test file crashes.
          fsModuleCache: false,
          // semver (via @zerodev/sdk) is CommonJS; unbundled, its exports break in workerd. Docs:
          // https://developers.cloudflare.com/workers/testing/vitest-integration/known-issues/#module-resolution
          deps: { optimizer: { ssr: { enabled: true, include: ["@zerodev/sdk > semver"] } } },
        },
      },
    ],
  },
  staged: { "*": "vp check --fix" },
  run: {
    tasks: {
      // After changing the schema or auth plugins: regenerate auth tables, then a migration.
      "db:generate": {
        command: [
          "vp exec auth generate --config auth.config.ts --adapter drizzle --dialect sqlite --output src/worker/db/auth-schema.ts -y",
          "vp exec drizzle-kit generate",
        ],
        cache: false,
      },
      // tsc -b catches cross-project type errors (SPA importing Worker types) that vp check misses.
      // Workers Builds runs this on every push to main (deploy command: `pnpm exec vp run deploy`).
      deploy: {
        command: [
          "vp build",
          "vp exec wrangler d1 migrations apply DB --remote",
          "vp exec wrangler deploy",
        ],
        cache: false,
      },
      // Browser journey against the production build.
      e2e: { command: ["vp build", "vp exec playwright test"], cache: false },
      verify: [
        "vp exec wrangler types --check",
        "vp check",
        "vp exec tsc -b",
        "vp test",
        "vp exec hardhat test solidity",
      ],
    },
  },
});
