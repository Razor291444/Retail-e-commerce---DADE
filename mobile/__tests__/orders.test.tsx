import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { apiRequest } from "../src/api/httpClient";
import { OrdersScreen } from "../src/screens/orders/OrdersScreen";

const mockNavigate = jest.fn();

jest.mock("../src/api/httpClient", () => ({ apiRequest: jest.fn() }));
jest.mock("../src/store/AuthContext", () => ({
  useAuth: () => ({ tokenPair: null }),
}));
jest.mock("@react-navigation/native", () => {
  const navigation = jest.requireActual("@react-navigation/native");
  const ReactRuntime = jest.requireActual("react");
  return {
    ...navigation,
    useFocusEffect: (effect: () => void | (() => void)) =>
      ReactRuntime.useEffect(effect, [effect]),
  };
});

describe("mobile order history", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("offers login before making an unauthenticated history request", async () => {
    const navigation = {
      getParent: () => ({ navigate: mockNavigate }),
    };
    const screen = render(
      <OrdersScreen navigation={navigation as never} route={{} as never} />,
    );

    await waitFor(() =>
      expect(
        screen.getByText("Connectez-vous pour consulter vos commandes."),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Aucune commande passée")).toBeNull();
    expect(apiRequest).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText("Retour à la connexion"));

    expect(mockNavigate).toHaveBeenCalledWith("Login");
  });
});
