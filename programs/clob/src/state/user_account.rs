use anchor_lang::prelude::*;

#[derive(InitSpace)]
#[account]
pub struct UserAccount {
    pub market: Pubkey,

    pub owner: Pubkey,

    pub unsettled_base: u64,

    pub unsettled_quote: u64,

    #[max_len(20)]
    pub open_orders: Vec<u64>,

    pub bump: u8,
}

pub const USER_ACCOUNT_SEED: &[u8] = b"user";

pub fn add_open_order(account: &mut UserAccount, order_id: u64) {
    if !account.open_orders.contains(&order_id) {
        account.open_orders.push(order_id);
    }
}

pub fn remove_open_order(account: &mut UserAccount, order_id: u64) {
    if let Some(pos) = account.open_orders.iter().position(|&id| id == order_id) {
        account.open_orders.remove(pos);
    }
}
