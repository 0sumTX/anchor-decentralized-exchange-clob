use anchor_lang::prelude::*;

use crate::state::{Order, OrderBook, OrderSide, OrderStatus, is_fully_filled};

pub struct MatchResult {
    pub matched_quantity: u64,
    pub matched_orders: Vec<u64>,
}

pub fn find_matches(
    order_book: &OrderBook,
    side: OrderSide,
    price: u64,
    max_quantity: u64,
) -> MatchResult {
    let mut matched_quantity = 0u64;
    let mut matched_orders = Vec::new();

    let opposite_orders = match side {
        OrderSide::Bid => &order_book.asks,
        OrderSide::Ask => &order_book.bids,
    };

    for entry in opposite_orders {
        let can_match = match side {
            OrderSide::Bid => price >= entry.price,
            OrderSide::Ask => price <= entry.price,
        };

        if !can_match {
            break;
        }

        if matched_quantity >= max_quantity {
            break;
        }

        matched_orders.push(entry.order_id);
        matched_quantity = matched_quantity.saturating_add(max_quantity - matched_quantity);
    }

    MatchResult {
        matched_quantity,
        matched_orders,
    }
}

pub fn update_order_after_fill(order: &mut Order, filled_amount: u64) -> Result<()> {
    order.filled_quantity = order.filled_quantity.saturating_add(filled_amount);

    order.status = if is_fully_filled(order) {
        OrderStatus::Filled
    } else {
        OrderStatus::PartiallyFilled
    };

    Ok(())
}
