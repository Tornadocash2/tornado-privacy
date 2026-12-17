use core::num::traits::Zero;
use privacy::actions::ServerAction;
use privacy::errors;
use starknet::ContractAddress;

/// One percent, rounded up to the smallest token unit. A deposit must leave a positive note.
pub fn deposit_fee(amount: u128, collector: ContractAddress) -> u128 {
    assert(collector.is_non_zero(), errors::ZERO_FEE_COLLECTOR);
    let fee = amount / 100 + if amount % 100 == 0 { 0 } else { 1 };
    assert(fee < amount, errors::DEPOSIT_TOO_SMALL);
    fee
}

/// The contract calls this before applying proven actions. Direct deposits require one exact
/// private fee transfer in the same token; open-note deposits are charged when funded.
pub fn enforce_deposit_policy(
    actions: Span<ServerAction>,
    collector: ContractAddress,
    trusted_relayer: ContractAddress,
    caller: ContractAddress,
) {
    let mut inbound = false;
    let mut deposit_count: u32 = 0;
    let mut deposit_token: ContractAddress = Zero::zero();
    let mut deposit_amount: u128 = 0;
    let mut fee_count: u32 = 0;
    let mut fee_token: ContractAddress = Zero::zero();
    let mut fee_amount: u128 = 0;
    for action in actions {
        match *action {
            ServerAction::TransferFrom(input) => {
                inbound = true;
                deposit_count += 1;
                deposit_token = input.token;
                deposit_amount = input.amount;
            },
            ServerAction::EmitDeposit(_) => inbound = true,
            ServerAction::EmitOpenNoteCreated(_) => inbound = true,
            ServerAction::Invoke(_) => inbound = true,
            ServerAction::InvokeWithComputation(_) => inbound = true,
            ServerAction::TransferTo(input) => {
                if collector.is_non_zero() && input.to_addr == collector {
                    fee_count += 1;
                    fee_token = input.token;
                    fee_amount = input.amount;
                }
            },
            _ => {},
        }
    }
    if inbound {
        assert(
            trusted_relayer.is_non_zero() && caller == trusted_relayer,
            errors::ONLY_TRUSTED_RELAYER,
        );
    }
    if deposit_count > 0 {
        assert(deposit_count == 1, errors::MULTIPLE_DEPOSITS);
        let required_fee = deposit_fee(deposit_amount, collector);
        assert(
            fee_count == 1 && fee_token == deposit_token && fee_amount == required_fee,
            errors::INVALID_DEPOSIT_FEE,
        );
    }
}
