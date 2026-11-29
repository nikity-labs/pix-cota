import { existsSync } from "node:fs";
import { artifacts } from "hardhat";
import {
  concatHex,
  encodeDeployData,
  getContractAddress,
  isAddressEqual,
  isHex,
  keccak256,
  parseAbi,
  stringToHex,
} from "viem";
import { chain, publicClient } from "../src/shared/kernel";
import { sponsoredKernel } from "../src/worker/wallet";

if (existsSync(".dev.vars")) process.loadEnvFile(".dev.vars");
const key = process.env.ISSUER_PRIVATE_KEY;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key))
  throw new Error("Configure ISSUER_PRIVATE_KEY para um emissor de teste em .dev.vars.");
const apiKey = process.env.PIMLICO_API_KEY;
if (!apiKey || apiKey === "local-demo") throw new Error("Configure PIMLICO_API_KEY em .dev.vars.");
if ((await publicClient.getChainId()) !== chain.id) throw new Error("Rede Base Sepolia esperada.");

const { abi, bytecode } = await artifacts.readArtifact("FundShare");
if (!isHex(bytecode)) throw new Error("Bytecode do contrato inválido.");

// The deterministic deployment proxy reverts if CREATE2 fails, so the bundler must
// estimate enough gas for deployment. https://eips.ethereum.org/EIPS/eip-7997
const factory = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
const salt = keccak256(stringToHex("pix-cota:fund-share"));
try {
  const client = await sponsoredKernel(apiKey, `0x${key.slice(2)}`);
  const issuer = client.account.address;
  const initCode = encodeDeployData({ abi, bytecode, args: [issuer] });
  const address = getContractAddress({
    opcode: "CREATE2",
    from: factory,
    salt,
    bytecode: initCode,
  });
  let blockNumber = await publicClient.getBlockNumber({ cacheTime: 0 });
  if (!(await publicClient.getCode({ address, blockNumber }))) {
    const hash = await client.sendUserOperation({
      calls: [{ to: factory, data: concatHex([salt, initCode]) }],
    });
    const result = await client.waitForUserOperationReceipt({ hash });
    if (!result.success) throw new Error("Publicação revertida na Base Sepolia.");
    const confirmed = await publicClient.waitForTransactionReceipt({
      hash: result.receipt.transactionHash,
      confirmations: 2,
    });
    blockNumber = confirmed.blockNumber;
    console.log(`DEPLOY_TX_HASH=${confirmed.transactionHash}`);
  }
  const actualIssuer = await publicClient.readContract({
    address,
    abi: parseAbi(["function issuer() view returns (address)"]),
    functionName: "issuer",
    blockNumber,
  });
  if (!isAddressEqual(actualIssuer, issuer)) throw new Error("Emissor do contrato não confere.");
  console.log(`FUND_SHARE_ADDRESS=${address}`);
} catch (error) {
  // oxlint-disable-next-line preserve-caught-error -- SDK errors can contain the Pimlico key.
  throw new Error(String(error).replaceAll(apiKey, "[redigido]").replaceAll(key, "[redigido]"));
}
