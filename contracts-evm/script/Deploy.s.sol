// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {MultiCollectionStaking} from "../src/MultiCollectionStaking.sol";

/// Usage (testnet first!):
///   forge script script/Deploy.s.sol --rpc-url $RPC_URL --account <keystore> --broadcast
contract Deploy is Script {
    address constant TREASURY = 0xCa89AE48a5C61D13E78236DAA4Ac29EE588ea475;

    function run() external returns (MultiCollectionStaking staking) {
        uint256 feePerNft = vm.envOr("FEE_PER_NFT_WEI", uint256(0.0002 ether));
        uint256 maxFeePerTx = vm.envOr("MAX_FEE_PER_TX_WEI", uint256(0.002 ether));
        vm.startBroadcast();
        staking = new MultiCollectionStaking(TREASURY, TREASURY, feePerNft, maxFeePerTx);
        vm.stopBroadcast();
        console2.log("MultiCollectionStaking:", address(staking));
    }
}
