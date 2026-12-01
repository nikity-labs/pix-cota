import { keccak256, parseAbi, stringToHex } from "viem";
import {
  entryPoint07Address,
  formatUserOperation,
  getUserOperationHash,
  type RpcUserOperation,
} from "viem/account-abstraction";
import { baseSepolia } from "viem/chains";

export const redemptionAbi = parseAbi([
  "function sharePriceCents() view returns (uint256)",
  "function redeem(uint256 units, bytes32 requestId)",
  "function redemptionBlocks(address holder, bytes32 requestId) view returns (uint256)",
  "event Redeemed(bytes32 indexed requestId, address indexed holder, uint256 units, uint256 priceCents)",
]);

export const redemptionId = (id: string) => keccak256(stringToHex(id));

export const redemptionOperationHash = (operation: RpcUserOperation) =>
  getUserOperationHash({
    userOperation: formatUserOperation(operation),
    chainId: baseSepolia.id,
    entryPointAddress: entryPoint07Address,
    entryPointVersion: "0.7",
  });
