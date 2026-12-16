export type AuthStackParamList = {
  Login: undefined;
  OtpVerify: { phone: string };
};
export type MainTabsParamList = {
  Catalog: undefined;
  Scan: undefined;
  Cart: undefined;
  Orders: undefined;
  Alerts: undefined;
};
export type RootStackParamList = {
  MainTabs: undefined;
  Login: undefined;
  ProductDetail: { productId: number };
  Checkout: undefined;
  OrderTracking: { orderId: number };
};
