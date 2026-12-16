import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { environment } from "../src/config/environment";
import { apiRequest } from "../src/api/httpClient";
import { clearOrderIdempotencyKey } from "../src/api/idempotency";
import { sendClickstreamEvent } from "../src/api/clickstream";
import { OrderTrackingScreen } from "../src/screens/MoreScreens";
import { CheckoutScreen } from "../src/screens/orders/CheckoutScreen";
import { CartScreen } from "../src/screens/cart/CartScreen";

const mockCart = {
  items: [{
    product: {
      productId: 7,
      barcode: "123",
      name: "Produit",
      category: "Épicerie",
      priceCents: 500,
      status: "active",
    },
    quantity: 2,
    mode: "B2C",
  }],
  totalCents: 1000,
  clear: jest.fn(),
  setQuantity: jest.fn(),
};
const mockNavigate = jest.fn();
const mockSendEvent = sendClickstreamEvent as jest.MockedFunction<typeof sendClickstreamEvent>;

jest.mock("../src/api/httpClient", () => ({ apiRequest: jest.fn() }));
jest.mock("../src/api/idempotency", () => ({
  clearOrderIdempotencyKey: jest.fn(),
  getOrCreateOrderIdempotencyKey: jest.fn().mockResolvedValue("stable-key"),
}));
jest.mock("../src/api/clickstream", () => ({ sendClickstreamEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false }, jest.fn()],
}));
jest.mock("../src/store/CartContext", () => ({ useCart: () => mockCart }));
jest.mock("../src/store/AuthContext", () => ({
  useAuth: () => ({
    tokenPair: {
      accessToken: "access",
      refreshToken: "refresh",
      role: "customer",
      roles: ["customer"],
    },
  }),
}));
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: mockNavigate }),
}));

describe("active mobile checkout flow", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    environment.paymentSimulationEnabled = false;
  });

  it("only starts checkout from the mounted cart and sends the clickstream event", async () => {
    const navigation = {
      getParent: () => ({ navigate: mockNavigate }),
      navigate: jest.fn(),
    };
    const screen = render(<CartScreen navigation={navigation as never} route={{} as never} />);

    fireEvent.press(screen.getByText("Continuer vers le paiement"));

    expect(mockSendEvent).toHaveBeenCalledWith("CHECKOUT_STARTED");
    expect(mockNavigate).toHaveBeenCalledWith("Checkout");
  });

  it("keeps the cart and avoids a success state when the server returns PENDING", async () => {
    (apiRequest as jest.Mock).mockResolvedValue({ id: 21, status: "PENDING" });
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(screen.getByText(/Résultat à vérifier.*#21/)).toBeTruthy());
    expect(mockCart.clear).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalledWith("OrderTracking", { orderId: 21 });
    expect(clearOrderIdempotencyKey).not.toHaveBeenCalled();
  });

  it("clears the cart and opens the real order only after server PAID confirmation", async () => {
    (apiRequest as jest.Mock).mockResolvedValue({ id: 22, status: "PAID" });
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("OrderTracking", { orderId: 22 }));
    expect(mockCart.clear).toHaveBeenCalledTimes(1);
    expect(clearOrderIdempotencyKey).toHaveBeenCalledWith(201);
  });

  it("submits an accepted simulation choice and still requires server confirmation", async () => {
    environment.paymentSimulationEnabled = true;
    (apiRequest as jest.Mock).mockResolvedValue({ id: 23, status: "PAID" });
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Paiement accepté"));
    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("OrderTracking", { orderId: 23 }));
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/orders",
      expect.objectContaining({
        body: JSON.stringify({ items: [{ product_id: 7, quantity: 2 }], payment_outcome: "accepted" }),
      }),
      "stable-key",
    );
    expect(mockCart.clear).toHaveBeenCalledTimes(1);
  });

  it("submits a refusal choice to the backend and never clears the cart", async () => {
    environment.paymentSimulationEnabled = true;
    (apiRequest as jest.Mock).mockRejectedValue(Object.assign(new Error("refused"), { status: 422 }));
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Paiement refusé"));
    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(screen.getByText(/Paiement refusé par le simulateur/)).toBeTruthy());
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/orders",
      expect.objectContaining({
        body: JSON.stringify({ items: [{ product_id: 7, quantity: 2 }], payment_outcome: "refused" }),
      }),
      "stable-key",
    );
    expect(mockCart.clear).not.toHaveBeenCalled();
    expect(clearOrderIdempotencyKey).toHaveBeenCalledWith(422);
  });

  it.each([
    ["Insufficient stock", "Stock insuffisant pour un ou plusieurs articles. Mettez votre panier à jour."],
    ["Product 7 is unavailable", "Un produit de votre panier n'est plus disponible dans le catalogue. Retirez-le ou actualisez-le."],
    ["Idempotency key was reused with another order", "Votre panier a changé depuis une tentative précédente. Vérifiez-le puis confirmez à nouveau."],
    ["Idempotent order record is unavailable", "La tentative précédente est introuvable. Actualisez votre panier avant de recommencer."],
  ])("explains a 409 conflict returned by the API: %s", async (detail, expectedMessage) => {
    (apiRequest as jest.Mock).mockRejectedValue(Object.assign(new Error(detail), { status: 409 }));
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(screen.getByText(expectedMessage)).toBeTruthy());
    expect(clearOrderIdempotencyKey).toHaveBeenCalledWith(409);
    expect(mockCart.clear).not.toHaveBeenCalled();
  });

  it("renders the order details returned by the tracking API", async () => {
    (apiRequest as jest.Mock).mockResolvedValue({
      id: 24,
      status: "PAID",
      total_cents: 1299,
      created_at: "2026-02-01T10:00:00Z",
      items: [{ product_id: 9, product_name: "Article réel", quantity: 3, unit_price_cents: 433 }],
    });
    const screen = render(
      <OrderTrackingScreen
        navigation={{ navigate: mockNavigate } as never}
        route={{ params: { orderId: 24 } } as never}
      />,
    );

    await waitFor(() => expect(screen.getByText("Article réel")).toBeTruthy());
    expect(screen.getByText(/3 ×/)).toBeTruthy();
    expect(screen.getByText(/12,99/)).toBeTruthy();
    expect(apiRequest).toHaveBeenCalledWith("/api/orders/24");
  });
});
