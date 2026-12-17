import React, { createContext, ReactNode, useContext, useMemo, useState } from "react";
import type { CartItem, Product } from "../types/models";
import { calculateCartTotalCents } from "../utils/format";

type CartContextValue = { items: CartItem[]; mode: "B2C" | "B2B"; setMode: (mode: "B2C" | "B2B") => void; add: (product: Product, quantity?: number) => void; setQuantity: (productId: number, quantity: number) => void; clear: () => void; totalCents: number; };
const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [mode, setMode] = useState<"B2C" | "B2B">("B2C");
  function add(product: Product, quantity = 1) {
    setItems((current) => {
      const existing = current.find((item) => item.product.productId === product.productId);
      const nextQuantity = (existing?.quantity ?? 0) + quantity;
      if (product.stockQuantity !== undefined && nextQuantity > product.stockQuantity) return current;
      return existing
        ? current.map((item) => item.product.productId === product.productId ? { ...item, product, quantity: nextQuantity, mode } : item)
        : [...current, { product, quantity, mode }];
    });
  }
  function setQuantity(productId: number, quantity: number) {
    setItems((current) => {
      const existing = current.find((item) => item.product.productId === productId);
      const bounded = existing?.product.stockQuantity === undefined
        ? quantity
        : Math.min(quantity, existing.product.stockQuantity);
      return bounded <= 0
        ? current.filter((item) => item.product.productId !== productId)
        : current.map((item) => item.product.productId === productId ? { ...item, quantity: bounded } : item);
    });
  }
  const totalCents = useMemo(() => calculateCartTotalCents(items), [items]);
  return <CartContext.Provider value={{ items, mode, setMode, add, setQuantity, clear: () => setItems([]), totalCents }}>{children}</CartContext.Provider>;
}
export function useCart(): CartContextValue {
  const value = useContext(CartContext);
  if (!value) throw new Error("useCart must be used inside CartProvider");
  return value;
}
