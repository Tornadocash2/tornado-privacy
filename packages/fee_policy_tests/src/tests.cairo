use privacy::actions::{InvokeInput, ServerAction, TransferFromInput, TransferToInput};
use privacy::fee_policy::{deposit_fee, enforce_deposit_policy};
use starknet::ContractAddress;

const RELAYER: ContractAddress = 'RELAYER'.try_into().unwrap();
const USER: ContractAddress = 'USER'.try_into().unwrap();
const TOKEN: ContractAddress = 'TOKEN'.try_into().unwrap();
const OTHER_TOKEN: ContractAddress = 'OTHER_TOKEN'.try_into().unwrap();
const COLLECTOR: ContractAddress = 'COLLECTOR'.try_into().unwrap();

fn deposit_actions(fee: u128, fee_token: ContractAddress) -> Array<ServerAction> {
    array![
        ServerAction::TransferFrom(TransferFromInput { from_addr: USER, token: TOKEN, amount: 101 }),
        ServerAction::TransferTo(
            TransferToInput { to_addr: COLLECTOR, token: fee_token, amount: fee },
        ),
    ]
}

#[test]
fn rounds_one_percent_up() {
    assert(deposit_fee(100, COLLECTOR) == 1, 'BAD_FEE_100');
    assert(deposit_fee(101, COLLECTOR) == 2, 'BAD_FEE_101');
    assert(deposit_fee(1000, COLLECTOR) == 10, 'BAD_FEE_1000');
}

#[test]
#[should_panic(expected: 'DEPOSIT_TOO_SMALL')]
fn rejects_a_deposit_that_would_leave_no_note() {
    deposit_fee(1, COLLECTOR);
}

#[test]
fn relayer_can_submit_exact_fee() {
    let actions = deposit_actions(2, TOKEN);
    enforce_deposit_policy(actions.span(), COLLECTOR, RELAYER, RELAYER);
}

#[test]
#[should_panic(expected: 'ONLY_TRUSTED_RELAYER')]
fn direct_caller_cannot_deposit_even_with_fee() {
    let actions = deposit_actions(2, TOKEN);
    enforce_deposit_policy(actions.span(), COLLECTOR, RELAYER, USER);
}

#[test]
#[should_panic(expected: 'ONLY_TRUSTED_RELAYER')]
fn deposits_fail_closed_before_relayer_configuration() {
    let actions = deposit_actions(2, TOKEN);
    enforce_deposit_policy(actions.span(), COLLECTOR, Zero::zero(), RELAYER);
}

#[test]
#[should_panic(expected: 'INVALID_DEPOSIT_FEE')]
fn relayer_cannot_submit_an_underpaid_deposit() {
    let actions = deposit_actions(1, TOKEN);
    enforce_deposit_policy(actions.span(), COLLECTOR, RELAYER, RELAYER);
}

#[test]
#[should_panic(expected: 'INVALID_DEPOSIT_FEE')]
fn relayer_cannot_pay_in_another_token() {
    let actions = deposit_actions(2, OTHER_TOKEN);
    enforce_deposit_policy(actions.span(), COLLECTOR, RELAYER, RELAYER);
}

#[test]
#[should_panic(expected: 'ONLY_TRUSTED_RELAYER')]
fn invoke_based_deposits_also_require_the_relayer() {
    let actions = array![
        ServerAction::Invoke(InvokeInput { contract_address: TOKEN, calldata: [].span() }),
    ];
    enforce_deposit_policy(actions.span(), COLLECTOR, RELAYER, USER);
}

#[test]
fn withdrawals_do_not_require_relayer() {
    let actions = array![
        ServerAction::TransferTo(
            TransferToInput { to_addr: USER, token: TOKEN, amount: 10 },
        ),
    ];
    enforce_deposit_policy(actions.span(), COLLECTOR, RELAYER, USER);
}
use core::num::traits::Zero;
