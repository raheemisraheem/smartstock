export function formatRupees(paise) {
  const formatter = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  if (paise === null) return formatter.format(0);

  let paiseValue;
  try {
    paiseValue = typeof paise === "bigint" ? paise : BigInt(paise);
  } catch {
    return formatter.format(paise / 100);
  }

  const isNegative = paiseValue < 0n;
  const absolutePaise = isNegative ? -paiseValue : paiseValue;
  const rupees = absolutePaise / 100n;
  const remainder = absolutePaise % 100n;
  const cents = remainder.toString().padStart(2, "0");
  const signedRupees = isNegative ? -rupees : rupees;
  const formatted = formatter.formatToParts(signedRupees)
    .map((part) => part.type === "fraction" ? cents : part.value)
    .join("");

  return isNegative && rupees === 0n ? `-${formatted}` : formatted;
}
