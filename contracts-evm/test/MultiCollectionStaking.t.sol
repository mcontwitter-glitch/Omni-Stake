// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MultiCollectionStaking} from "../src/MultiCollectionStaking.sol";

contract MockNFT is ERC721 {
    constructor() ERC721("Apex Mechs", "MECH") {}
    function mint(address to, uint256 id) external { _mint(to, id); }
}

contract MockToken is ERC20 {
    constructor() ERC20("Core Token", "CORE") {}
    function mint(address to, uint256 amt) external { _mint(to, amt); }
}

contract MultiCollectionStakingTest is Test {
    MultiCollectionStaking staking;
    MockNFT nft;
    MockToken reward;

    address constant TREASURY = 0xCa89AE48a5C61D13E78236DAA4Ac29EE588ea475;
    address founder = makeAddr("founder");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    uint256 constant FEE = 0.0002 ether;
    uint256 constant CAP = 0.001 ether; // cap hits at 5 NFTs
    uint256 constant DAILY = 10e18; // 10 tokens / NFT / day
    uint256 poolId;

    function setUp() public {
        staking = new MultiCollectionStaking(TREASURY, TREASURY, FEE, CAP);
        nft = new MockNFT();
        reward = new MockToken();
        for (uint256 i = 1; i <= 10; ++i) nft.mint(alice, i);
        for (uint256 i = 11; i <= 12; ++i) nft.mint(bob, i);
        reward.mint(founder, 1_000_000e18);
        vm.deal(alice, 10 ether);
        vm.deal(bob, 10 ether);

        vm.startPrank(founder);
        poolId = staking.createPool(address(nft), address(reward), DAILY, 0);
        reward.approve(address(staking), type(uint256).max);
        staking.fundRewards(poolId, 100_000e18);
        vm.stopPrank();

        vm.prank(alice);
        nft.setApprovalForAll(address(staking), true);
        vm.prank(bob);
        nft.setApprovalForAll(address(staking), true);
    }

    function _ids(uint256 a, uint256 b) internal pure returns (uint256[] memory ids) {
        ids = new uint256[](b - a + 1);
        for (uint256 i; i < ids.length; ++i) ids[i] = a + i;
    }

    function _one(uint256 id) internal pure returns (uint256[] memory ids) {
        ids = new uint256[](1);
        ids[0] = id;
    }

    // ---------------------------------------------------------------- creation & funding

    function test_CreatePool() public view {
        MultiCollectionStaking.Pool memory p = staking.getPool(poolId);
        assertEq(p.nftCollection, address(nft));
        assertEq(p.rewardToken, address(reward));
        assertEq(p.admin, founder);
        assertEq(p.dailyEmissionPerNft, DAILY);
        assertEq(p.rewardBalance, 100_000e18);
        assertEq(staking.poolCount(), 1);
        assertEq(staking.platformTreasury(), TREASURY);
    }

    function test_CreatePool_RevertsZeroAddress() public {
        vm.expectRevert(MultiCollectionStaking.ZeroAddress.selector);
        staking.createPool(address(0), address(reward), DAILY, 0);
    }

    function test_CreatePool_RevertsLockupTooLong() public {
        vm.expectRevert(MultiCollectionStaking.LockupTooLong.selector);
        staking.createPool(address(nft), address(reward), DAILY, 366 days);
    }

    function test_FundRewards_AnyoneCanFund() public {
        reward.mint(bob, 50e18);
        vm.startPrank(bob);
        reward.approve(address(staking), 50e18);
        staking.fundRewards(poolId, 50e18);
        vm.stopPrank();
        assertEq(staking.getPool(poolId).rewardBalance, 100_050e18);
    }

    // ---------------------------------------------------------------- stake

    function test_BatchStake() public {
        uint256[] memory ids = _ids(1, 3);
        vm.prank(alice);
        staking.batchStake{value: 3 * FEE}(poolId, ids);
        for (uint256 i = 1; i <= 3; ++i) assertEq(nft.ownerOf(i), address(staking));
        assertEq(staking.getPool(poolId).totalStaked, 3);
        assertEq(staking.stakedTokensOf(poolId, alice).length, 3);
        assertEq(TREASURY.balance, 3 * FEE);
    }

    function test_BatchStake_RevertsNotOwner() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MultiCollectionStaking.NotTokenOwner.selector, 1));
        staking.batchStake{value: FEE}(poolId, _one(1));
    }

    function test_BatchStake_RevertsEmpty() public {
        vm.prank(alice);
        vm.expectRevert(MultiCollectionStaking.EmptyBatch.selector);
        staking.batchStake(poolId, new uint256[](0));
    }

    function test_BatchStake_RevertsUnknownPool() public {
        vm.prank(alice);
        vm.expectRevert(MultiCollectionStaking.PoolNotFound.selector);
        staking.batchStake{value: FEE}(99, _one(1));
    }

    // ---------------------------------------------------------------- fees

    function test_FeeIsFlatPerNft() public view {
        assertEq(staking.quoteFee(1), FEE);
        assertEq(staking.quoteFee(4), 4 * FEE);
    }

    function test_FeeCapPerTx() public {
        assertEq(staking.quoteFee(10), CAP);
        uint256 before = alice.balance;
        vm.prank(alice);
        staking.batchStake{value: 1 ether}(poolId, _ids(1, 10)); // overpay -> refunded
        assertEq(TREASURY.balance, CAP);
        assertEq(alice.balance, before - CAP);
    }

    function test_Fee_RevertsInsufficient() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MultiCollectionStaking.InsufficientFee.selector, 2 * FEE, FEE));
        staking.batchStake{value: FEE}(poolId, _ids(1, 2));
    }

    function test_PlatformFees_OnlyOwnerAndCeiling() public {
        vm.expectRevert(MultiCollectionStaking.NotPlatformOwner.selector);
        staking.setPlatformFees(0, 0);
        vm.startPrank(TREASURY);
        vm.expectRevert(MultiCollectionStaking.FeeTooHigh.selector);
        staking.setPlatformFees(1 ether, 1 ether);
        staking.setPlatformFees(0, 0);
        vm.stopPrank();
        assertEq(staking.quoteFee(5), 0);
        vm.prank(alice);
        staking.batchStake(poolId, _one(1)); // free when fee = 0
    }

    // ---------------------------------------------------------------- rewards math

    function test_RewardAccrualOneDay() public {
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.warp(block.timestamp + 1 days);
        (uint256 total,) = staking.pendingRewards(poolId, _one(1));
        assertApproxEqAbs(total, DAILY, 1e6);
    }

    function test_MultiplierRewardMath() public {
        uint256[] memory ids = new uint256[](3);
        ids[0] = 1; ids[1] = 2; ids[2] = 3;
        uint32[] memory bps = new uint32[](3);
        bps[0] = 30_000; // 1:1 -> 3.0x
        bps[1] = 15_000; // rare -> 1.5x
        bps[2] = 0; // default 1.0x
        vm.prank(founder);
        staking.setTokenMultipliers(poolId, ids, bps);
        assertEq(staking.multiplierOf(poolId, 1), 30_000);
        assertEq(staking.multiplierOf(poolId, 3), 10_000);

        vm.prank(alice);
        staking.batchStake{value: 3 * FEE}(poolId, ids);
        vm.warp(block.timestamp + 2 days);
        (uint256 total, uint256[] memory per) = staking.pendingRewards(poolId, ids);
        assertApproxEqAbs(per[0], 60e18, 1e6);
        assertApproxEqAbs(per[1], 30e18, 1e6);
        assertApproxEqAbs(per[2], 20e18, 1e6);
        assertApproxEqAbs(total, 110e18, 1e6);
    }

    function test_Multiplier_RevertsOutOfRange() public {
        uint32[] memory bps = new uint32[](1);
        bps[0] = 100_001;
        vm.prank(founder);
        vm.expectRevert(abi.encodeWithSelector(MultiCollectionStaking.MultiplierOutOfRange.selector, uint32(100_001)));
        staking.setTokenMultipliers(poolId, _one(1), bps);
    }

    function test_MultiplierChangeWhileStakedSettlesFirst() public {
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.warp(block.timestamp + 1 days); // 10 earned at 1x
        uint32[] memory bps = new uint32[](1);
        bps[0] = 20_000;
        vm.prank(founder);
        staking.setTokenMultipliers(poolId, _one(1), bps);
        assertApproxEqAbs(staking.unclaimed(poolId, alice), 10e18, 1e6);
        vm.warp(block.timestamp + 1 days); // 20 more at 2x
        uint256 before = reward.balanceOf(alice);
        vm.prank(alice);
        staking.claimRewards{value: FEE}(poolId, _one(1));
        assertApproxEqAbs(reward.balanceOf(alice) - before, 30e18, 1e6);
    }

    function test_EmissionChangeIsNotRetroactive() public {
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.warp(block.timestamp + 1 days);
        vm.prank(founder);
        staking.setDailyEmission(poolId, 100e18);
        vm.warp(block.timestamp + 1 days);
        (uint256 total,) = staking.pendingRewards(poolId, _one(1));
        assertApproxEqAbs(total, 110e18, 1e6);
    }

    function testFuzz_AccrualLinear(uint32 secs, uint16 mult) public {
        uint32 m = uint32(bound(mult, 1_000, 100_000));
        uint256 dt = bound(secs, 1, 400 days);
        uint32[] memory bps = new uint32[](1);
        bps[0] = m;
        vm.prank(founder);
        staking.setTokenMultipliers(poolId, _one(1), bps);
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.warp(block.timestamp + dt);
        (uint256 total,) = staking.pendingRewards(poolId, _one(1));
        uint256 expected = (dt * DAILY * m) / (1 days * 10_000);
        assertApproxEqAbs(total, expected, 1e9);
    }

    // ---------------------------------------------------------------- claim

    function test_Claim() public {
        vm.prank(alice);
        staking.batchStake{value: 2 * FEE}(poolId, _ids(1, 2));
        vm.warp(block.timestamp + 3 days);
        vm.prank(alice);
        staking.claimRewards{value: 2 * FEE}(poolId, _ids(1, 2));
        assertApproxEqAbs(reward.balanceOf(alice), 60e18, 1e6);
        (uint256 total,) = staking.pendingRewards(poolId, _ids(1, 2));
        assertEq(total, 0);
        assertApproxEqAbs(staking.getPool(poolId).rewardBalance, 100_000e18 - 60e18, 1e6);
    }

    function test_Claim_RevertsNotStaker() public {
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MultiCollectionStaking.NotStaker.selector, 1));
        staking.claimRewards{value: FEE}(poolId, _one(1));
    }

    function test_Claim_PartialWhenUnderfunded_CarriesOwed() public {
        vm.prank(founder);
        staking.withdrawUnusedRewards(poolId, 100_000e18 - 5e18, founder); // leave 5
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.warp(block.timestamp + 1 days); // owes 10
        vm.prank(alice);
        staking.claimRewards{value: FEE}(poolId, _one(1));
        assertEq(reward.balanceOf(alice), 5e18);
        assertApproxEqAbs(staking.unclaimed(poolId, alice), 5e18, 1e6);
        vm.prank(founder);
        staking.fundRewards(poolId, 10e18);
        vm.prank(alice);
        staking.claimRewards{value: FEE}(poolId, new uint256[](0)); // pay carried balance only
        assertApproxEqAbs(reward.balanceOf(alice), 10e18, 1e6);
    }

    // ---------------------------------------------------------------- unstake & lockup

    function test_UnstakeReturnsNftAndPaysRewards() public {
        vm.prank(alice);
        staking.batchStake{value: 2 * FEE}(poolId, _ids(1, 2));
        vm.warp(block.timestamp + 1 days);
        vm.prank(alice);
        staking.batchUnstake{value: 2 * FEE}(poolId, _ids(1, 2));
        assertEq(nft.ownerOf(1), alice);
        assertEq(nft.ownerOf(2), alice);
        assertApproxEqAbs(reward.balanceOf(alice), 20e18, 1e6);
        assertEq(staking.getPool(poolId).totalStaked, 0);
        assertEq(staking.stakedTokensOf(poolId, alice).length, 0);
    }

    function test_Unstake_RevertsNotStaker() public {
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MultiCollectionStaking.NotStaker.selector, 1));
        staking.batchUnstake{value: FEE}(poolId, _one(1));
    }

    function test_LockupEnforced() public {
        vm.prank(founder);
        staking.setLockup(poolId, 7 days);
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        uint256 unlockAt = block.timestamp + 7 days;
        vm.warp(block.timestamp + 6 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MultiCollectionStaking.StillLocked.selector, 1, unlockAt));
        staking.batchUnstake{value: FEE}(poolId, _one(1));
        vm.warp(unlockAt);
        vm.prank(alice);
        staking.batchUnstake{value: FEE}(poolId, _one(1));
        assertEq(nft.ownerOf(1), alice);
    }

    function test_LockupLiftedWhenPaused() public {
        vm.prank(founder);
        staking.setLockup(poolId, 30 days);
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.prank(founder);
        staking.setPaused(poolId, true);
        vm.prank(alice);
        staking.batchUnstake{value: FEE}(poolId, _one(1));
        assertEq(nft.ownerOf(1), alice);
    }

    // ---------------------------------------------------------------- pause

    function test_PauseBlocksStakeAndFreezesEmissions() public {
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.warp(block.timestamp + 1 days);
        vm.prank(founder);
        staking.setPaused(poolId, true);
        vm.warp(block.timestamp + 5 days);
        (uint256 total,) = staking.pendingRewards(poolId, _one(1));
        assertApproxEqAbs(total, 10e18, 1e6); // no accrual while paused
        vm.prank(alice);
        vm.expectRevert(MultiCollectionStaking.PoolPaused.selector);
        staking.batchStake{value: FEE}(poolId, _one(2));
        vm.prank(founder);
        staking.setPaused(poolId, false);
        vm.warp(block.timestamp + 1 days);
        (total,) = staking.pendingRewards(poolId, _one(1));
        assertApproxEqAbs(total, 20e18, 1e6);
    }

    function test_AdminFunctions_OnlyAdmin() public {
        vm.startPrank(bob);
        vm.expectRevert(MultiCollectionStaking.NotPoolAdmin.selector);
        staking.setPaused(poolId, true);
        vm.expectRevert(MultiCollectionStaking.NotPoolAdmin.selector);
        staking.setDailyEmission(poolId, 1);
        vm.expectRevert(MultiCollectionStaking.NotPoolAdmin.selector);
        staking.setLockup(poolId, 1);
        vm.expectRevert(MultiCollectionStaking.NotPoolAdmin.selector);
        staking.withdrawUnusedRewards(poolId, 1, bob);
        vm.expectRevert(MultiCollectionStaking.NotPoolAdmin.selector);
        staking.transferPoolAdmin(poolId, bob);
        vm.stopPrank();
    }

    function test_TransferPoolAdmin() public {
        vm.prank(founder);
        staking.transferPoolAdmin(poolId, bob);
        assertEq(staking.getPool(poolId).admin, bob);
        vm.prank(bob);
        staking.setDailyEmission(poolId, 5e18);
        assertEq(staking.getPool(poolId).dailyEmissionPerNft, 5e18);
    }

    function test_WithdrawUnusedRewards() public {
        vm.prank(founder);
        staking.withdrawUnusedRewards(poolId, 1_000e18, founder);
        assertEq(staking.getPool(poolId).rewardBalance, 99_000e18);
        vm.prank(founder);
        vm.expectRevert(MultiCollectionStaking.AmountExceedsBalance.selector);
        staking.withdrawUnusedRewards(poolId, 1_000_000e18, founder);
    }

    // ---------------------------------------------------------------- emergency

    function test_EmergencyUnstake_WhenPausedForfeitsRewards() public {
        vm.prank(founder);
        staking.setLockup(poolId, 30 days);
        vm.prank(alice);
        staking.batchStake{value: 2 * FEE}(poolId, _ids(1, 2));
        vm.warp(block.timestamp + 1 days);
        vm.prank(founder);
        staking.setPaused(poolId, true);
        vm.prank(alice);
        staking.emergencyUnstake(poolId, _ids(1, 2)); // no fee
        assertEq(nft.ownerOf(1), alice);
        assertEq(nft.ownerOf(2), alice);
        assertEq(reward.balanceOf(alice), 0); // forfeited
        assertEq(staking.getPool(poolId).totalStaked, 0);
    }

    function test_EmergencyUnstake_WhenVaultEmptyBypassesLockup() public {
        vm.prank(founder);
        staking.setLockup(poolId, 30 days);
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.prank(founder);
        staking.withdrawUnusedRewards(poolId, 100_000e18, founder); // founder rugs the vault
        vm.prank(alice);
        staking.emergencyUnstake(poolId, _one(1));
        assertEq(nft.ownerOf(1), alice);
    }

    function test_EmergencyUnstake_RespectsLockupOnHealthyPool() public {
        vm.prank(founder);
        staking.setLockup(poolId, 30 days);
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.prank(alice);
        vm.expectRevert();
        staking.emergencyUnstake(poolId, _one(1));
    }

    function test_EmergencyUnstake_RevertsNotStaker() public {
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MultiCollectionStaking.NotStaker.selector, 1));
        staking.emergencyUnstake(poolId, _one(1));
    }

    // ---------------------------------------------------------------- multi-tenant isolation

    function test_MultiTenantIsolation() public {
        MockNFT nft2 = new MockNFT();
        MockToken reward2 = new MockToken();
        nft2.mint(bob, 1);
        reward2.mint(bob, 1_000e18);
        vm.startPrank(bob);
        uint256 pool2 = staking.createPool(address(nft2), address(reward2), 1e18, 0);
        reward2.approve(address(staking), 1_000e18);
        staking.fundRewards(pool2, 1_000e18);
        nft2.setApprovalForAll(address(staking), true);
        staking.batchStake{value: FEE}(pool2, _one(1));
        vm.stopPrank();
        vm.prank(alice);
        staking.batchStake{value: FEE}(poolId, _one(1)); // same tokenId, different collection
        vm.warp(block.timestamp + 1 days);
        (uint256 a,) = staking.pendingRewards(poolId, _one(1));
        (uint256 b,) = staking.pendingRewards(pool2, _one(1));
        assertApproxEqAbs(a, 10e18, 1e6);
        assertApproxEqAbs(b, 1e18, 1e6);
        assertEq(staking.getPool(pool2).admin, bob);
    }

    function test_DirectSafeTransferRejected() public {
        vm.prank(alice);
        vm.expectRevert(MultiCollectionStaking.DirectTransferNotAllowed.selector);
        nft.safeTransferFrom(alice, address(staking), 1);
    }
}
