import { expect, test } from "vitest";
import { formatPrice } from "./format-price";

test("formats cents as US dollars", () => {
  expect(formatPrice(1299)).toBe("$12.99");
});
