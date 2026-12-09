use crate::custody::{IAccountBoundCustodyDispatcher, IAccountBoundCustodyDispatcherTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_caller_address,
    stop_cheat_caller_address,
};
use starknet::ContractAddress;

#[starknet::interface]
trait IFixtureToken<T> {
    fn mint(ref self: T, account: ContractAddress, amount: u256);
    fn approve(ref self: T, spender: ContractAddress, amount: u256) -> bool;
    fn balance_of(self: @T, account: ContractAddress) -> u256;
}

fn setup() -> (IFixtureTokenDispatcher, IAccountBoundCustodyDispatcher, ContractAddress) {
    let alice: ContractAddress = 0x111.try_into().unwrap();
    let name: ByteArray = "Mock USD";
    let symbol: ByteArray = "mUSD";
    let mut calldata = array![];
    name.serialize(ref calldata);
    symbol.serialize(ref calldata);
    let (token_address, _) = declare("TestToken").unwrap().contract_class().deploy(@calldata).unwrap();
    let (custody_address, _) = declare("AccountBoundCustody")
        .unwrap()
        .contract_class()
        .deploy(@array![token_address.into(), alice.into()])
        .unwrap();
    let mut token = IFixtureTokenDispatcher { contract_address: token_address };
    token.mint(alice, 1000);
    start_cheat_caller_address(token_address, alice);
    assert(token.approve(custody_address, 100), 'APPROVAL_FAILED');
    stop_cheat_caller_address(token_address);
    (token, IAccountBoundCustodyDispatcher { contract_address: custody_address }, alice)
}

#[test]
fn deposit_and_withdraw_same_account() {
    let (token, mut custody, alice) = setup();
    start_cheat_caller_address(custody.contract_address, alice);
    let id = custody.deposit(100);
    assert_eq!(custody.receipt_amount(id), 100);
    assert_eq!(token.balance_of(alice), 900);
    assert_eq!(token.balance_of(custody.contract_address), 100);
    custody.withdraw(id);
    assert_eq!(custody.receipt_amount(id), 0);
    assert_eq!(token.balance_of(alice), 1000);
    assert_eq!(token.balance_of(custody.contract_address), 0);
    stop_cheat_caller_address(custody.contract_address);
}

#[test]
#[should_panic(expected: 'NOT_DEPOSITOR')]
fn other_account_cannot_redeem() {
    let (_, mut custody, alice) = setup();
    start_cheat_caller_address(custody.contract_address, alice);
    let id = custody.deposit(100);
    stop_cheat_caller_address(custody.contract_address);
    let bob: ContractAddress = 0x222.try_into().unwrap();
    start_cheat_caller_address(custody.contract_address, bob);
    custody.withdraw(id);
}

#[test]
#[should_panic(expected: 'NO_ACTIVE_RECEIPT')]
fn receipt_cannot_be_used_twice() {
    let (_, mut custody, alice) = setup();
    start_cheat_caller_address(custody.contract_address, alice);
    let id = custody.deposit(100);
    custody.withdraw(id);
    custody.withdraw(id);
}

#[test]
#[should_panic(expected: 'NOT_DEPOSITOR')]
fn other_account_cannot_deposit() {
    let (_, mut custody, _) = setup();
    let bob: ContractAddress = 0x222.try_into().unwrap();
    start_cheat_caller_address(custody.contract_address, bob);
    let _id = custody.deposit(100);
}
