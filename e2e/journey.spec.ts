import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";

test("judge journey: demo login, guarded wallet, create an order", async ({ page }) => {
  await page.goto("/carteira");
  await expect(page).toHaveURL("/");

  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await expect(page).toHaveURL("/carteira");
  await expect(page.getByText("Nenhum pedido ainda.")).toBeVisible();
  // A judge gets a wallet without a passkey: signed by our server, one per demo login.
  await expect(page.getByText("Assinada pelo servidor (demonstração).")).toBeVisible();
  const address = page.getByLabel("Endereço da carteira");
  await expect(address).toHaveText(/^0x[0-9a-fA-F]{40}$/);
  const firstAddress = await address.textContent();

  await page.getByRole("button", { name: "Criar pedido de R$ 100,00" }).click();
  await expect(page.getByRole("list", { name: "Pedidos" })).toContainText("R$ 100,00");

  await page.getByRole("button", { name: "Sair" }).click();
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await expect(page.getByText("Nenhum pedido ainda.")).toBeVisible();
  await expect(address).toHaveText(/^0x[0-9a-fA-F]{40}$/);
  expect(await address.textContent()).not.toBe(firstAddress);
});

test("a browser navigation to /api reaches the Worker, not the SPA", async ({ page }) => {
  const res = await page.goto("/api/nope");
  expect(res?.status()).toBe(404);
  expect(await res?.json()).toEqual({ error: "Rota não encontrada." });
});

test("the production build is compiled by the React Compiler", () => {
  const dir = "./dist/client/assets";
  const chunk = readdirSync(dir).find((f) => f.startsWith("carteira-") && f.endsWith(".js"));
  expect(chunk).toBeDefined();
  // Compiled components cache with this sentinel; without the compiler only React's own chunk has it.
  expect(readFileSync(`${dir}/${chunk}`, "utf8")).toContain("react.memo_cache_sentinel");
});

test("a failing wallet breaks only its card, not creating an order", async ({ page }) => {
  await page.route("**/api/wallet", (route) =>
    route.fulfill({ status: 500, json: { error: "Erro inesperado. Tente novamente." } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();

  await page.getByRole("button", { name: "Criar pedido de R$ 100,00" }).click();
  await expect(page.getByRole("list", { name: "Pedidos" })).toContainText("R$ 100,00");
  // useQuery retries three times before it reports the error.
  await expect(page.getByRole("alert")).toHaveText("Erro inesperado. Tente novamente.", {
    timeout: 15_000,
  });
});
