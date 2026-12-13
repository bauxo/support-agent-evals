export type OrderStatus = "paid" | "preparing" | "shipped" | "delivered" | "cancelled";
export type ShipmentStatus = "not_shipped" | "in_transit" | "delivered" | "lost";
export type ItemCategory =
  | "electronics"
  | "home"
  | "clothing"
  | "footwear"
  | "sports"
  | "accessories"
  | "personal_hygiene";

export interface OrderItem {
  sku: string;
  title: string;
  qty: number;
  unit_price: number;
  category: ItemCategory;
}

export interface ShipmentEvent {
  at: string;
  description: string;
}

export interface Shipment {
  carrier: string;
  tracking_code: string | null;
  status: ShipmentStatus;
  eta: string | null;
  delivered_at: string | null;
  events: ShipmentEvent[];
}

export interface Order {
  id: string;
  buyer_id: string;
  seller: string;
  items: OrderItem[];
  total: number;
  currency: "ARS";
  status: OrderStatus;
  created_at: string;
  payment_method: string;
  shipment: Shipment;
}

export interface Buyer {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  preferred_language: "es" | "en";
}

export type RefundReason = "not_received" | "return_received" | "order_cancelled";

export interface Refund {
  id: string;
  order_id: string;
  amount: number;
  reason: RefundReason;
  created_at: string;
  issued_by: "agent" | "system" | "seed";
}

export type ReturnStatus = "opened" | "received";

export interface ReturnRequest {
  id: string;
  order_id: string;
  reason: string;
  status: ReturnStatus;
  label_code: string;
  created_at: string;
  ship_back_by: string;
}

export interface Cancellation {
  order_id: string;
  at: string;
  reason: string;
}

export type EscalationReason =
  | "customer_request"
  | "refund_above_limit"
  | "fraud_or_security"
  | "complaint"
  | "other";

export interface Escalation {
  id: string;
  order_id: string | null;
  reason: EscalationReason;
  summary: string;
  created_at: string;
}

/** The whole fake store. One copy per chat session, so every conversation starts from the same seed. */
export interface StoreDb {
  /** Frozen "current time" of the store. Policy windows are computed against this, never the wall clock. */
  now: string;
  buyers: Buyer[];
  orders: Order[];
  refunds: Refund[];
  returns: ReturnRequest[];
  cancellations: Cancellation[];
  escalations: Escalation[];
}
