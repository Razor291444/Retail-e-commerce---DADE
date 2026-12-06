import React, { createContext, ReactNode, useContext, useMemo, useState } from "react";
import type { CartItem, Product } from "../types/models";
import { calculateCartTotalCents } from "../utils/format";

type CartContextValue = { items: CartItem[]; mode: "B2C" | "B2B"; setMode: (mode: "B2C" | "B2B") => void; add: (product: Product) => void; setQuantity: (productId: number, quantity: number) => void; clear: () => void; totalCents: number; };
const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [mode, setMode] = useState<"B2C" | "B2B">("B2C");
  function add(product: Product) { setItems((current) => { const existing = current.find((item) => item.product.productId === product.productId); return existing ? current.map((item) => item.product.productId === product.productId ? { ...item, quantity: item.quantity + 1, mode } : item) : [...current, { product, quantity: 1, mode }]; }); }
  function setQuantity(productId: number, quantity: number) { setItems((current) => quantity <= 0 ? current.filter((item) => item.product.productId !== productId) : current.map((item) => item.product.productId === productId ? { ...item, quantity } : item)); }
  const totalCents = useMemo(() => calculateCartTotalCents(items), [items]);
  return <CartContext.Provider value={{ items, mode, setMode, add, setQuantity, clear: () => setItems([]), totalCents }}>{children}</CartContext.Provider>;
}
export function useCart(): CartContextValue {
  const value = useContext(CartContext);
  if (!value) throw new Error("useCart must be used inside CartProvider");
  return value;
}
