import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { expect, test } from "./fixtures";

test("judge journey: demo login, fractional quote, Pix and persistent receipt", async ({
  page,
  server,
}) => {
  let units = "0";
  await page.route("**/api/positions", (route) => route.fulfill({ json: { units } }));
  await page.goto("/carteira");
  await expect(page).toHaveURL("/");
  const biometricsHelp = /entrar ou criar seu acesso.*cada compra e resgate à parte/;
  await expect(
    page.getByRole("button", { name: "Entrar com biometria" }),
  ).toHaveAccessibleDescription(biometricsHelp);
  await expect(
    page.getByRole("button", { name: "Criar acesso com biometria" }),
  ).toHaveAccessibleDescription(biometricsHelp);

  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await expect(page).toHaveURL("/meus-investimentos");
  await expect(page.getByText("Olá, Cliente de demonstração")).toBeVisible();
  await expect(page.getByText("0 cotas", { exact: true })).toBeVisible();
  await expect(page.getByText("Você ainda não tem investimentos")).toBeVisible();
  await expect(page.getByText("Nenhuma operação ainda.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Resgatar" })).toHaveCount(0);
  const invest = page.getByRole("link", { name: "Investir", exact: true });
  await invest.click();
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
  await expect(
    page.getByText(
      "Pagamento ainda não confirmado. As cotas só são emitidas após a confirmação do Pix.",
    ),
  ).toBeVisible();
  const orderId = z.uuid().parse(new URL(page.url()).searchParams.get("order"));
  const publicReceipt = `/recibo/${orderId}`;
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Aguardando pagamento");
  await page.getByRole("button", { name: "Simular pagamento Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Pix confirmado");
  const issuance = page.getByText(/Estamos emitindo suas cotas/);
  const spinner = issuance.locator('[data-slot="spinner"]');
  await expect(spinner).toBeVisible();
  await expect(spinner).toHaveCSS("animation-name", "spin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(spinner).toHaveCSS("animation-name", "spin");
  await expect(spinner).toHaveCSS("animation-duration", "2s");
  await expect(page.getByRole("button", { name: "Simular pagamento Pix" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Pix confirmado");
  await expect(page.getByText("0,25 cota no pedido")).toBeVisible();
  const back = page.getByRole("link", { name: "Voltar aos meus investimentos" });
  await back.click();
  await expect(page.getByText("Em processamento", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Resgatar" })).toHaveCount(0);
  await page.getByRole("link", { name: "Acompanhar aplicação" }).click();
  await expect(page.getByText(/Estamos emitindo suas cotas/)).toBeVisible();
  const hash = `0x${"ab".repeat(32)}`;
  const { DB } = await server
    .getWorker<{
      DB: {
        prepare(sql: string): {
          bind(...values: Array<number | string>): { run(): Promise<unknown> };
        };
      };
    }>()
    .getEnv();
  // The Worker suite covers reconciliation with the chain. Exercise the receipt UI against D1.
  units = "2500";
  await DB.prepare(
    "UPDATE orders SET share_tx_hash = ?, issued_at = ?, share_holder = ?, share_contract = ? WHERE id = ?",
  )
    .bind(
      hash,
      Date.now(),
      "0x1111111111111111111111111111111111111111",
      "0x2222222222222222222222222222222222222222",
      orderId,
    )
    .run();
  await expect(page.getByRole("status")).toHaveText("Aplicação concluída");
  await expect(page.getByRole("heading", { name: "Comprovante da aplicação" })).toBeVisible();
  await expect(page.locator('[data-slot="spinner"]')).toHaveCount(0);
  await expect(page.getByText(/R\$\s25,00 pagos/)).toBeVisible();
  await expect(page.getByText("0,25 cota recebida")).toBeVisible();
  await expect(page.getByText("Tempo total desde o login")).toHaveCount(0);
  const explorer = page.getByRole("link", { name: "Conferir no BaseScan" });
  await expect(explorer).toHaveCount(0);
  const verify = page.getByRole("link", { name: "Conferir", exact: true });
  await expect(verify).toHaveAttribute("href", publicReceipt);
  await expect(page.getByRole("link", { name: "Para avaliadores" })).toHaveAttribute(
    "href",
    `/avaliadores?order=${orderId}`,
  );
  await verify.click();
  await expect(explorer).toHaveAttribute("href", `https://sepolia.basescan.org/tx/${hash}`);
  await expect(page.getByTestId("receipt-pqc-status")).toHaveText(/origem não autenticada/i);
  await page.getByText("Ver prova técnica", { exact: true }).click();
  await expect(page.getByText(/Assinatura ML-DSA válida/)).toBeVisible();
  await page.goBack();

  await back.click();
  const position = page.locator('[data-slot="card"]').filter({
    has: page.getByRole("heading", { name: "Sua posição" }),
  });
  await expect(position.getByText("0,25 cota", { exact: true })).toBeVisible();
  await expect(position.getByText(/^R\$\s25,00$/)).toBeVisible();
  await expect(position.getByText("Nenhuma cota disponível para resgate.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Resgatar" })).toHaveCount(0);
  await page.route("**/api/redemptions/offer", (route) => route.abort("failed"));
  await page.reload();
  await expect(position.getByText("Não foi possível consultar o resgate.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Resgatar" })).toHaveCount(0);
  await page.unroute("**/api/redemptions/offer");
  await invest.click();
  await investment.fill("10000");
  await review.click();
  await page.getByRole("button", { name: "Prosseguir para o Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Aguardando pagamento");
  const secondOrder = z.uuid().parse(new URL(page.url()).searchParams.get("order"));
  await page.getByRole("button", { name: "Simular pagamento Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Pix confirmado");
  const secondHash = `0x${"cd".repeat(32)}`;
  units = "12500";
  await DB.prepare(
    "UPDATE orders SET share_tx_hash = ?, issued_at = ?, share_holder = ?, share_contract = ? WHERE id = ?",
  )
    .bind(
      secondHash,
      Date.now(),
      "0x1111111111111111111111111111111111111111",
      "0x2222222222222222222222222222222222222222",
      secondOrder,
    )
    .run();
  await expect(page.getByRole("status")).toHaveText("Aplicação concluída");
  await back.click();
  await expect(position.getByText("1,25 cotas", { exact: true })).toBeVisible();
  await expect(position.getByText(/^R\$\s125,00$/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Seus fundos" })).toHaveCount(0);
  await expect(page.getByText("Concluída", { exact: true })).toHaveCount(2);
  const receipts = page.getByRole("link", { name: "Ver comprovante" });
  await expect(receipts).toHaveCount(2);
  await expect(receipts.nth(0)).toHaveAttribute("href", `/recibo/${secondOrder}`);
  await expect(receipts.nth(1)).toHaveAttribute("href", publicReceipt);
  await receipts.nth(0).click();
  await expect(explorer).toHaveAttribute("href", `https://sepolia.basescan.org/tx/${secondHash}`);
  await page.getByRole("link", { name: "Voltar ao início" }).click();
  await expect(page).toHaveURL("/meus-investimentos");
  await receipts.nth(1).click();
  await expect(explorer).toHaveAttribute("href", `https://sepolia.basescan.org/tx/${hash}`);
  await page.goBack();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL("/");
  const receiptPage = await page.goto(publicReceipt);
  expect(receiptPage?.headers()["x-robots-tag"]).toBe("noindex");
  await expect(page.getByText(/R\$\s25,00 pagos/)).toBeVisible();
  await expect(page.getByText("0,25 cota recebida")).toBeVisible();
  await expect(page.getByText("Tempos da demonstração", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Conferir no BaseScan" })).toHaveAttribute(
    "href",
    `https://sepolia.basescan.org/tx/${hash}`,
  );
  // A valid signature from the same response must not authenticate a different displayed amount.
  await page.route(`**/api/receipts/${orderId}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), amountCents: 999 } });
  });
  await page.reload();
  await expect(page.getByTestId("receipt-pqc-status")).toHaveText(/assinatura não confere/i);
  await page.getByRole("link", { name: "Voltar ao início" }).click();
  await expect(page).toHaveURL("/");
  units = "0";
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await expect(page.getByText("Nenhuma operação ainda.")).toBeVisible();
  await expect(page.getByText("Você ainda não tem investimentos")).toBeVisible();
});

test("a browser navigation to /api reaches the Worker, not the SPA", async ({ page }) => {
  const res = await page.goto("/api/nope");
  expect(res?.status()).toBe(404);
  expect(await res?.json()).toEqual({ error: "Rota não encontrada." });
});

test("redeems shares to the bank account shown before authorization", async ({ page }) => {
  let units = "2500";
  let authorized = false;
  let paid = false;
  let id = "";
  const destination = "Banco Exemplo · conta •••• 1234";
  const receipt = () => ({
    id,
    units: 2500,
    amountCents: 2500,
    txHash: paid ? `0x${"cd".repeat(32)}` : null,
    paidAt: paid ? "2026-11-30T12:00:00.000Z" : null,
    createdAt: "2026-11-30T12:00:00.000Z",
    failed: false,
    destination,
    custodyPayout: paid
      ? {
          origin: "Banco Exemplo · conta 0001-9 (fictícia)",
          endToEndId: "E00000000SIM12345678901234567890",
        }
      : null,
  });
  await page.route("**/api/positions", (route) => route.fulfill({ json: { units } }));
  await page.route("**/api/redemptions", (route) =>
    route.fulfill({ json: authorized ? [receipt()] : [] }),
  );
  await page.route("**/api/redemptions/offer", (route) =>
    route.fulfill({ json: { units: 2500, priceCents: 10_000, destination } }),
  );
  await page.route("**/api/redemptions/prepare", (route) => {
    const body = z
      .object({ id: z.uuid(), units: z.number(), priceCents: z.number() })
      .parse(route.request().postDataJSON());
    expect(body).toMatchObject({ units: 2500, priceCents: 10_000 });
    id = body.id;
    return route.fulfill({ status: 201, json: { id, authorization: null } });
  });
  await page.route("**/api/redemptions/*/authorize", (route) => {
    expect(route.request().url()).toContain(`/${id}/authorize`);
    authorized = true;
    return route.fulfill({ status: 202, json: { id } });
  });
  await page.route(/\/api\/redemptions\/[0-9a-f-]{36}$/, (route) =>
    route.fulfill({ json: receipt() }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await page.getByRole("link", { name: "Resgatar" }).click();
  await expect(page).toHaveURL("/resgate");
  const amount = page.getByLabel("Quanto você quer resgatar?");
  await expect(amount).toHaveAttribute("inputmode", "numeric");
  await expect(page.getByText(/^R\$\s100,00 por cota$/)).toBeVisible();
  await expect(page.getByText(/Disponível para resgate · R\$\s25,00/)).toBeVisible();
  await amount.pressSequentially("1");
  await expect(amount).toHaveValue(/^R\$\s0,01$/);
  await expect(page.getByText("0,0001 cota a resgatar")).toBeVisible();
  await amount.fill("");
  await amount.pressSequentially("2500");
  await expect(amount).toHaveValue(/^R\$\s25,00$/);
  await expect(page.getByText("0,25 cota a resgatar")).toBeVisible();
  await amount.fill("2600");
  await page.getByRole("button", { name: "Revisar resgate" }).click();
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Resgatar tudo" }).click();
  await expect(amount).toHaveValue(/^R\$\s25,00$/);
  await expect(page.getByText("0,25 cota a resgatar")).toBeVisible();
  await page.getByRole("button", { name: "Revisar resgate" }).click();
  await expect(page.getByText(/R\$\s25,00 a receber/)).toBeVisible();
  await expect(page.getByText(/mesma conta usada na aplicação.*1234/)).toBeVisible();
  await page.getByRole("button", { name: "Autorizar resgate" }).click();
  await expect(page.getByRole("status")).toHaveText("Confirmando resgate");
  await expect(page.getByRole("status").locator('[data-slot="spinner"]')).toBeVisible();
  paid = true;
  units = "0";
  await expect(page.getByRole("heading", { name: "Comprovante do resgate" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Pix simulado enviado");
  await expect(page.getByRole("link", { name: /Conferir/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Para avaliadores" })).toHaveAttribute(
    "href",
    `/avaliadores?redemption=${id}`,
  );
  await expect(page.getByRole("status").locator('[data-slot="spinner"]')).toHaveCount(0);
  await page.getByRole("link", { name: "Voltar aos meus investimentos" }).click();
  await expect(page.getByText("0 cotas", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Resgatar" })).toHaveCount(0);
  await page.getByRole("link", { name: "Ver comprovante" }).click();
  await expect(page.getByRole("status")).toHaveText("Pix simulado enviado");
  await expect(
    page.getByText(
      "Origem do Pix simulado · Banco Exemplo · conta 0001-9 (fictícia) · Código do comprovante E00000000SIM12345678901234567890",
    ),
  ).toBeVisible();
  await expect(page.getByText("Custódia Fundo Exemplo", { exact: false })).toHaveCount(0);
});

test("the production build is compiled by the React Compiler", () => {
  const dir = "./dist/client/assets";
  const chunk = readdirSync(dir).find((f) => f.startsWith("routes-") && f.endsWith(".js"));
  expect(chunk).toBeDefined();
  // The sign-in route uses the compiler's sentinel for entries cached without dependencies.
  expect(readFileSync(`${dir}/${chunk}`, "utf8")).toContain("react.memo_cache_sentinel");
});

test("a connection failure shows a plain Portuguese message and can be retried", async ({
  page,
}) => {
  await page.route("**/api/orders", (route) => route.abort("failed"));
  await page.goto("/");
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  await expect(page.getByRole("alert")).toHaveText("Não foi possível carregar esta página.");

  await page.unroute("**/api/orders");
  await page.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(page.getByRole("heading", { name: "Sua posição" })).toBeVisible();
});

test("the purchase shows saved results when the balance and order refresh fail", async ({
  page,
}) => {
  await page.route("**/api/positions", (route) =>
    route.fulfill({ status: 500, json: { error: "Erro inesperado. Tente novamente." } }),
  );
  await page.goto("/");
  const balanceFailure = page.waitForResponse("**/api/positions");
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();
  expect((await balanceFailure).status()).toBe(500);
  await expect(page.getByText("Saldo indisponível")).toBeVisible();
  await expect(page.getByText(/^R\$\s0,00$/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Resgatar" })).toHaveCount(0);
  await page.getByRole("link", { name: "Investir", exact: true }).click();

  await page.getByLabel("Quanto você quer investir?").fill("10000");
  await page.route("**/api/orders", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 503, json: { error: "Não foi possível carregar os pedidos." } })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Revisar compra" }).click();
  await page.getByRole("button", { name: "Prosseguir para o Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Aguardando pagamento");
  await expect(
    page.getByText("Sem conexão no momento. Tentando atualizar novamente…"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Simular pagamento Pix" }).click();
  await expect(page.getByRole("status")).toHaveText("Pix confirmado");
  await page.unroute("**/api/orders");
  await expect(
    page.getByText("Sem conexão no momento. Tentando atualizar novamente…"),
  ).toBeHidden();
});
