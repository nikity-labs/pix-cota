// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract FundShare is ERC20 {
    error InvalidSubscription();
    error UnauthorizedIssuer();
    error PaymentAlreadyUsed();
    error TransfersDisabled();
    error InvalidRedemption();

    address public immutable issuer;
    mapping(bytes32 => uint256) public subscriptionBlocks;
    mapping(address => mapping(bytes32 => uint256)) public redemptionBlocks;

    event Subscribed(bytes32 indexed paymentId, address indexed holder, uint256 units);
    event Redeemed(bytes32 indexed requestId, address indexed holder, uint256 units, uint256 priceCents);

    uint256 public constant sharePriceCents = 10_000;

    constructor(address issuer_) ERC20("Fundo Exemplo (ficticio)", "COTA") {
        if (issuer_ == address(0)) revert UnauthorizedIssuer();
        issuer = issuer_;
    }

    function decimals() public pure override returns (uint8) {
        return 4;
    }

    function subscribe(address holder, uint256 units, bytes32 paymentId) external {
        if (msg.sender != issuer) revert UnauthorizedIssuer();
        if (holder == address(0) || units == 0 || paymentId == bytes32(0)) {
            revert InvalidSubscription();
        }
        if (subscriptionBlocks[paymentId] != 0) revert PaymentAlreadyUsed();

        subscriptionBlocks[paymentId] = block.number;
        _mint(holder, units);
        emit Subscribed(paymentId, holder, units);
    }

    function redeem(uint256 units, bytes32 requestId) external {
        if (units == 0 || requestId == bytes32(0) || redemptionBlocks[msg.sender][requestId] != 0) {
            revert InvalidRedemption();
        }

        redemptionBlocks[msg.sender][requestId] = block.number;
        _burn(msg.sender, units);
        emit Redeemed(requestId, msg.sender, units, sharePriceCents);
    }

    function _update(address from, address to, uint256 units) internal override {
        if (from != address(0) && to != address(0)) revert TransfersDisabled();
        super._update(from, to, units);
    }
}
