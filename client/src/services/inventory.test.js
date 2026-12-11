import assert from "node:assert/strict";
import test from "node:test";
import { formatRupees } from "./formatRupees.js";

test("formatRupees preserves Indian grouping and two decimals", () => {
  assert.equal(formatRupees(1299), "₹12.99");
  assert.equal(formatRupees(123456789), "₹12,34,567.89");
});

test("formatRupees preserves zero and null behavior", () => {
  assert.equal(formatRupees(0), "₹0.00");
  assert.equal(formatRupees(null), "₹0.00");
});

test("formatRupees handles negative paise with a negative sign", () => {
  assert.equal(formatRupees(-1), "-₹0.01");
  assert.equal(formatRupees(-99), "-₹0.99");
  assert.equal(formatRupees(-12345), "-₹123.45");
});

test("formatRupees handles MAX_SAFE_INTEGER exactly", () => {
  assert.equal(formatRupees(Number.MAX_SAFE_INTEGER), "₹9,00,71,99,25,47,409.91");
  assert.equal(formatRupees(-Number.MAX_SAFE_INTEGER), "-₹9,00,71,99,25,47,409.91");
});

test("formatRupees falls back to paise divided by 100", () => {
  assert.equal(formatRupees(12.345), "₹0.12");
  assert.equal(formatRupees(-12.345), "-₹0.12");
});
