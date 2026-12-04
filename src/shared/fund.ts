export const fundName = "Fundo Exemplo (fictício)";
export const sharePriceCents = 10_000;
export const unitsPerShare = 10_000;
export const maxInvestmentCents = 1_000_000;
export const dailyRedemptionLimitCents = 500_000;
export const simulatedCustodyAccount =
  "Banco Exemplo · Custódia Fundo Exemplo (fictícia) · conta 0001-9";
export const simulatedCustodyOrigin = "Banco Exemplo · conta 0001-9 (fictícia)";

export function pixBankAccount(account: string) {
  return `Banco Exemplo · conta •••• ${account.slice(-4).toUpperCase()}`;
}
