import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { expect, test } from "./fixtures";

test("judge journey: demo login, fractional quote, Pix and persistent receipt", async ({
  page,
  server,
}) => {
  await page.goto("/carteira");
  await expect(page).toHaveURL("/");

  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await expect(page).toHaveURL("/carteira");
  await expect(page.getByText("Nenhum pedido ainda.")).toBeVisible();
  const investment = page.getByLabel("Quanto você quer investir?");
  const review = page.getByRole("button", { name: "Revisar compra" });
  await expect(investment).toHaveAttribute("inputmode", "numeric");
  await expect(investment).toHaveAttribute("placeholder", /^R\$\s0,00$/);
  await investment.pressSequentially("1");
  await expect(investment).toHaveValue(/^R\$\s0,01$/);
  await investment.pressSequentially("00");
  await expect(investment).toHaveValue(/^R\$\s1,00$/);
  await investment.press("Backspace");
  await expect(investment).toHaveValue(/^R\$\s0,10$/);
  /* oxlint-disable eslint/no-await-in-loop -- The same browser form is used sequentially. */
  for (const value of ["", "1000001"]) {
    await investment.fill(value);
    await review.click();
    await expect(investment).toHaveAttribute("aria-invalid", "true");
  }
  for (const [value, shares] of [
    ["1", "0,0001 cota"],
    ["10000", "1 cota"],
    ["15000", "1,5 cotas"],
  ] as const) {
    await investment.fill(value);
    await review.click();
    await expect(page.getByText(shares, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Alterar valor" }).click();
  }
  /* oxlint-enable eslint/no-await-in-loop */
  await investment.fill("2500");
  await review.click();
  await expect(page.getByText("0,25 cota", { exact: true })).toBeVisible();
  await expect(page.getByText("25% de uma cota")).toBeVisible();
  await page.getByRole("button", { name: "Prosseguir para o Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Aguardando pagamento");
  const orderId = z.uuid().parse(new URL(page.url()).searchParams.get("order"));
  const publicReceipt = `/recibo/${orderId}`;
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Aguardando pagamento");
  await page.getByRole("button", { name: "Simular pagamento Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Pix confirmado");
  await expect(page.getByText(/Estamos emitindo suas cotas/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Simular pagamento Pix" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Pix confirmado");
  await expect(page.getByText("0,25 cota no pedido")).toBeVisible();
  await page.getByRole("link", { name: "Voltar ao Fundo Exemplo" }).click();
  await page.getByRole("link", { name: /R\$\s25,00 · Pix confirmado/ }).click();
  await expect(page.getByText(/Estamos emitindo suas cotas/)).toBeVisible();
  const hash = `0x${"ab".repeat(32)}`;
  const { DB } = await server
    .getWorker<{
      DB: {
        prepare(sql: string): {
          bind(hash: string, time: number, order: string): { run(): Promise<unknown> };
        };
      };
    }>()
    .getEnv();
  // The Worker suite covers reconciliation with the chain. Exercise the receipt UI against D1.
  await DB.prepare("UPDATE orders SET share_tx_hash = ?, issued_at = ? WHERE id = ?")
    .bind(hash, Date.now(), orderId)
    .run();
  await expect(page.getByRole("status")).toHaveText("Aplicação concluída");
  await expect(page.getByRole("heading", { name: "Comprovante da aplicação" })).toBeVisible();
  await expect(page.getByText(/R\$\s25,00 pagos/)).toBeVisible();
  await expect(page.getByText("0,25 cota recebida")).toBeVisible();
  await expect(page.getByText("Tempo total desde o login")).toHaveCount(0);
  const explorer = page.getByRole("link", { name: "Conferir no BaseScan" });
  await expect(explorer).toHaveAttribute("href", `https://sepolia.basescan.org/tx/${hash}`);
  await expect(explorer).toHaveAttribute("target", "_blank");

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL("/");
  const receiptPage = await page.goto(publicReceipt);
  expect(receiptPage?.headers()["x-robots-tag"]).toBe("noindex");
  await expect(page.getByText(/R\$\s25,00 pagos/)).toBeVisible();
  await expect(page.getByText("0,25 cota recebida")).toBeVisible();
  await expect(page.getByText("Tempo total desde o login")).toBeHidden();
  await page.getByText("Tempos da demonstração", { exact: true }).click();
  await expect(page.getByText("Tempo total desde o login")).toBeVisible();
  await expect(page.getByRole("link", { name: "Conferir no BaseScan" })).toHaveAttribute(
    "href",
    `https://sepolia.basescan.org/tx/${hash}`,
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await expect(page.getByText("Nenhum pedido ainda.")).toBeVisible();
});

test("a browser navigation to /api reaches the Worker, not the SPA", async ({ page }) => {
  const res = await page.goto("/api/nope");
  expect(res?.status()).toBe(404);
  expect(await res?.json()).toEqual({ error: "Rota não encontrada." });
});

test("the production build is compiled by the React Compiler", () => {
  const dir = "./dist/client/assets";
  const chunk = readdirSync(dir).find((f) => f.startsWith("routes-") && f.endsWith(".js"));
  expect(chunk).toBeDefined();
  // The sign-in route uses the compiler's sentinel for entries cached without dependencies.
  expect(readFileSync(`${dir}/${chunk}`, "utf8")).toContain("react.memo_cache_sentinel");
});

test("the purchase shows saved results when the wallet and order refresh fail", async ({
  page,
}) => {
  await page.route("**/api/wallet", (route) =>
    route.fulfill({ status: 500, json: { error: "Erro inesperado. Tente novamente." } }),
  );
  await page.goto("/");
  const walletFailure = page.waitForResponse("**/api/wallet");
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  expect((await walletFailure).status()).toBe(500);

  await page.getByLabel("Quanto você quer investir?").fill("10000");
  await page.route("**/api/orders", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 503, json: { error: "Não foi possível carregar os pedidos." } })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Revisar compra" }).click();
  await page.getByRole("button", { name: "Prosseguir para o Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Aguardando pagamento");
  await page.getByRole("button", { name: "Simular pagamento Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Pix confirmado");
});
