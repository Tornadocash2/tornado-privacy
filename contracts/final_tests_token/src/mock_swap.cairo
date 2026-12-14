use starknet::ContractAddress;

#[derive(Drop, Serde)]
pub struct OpenNoteDeposit {
    pub note_id: felt252,
    pub token: ContractAddress,
    pub amount: u128,
}

/// Test-only 1:1 exchange from STRK into a separately funded test token.
#[starknet::contract]
pub mod MockSwap {
    use openzeppelin::interfaces::token::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use starknet::{ContractAddress, get_caller_address, get_contract_address};
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use super::OpenNoteDeposit;

    #[storage]
    struct Storage {
        pool: ContractAddress,
        in_token: ContractAddress,
        out_token: ContractAddress,
        consumed_in: u256,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        pool: ContractAddress,
        in_token: ContractAddress,
        out_token: ContractAddress,
    ) {
        assert(pool != in_token && pool != out_token && in_token != out_token, 'BAD_ADDRESSES');
        self.pool.write(pool);
        self.in_token.write(in_token);
        self.out_token.write(out_token);
    }

    #[external(v0)]
    fn privacy_invoke(
        ref self: ContractState, in_amount: u128, note_id: felt252,
    ) -> Span<OpenNoteDeposit> {
        let pool = self.pool.read();
        assert(get_caller_address() == pool, 'ONLY_POOL');
        assert(in_amount > 0, 'ZERO_AMOUNT');
        let in_token = IERC20Dispatcher { contract_address: self.in_token.read() };
        let out_token_addr = self.out_token.read();
        let out_token = IERC20Dispatcher { contract_address: out_token_addr };
        let self_addr = get_contract_address();
        let consumed = self.consumed_in.read();
        let new_consumed = consumed + in_amount.into();
        assert(in_token.balance_of(account: self_addr) >= new_consumed, 'NO_INPUT');
        assert(out_token.balance_of(account: self_addr) >= in_amount.into(), 'NO_OUTPUT');
        self.consumed_in.write(new_consumed);
        out_token.approve(spender: pool, amount: in_amount.into());
        [OpenNoteDeposit { note_id, token: out_token_addr, amount: in_amount }].span()
    }
}
