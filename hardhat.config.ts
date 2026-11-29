import { defineConfig } from "hardhat/config";

export default defineConfig({
  paths: {
    artifacts: "./node_modules/.cache/fund/artifacts",
    cache: "./node_modules/.cache/fund/cache",
  },
  solidity: { version: "0.8.28", settings: { evmVersion: "cancun" } },
});
