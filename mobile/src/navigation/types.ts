export type MainTabsParamList = {
  Catalog: { barcode?: string } | undefined;
  Scan: undefined;
  Cart: undefined;
  Orders: undefined;
};
export type RootStackParamList = {
  MainTabs: undefined;
  Login: undefined;
  ProductDetail: { productId: number };
  Checkout: undefined;
  OrderTracking: { orderId: number };
};
