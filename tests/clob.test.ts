import { describe, test, before } from "node:test";
import assert from "node:assert";
import { connect, Connection, TOKEN_EXTENSIONS_PROGRAM } from "solana-kite";
import {
  type TransactionSigner,
  type Address,
  lamports,
  generateKeyPairSigner,
} from "@solana/kit";
import {
  getInitializeMarketInstructionAsync,
  getCreateUserAccountInstructionAsync,
  getPlaceOrderInstructionAsync,
  getCancelOrderInstructionAsync,
  getSettleFundsInstructionAsync,
} from "../dist/clob-client/instructions/index.js";
import {
  fetchMarket,
  fetchOrderBook,
  fetchOrder,
  fetchUserAccount,
} from "../dist/clob-client/accounts/index.js";
import { CLOB_PROGRAM_ADDRESS } from "../dist/clob-client/programs/index.js";
import { OrderSide, OrderStatus } from "../dist/clob-client/types/index.js";

const ONE_SOL = lamports(1_000_000_000n);

describe("CLOB", () => {
  let connection: Connection;
  let authority: TransactionSigner;
  let trader1: TransactionSigner;
  let trader2: TransactionSigner;
  let baseMint: Address;
  let quoteMint: Address;
  let marketAddress: Address;
  let orderBookAddress: Address;
  let baseVault: Address;
  let quoteVault: Address;

  before(async () => {
    connection = await connect();

    [authority, trader1, trader2] = await connection.createWallets(3, {
      airdropAmount: ONE_SOL,
    });

    // Create test mints. The trading pair is BASE/QUOTE, meaning:
    // - base token is the asset being traded
    // - quote token is the pricing currency (e.g. FOO/BAR = price of FOO in BAR)
    baseMint = await connection.createTokenMint({
      mintAuthority: authority,
      decimals: 9,
      name: "Base Token",
      symbol: "BASE",
      uri: "https://example.com/base-token",
    });

    quoteMint = await connection.createTokenMint({
      mintAuthority: authority,
      decimals: 9,
      name: "Quote Token",
      symbol: "QUOTE",
      uri: "https://example.com/quote-token",
    });

    // Derive market PDA
    const marketPDA = await connection.getPDAAndBump(CLOB_PROGRAM_ADDRESS, [
      "market",
      baseMint,
      quoteMint,
    ]);
    marketAddress = marketPDA.pda;

    const orderBookPDA = await connection.getPDAAndBump(CLOB_PROGRAM_ADDRESS, [
      "order_book",
      marketAddress,
    ]);
    orderBookAddress = orderBookPDA.pda;
  });

  test("initializes a market", async () => {
    // Create vault keypairs
    const baseVaultKeypair = await generateKeyPairSigner();
    const quoteVaultKeypair = await generateKeyPairSigner();

    const instruction = await getInitializeMarketInstructionAsync({
      baseMint,
      quoteMint,
      baseVault: baseVaultKeypair,
      quoteVault: quoteVaultKeypair,
      authority: authority,
      feeBasisPoints: 10,
      tickSize: 1n,
      minOrderSize: 1n,
      tokenProgram: TOKEN_EXTENSIONS_PROGRAM,
    });

    await connection.sendTransactionFromInstructions({
      feePayer: authority,
      instructions: [instruction],
    });

    // Verify market was created
    const marketAccount = await fetchMarket(connection.rpc, marketAddress);
    assert.strictEqual(
      marketAccount.data.baseMint,
      baseMint,
      "Base mint should match",
    );
    assert.strictEqual(
      marketAccount.data.quoteMint,
      quoteMint,
      "Quote mint should match",
    );
    assert.strictEqual(
      marketAccount.data.feeBasisPoints,
      10,
      "Fee basis points should be 10",
    );

    // Store vault addresses for later use
    baseVault = marketAccount.data.baseVault;
    quoteVault = marketAccount.data.quoteVault;
  });

  test("creates user accounts", async () => {
    const userAccountPDA = await connection.getPDAAndBump(
      CLOB_PROGRAM_ADDRESS,
      ["user", marketAddress, trader1.address],
    );
    const userAccount1 = userAccountPDA.pda;

    const instruction = await getCreateUserAccountInstructionAsync({
      market: marketAddress,
      owner: trader1 as any,
    });

    await connection.sendTransactionFromInstructions({
      feePayer: trader1,
      instructions: [instruction],
    });

    // Verify user account was created
    const account = await fetchUserAccount(connection.rpc, userAccount1);
    assert.strictEqual(
      account.data.market,
      marketAddress,
      "Market address should match",
    );
    assert.strictEqual(
      account.data.owner,
      trader1.address,
      "Owner should match",
    );
  });

  test("places a bid order", async () => {
    // Mint tokens to trader1 (quote tokens for buying) and create base account
    await connection.mintTokens(
      quoteMint,
      authority,
      1000n * 10n ** 9n,
      trader1.address,
    );
    await connection.mintTokens(baseMint, authority, 0n, trader1.address); // Create empty base account

    // Get token account addresses
    const trader1QuoteAccount = await connection.getTokenAccountAddress(
      trader1.address,
      quoteMint,
      true,
    );
    const trader1BaseAccount = await connection.getTokenAccountAddress(
      trader1.address,
      baseMint,
      true,
    );

    const userAccountPDA = await connection.getPDAAndBump(
      CLOB_PROGRAM_ADDRESS,
      ["user", marketAddress, trader1.address],
    );
    const userAccountAddress = userAccountPDA.pda;

    // Get next order ID from order book
    const orderBookAccount = await fetchOrderBook(
      connection.rpc,
      orderBookAddress,
    );
    const orderId = orderBookAccount.data.nextOrderId;

    // Derive order PDA
    const orderIdBytes = new Uint8Array(new BigUint64Array([orderId]).buffer);
    const orderPDA = await connection.getPDAAndBump(CLOB_PROGRAM_ADDRESS, [
      "order",
      marketAddress,
      orderIdBytes,
    ]);
    const orderAddress = orderPDA.pda;

    const instruction = await getPlaceOrderInstructionAsync({
      market: marketAddress,
      orderBook: orderBookAddress,
      order: orderAddress,
      userAccount: userAccountAddress,
      baseVault,
      quoteVault,
      userBaseAccount: trader1BaseAccount,
      userQuoteAccount: trader1QuoteAccount,
      baseMint,
      quoteMint,
      owner: trader1 as any,
      side: OrderSide.Bid,
      price: 100n,
      quantity: 10n,
      tokenProgram: TOKEN_EXTENSIONS_PROGRAM,
    });

    await connection.sendTransactionFromInstructions({
      feePayer: trader1,
      instructions: [instruction],
    });

    // Verify order was created
    const orderAccount = await fetchOrder(connection.rpc, orderAddress);
    assert.strictEqual(
      orderAccount.data.price,
      100n,
      "Order price should be 100",
    );
    assert.strictEqual(
      orderAccount.data.originalQuantity,
      10n,
      "Order quantity should be 10",
    );
    assert.strictEqual(
      orderAccount.data.side,
      OrderSide.Bid,
      "Order side should be Bid",
    );
  });

  test("places an ask order", async () => {
    // Mint tokens to trader2 (base tokens for selling) and create quote account
    await connection.mintTokens(
      baseMint,
      authority,
      1000n * 10n ** 9n,
      trader2.address,
    );
    await connection.mintTokens(quoteMint, authority, 0n, trader2.address); // Create empty quote account

    // Get token account addresses
    const trader2BaseAccount = await connection.getTokenAccountAddress(
      trader2.address,
      baseMint,
      true,
    );
    const trader2QuoteAccount = await connection.getTokenAccountAddress(
      trader2.address,
      quoteMint,
      true,
    );

    // Create user account for trader2
    const userAccount2PDA = await connection.getPDAAndBump(
      CLOB_PROGRAM_ADDRESS,
      ["user", marketAddress, trader2.address],
    );
    const userAccount2 = userAccount2PDA.pda;

    const createUserInstruction = await getCreateUserAccountInstructionAsync({
      market: marketAddress,
      owner: trader2 as any,
    });

    await connection.sendTransactionFromInstructions({
      feePayer: trader2,
      instructions: [createUserInstruction],
    });

    // Get next order ID from order book
    const orderBookAccount = await fetchOrderBook(
      connection.rpc,
      orderBookAddress,
    );
    const orderId = orderBookAccount.data.nextOrderId;

    // Derive order PDA
    const orderIdBytes = new Uint8Array(new BigUint64Array([orderId]).buffer);
    const orderPDA = await connection.getPDAAndBump(CLOB_PROGRAM_ADDRESS, [
      "order",
      marketAddress,
      orderIdBytes,
    ]);
    const orderAddress = orderPDA.pda;

    const instruction = await getPlaceOrderInstructionAsync({
      market: marketAddress,
      orderBook: orderBookAddress,
      order: orderAddress,
      userAccount: userAccount2,
      baseVault,
      quoteVault,
      userBaseAccount: trader2BaseAccount,
      userQuoteAccount: trader2QuoteAccount,
      baseMint,
      quoteMint,
      owner: trader2 as any,
      side: OrderSide.Ask,
      price: 100n,
      quantity: 5n,
      tokenProgram: TOKEN_EXTENSIONS_PROGRAM,
    });

    await connection.sendTransactionFromInstructions({
      feePayer: trader2,
      instructions: [instruction],
    });

    // Verify order was created
    const orderAccount = await fetchOrder(connection.rpc, orderAddress);
    assert.strictEqual(
      orderAccount.data.price,
      100n,
      "Order price should be 100",
    );
    assert.strictEqual(
      orderAccount.data.originalQuantity,
      5n,
      "Order quantity should be 5",
    );
    assert.strictEqual(
      orderAccount.data.side,
      OrderSide.Ask,
      "Order side should be Ask",
    );
  });

  test("cancels an order", async () => {
    // Get the last order ID (trader2's ask order)
    const orderBookAccount = await fetchOrderBook(
      connection.rpc,
      orderBookAddress,
    );
    const orderId = orderBookAccount.data.nextOrderId - 1n;

    // Derive order PDA
    const orderIdBytes = new Uint8Array(new BigUint64Array([orderId]).buffer);
    const orderPDA = await connection.getPDAAndBump(CLOB_PROGRAM_ADDRESS, [
      "order",
      marketAddress,
      orderIdBytes,
    ]);
    const orderAddress = orderPDA.pda;

    const userAccountPDA = await connection.getPDAAndBump(
      CLOB_PROGRAM_ADDRESS,
      ["user", marketAddress, trader2.address],
    );
    const userAccountAddress = userAccountPDA.pda;

    const instruction = await getCancelOrderInstructionAsync({
      market: marketAddress,
      orderBook: orderBookAddress,
      order: orderAddress,
      userAccount: userAccountAddress,
      owner: trader2 as any,
    });

    await connection.sendTransactionFromInstructions({
      feePayer: trader2,
      instructions: [instruction],
    });

    // Verify order was cancelled
    const orderAccount = await fetchOrder(connection.rpc, orderAddress);
    assert.strictEqual(
      orderAccount.data.status,
      OrderStatus.Cancelled,
      "Order status should be Cancelled",
    );
  });

  test("settles funds", async () => {
    const userAccountPDA = await connection.getPDAAndBump(
      CLOB_PROGRAM_ADDRESS,
      ["user", marketAddress, trader1.address],
    );
    const userAccountAddress = userAccountPDA.pda;

    const trader1BaseAccount = await connection.getTokenAccountAddress(
      trader1.address,
      baseMint,
      true,
    );
    const trader1QuoteAccount = await connection.getTokenAccountAddress(
      trader1.address,
      quoteMint,
      true,
    );

    const instruction = await getSettleFundsInstructionAsync({
      market: marketAddress,
      userAccount: userAccountAddress,
      baseVault,
      quoteVault,
      userBaseAccount: trader1BaseAccount,
      userQuoteAccount: trader1QuoteAccount,
      baseMint,
      quoteMint,
      owner: trader1 as any,
      tokenProgram: TOKEN_EXTENSIONS_PROGRAM,
    });

    await connection.sendTransactionFromInstructions({
      feePayer: trader1,
      instructions: [instruction],
    });

    // Verify funds were settled
    const userAccount = await fetchUserAccount(
      connection.rpc,
      userAccountAddress,
    );
    assert.strictEqual(
      userAccount.data.unsettledBase,
      0n,
      "Unsettled base should be 0",
    );
    assert.strictEqual(
      userAccount.data.unsettledQuote,
      0n,
      "Unsettled quote should be 0",
    );
  });
});
