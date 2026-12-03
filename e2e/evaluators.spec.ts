import { expect, test } from "./fixtures";

test("evaluators panel runs all three failure cases live and displays journey steps", async ({
  page,
}) => {
  await page.goto("/avaliadores");
  await page.getByRole("button", { name: "Entrar como demonstração" }).click();

  await expect(page.getByRole("heading", { name: "Para avaliadores" })).toBeVisible();
  await expect(page.getByText("Casos de falha ao vivo")).toBeVisible();

  const unconfirmed = page.getByRole("button", { name: "Simular pagamento não confirmado" });
  await expect(unconfirmed).toHaveCSS("white-space", "normal");
  await unconfirmed.click();
  await expect(page.getByText(/Pagamento não confirmado:/)).toBeVisible();

  await page.getByRole("button", { name: "Simular rede fora do ar" }).click();
  await expect(page.getByText(/Rede fora do ar simulada/)).toBeVisible();

  await page.getByRole("button", { name: "Reenviar webhook" }).click();
  await expect(page.getByText(/Webhook repetido ignorado com idempotência/)).toBeVisible();

  await expect(page.getByText("Automático", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Sua decisão", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Entrada na conta", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByText("Pix simulado confirmado por webhook HMAC idempotente", { exact: true }).first(),
  ).toBeVisible();
});
