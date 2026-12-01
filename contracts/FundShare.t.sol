// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {FundShare} from "./FundShare.sol";

contract FundShareTest {
    function testFractionAndDuplicatePayment() public {
        FundShare fund = new FundShare(address(this));
        bytes32 payment = keccak256("one-payment");
        address holder = address(1);
        fund.subscribe(holder, 2500, payment);

        require(fund.decimals() == 4);
        require(fund.balanceOf(holder) == 2500);
        require(fund.subscriptionBlocks(payment) == block.number);
        (bool replay,) = address(fund).call(
            abi.encodeCall(FundShare.subscribe, (address(2), 2500, payment))
        );
        require(!replay);
        require(fund.totalSupply() == 2500 && fund.balanceOf(address(2)) == 0);
    }

    function testOnlyIssuerAndNoTransfers() public {
        FundShare fund = new FundShare(address(this));
        fund.subscribe(address(this), 1, keccak256("one-cent"));
        (bool transferred,) = address(fund).call(
            abi.encodeWithSignature("transfer(address,uint256)", address(2), 1)
        );
        require(!transferred);
        require(fund.balanceOf(address(this)) == 1);

        FundShare restricted = new FundShare(address(1));
        (bool minted,) = address(restricted).call(
            abi.encodeCall(FundShare.subscribe, (address(this), 1, keccak256("other-payment")))
        );
        require(!minted && restricted.totalSupply() == 0);
    }

    function testOnlyHolderCanBurnAndRedemptionCannotBeReplayed() public {
        FundShare fund = new FundShare(address(this));
        fund.subscribe(address(this), 3500, keccak256("purchase"));
        fund.subscribe(address(1), 1000, keccak256("another-purchase"));
        bytes32 request = keccak256("redemption");

        fund.redeem(2500, request);
        require(fund.redemptionBlocks(address(this), request) == block.number);
        require(fund.balanceOf(address(this)) == 1000);
        require(fund.balanceOf(address(1)) == 1000);

        (bool replay,) = address(fund).call(abi.encodeCall(FundShare.redeem, (1000, request)));
        (bool overdraft,) = address(fund).call(
            abi.encodeCall(FundShare.redeem, (1500, keccak256("overdraw")))
        );
        require(!replay && !overdraft && fund.totalSupply() == 2000);
    }
}
