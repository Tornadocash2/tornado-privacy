//! Local research fixture: one fixed depositor, one trusted mock token.
//! Public receipts are not private notes. No third-party payouts or proof bypasses.
use starknet::ContractAddress;

#[starknet::interface]
pub trait IAccountBoundCustody<T> {
    fn deposit(ref self: T, amount: u256) -> u64;
    fn withdraw(ref self: T, receipt_id: u64);
    fn receipt_amount(self: @T, receipt_id: u64) -> u256;
}

#[starknet::interface]
pub trait IMockERC20<T> {
    fn transfer_from(
        ref self: T, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn transfer(ref self: T, recipient: ContractAddress, amount: u256) -> bool;
}

#[starknet::contract]
pub mod AccountBoundCustody {
    use super::{IAccountBoundCustody, IMockERC20Dispatcher, IMockERC20DispatcherTrait};
    use starknet::{ContractAddress, get_caller_address, get_contract_address};
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };

    #[storage]
    struct Storage {
        token: ContractAddress,
        depositor: ContractAddress,
        next_receipt: u64,
        receipts: Map<u64, u256>,
        entered: bool,
    }

    #[constructor]
    fn constructor(ref self: ContractState, token: ContractAddress, depositor: ContractAddress) {
        assert(token != 0.try_into().unwrap(), 'ZERO_TOKEN');
        assert(depositor != 0.try_into().unwrap(), 'ZERO_DEPOSITOR');
        self.token.write(token);
        self.depositor.write(depositor);
        self.next_receipt.write(1);
    }

    #[abi(embed_v0)]
    impl CustodyImpl of IAccountBoundCustody<ContractState> {
        fn deposit(ref self: ContractState, amount: u256) -> u64 {
            let owner = self.depositor.read();
            assert(get_caller_address() == owner, 'NOT_DEPOSITOR');
            assert(amount > 0, 'ZERO_AMOUNT');
            assert(!self.entered.read(), 'REENTRANCY');
            self.entered.write(true);
            let id = self.next_receipt.read();
            self.next_receipt.write(id + 1);
            self.receipts.write(id, amount);
            let mut token = IMockERC20Dispatcher { contract_address: self.token.read() };
            assert(token.transfer_from(owner, get_contract_address(), amount), 'TRANSFER_FAILED');
            self.entered.write(false);
            id
        }

        fn withdraw(ref self: ContractState, receipt_id: u64) {
            let owner = self.depositor.read();
            assert(get_caller_address() == owner, 'NOT_DEPOSITOR');
            assert(!self.entered.read(), 'REENTRANCY');
            let amount = self.receipts.read(receipt_id);
            assert(amount > 0, 'NO_ACTIVE_RECEIPT');
            self.entered.write(true);
            self.receipts.write(receipt_id, 0);
            let mut token = IMockERC20Dispatcher { contract_address: self.token.read() };
            assert(token.transfer(owner, amount), 'TRANSFER_FAILED');
            self.entered.write(false);
        }

        fn receipt_amount(self: @ContractState, receipt_id: u64) -> u256 {
            self.receipts.read(receipt_id)
        }
    }
}
