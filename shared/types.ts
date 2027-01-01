export type Role = 'hub' | 'hotel';
export type Unit = 'g' | 'ml' | 'pcs';
export type HotelId = 1 | 2;
export type OrderType = 'table' | 'room' | 'takeaway';
export type Payment = 'cash' | 'card' | 'room';
export type PurchaseStatus = 'pending' | 'posted' | 'rejected';

export interface Hotel {
  id: HotelId; name: string; code: string; address: string; phone: string; manager: string;
  tax_pct: number; service_pct: number; tables: number; rooms: number; receipt_footer: string;
}
export interface Group { name: string; currency: string }
export interface Me { username: string; role: Role; hotelId: HotelId | null; group: Group; hotels: Hotel[] }

/** How stock is costed: by the oldest batch, or by the average of everything on hand. */
export type CostMethod = 'fifo' | 'average';
/** `stocked` is set once any hotel has held it. From then on the cost method is fixed. */
export interface Ingredient { id: number; name: string; unit: Unit; category: string; method: CostMethod; stocked?: number }

export interface RecipeLine { ingredient_id: number; name: string; unit: Unit; qty: number }
/** Prices are integer cents. `cost` (cents per portion) is only sent to the hub. */
export interface MenuItem {
  id: number; hotel_id: HotelId; name: string; category: string; active: number;
  version_id: number; version: number; price: number; effective_from: string;
  lines: RecipeLine[]; portions: number; cost?: number;
}
export interface RecipeVersion {
  id: number; version: number; price: number; note: string; created_by: string;
  effective_from: string; effective_to: string | null; lines: RecipeLine[];
  sold?: number; revenue?: number; cogs?: number;
}

export interface Batch { id: number; received_on: string; qty_in: number; qty_left: number; supplier: string; invoice_no: string; unit_cost?: number }
export interface StockRow extends Ingredient {
  hotel_id: HotelId; on_hand: number; reorder_level: number; batches: Batch[]; value?: number;
}

export interface PurchaseLine { ingredient_id: number; name: string; unit: Unit; qty: number; qty_reported: number; cost: number }
export interface Purchase {
  id: number; hotel_id: HotelId; supplier: string; invoice_no: string; bought_on: string; note: string;
  status: PurchaseStatus; created_at: string; created_by: string; decided_at: string | null; decided_by: string | null;
  hub_note: string; total: number; lines: PurchaseLine[];
}

export interface OrderSummary {
  id: number; hotel_id: HotelId; no: string; ts: string; type: OrderType; place: string; payment: Payment;
  subtotal: number; service: number; tax: number; total: number; status: 'paid' | 'void'; cashier: string; what?: string;
  items: number; cogs?: number;
}
export interface OrderLine { item_id: number; name: string; version: number; qty: number; unit_price: number; cogs?: number }
export interface StockDraw { ingredient: string; unit: Unit; batch_id: number; received_on: string; qty: number; unit_cost: number }
export interface OrderDetail extends OrderSummary { lines: OrderLine[]; draws?: StockDraw[] }

export interface Totals { revenue: number; cogs: number; orders: number; service: number; tax: number; waste: number }
export interface SummaryReport {
  from: string; to: string; prev_from: string; prev_to: string; bucket: 'day' | 'hour';
  hotels: { hotel_id: HotelId; now: Totals; prev: Totals }[];
  series: { bucket: string; h1: number; h2: number }[];
}
export interface ItemReportRow {
  hotel_id: HotelId; item_id: number; version_id: number; version: number; name: string; category: string;
  unit_price: number; qty: number; revenue: number; cogs: number;
}
/** One hotel's trading on one day, before tax and service. Days without orders have no row. */
export interface DayRow { day: string; hotel_id: HotelId; orders: number; revenue: number; cogs: number }
export interface StockReportRow {
  hotel_id: HotelId; ingredient_id: number; name: string; unit: Unit; category: string;
  opening: number; received: number; sold: number; adjusted: number; closing: number; used_cost: number; adjusted_cost: number;
}
export interface RecipeChangeRow {
  hotel_id: HotelId; item_id: number; name: string; version: number; note: string; created_by: string; effective_from: string;
  price: number; prev_price: number; lines: RecipeLine[]; prev_lines: RecipeLine[];
}
