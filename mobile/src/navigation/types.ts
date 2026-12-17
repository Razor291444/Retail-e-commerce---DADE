import type { NavigatorScreenParams } from '@react-navigation/native';

export type MainTabsParamList = {
  Catalog: { barcode?: string } | undefined;
  Scan: undefined;
  Cart: undefined;
  Orders: undefined;
  Alerts: undefined;
};
export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabsParamList> | undefined;
  Login: undefined;
  Server: undefined;
  ProductDetail: { productId: number };
  Checkout: undefined;
  OrderTracking: { orderId: number };
};
