use anchor_lang::prelude::*;

pub const ORDER_BOOK_SEED: &[u8] = b"order_book";

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct OrderEntry {
    pub order_id: u64,

    pub price: u64,

    pub owner: Pubkey,
}

#[derive(InitSpace)]
#[account]
pub struct OrderBook {
    pub market: Pubkey,

    #[max_len(100)]
    pub bids: Vec<OrderEntry>,

    #[max_len(100)]
    pub asks: Vec<OrderEntry>,

    pub next_order_id: u64,

    pub bump: u8,
}

pub fn add_bid(book: &mut OrderBook, order_id: u64, price: u64, owner: Pubkey) {
    let entry = OrderEntry { order_id, price, owner };
    let insert_pos = book.bids.iter()
        .position(|bid| bid.price < price)
        .unwrap_or(book.bids.len());
    book.bids.insert(insert_pos, entry);
}

pub fn add_ask(book: &mut OrderBook, order_id: u64, price: u64, owner: Pubkey) {
    let entry = OrderEntry { order_id, price, owner };
    let insert_pos = book.asks.iter()
        .position(|ask| ask.price > price)
        .unwrap_or(book.asks.len());
    book.asks.insert(insert_pos, entry);
}

pub fn remove_order(book: &mut OrderBook, order_id: u64) -> bool {
    if let Some(pos) = book.bids.iter().position(|entry| entry.order_id == order_id) {
        book.bids.remove(pos);
        return true;
    }

    if let Some(pos) = book.asks.iter().position(|entry| entry.order_id == order_id) {
        book.asks.remove(pos);
        return true;
    }

    false
}

pub fn best_bid(book: &OrderBook) -> Option<&OrderEntry> {
    book.bids.first()
}

pub fn best_ask(book: &OrderBook) -> Option<&OrderEntry> {
    book.asks.first()
}
