import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { apiRequest } from "../src/api/httpClient";
import { LoginScreen } from "../src/screens/auth/LoginScreen";

const mockLogin = jest.fn().mockResolvedValue(undefined);
const mockGoBack = jest.fn();
const request = apiRequest as jest.MockedFunction<typeof apiRequest>;

jest.mock("../src/api/httpClient", () => ({ apiRequest: jest.fn() }));
jest.mock("../src/store/AuthContext", () => ({ useAuth: () => ({ login: mockLogin }) }));
jest.mock("@react-navigation/native", () => ({ useNavigation: () => ({ canGoBack: () => true, goBack: mockGoBack }) }));

const fill = (screen: ReturnType<typeof render>, password: string) => {
  fireEvent.press(screen.getByText("Créer un compte"));
  fireEvent.changeText(screen.getByLabelText("Nom et prénom"), " Awa Test ");
  fireEvent.changeText(screen.getByLabelText("Email"), "Awa@Exemple.test");
  fireEvent.changeText(screen.getByLabelText("Mot de passe"), password);
  fireEvent.press(screen.getByText("Créer mon compte"));
};

beforeEach(() => jest.clearAllMocks());

test("crée le compte, enregistre le nom et revient où on était", async () => {
  request.mockResolvedValue({ access_token: "a", refresh_token: "r", roles: ["customer"] });
  fill(render(<LoginScreen />), "motdepasse");
  await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
  expect(request).toHaveBeenNthCalledWith(1, "/auth/register", { method: "POST", body: JSON.stringify({ email: "awa@exemple.test", password: "motdepasse" }) });
  expect(request).toHaveBeenNthCalledWith(2, "/customers/me", { method: "PUT", body: JSON.stringify({ name: "Awa Test" }) });
});

test("refuse un mot de passe trop court sans appeler le serveur", async () => {
  const screen = render(<LoginScreen />);
  fill(screen, "court");
  await waitFor(() => expect(screen.getByText("Le mot de passe doit avoir au moins 8 caractères.")).toBeTruthy());
  expect(request).not.toHaveBeenCalled();
});
