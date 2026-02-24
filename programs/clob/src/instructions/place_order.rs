use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface, transfer_checked, TransferChecked};

use crate::state::{Market, OrderBook, ORDER_BOOK_SEED, Order, ORDER_SEED, UserAccount, USER_ACCOUNT_SEED, OrderSide, OrderStatus, add_bid, add_ask, add_open_order};
use crate::errors::ErrorCode;

pub fn place_order(
    context: Context<PlaceOrderAccountConstraints>,
    side: OrderSide,
    price: u64,
    quantity: u64,
) -> Result<()> {
    let market = &context.accounts.market;

    require!(market.is_active, ErrorCode::MarketPaused);
    require!(price > 0, ErrorCode::InvalidPrice);
    require!(price % market.tick_size == 0, ErrorCode::InvalidTickSize);
    require!(quantity >= market.min_order_size, ErrorCode::BelowMinOrderSize);

    let order_book = &mut context.accounts.order_book;
    require!(
        order_book.bids.len() + order_book.asks.len() < 200,
        ErrorCode::OrderBookFull
    );

    let user_account = &mut context.accounts.user_account;
    require!(
        user_account.open_orders.len() < 20,
        ErrorCode::TooManyOpenOrders
    );

    let order_id = order_book.next_order_id;
    order_book.next_order_id = order_book.next_order_id.saturating_add(1);

    let order = &mut context.accounts.order;
    order.market = market.key();
    order.owner = context.accounts.owner.key();
    order.order_id = order_id;
    order.side = side;
    order.price = price;
    order.original_quantity = quantity;
    order.filled_quantity = 0;
    order.status = OrderStatus::Open;
    order.timestamp = Clock::get()?.unix_timestamp;
    order.bump = context.bumps.order;

    let (source_account, decimals) = match side {
        OrderSide::Bid => (
            context.accounts.user_quote_account.to_account_info(),
            context.accounts.quote_mint.decimals,
        ),
        OrderSide::Ask => (
            context.accounts.user_base_account.to_account_info(),
            context.accounts.base_mint.decimals,
        ),
    };

    let vault = match side {
        OrderSide::Bid => context.accounts.quote_vault.to_account_info(),
        OrderSide::Ask => context.accounts.base_vault.to_account_info(),
    };

    let transfer_amount = match side {
        OrderSide::Bid => price
            .checked_mul(quantity)
            .ok_or(ErrorCode::NumericalOverflow)?,
        OrderSide::Ask => quantity,
    };

    transfer_checked(
        CpiContext::new(
            context.accounts.token_program.to_account_info(),
            TransferChecked {
                from: source_account,
                mint: match side {
                    OrderSide::Bid => context.accounts.quote_mint.to_account_info(),
                    OrderSide::Ask => context.accounts.base_mint.to_account_info(),
                },
                to: vault,
                authority: context.accounts.owner.to_account_info(),
            },
        ),
        transfer_amount,
        decimals,
    )?;

    match side {
        OrderSide::Bid => add_bid(order_book, order_id, price, context.accounts.owner.key()),
        OrderSide::Ask => add_ask(order_book, order_id, price, context.accounts.owner.key()),
    }

    add_open_order(user_account, order_id);

    Ok(())
}

#[derive(Accounts)]
#[instruction(side: OrderSide, price: u64, quantity: u64)]
pub struct PlaceOrderAccountConstraints<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,

    #[account(
        mut,
        seeds = [ORDER_BOOK_SEED, market.key().as_ref()],
        bump = order_book.bump
    )]
    pub order_book: Account<'info, OrderBook>,

    #[account(
        init,
        payer = owner,
        space = Order::DISCRIMINATOR.len() + Order::INIT_SPACE,
        seeds = [ORDER_SEED, market.key().as_ref(), order_book.next_order_id.to_le_bytes().as_ref()],
        bump
    )]
    pub order: Account<'info, Order>,

    #[account(
        mut,
        seeds = [USER_ACCOUNT_SEED, market.key().as_ref(), owner.key().as_ref()],
        bump = user_account.bump
    )]
    pub user_account: Account<'info, UserAccount>,

    #[account(mut)]
    pub base_vault: InterfaceAccount<'info, TokenAccount>,

    #[account(mut)]
    pub quote_vault: InterfaceAccount<'info, TokenAccount>,

    #[account(mut)]
    pub user_base_account: InterfaceAccount<'info, TokenAccount>,

    #[account(mut)]
    pub user_quote_account: InterfaceAccount<'info, TokenAccount>,

    pub base_mint: InterfaceAccount<'info, Mint>,

    pub quote_mint: InterfaceAccount<'info, Mint>,

    #[account(mut)]
    pub owner: Signer<'info>,

    pub token_program: Interface<'info, TokenInterface>,

    pub system_program: Program<'info, System>,
}
