export const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const quantity = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });

export function sharesText(shares: number) {
  return `${quantity.format(shares)} ${shares > 0 && shares <= 1 ? "cota" : "cotas"}`;
}

export function receivedSharesText(shares: number) {
  return `${sharesText(shares)} ${shares <= 1 ? "recebida" : "recebidas"}`;
}
